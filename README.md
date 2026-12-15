# E2C

View our simulation at:

[E2C Simulation](https://hpcclab.github.io/e2c/#/e2c)

## Write a JavaScript load-balancer policy

An immediate-mode load balancer can load a `.js` file to choose a machine for each arriving task. E2C handles task arrival order and passes your function the machines that can accept the task.

### File format

Define a regular, synchronous `function chooseMachine({ task, machines })` at the top level of a plain JavaScript file. Put any helper functions in the same file.

- `task` describes the current task. `machines` is a nonempty array of eligible candidates in E2C's machine order. If there are no eligible machines, E2C waits and skips the call.
- Return `machine.id` as a string to assign the task. Return `null` to leave the task waiting so E2C can retry it. An invalid result, such as an ID outside the candidate list, stops the run with an error.
- The inputs are read-only snapshots. Use `[...machines].sort(...)` if your policy needs a sorted array.

### Example policy

Save this as [shortest-queue-loop.js](examples/shortest-queue-loop.js). It picks the first eligible machine with an empty queue. If every queue has work, it picks the shortest queue. Equal lengths keep the first machine in E2C's order.

```js
function chooseMachine(input) {
  const machines = input.machines;
  let bestMachine = machines[0];

  for (const machine of machines) {
    if (machine.queueLength === 0) {
      return machine.id;
    }

    if (machine.queueLength < bestMachine.queueLength) {
      bestMachine = machine;
    }
  }

  return bestMachine.id;
}
```

For example, if Standard CPU has one assigned task and Fast CPU has none, the function returns Fast CPU's ID. If both queues have one task and Standard CPU is first in the candidate list, the function returns Standard CPU's ID.

### Common fields

| Field | Meaning |
| --- | --- |
| `task.id`, `task.task_type`, `task.source_id` | Task ID, type, and source ID, all strings |
| `task.data_size` | Input size in KB |
| `task.arrival_time`, `task.waiting_time` | Simulation arrival time and elapsed wait in seconds |
| `task.deadline`, `task.time_to_deadline` | Deadline time and seconds remaining, or `null` when unset |
| `machine.id`, `machine.name` | Candidate ID and display name, both strings |
| `machine.queueLength` or `machine.queue_length` | Assigned tasks, including any task currently running |
| `machine.available_queue_slots` | Open slots, or `null` for an unlimited queue |
| `machine.expected_runtime`, `machine.predicted_wait` | Estimated processing and queue wait in seconds |
| `machine.predicted_finish`, `machine.deadline_margin` | Estimated finish time and seconds of deadline margin. A negative margin predicts a miss. Margin is `null` when the task has no deadline. |
| `machine.processing_energy`, `machine.battery_after` | Estimated processing energy and remaining battery in joules. Remaining battery is `null` on grid power. |

Open **Policy inputs** under the JavaScript policy file picker for the full reference.

### Load and run

1. In the local E2C simulator, open a load balancer and click **Edit**. Set its scheduling mode to **Immediate**.
2. Click **Add policy**, choose **JavaScript function**, and select your `.js` file. E2C checks the syntax and shows the source.
3. Click **Add and select**, then **Save**. Start the simulation and confirm that you want to run the selected JavaScript. Use a source file you trust.
4. Open **Reports → Task Results** to inspect each assignment.

E2C saves a copy of the loaded source with the workspace. After editing the file on disk, use **View JavaScript code → Copy with another file** in the load balancer editor to load the revised version.

To reproduce the demo, import the [four-task workspace](examples/four-task-workspace.json) through **File → Import**. Load the example JavaScript file through **Add policy** and select it before starting the simulation. In the verified run, tasks 1–4 went to Standard CPU, Fast CPU, Standard CPU, and Fast CPU, with zero missed deadlines.

## Warnings
- simulation is built for desktop browsers currently. To view from mobile, please request desktop view within e2c home page, then zoom out to minimum zoom.
- When viewing the website, reloading the can only be completed on the home page (hpcclab.github.io/e2c/), and not on derivative pages (Simulation, Reports, etc.)
