import {
  getMachineEetMean,
  getMachineEetStdDev,
  sampleExecutionTime,
} from "../utils/executionTime.js";
import {
  ENERGY_FAILURE_REASONS,
  canSpendBattery,
  exhaustBattery,
  isBatteryPowered,
  machineTaskEnergyJ,
  remainingBatteryJ,
} from "../utils/energy.js";
import {
  SCHEDULING_FAILURE_REASONS,
  SCHEDULING_MODES,
  normalizeMachineQueueLimit,
  normalizeMachineQueueLimits,
  normalizeSchedulingMode,
} from "../utils/scheduling.js";
import { normalizeLocalPolicy } from "../utils/localScheduling.js";

export class BaseScheduler {
  constructor({ machines, iot, enqueue, dequeue, isNeighbors, config }) {
    this.machines = [];
    this.iot = [];
    this.enqueue = enqueue;
    this.dequeue = dequeue;
    this.isNeighbors = isNeighbors;

    this.config = config;
    this.machineQueueLimits = new Map(
      Object.entries(
        normalizeMachineQueueLimits(config?.machineQueueLimits),
      ),
    );
    // maxQueueSize remains as a fallback for scenarios saved before queue
    // limits became configurable per machine.
    this.maxQueueSize =
      normalizeMachineQueueLimit(config?.maxQueueSize) ?? Infinity;
    this.random = config?.random ?? Math.random;
    this.deadlinePolicy =
      config?.deadlinePolicy === "continue" ? "continue" : "drop";
    this.schedulingMode = normalizeSchedulingMode(config?.schedulingMode);
    this.schedulerId = config?.schedulerId ?? null;
    this.batchDispatch = null;
    this.task_counter = 0;
    this.totalTasks = 0;

    this.batchQueue = [];
    this.unmappedTask = [];
    this.currentTime = 0;

    this.stats = {
      mapped: [],
      missed: [],
      completed: [],
    };

    this.machineStats = new Map(); // machineId -> { utilization_time, total_tasks }
  }

  setTime(t) {
    this.currentTime = t;
  }

  setMachines(machines) {
    this.machines = machines;
  }
  setIot(iot) {
    this.iot = iot;
  }

  setBatchDispatch(batchDispatch) {
    this.batchDispatch = batchDispatch;
  }

  addTask(task) {
    this.totalTasks = this.totalTasks + 1;
    this.batchQueue.push(task);
  }

  clearBatchQ() {
    // defacto "reset scheduler"
    this.batchQueue = [];
    this.totalTasks = 0;
    this.task_counter = 0;
    this.unmappedTask = [];
    this.currentTime = 0;

    this.stats = {
      mapped: [],
      missed: [],
      completed: [],
    };
    this.machineStats = new Map(); // machineId -> { utilization_time, total_tasks }
  }

  getTotalTasks() {
    return this.totalTasks;
  }
  getBatchQ() {
    return this.batchQueue;
  }

  getTime() {
    return this.currentTime;
  }
  getStats() {
    return this.stats;
  }

  getMachineQueueLimit(machineId) {
    return (
      this.machineQueueLimits.get(String(machineId)) ?? this.maxQueueSize
    );
  }

  ownsTask(task) {
    const taskLoadBalancer = task?.load_balancer_id ?? null;
    return this.schedulerId === null
      ? taskLoadBalancer === null
      : String(taskLoadBalancer) === String(this.schedulerId);
  }

  recordMachineRuntime(machineId, runtimeSeconds) {
    const prev = this.machineStats.get(machineId) ?? {
      utilization_time: 0,
      total_tasks: 0,
    };
    this.machineStats.set(machineId, {
      utilization_time:
        prev.utilization_time + Math.max(0, Number(runtimeSeconds) || 0) / 3600,
      total_tasks: prev.total_tasks + 1,
    });
  }

  choose() {
    const task = this.batchQueue.shift();
    if (task) {
      this.unmappedTask.push(task);
    }
    this.task_counter += 1;
    task.id ??= this.task_counter;
    return task;
  }

  getTaskSource(task) {
    if (!task) return null;
    if (task.source_id !== undefined && task.source_id !== null) {
      return this.iot.find((source) => String(source.id) === String(task.source_id));
    }
    return this.iot.find(
      (source) => source.properties?.task_type === task.task_type,
    );
  }

  getEligibleMachines(task) {
    const source = this.getTaskSource(task);
    if (!source) return [];
    return this.getConnectedMachines(task).filter((machine) =>
      canSpendBattery(machine, machineTaskEnergyJ(machine, task)),
    );
  }

  getConnectedMachines(task) {
    const source = this.getTaskSource(task);
    if (!source) return [];
    return this.machines.filter((machine) =>
      this.isNeighbors(`nd_${source.id}`, machine.id),
    );
  }

  hasOnlyDepletedBatteryMachines(task) {
    const connected = this.getConnectedMachines(task);
    return (
      connected.length > 0 &&
      connected.every(
        (machine) =>
          isBatteryPowered(machine) &&
          !canSpendBattery(machine, machineTaskEnergyJ(machine, task)),
      )
    );
  }

  recordMachineBatteryFailure(task) {
    this.getConnectedMachines(task).forEach((machine) => {
      if (
        isBatteryPowered(machine) &&
        !canSpendBattery(machine, machineTaskEnergyJ(machine, task))
      ) {
        exhaustBattery(machine);
      }
    });
    task.status = "DNR";
    task.failure_reason = ENERGY_FAILURE_REASONS.MACHINE_BATTERY_DEPLETED;
    task.assigned_machine = null;
    task.start_time = null;
    task.end_time = null;
    this.stats.missed.push(task);
  }

  failBatteryBlockedTasks(additionalTasks = []) {
    const failTask = (task) => this.recordMachineBatteryFailure(task);

    this.unmappedTask = this.unmappedTask.filter((task) => {
      if (!this.hasOnlyDepletedBatteryMachines(task)) return true;
      failTask(task);
      return false;
    });

    this.batchQueue = this.batchQueue.filter((task) => {
      if (!this.hasOnlyDepletedBatteryMachines(task)) return true;
      failTask(task);
      return false;
    });

    return additionalTasks.filter((task) => {
      if (!this.hasOnlyDepletedBatteryMachines(task)) return true;
      failTask(task);
      return false;
    });
  }

  map(machine) {
    const task = this.unmappedTask.pop();
    if (!task || !machine) return;
    // Queue capacity enforcement
    const currentQueueSize = machine.queue?.length || 0;

    if (currentQueueSize >= this.getMachineQueueLimit(machine.id)) {
      // Put task back since machine is full
      this.unmappedTask.push(task);
      return null;
    }
    const iotSrc = this.getTaskSource(task);
    if (!iotSrc) {
      this.unmappedTask.push(task);
      return;
    }

    if (!this.isNeighbors(`nd_${iotSrc.id}`, machine.id)) {
      this.unmappedTask.push(task);
      return;
    }

    const taskEnergyJ = machineTaskEnergyJ(machine, task);
    if (!canSpendBattery(machine, taskEnergyJ)) {
      exhaustBattery(machine);
      this.unmappedTask.push(task);
      return null;
    }

    if (isBatteryPowered(machine)) {
      machine.batteryRemainingJ = Number(
        Math.max(0, remainingBatteryJ(machine) - taskEnergyJ).toFixed(6),
      );
    }
    machine.energyConsumedJ = Number(
      ((Number(machine.energyConsumedJ) || 0) + taskEnergyJ).toFixed(6),
    );
    task.processing_energy_j = taskEnergyJ;

    if (this.batchDispatch) {
      const releaseTime = Number(this.batchDispatch.releaseTime);
      task.batch_number = this.batchDispatch.batchNumber;
      task.batch_release_time = releaseTime;
      task.batch_wait_time = Number(
        Math.max(0, releaseTime - Number(task.arrival_time || 0)).toFixed(3),
      );
    }

    // Assign execution metadata
    const localPolicy = normalizeLocalPolicy(machine.localSchedulingPolicy);
    task.start_time = localPolicy === "FCFS" && currentQueueSize === 0 ? Number(this.getTime().toFixed(3)) : null;
    task.assigned_machine = machine.name;
    task.estimated_execution_time = getMachineEetMean(machine, iotSrc.id, task.task_type);
    task.executed_time = 0;
    if (localPolicy !== "FCFS") task.status = "QUEUED";

    task.execution_time = sampleExecutionTime(
      getMachineEetMean(machine, iotSrc.id, task.task_type),
      getMachineEetStdDev(machine, iotSrc.id, task.task_type),
      this.random,
    );
    task.end_time = task.start_time === null
      ? null
      : Number((task.start_time + task.execution_time).toFixed(3));

    this.enqueue(machine.id, task);
    this.stats.mapped.push(task);
  }

  expireWaitingTasks() {
    if (this.deadlinePolicy === "continue") return;
    const now = this.getTime();
    const expire = (task) => {
      const deadline = Number(task.deadline);
      if (!Number.isFinite(deadline) || now < deadline) return false;
      task.status = "DNR";
      task.failure_reason =
        this.schedulingMode === SCHEDULING_MODES.PERIODIC_BATCH &&
        Number(task.arrival_time) <= now
          ? SCHEDULING_FAILURE_REASONS.DEADLINE_EXPIRED_WAITING_FOR_BATCH
          : SCHEDULING_FAILURE_REASONS.DEADLINE_EXPIRED_BEFORE_ASSIGNMENT;
      task.assigned_machine = null;
      task.start_time = null;
      task.end_time = null;
      this.stats.missed.push(task);
      return true;
    };

    this.batchQueue = this.batchQueue.filter((task) => !expire(task));
    this.unmappedTask = this.unmappedTask.filter((task) => !expire(task));
  }

  processMachines() {
    const now = this.getTime();
    this.expireWaitingTasks();

    for (let m of this.machines) {
      if (normalizeLocalPolicy(m.localSchedulingPolicy) !== "FCFS") continue;
      if (!m.queue?.length) continue;

      let task = m.queue[0];
      if (!this.ownsTask(task)) continue;
      if (task.start_time === null || task.start_time === undefined) {
        if (this.deadlinePolicy === "drop" && now >= task.deadline) {
          task.status = "DNR";
          this.stats.missed.push(task);
          this.dequeue(m.id);
          continue;
        }
        task.start_time = Number(now.toFixed(3));
      }

      const executionTime = task.execution_time ?? getMachineEetMean(
        m,
        this.getTaskSource(task)?.id,
        task.task_type,
      );
      task.execution_time = executionTime;
      const expectedEnd = task.start_time + executionTime;
      task.end_time = Number(expectedEnd.toFixed(3));
      if (now >= expectedEnd && expectedEnd <= task.deadline) {
        task.status = "COMPLETED";
        this.stats.completed.push(task);
        this.recordMachineRuntime(m.id, executionTime);
        this.dequeue(m.id);
      } else if (
        expectedEnd > task.deadline &&
        this.deadlinePolicy === "drop" &&
        now >= task.deadline
      ) {
        // The deadline is a hard stop. Preserve the sampled execution time,
        // but record when processing was actually interrupted.
        task.end_time = Number(task.deadline);
        task.status = "MISSED";
        this.stats.missed.push(task);
        this.recordMachineRuntime(m.id, task.end_time - task.start_time);
        this.dequeue(m.id);
      } else if (
        expectedEnd > task.deadline &&
        this.deadlinePolicy === "continue" &&
        now >= expectedEnd
      ) {
        // Soft deadline: every task may finish, including one that began
        // after its deadline, but it remains a missed-deadline result.
        task.status = "MISSED";
        this.stats.missed.push(task);
        this.recordMachineRuntime(m.id, executionTime);
        this.dequeue(m.id);
      }
    }
  }

  getMachineStats() {
    return this.machineStats;
  }
}
