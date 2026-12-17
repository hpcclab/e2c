export const DEFAULT_JAVASCRIPT_POLICY = `function chooseMachine(input) {
  // E2C calls this function to place one task. Keep the function name.
  // The inputs are read-only snapshots. E2C updates its queues for you.
  // These machines can accept the current task, in E2C's candidate order.
  const machines = input.machines;

  // These tasks have arrived and are waiting at this load balancer.
  // tasks[0] is the task you are placing. input.task is the same task.
  const tasks = input.tasks;

  // In your own tests, an empty list means there is nothing to assign.
  // In a simulation, returning null asks E2C to retry the current task.
  if (tasks.length === 0 || machines.length === 0) {
    return null;
  }

  // Start with the first machine. This example picks the shortest queue.
  let machine = machines[0];
  for (const candidate of machines) {
    // candidate.queue holds the tasks already assigned to this machine.
    // To inspect their IDs and statuses in the console, uncomment this loop:
    // for (const assignedTask of candidate.queue) {
    //   console.log(candidate.name, assignedTask.id, assignedTask.status);
    // }
    // Both RUNNING and QUEUED tasks count toward this machine's queue length.
    if (candidate.queue.length < machine.queue.length) {
      machine = candidate; // A tie keeps the earlier machine.
    }
  }

  // To try your own idea, change the comparison above. For example, compare
  // candidate.predicted_finish with machine.predicted_finish for finish time.
  // You can also read tasks[0].data_size (KB) or tasks[0].deadline (seconds).

  // Return the chosen machine's string ID. E2C assigns tasks[0] to it.
  return machine.id;
}`;

// Compile here without running the source. The factory is invoked only for an
// explicitly started simulation, in its worker.
export function compileJavaScriptPolicy(source) {
  if (typeof source !== "string" || !source.trim()) {
    throw new Error("Enter a JavaScript policy.");
  }
  if (!/\bfunction\s+chooseMachine\s*\(/.test(source)) {
    throw new Error("Define a function named chooseMachine.");
  }

  return new Function(`"use strict";\n${source}\nreturn chooseMachine;`);
}
