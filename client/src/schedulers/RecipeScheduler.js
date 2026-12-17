import { BaseScheduler } from "./BaseScheduler.js";
import { getMachineEetMean } from "../utils/executionTime.js";
import { machineTaskEnergyJ } from "../utils/energy.js";
import { compileJavaScriptPolicy } from "../utils/javascriptPolicy.js";
import { buildPolicyRuleMetrics, buildPolicyTaskMetrics, snapshotMachineQueue } from "../utils/policyRuleMetrics.js";
import { compilePolicyRules } from "../utils/policyRules.js";
import { rankRecipeMachines } from "../utils/policyRecipes.js";

export class RecipeScheduler extends BaseScheduler {
  constructor(options) {
    super(options);
    this.recipe = options.config.policyRecipe;
    this.name = this.recipe.name;
    this.evaluateRules = this.recipe.machineRanking === "rules"
      ? compilePolicyRules(this.recipe.ruleSource)
      : null;
    this.chooseMachine = null;
    if (this.recipe.machineRanking === "javascript") {
      try {
        this.chooseMachine = compileJavaScriptPolicy(this.recipe.javascriptSource)();
        if (typeof this.chooseMachine !== "function") {
          throw new Error("chooseMachine must be a function.");
        }
      } catch (error) {
        throw new Error(`JavaScript policy "${this.recipe.name}": ${String(error?.message ?? error)}`);
      }
    }
  }

  metricsFor(machine, task, sourceId) {
    return buildPolicyRuleMetrics({
      task,
      machine,
      sourceId,
      now: this.getTime(),
      queueLimit: this.getMachineQueueLimit(machine.id),
    });
  }

  snapshotWaitingTask(task) {
    const sourceId = task.source_id ?? this.getTaskSource(task)?.id;
    const metrics = buildPolicyTaskMetrics(task, sourceId, this.getTime());
    return Object.freeze({ ...metrics, id: metrics.task_id });
  }

  selectJavaScriptMachine(machines, task, sourceId) {
    // choose() removed the current task from the balancer queue. Put it first
    // even on a retry, then include only the backlog that has already arrived.
    const tasks = [this.snapshotWaitingTask(task)];
    for (const waitingTask of this.batchQueue) {
      // The engine sorts this queue by arrival time before scheduling.
      if (waitingTask.arrival_time > this.getTime()) {
        break;
      }
      tasks.push(this.snapshotWaitingTask(waitingTask));
    }

    const candidates = [];
    for (const machine of machines) {
      const metrics = this.metricsFor(machine, task, sourceId);
      candidates.push(Object.freeze({
        ...metrics,
        id: metrics.machine_id,
        name: metrics.machine_name,
        queueLength: metrics.queue_length,
        queue: snapshotMachineQueue(machine, metrics.busy),
      }));
    }
    const input = Object.freeze({
      task: tasks[0],
      tasks: Object.freeze(tasks),
      machines: Object.freeze(candidates),
    });

    try {
      const chooseMachine = this.chooseMachine;
      const id = chooseMachine(input);
      if (id === null) {
        return null;
      }
      for (const machine of machines) {
        if (String(machine.id) === id) {
          return machine;
        }
      }
      throw new Error("Return an eligible machine's ID or null to wait.");
    } catch (error) {
      throw new Error(`JavaScript policy "${this.recipe.name}": ${String(error?.message ?? error)}`);
    }
  }

  selectRuleMachine(machines, task, sourceId) {
    let bestMachine;
    let bestPriority = Infinity;
    let bestScore = Infinity;

    for (const machine of machines) {
      const { priority, score } = this.evaluateRules(this.metricsFor(machine, task, sourceId));
      if (!Number.isFinite(score)) continue;
      if (priority < bestPriority || (priority === bestPriority && score < bestScore)) {
        bestMachine = machine;
        bestPriority = priority;
        bestScore = score;
      }
    }
    // With no comparable scores, use the existing machine order.
    return bestMachine ?? machines[0];
  }

  selectPresetMachine(machines, task, sourceId) {
    const candidates = machines.map((machine) => ({
      id: machine.id,
      queueLength: machine.queue?.length || 0,
      expectedExecutionTime: getMachineEetMean(machine, sourceId, task.task_type),
      processingEnergyJ: machineTaskEnergyJ(machine, task),
    }));
    const selected = rankRecipeMachines(candidates, this.recipe.machineRanking)[0];
    return machines.find((machine) => machine.id === selected?.id);
  }

  schedule() {
    if (!this.unmappedTask.length) {
      const nextTask = this.batchQueue[0];
      if (!nextTask || nextTask.arrival_time > this.getTime()) return null;
      this.choose();
    }

    // Retain the selected task while it waits, matching FCFS ordering.
    const task = this.unmappedTask[this.unmappedTask.length - 1];
    const sourceId = this.getTaskSource(task)?.id;
    const eligibleMachines = this.getEligibleMachines(task).filter(
      (machine) =>
        (machine.queue?.length || 0) < this.getMachineQueueLimit(machine.id),
    );
    if (!eligibleMachines.length) return null;
    let machine;
    if (this.chooseMachine) machine = this.selectJavaScriptMachine(eligibleMachines, task, sourceId);
    else if (this.evaluateRules) machine = this.selectRuleMachine(eligibleMachines, task, sourceId);
    else machine = this.selectPresetMachine(eligibleMachines, task, sourceId);
    if (!machine) return null;
    const mappedBefore = this.stats.mapped.length;
    this.map(machine);
    return this.stats.mapped.length > mappedBefore ? machine : null;
  }
}
