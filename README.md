# E2C

Architecture diagrams: [docs/architecture.md](docs/architecture.md)

View our simulation at:

[E2C Simulation](https://hpcclab.github.io/e2c/#/e2c)

## Write a JavaScript load-balancer policy

An immediate-mode load balancer can load a `.js` file to choose a machine for each arriving task. E2C handles task arrival order and passes your function the machines that can accept the task.

### File format

Define a regular, synchronous `function chooseMachine(input)` at the top level of a plain JavaScript file. Put any helper functions in the same file.

- `input.tasks` lists tasks that have arrived and are waiting at this load balancer, in dispatch order. The returned machine gets `input.tasks[0]`. Existing policies can still use `input.task` for that same task.
- `input.machines` is a nonempty array of eligible candidates in E2C's machine order. If no machine can accept the current task, E2C waits and skips the call. Each candidate's `queue` holds its assigned tasks in queue order, including the running task.
- Return `machine.id` as a string to assign the task. Return `null` to leave the task waiting so E2C can retry it. An invalid result, such as an ID outside the candidate list, stops the run with an error.
- The inputs, including the task lists and queue entries, are read-only snapshots of this decision.

### Example policy

The starter in **Add policy** picks the eligible machine with the shortest queue. Its comments explain how to change the choice in your own editor. The comparison works like this:

```js
function chooseMachine(input) {
  const machines = input.machines;
  const tasks = input.tasks;
  if (tasks.length === 0 || machines.length === 0) {
    return null;
  }

  let machine = machines[0];
  for (const candidate of machines) {
    if (candidate.queue.length < machine.queue.length) {
      machine = candidate;
    }
  }
  return machine.id;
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
| `machine.queue` | Array of assigned task snapshots. Each entry includes its ID, type, source ID, size, deadline, start time, estimated execution time, and status (`RUNNING` or `QUEUED`). |
| `machine.queueLength` or `machine.queue_length` | Assigned tasks, including any task currently running |
| `machine.available_queue_slots` | Open slots, or `null` for an unlimited queue |
| `machine.expected_runtime`, `machine.predicted_wait` | Estimated processing and queue wait in seconds |
| `machine.predicted_finish`, `machine.deadline_margin` | Estimated finish time and seconds of deadline margin. A negative margin predicts a miss. Margin is `null` when the task has no deadline. |
| `machine.processing_energy`, `machine.battery_after` | Estimated processing energy and remaining battery in joules. Remaining battery is `null` on grid power. |

Open **Policy inputs** under the JavaScript policy file picker for the full reference.

### Load and run

1. In the local E2C simulator, open a load balancer and click **Edit**. Set its scheduling mode to **Immediate**.
2. Click **Add policy** and enter a policy name in the dialog.
3. Click **Copy template**, paste it into your own editor, and save your policy as a `.js` file. Choose that file in the dialog. E2C shows the filename and confirms valid syntax.
4. Click **Add and select**, then **Save**. Start the simulation and confirm that you want to run the selected JavaScript. Use a source file you trust.
5. Open **Reports → Task Results** to inspect each assignment.

To share the simulation, choose **File → Export → Download ZIP**. The ZIP contains `workspace.json` with the topology, workload and settings, plus a `policies/` folder with each JavaScript policy. **File → Import** opens the ZIP directly and restores the policy selected at each load balancer. Older JSON workspaces still import.

You can edit a policy in your own editor. Keep its path in the ZIP and import the updated ZIP, or use **Copy with another file** in the load balancer editor.

To reproduce the demo, import the [four-task workspace](examples/four-task-workspace.json) through **File → Import**. Load the example JavaScript file through **Add policy** and select it before starting the simulation. In the verified run, tasks 1–4 went to Standard CPU, Fast CPU, Standard CPU, and Fast CPU, with zero missed deadlines.

## Warnings
- simulation is built for desktop browsers currently. To view from mobile, please request desktop view within e2c home page, then zoom out to minimum zoom.
- When viewing the website, reloading the can only be completed on the home page (hpcclab.github.io/e2c/), and not on derivative pages (Simulation, Reports, etc.)
