import test from "node:test";
import assert from "node:assert/strict";
import { SimulationEngine } from "../utils/simulationEngine.js";
import { normalizeLocalInterval, normalizeLocalPolicy, processLocalMachine } from "../utils/localScheduling.js";
import { getMachineSelection } from "../utils/machineSelection.js";

function createEngine(policy, overrides = {}) {
  return new SimulationEngine({
    schedulingMode: "batch", batchIntervalSeconds: 0.1, policyAlias: "MSD",
    deadlinePolicy: "continue", simulationSeed: "local",
    machines: [{ id: 1, name: "M", localSchedulingPolicy: policy, localTimeSliceSeconds: 0.03, eet: { Long: 0.3, Short: 0.06, Medium: 0.15 }, eetStdDev: { Long: 0, Short: 0, Medium: 0 } }],
    iot: [{ id: 7, properties: {} }], edges: [{ source: "nd_7", target: "1" }], nodes: [],
    tasks: ["Long", "Short", "Medium"].map((task_type, index) => ({ id: index + 1, source_id: 7, task_type, generation_time: 0, arrival_time: 0, deadline: 10 + index })),
    ...overrides,
  });
}

test("legacy machines default to FCFS; SJF chooses estimated length when a batch arrives", () => {
  const fifo = createEngine(undefined).advanceTo(2);
  const sjf = createEngine("SJF").advanceTo(2);
  assert.deepEqual(fifo.completed.map((task) => task.task_type), ["Long", "Short", "Medium"]);
  assert.deepEqual(sjf.completed.map((task) => task.task_type), ["Short", "Medium", "Long"]);
});

test("SJF does not interrupt a running long task for a new short task", () => {
  const engine = createEngine("SJF", { schedulingMode: "immediate", policyAlias: "FCFS", tasks: [
    { id: 1, source_id: 7, task_type: "Long", arrival_time: 0, deadline: 10 },
    { id: 2, source_id: 7, task_type: "Short", generation_time: 0.1, arrival_time: 0.1, deadline: 10 },
  ] });
  assert.deepEqual(engine.advanceTo(2).completed.map((task) => task.id), [1, 2]);
});

test("each machine independently selects from only its own assigned tasks", () => {
  const machines = [
    { id: 1, name: "FIFO machine", localSchedulingPolicy: "FCFS" },
    { id: 2, name: "SJF machine", localSchedulingPolicy: "SJF" },
  ].map((machine) => ({ ...machine, eet: { Long: 0.3, Short: 0.06 }, eetStdDev: { Long: 0, Short: 0 } }));
  const result = createEngine("FCFS", {
    machines,
    iot: [{ id: 7, properties: {} }, { id: 8, properties: {} }],
    edges: [{ source: "nd_7", target: "1" }, { source: "nd_8", target: "2" }],
    tasks: [7, 8].flatMap((source_id) => ["Long", "Short"].map((task_type, index) => ({
      id: source_id * 10 + index, source_id, task_type, generation_time: 0, arrival_time: 0, deadline: 10 + index,
    }))),
  }).advanceTo(2);
  assert.equal(result.completed.length, 4);
  const fifo = result.completed.filter((task) => task.assigned_machine === "FIFO machine");
  const sjf = result.completed.filter((task) => task.assigned_machine === "SJF machine");
  assert.deepEqual(fifo.map((task) => task.task_type), ["Long", "Short"]);
  assert.deepEqual(sjf.map((task) => task.task_type), ["Short", "Long"]);
  assert.ok(fifo.every((task) => task.source_id === 7));
  assert.ok(sjf.every((task) => task.source_id === 8));
});

for (const policy of ["RR"]) {
  test(`${policy} shares CPU, preserves sampled runtime and accounts energy once`, () => {
    const engine = createEngine(policy);
    const snapshot = engine.advanceTo(0.19);
    const queue = snapshot.machines[0].queue;
    assert.equal(queue.length, 3);
    assert.ok(queue.every((task) => task.executed_time >= 0.029));
    assert.ok(Math.abs(queue.reduce((sum, task) => sum + task.executed_time, 0) - 0.09) < 1e-8);
    const energy = snapshot.machines[0].energyConsumedJ;
    const result = engine.advanceTo(2);
    assert.equal(result.completed.length, 3);
    assert.equal(result.missed.length, 0);
    assert.equal(result.machines[0].energyConsumedJ, energy);
    assert.ok(Math.abs(result.machines[0].utilization_time * 3600 - 0.51) < 1e-8);
    assert.ok(result.completed.every((task) => Math.abs(task.executed_time - task.execution_time) < 1e-8));
    assert.deepEqual(result.completed.map((task) => task.task_type), ["Short", "Medium", "Long"]);
    assert.equal(new Set(result.completed.map((task) => task.id)).size, 3);
  });

  test(`${policy} drops expired tasks, including a task paused between slices`, () => {
    const result = createEngine(policy, { deadlinePolicy: "drop", tasks: [1, 2, 3].map((id) => ({ id, source_id: 7, task_type: "Long", arrival_time: 0, deadline: 0.2 })) }).advanceTo(2);
    assert.equal(result.complete, true);
    assert.equal(result.missed.length, 3);
    assert.equal(result.machines[0].queue.length, 0);
    assert.ok(result.missed.every((task) => task.end_time === 0.2));
    assert.ok(Math.abs(result.machines[0].utilization_time * 3600 - 0.1) < 1e-8);
  });

  test(`${policy} is deterministic with a seed and reports late completion as missed`, () => {
    const overrides = { tasks: [{ id: 1, source_id: 7, task_type: "Long", arrival_time: 0, deadline: 0.2 }] };
    const first = createEngine(policy, overrides).advanceTo(2);
    const second = createEngine(policy, overrides).advanceTo(2);
    assert.deepEqual(first, second);
    assert.equal(first.missed.length, 1);
    assert.ok(first.missed[0].end_time >= 0.4 - 1e-8);
  });
}

test("SJF uses estimates rather than the randomly sampled hidden execution time", () => {
  const machine = { id: 1, localSchedulingPolicy: "SJF", queue: [
    { id: 1, estimated_execution_time: 10, execution_time: 0.1, deadline: 20 },
    { id: 2, estimated_execution_time: 1, execution_time: 5, deadline: 20 },
  ] };
  processLocalMachine(machine, 0, () => ({ deadlinePolicy: "continue" }));
  assert.equal(machine.queue[0].id, 2);
});

test("local policy and time settings have bounded defaults", () => {
  assert.equal(normalizeLocalPolicy("invalid"), "FCFS");
  assert.equal(normalizeLocalInterval(""), 0.1);
  assert.equal(normalizeLocalInterval(-1), 0.01);
  assert.equal(normalizeLocalInterval(99999), 60);
});

test("reopening machine properties retains the saved local policy settings", () => {
  const settings = { id: 1, localSchedulingPolicy: "RR", localTimeSliceSeconds: 0.07 };
  const selected = getMachineSelection(settings);
  for (const key of Object.keys(settings)) assert.equal(selected[key], settings[key]);
});

for (const policy of ["SJF", "RR"]) {
  test(`${policy} handles two load balancers sharing a machine without double execution`, () => {
    const nodes = [
      { id: "nd_7", type: "iotNode" }, { id: "nd_8", type: "iotNode" },
      { id: "a", type: "LBNode", data: { schedulingMode: "immediate", policyAlias: "FCFS", deadlinePolicy: "drop" } },
      { id: "b", type: "LBNode", data: { schedulingMode: "immediate", policyAlias: "FCFS", deadlinePolicy: "continue" } },
      { id: "1", type: "machineNode" },
    ];
    const engine = createEngine(policy, {
      nodes,
      edges: [{ source: "nd_7", target: "a" }, { source: "nd_8", target: "b" }, { source: "a", target: "1" }, { source: "b", target: "1" }],
      iot: [{ id: 7, properties: {} }, { id: 8, properties: {} }],
      tasks: [7, 8].map((source_id, id) => ({ id, source_id, task_type: "Long", arrival_time: 0, deadline: 0.15 })),
    });
    const result = engine.advanceTo(2);
    assert.equal(result.missed.length, 2);
    const dropped = result.missed.find((task) => task.source_id === 7);
    const late = result.missed.find((task) => task.source_id === 8);
    assert.equal(dropped.load_balancer_id, "a");
    assert.equal(dropped.end_time, 0.15);
    assert.equal(late.load_balancer_id, "b");
    assert.ok(Math.abs(late.executed_time - 0.3) < 1e-8);
    assert.ok(Math.abs(result.machines[0].utilization_time * 3600 - (dropped.executed_time + late.executed_time)) < 1e-8);
    assert.ok(late.end_time >= 0.3 + dropped.executed_time);
  });
}
