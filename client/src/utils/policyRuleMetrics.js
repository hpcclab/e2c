import {
  DEFAULT_REFERENCE_DATA_SIZE_KB,
  isBatteryPowered,
  machineProcessingEnergyRateJPerKb,
  machineTaskEnergyJ,
  networkTransferEnergyJ,
  remainingBatteryJ,
} from "./energy.js";
import { getMachineEetMean, getMachineEetStdDev } from "./executionTime.js";

function finiteNumber(value, fallback = null) {
  if (value === null || value === undefined || value === "") return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function queueWork(machine, now) {
  const queue = machine.queue ?? [];
  const first = queue[0];
  const start = finiteNumber(first?.start_time);
  const busy = start !== null && first.status !== "QUEUED";
  let runningRemaining = 0;
  let queuedWork = 0;

  for (const [index, task] of queue.entries()) {
    const estimate = finiteNumber(task.estimated_execution_time) ??
      getMachineEetMean(machine, task.source_id, task.task_type);
    const running = index === 0 && busy;
    let progress = finiteNumber(task.executed_time, 0);
    if (running && task.status === "RUNNING") {
      progress += Math.max(0, now - finiteNumber(machine.localExecution?.lastTime, now));
    } else if (running) {
      progress = Math.max(0, now - start);
    }
    const remaining = Math.max(0, estimate - progress);
    if (running) runningRemaining = remaining;
    else queuedWork += remaining;
  }
  return { busy, runningRemaining, queuedWork };
}

function taskFacts(task, sourceId) {
  return {
    task_id: String(task.id ?? ""),
    task_type: String(task.task_type ?? ""),
    source_id: String(sourceId ?? ""),
    data_size: Math.max(0, finiteNumber(task.data_size, DEFAULT_REFERENCE_DATA_SIZE_KB)),
    deadline: finiteNumber(task.deadline),
  };
}

export function buildPolicyTaskMetrics(task, sourceId, now) {
  const facts = taskFacts(task, sourceId);
  const generationTime = finiteNumber(task.generation_time, 0);
  const arrivalTime = finiteNumber(task.arrival_time, generationTime);
  return {
    ...facts,
    generation_time: generationTime,
    arrival_time: arrivalTime,
    current_time: now,
    waiting_time: Math.max(0, now - arrivalTime),
    time_to_deadline: facts.deadline === null ? null : facts.deadline - now,
    upload_time: finiteNumber(task.travel_time, Math.max(0, arrivalTime - generationTime)),
    upload_bandwidth: finiteNumber(task.data_rate_kbps),
    upload_energy: networkTransferEnergyJ(task),
  };
}

export function snapshotMachineQueue(machine, busy) {
  const queue = [];
  for (const task of machine.queue ?? []) {
    const facts = taskFacts(task, task.source_id);
    let status = "QUEUED";
    if (queue.length === 0 && busy) {
      status = "RUNNING";
    }
    queue.push(Object.freeze({
      ...facts,
      id: facts.task_id,
      status,
      start_time: finiteNumber(task.start_time),
      estimated_execution_time: finiteNumber(task.estimated_execution_time),
    }));
  }
  return Object.freeze(queue);
}

export function buildPolicyRuleMetrics({ task, machine, sourceId, now, queueLimit }) {
  const taskMetrics = buildPolicyTaskMetrics(task, sourceId, now);
  const queueLength = machine.queue?.length ?? 0;
  const queueCapacity = finiteNumber(queueLimit);
  const work = queueWork(machine, now);
  const expectedRuntime = getMachineEetMean(machine, sourceId, task.task_type);
  const predictedWait = work.runningRemaining + work.queuedWork;
  // Upload time is already included in arrival_time, before a policy runs.
  const predictedFinish = now + predictedWait + expectedRuntime;
  const batteryPowered = isBatteryPowered(machine);
  const batteryRemaining = batteryPowered ? remainingBatteryJ(machine) : null;
  const processingEnergy = machineTaskEnergyJ(machine, task);
  const machinePrice = finiteNumber(machine.price, 0);

  return {
    ...taskMetrics,
    machine_id: String(machine.id),
    machine_name: String(machine.name ?? ""),
    reachable: true,
    busy: work.busy,
    queue_length: queueLength,
    queue_capacity: queueCapacity,
    available_queue_slots: queueCapacity === null ? null : Math.max(0, queueCapacity - queueLength),
    running_remaining: work.runningRemaining,
    queued_work: work.queuedWork,
    expected_runtime: expectedRuntime,
    runtime_std_dev: getMachineEetStdDev(machine, sourceId, task.task_type),
    battery_powered: batteryPowered,
    battery_remaining: batteryRemaining,
    energy_rate: machineProcessingEnergyRateJPerKb(machine),
    machine_price: machinePrice,
    predicted_wait: predictedWait,
    predicted_finish: predictedFinish,
    deadline_margin: taskMetrics.deadline === null ? null : taskMetrics.deadline - predictedFinish,
    processing_energy: processingEnergy,
    battery_after: batteryRemaining === null ? null : Math.max(0, batteryRemaining - processingEnergy),
    processing_cost: machinePrice * expectedRuntime,
  };
}
