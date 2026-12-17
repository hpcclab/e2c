import assert from "node:assert/strict";
import test from "node:test";
import {
  isRecipePolicyId,
  normalizePolicyRecipe,
  rankRecipeMachines,
  validatePolicyRecipes,
} from "../utils/policyRecipes.js";
import { SimulationEngine } from "../utils/simulationEngine.js";
import { DEFAULT_JAVASCRIPT_POLICY } from "../utils/javascriptPolicy.js";
import { buildPolicyRuleMetrics } from "../utils/policyRuleMetrics.js";
import { RULE_VARIABLES } from "../utils/policyRuleVariables.js";
import {
  getSchedulingPolicyOptions,
  normalizeSchedulingPolicyAlias,
} from "../utils/scheduling.js";

const recipe = (machineRanking = "least-queued", id = "custom:test") => ({
  schemaVersion: 1,
  id,
  name: "My policy",
  machineRanking,
});

const deadlineRules = "if deadline_margin >= 0 then minimize processing_energy else minimize predicted_finish";
const ruleRecipe = (ruleSource = deadlineRules) => ({
  ...recipe("rules"),
  ruleSource,
});

const task = (id, overrides = {}) => ({
  id,
  task_type: "A",
  source_id: 7,
  generation_time: 0,
  arrival_time: 0,
  deadline: 20,
  data_size: 2,
  status: "NEW",
  ...overrides,
});

function payload(overrides = {}) {
  return {
    policyAlias: "custom:test",
    policyRecipes: [recipe()],
    simulationSeed: "recipe-comparison",
    machines: [
      { id: 1, name: "First", eet: { A: 0.4 }, eetStdDev: { A: 0.03 }, processingEnergyPerKbJ: 3 },
      { id: 2, name: "Fast", eet: { A: 0.1 }, eetStdDev: { A: 0.01 }, processingEnergyPerKbJ: 2 },
      { id: 3, name: "Efficient", eet: { A: 0.2 }, eetStdDev: { A: 0.02 }, processingEnergyPerKbJ: 0.5 },
    ],
    iot: [{ id: 7, properties: { task_type: "A" } }],
    tasks: [task(1)],
    edges: [1, 2, 3].map((id) => ({ source: "nd_7", target: String(id) })),
    ...overrides,
  };
}

test("recipes normalize to serializable data and reject unsupported definitions", () => {
  assert.deepEqual(
    normalizePolicyRecipe({ ...recipe(), schemaVersion: undefined, name: "  FCFS copy  " }),
    { ...recipe(), name: "FCFS copy" },
  );
  assert.equal(isRecipePolicyId("custom:missing"), true);
  assert.equal(isRecipePolicyId("FCFS"), false);
  assert.throws(() => normalizePolicyRecipe({ ...recipe(), schemaVersion: 2 }), /schema version/);
  assert.throws(() => normalizePolicyRecipe({ ...recipe(), id: "FCFS" }), /identifier/);
  assert.throws(() => normalizePolicyRecipe({ ...recipe(), name: " " }), /name/);
  assert.throws(() => normalizePolicyRecipe({ ...recipe(), machineRanking: "eval" }), /preference/);
  assert.throws(() => validatePolicyRecipes([recipe(), recipe()]), /Duplicate/);
  assert.throws(() => validatePolicyRecipes({}), /list/);
  assert.deepEqual(validatePolicyRecipes(), []);
});

test("ranking preserves input snapshots and stable machine-order ties", () => {
  const machines = Object.freeze([
    Object.freeze({ id: "z", queueLength: 1, expectedExecutionTime: 3, processingEnergyJ: 0.1 }),
    Object.freeze({ id: "a", queueLength: 0, expectedExecutionTime: 1, processingEnergyJ: 1 }),
    Object.freeze({ id: "b", queueLength: 0, expectedExecutionTime: 2, processingEnergyJ: 2 }),
  ]);
  assert.deepEqual(rankRecipeMachines(machines, "least-queued").map(({ id }) => id), ["a", "b", "z"]);
  assert.deepEqual(rankRecipeMachines(machines, "fastest-execution").map(({ id }) => id), ["a", "b", "z"]);
  assert.deepEqual(rankRecipeMachines(machines, "lowest-energy").map(({ id }) => id), ["z", "a", "b"]);
  assert.deepEqual(machines.map(({ id }) => id), ["z", "a", "b"]);
});

test("custom recipes are listed only for immediate mode and missing references remain visible", () => {
  assert.deepEqual(getSchedulingPolicyOptions("immediate", [recipe()]).at(-1), {
    alias: "custom:test",
    name: "My policy",
  });
  assert.equal(getSchedulingPolicyOptions("batch", [recipe()]).some(({ alias }) => isRecipePolicyId(alias)), false);
  assert.equal(normalizeSchedulingPolicyAlias("custom:test", "immediate", [recipe()]), "custom:test");
  assert.equal(normalizeSchedulingPolicyAlias("custom:missing", "immediate"), "custom:missing");
  assert.equal(normalizeSchedulingPolicyAlias("custom:test", "batch", [recipe()]), "MM");
});

test("a shortest-queue recipe reproduces FCFS assignments and seeded results", () => {
  const scenario = payload({
    tasks: [
      task(4, { arrival_time: 0.04 }),
      task(2),
      task(1),
      task(3, { generation_time: 0.01, arrival_time: 0.01 }),
      ...Array.from({ length: 8 }, (_, index) => task(index + 5, { arrival_time: 0.05 })),
    ],
  });
  const custom = new SimulationEngine(scenario).advanceTo(20);
  const builtIn = new SimulationEngine({ ...scenario, policyAlias: "FCFS" }).advanceTo(20);

  assert.equal(custom.complete, true);
  assert.equal(custom.completed.length, scenario.tasks.length);
  assert.deepEqual(custom, builtIn);
});

test("the JavaScript FCFS policy matches built-in FCFS across a serialized workload", () => {
  const scenario = payload({
    allowJavaScriptPolicies: true,
    policyRecipes: [{
      ...recipe("javascript"),
      javascriptSource: DEFAULT_JAVASCRIPT_POLICY,
    }],
    tasks: Array.from({ length: 7 }, (_, index) => task(index + 1)),
  });
  const custom = new SimulationEngine(structuredClone(scenario)).advanceTo(20);
  const builtIn = new SimulationEngine({ ...scenario, policyAlias: "FCFS" }).advanceTo(20);
  assert.equal(custom.completed.length, 7);
  assert.deepEqual(custom, builtIn);
});

test("JavaScript policies compile without executing source and require an explicit run", () => {
  const definition = {
    ...recipe("javascript"),
    javascriptSource: 'throw new Error("Source executed"); function chooseMachine() { return null; }',
  };
  assert.deepEqual(normalizePolicyRecipe(definition), definition);
  const scenario = payload({ policyRecipes: [definition] });
  assert.throws(() => new SimulationEngine(scenario), /explicit simulation run/);
  assert.throws(
    () => new SimulationEngine({ ...scenario, allowJavaScriptPolicies: true }),
    /JavaScript policy "My policy": Source executed/,
  );
});

test("JavaScript receives frozen eligibility snapshots and cannot return an ineligible ID", () => {
  const scenario = payload({
    allowJavaScriptPolicies: true,
    edges: [{ source: "nd_7", target: "2" }],
    policyRecipes: [{
      ...recipe("javascript"),
      javascriptSource: `function chooseMachine({ task, machines }) {
        if (task.task_type !== "A" || !Object.isFrozen(task) ||
            !Object.isFrozen(machines) || !Object.isFrozen(machines[0]) ||
            machines.length !== 1 || machines[0].id !== "2") {
          throw new Error("Unexpected snapshot");
        }
        return "1";
      }`,
    }],
  });
  assert.throws(
    () => new SimulationEngine(scenario).advanceTo(1),
    /Return an eligible machine's ID/,
  );
});

test("JavaScript sees arrived tasks at its own balancer and the tasks on each candidate machine", () => {
  const balancer = "LBNode_custom";
  const otherBalancer = "LBNode_fcfs";
  const engine = new SimulationEngine(payload({
    allowJavaScriptPolicies: true,
    policyRecipes: [{ ...recipe("javascript"), javascriptSource: DEFAULT_JAVASCRIPT_POLICY }],
    nodes: [
      { id: balancer, type: "LBNode", data: { policyAlias: "custom:test" } },
      { id: otherBalancer, type: "LBNode", data: { policyAlias: "FCFS" } },
    ],
    iot: [{ id: 7, properties: { task_type: "A" } }, { id: 8, properties: { task_type: "A" } }],
    edges: [
      { source: "nd_7", target: balancer },
      { source: balancer, target: "1" },
      { source: balancer, target: "2" },
      { source: "nd_8", target: otherBalancer },
      { source: otherBalancer, target: "3" },
    ],
    tasks: [
      task(3), task(2), task(1),
      task(4, { arrival_time: 1 }), // Generated and still in transit.
      task(5, { source_id: 8 }),   // Waiting at a different load balancer.
    ],
  }));

  const decisions = [];
  engine.scheduler.chooseMachine = (input) => {
    decisions.push(input);
    if (decisions.length === 1) {
      return null;
    }
    return input.machines[0].id;
  };
  engine.advanceTo(0.04);

  const waitingIds = (input) => input.tasks.map((task) => task.id);
  assert.deepEqual(decisions.map(waitingIds), [
    ["1", "2", "3"], ["1", "2", "3"], ["2", "3"], ["3"],
  ]);
  const last = decisions[3];
  assert.equal(last.task, last.tasks[0]);
  assert.equal(last.task.id, "3");
  assert.equal(last.task.source_id, "7");
  assert.equal(decisions[0].machines[0].queue.length, 0);
  assert.equal(last.machines[1].queue.length, 0);
  const queue = last.machines[0].queue;
  assert.equal(queue.length, last.machines[0].queueLength);
  assert.deepEqual(queue.map((task) => [task.id, task.task_type, task.status]), [
    ["1", "A", "RUNNING"], ["2", "A", "QUEUED"],
  ]);
  assert.ok(Object.isFrozen(last.tasks));
  assert.ok(Object.isFrozen(decisions[0].tasks[1]));
  assert.ok(Object.isFrozen(queue));
  assert.throws(() => {
    queue[0].id = "changed";
  }, TypeError);
});

test("machine preferences produce distinct expected decisions", () => {
  const choices = [
    ["least-queued", "First"],
    ["fastest-execution", "Fast"],
    ["lowest-energy", "Efficient"],
  ];
  for (const [machineRanking, expected] of choices) {
    const snapshot = new SimulationEngine(payload({ policyRecipes: [recipe(machineRanking)] })).advanceTo(20);
    assert.equal(snapshot.completed[0].assigned_machine, expected);
  }
});

test("rules use predicted queue work to prefer energy when feasible and speed when needed", () => {
  const scenario = payload({
    policyRecipes: [ruleRecipe()],
    tasks: [task(1, { deadline: 0.9 }), task(2, { deadline: 0.25 })],
  });
  for (const machine of scenario.machines) machine.eetStdDev.A = 0;

  const snapshot = new SimulationEngine(structuredClone(scenario)).advanceTo(20);
  const assignments = new Map(snapshot.completed.map((result) => [result.id, result.assigned_machine]));
  assert.equal(assignments.get(1), "Efficient");
  assert.equal(assignments.get(2), "Fast");
});

test("the variables shown in the editor match the metrics evaluated by rules", () => {
  const metrics = buildPolicyRuleMetrics({
    task: task(1, { generation_time: 1, arrival_time: 2, deadline: 15, data_rate_kbps: 16 }),
    machine: {
      id: 1,
      name: "First machine",
      eet: { A: 2 },
      energySource: "Battery",
      batteryCapacityJ: 100,
      processingEnergyPerKbJ: 3,
      price: 2,
      queue: [
        { start_time: 4, estimated_execution_time: 4, execution_time: 100 },
        { start_time: null, estimated_execution_time: 3, execution_time: 100 },
      ],
    },
    sourceId: 7,
    now: 5,
    queueLimit: 3,
  });

  assert.deepEqual(Object.keys(metrics).sort(), RULE_VARIABLES.map(({ name }) => name).sort());
  assert.equal(metrics.running_remaining, 3);
  assert.equal(metrics.queued_work, 3);
  assert.equal(metrics.predicted_wait, 6);
  assert.equal(metrics.upload_time, 1);
  assert.equal(metrics.predicted_finish, 13);
  assert.equal(metrics.deadline_margin, 2);
  assert.equal(metrics.available_queue_slots, 1);
  assert.equal(metrics.processing_energy, 6);
  assert.equal(metrics.battery_after, 94);
  assert.equal(metrics.processing_cost, 4);
});

test("rules select the earliest predicted finish if every candidate misses the deadline", () => {
  const scenario = payload({
    deadlinePolicy: "continue",
    policyRecipes: [ruleRecipe()],
    tasks: [task(1, { deadline: 0.08 })],
  });
  for (const machine of scenario.machines) machine.eetStdDev.A = 0;

  const snapshot = new SimulationEngine(scenario).advanceTo(20);
  assert.equal(snapshot.missed[0].assigned_machine, "Fast");
});

test("rule branches cannot select disconnected or battery-blocked machines", () => {
  const scenario = payload({
    policyRecipes: [ruleRecipe('if machine_name != "First" then minimize expected_runtime else minimize queue_length')],
    edges: [{ source: "nd_7", target: "1" }, { source: "nd_7", target: "3" }],
  });
  scenario.machines[2].energySource = "Battery";
  scenario.machines[2].batteryCapacityJ = 0.1;
  const snapshot = new SimulationEngine(scenario).advanceTo(20);
  assert.equal(snapshot.completed[0].assigned_machine, "First");
});

test("rule ranking skips unavailable scores and breaks ties by machine order", () => {
  const scenario = payload({
    policyRecipes: [ruleRecipe("if not battery_powered then maximize battery_after else minimize queue_length")],
  });
  for (const machine of scenario.machines.slice(1)) {
    machine.energySource = "Battery";
    machine.batteryCapacityJ = 100;
  }
  const snapshot = new SimulationEngine(scenario).advanceTo(20);
  assert.equal(snapshot.completed[0].assigned_machine, "Fast");

  // Every candidate has an unavailable score when ranking battery on grid power.
  const grid = payload({ policyRecipes: [ruleRecipe("maximize battery_after")] });
  const gridSnapshot = new SimulationEngine(grid).advanceTo(20);
  assert.equal(gridSnapshot.completed[0].assigned_machine, "First");
});

test("invalid saved policy rules are rejected before simulation starts", () => {
  const badRules = ruleRecipe("if typo >= 0 then minimize processing_energy else minimize predicted_finish");
  assert.throws(() => new SimulationEngine(payload({ policyRecipes: [badRules] })), /unknown|variable/i);
});

test("recipes use source-specific execution estimates and stable topology ties", () => {
  const scenario = payload({ policyRecipes: [recipe("fastest-execution")] });
  scenario.machines[0].eet["source:7"] = 0.05;
  scenario.machines[1].eet["source:7"] = 0.05;
  const snapshot = new SimulationEngine(scenario).advanceTo(20);
  assert.equal(snapshot.completed[0].assigned_machine, "First");
});

test("custom scheduling cannot select disconnected or battery-blocked machines", () => {
  const scenario = payload({
    policyRecipes: [recipe("fastest-execution")],
    edges: [{ source: "nd_7", target: "1" }, { source: "nd_7", target: "3" }],
  });
  scenario.machines[2].energySource = "Battery";
  scenario.machines[2].batteryCapacityJ = 0.1;
  const snapshot = new SimulationEngine(scenario).advanceTo(20);
  assert.equal(snapshot.completed[0].assigned_machine, "First");
  assert.equal(snapshot.machines[1].total_tasks, 0);
  assert.equal(snapshot.machines[2].total_tasks, 0);
});

test("future arrivals stay waiting and existing deadline handling still applies", () => {
  const engine = new SimulationEngine(payload({ tasks: [task(1, { arrival_time: 1, deadline: 0.5 })] }));
  const waiting = engine.advanceTo(0.25);
  assert.equal(waiting.machines.every((machine) => machine.queue.length === 0), true);
  assert.equal(waiting.completed.length, 0);
  const expired = engine.advanceTo(1);
  assert.equal(expired.complete, true);
  assert.equal(expired.missed[0].failure_reason, "DEADLINE_EXPIRED_BEFORE_ASSIGNMENT");
});

test("each load balancer resolves its selected custom recipe independently", () => {
  const firstId = "LBNode_first";
  const secondId = "LBNode_second";
  const definitions = [recipe("fastest-execution", "custom:fast"), recipe("lowest-energy", "custom:energy")];
  const scenario = payload({
    policyAlias: "FCFS",
    policyRecipes: definitions,
    iot: [{ id: 7, properties: { task_type: "A" } }, { id: 8, properties: { task_type: "A" } }],
    tasks: [task(1), task(2, { source_id: 8 })],
    nodes: [
      { id: firstId, type: "LBNode", data: { policyAlias: "custom:fast", schedulingMode: "immediate" } },
      { id: secondId, type: "LBNode", data: { policyAlias: "custom:energy", schedulingMode: "immediate" } },
    ],
    edges: [
      { source: "nd_7", target: firstId },
      { source: "nd_8", target: secondId },
      ...[firstId, secondId].flatMap((source) => [1, 2, 3].map((id) => ({ source, target: String(id) }))),
    ],
  });
  // This is the same structured-clone boundary used by both worker entry points.
  const snapshot = new SimulationEngine(structuredClone(scenario)).advanceTo(20);
  const assignments = new Map(snapshot.completed.map((result) => [result.id, result.assigned_machine]));
  assert.equal(assignments.get(1), "Fast");
  assert.equal(assignments.get(2), "Efficient");
  assert.deepEqual(snapshot.loadBalancerSettings.map(({ policyAlias }) => policyAlias), ["custom:fast", "custom:energy"]);
});

test("missing custom policies and incompatible modes fail explicitly", () => {
  assert.throws(() => new SimulationEngine(payload({ policyRecipes: [] })), /custom:test is missing/);
  assert.throws(() => new SimulationEngine(payload({ schedulingMode: "batch" })), /immediate scheduling only/);
  assert.throws(() => new SimulationEngine(payload({
    policyAlias: "FCFS",
    nodes: [{ id: "LBNode_missing", type: "LBNode", data: { policyAlias: "custom:missing" } }],
  })), /custom:missing is missing/);
  assert.throws(() => new SimulationEngine(payload({
    policyAlias: "FCFS",
    nodes: [{ id: "LBNode_batch", type: "LBNode", data: { policyAlias: "custom:test", schedulingMode: "batch" } }],
  })), /immediate scheduling only/);
});

test("legacy aliases keep their existing normalization behavior", () => {
  const engine = new SimulationEngine(payload({ policyAlias: "legacy-unknown", policyRecipes: [] }));
  assert.equal(engine.policyAlias, "FCFS");
  assert.equal(engine.advanceTo(20).completed[0].assigned_machine, "First");
});
