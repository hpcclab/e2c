export const LOCAL_POLICY_OPTIONS = [
  { value: "FCFS", label: "First Come, First Served (FCFS)", description: "Runs tasks in queue order. Each task keeps the processor until it finishes or is dropped at its deadline." },
  { value: "SJF", label: "Shortest Job First (SJF)", description: "When the processor is free, runs the waiting task with the shortest estimated execution time. A running task is not interrupted. Long tasks can wait when short tasks keep arriving." },
  { value: "RR", label: "Round Robin (RR)", description: "Each task runs for up to one time slice, then moves to the back of the queue if unfinished. Paused tasks keep their progress." },
];

export const normalizeLocalPolicy = (value) => LOCAL_POLICY_OPTIONS.some((option) => option.value === value) ? value : "FCFS";
export function normalizeLocalInterval(value, fallback = 0.1) {
  if (value === "" || value == null || !Number.isFinite(Number(value))) return fallback;
  return Math.round(Math.min(60, Math.max(0.01, Number(value))) * 100) / 100;
}

// Called once per machine per simulation tick, even when several load balancers
// share that machine. The owning scheduler records each task's final outcome.
export function processLocalMachine(machine, now, getOwner) {
  const policy = normalizeLocalPolicy(machine.localSchedulingPolicy);
  const state = machine.localExecution ??= { lastTime: now, active: false, sliceUsed: 0 };
  const finish = (task, end, completed) => {
    const owner = getOwner(task);
    task.end_time = Number(end.toFixed(6));
    task.status = completed && end <= Number(task.deadline) + 1e-9 ? "COMPLETED" : (task.start_time == null ? "DNR" : "MISSED");
    owner.stats[task.status === "COMPLETED" ? "completed" : "missed"].push(task);
    if (task.start_time != null) owner.recordMachineRuntime(machine.id, task.executed_time || 0);
    machine.queue.splice(machine.queue.indexOf(task), 1);
  };

  // Account only for the task selected during the preceding tick's interval.
  const active = state.active ? machine.queue[0] : null;
  if (active) {
    const owner = getOwner(active);
    const stop = owner.deadlinePolicy === "drop" ? Math.min(now, Number(active.deadline)) : now;
    const remaining = Math.max(0, active.execution_time - (active.executed_time || 0));
    const elapsed = Math.min(remaining, Math.max(0, stop - state.lastTime));
    active.executed_time = (active.executed_time || 0) + elapsed;
    state.sliceUsed += elapsed;
    if (remaining <= elapsed + 1e-9) {
      finish(active, state.lastTime + elapsed, true);
      state.active = false;
    } else if (owner.deadlinePolicy === "drop" && now >= Number(active.deadline)) {
      finish(active, Number(active.deadline), false);
      state.active = false;
    }
  }
  state.lastTime = now;

  for (const task of [...machine.queue]) {
    if (getOwner(task).deadlinePolicy === "drop" && now >= Number(task.deadline)) {
      finish(task, Number(task.deadline), false);
    }
  }
  if (!machine.queue.length) {
    state.active = false;
    return;
  }
  const slice = normalizeLocalInterval(machine.localTimeSliceSeconds);
  if (state.active && policy === "RR" && state.sliceUsed + 1e-9 >= slice) {
    const previous = machine.queue.shift();
    previous.status = "QUEUED";
    machine.queue.push(previous);
    state.active = false;
  }
  if (!state.active) {
    if (policy === "SJF") {
      let best = 0;
      for (let index = 1; index < machine.queue.length; index += 1) {
        if (machine.queue[index].estimated_execution_time < machine.queue[best].estimated_execution_time) best = index;
      }
      machine.queue.unshift(...machine.queue.splice(best, 1));
    }
    state.active = true;
    state.sliceUsed = 0;
  }
  const task = machine.queue[0];
  task.start_time ??= Number(now.toFixed(3));
  task.status = "RUNNING";
}
