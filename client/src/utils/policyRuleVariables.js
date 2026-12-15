export const DEFAULT_POLICY_RULE_SOURCE =
  "if deadline_margin >= 0 then minimize processing_energy\nelse minimize predicted_finish";

const field = (name, type, label, description, nullable = false) =>
  ({ name, type, label, description, nullable });

const groups = {
  Task: [
    field("task_id", "string", "Task ID", "Identifier of the task."),
    field("task_type", "string", "Task type", "Type of work the task requires."),
    field("source_id", "string", "Source ID", "Identifier of the device that generated the task."),
    field("data_size", "number", "Data size", "Task data size in KB."),
    field("generation_time", "number", "Generation time", "Simulation time when the task was created, in seconds."),
    field("arrival_time", "number", "Arrival time", "Simulation time when the task became available, in seconds."),
    field("current_time", "number", "Current time", "Current simulation time in seconds."),
    field("deadline", "number", "Deadline", "Simulation time by which the task should finish, in seconds, or null if unset.", true),
    field("waiting_time", "number", "Time already waiting", "Seconds since the task arrived."),
    field("time_to_deadline", "number", "Time to deadline", "Seconds until the deadline, or null if unset. Can be negative.", true),
  ],
  Machine: [
    field("machine_id", "string", "Machine ID", "Identifier of the candidate machine."),
    field("machine_name", "string", "Machine name", "Displayed name of the candidate machine."),
    field("reachable", "boolean", "Reachable", "Whether a route exists. Rules only evaluate eligible machines."),
    field("busy", "boolean", "Busy", "Whether a task is currently running."),
    field("queue_length", "number", "Queue length", "Number of assigned tasks, including any running task."),
    field("queue_capacity", "number", "Queue capacity", "Configured limit for assigned tasks, or null if unlimited.", true),
    field("available_queue_slots", "number", "Available slots", "Free queue slots, or null if unlimited.", true),
    field("running_remaining", "number", "Running work remaining", "Estimated seconds remaining on the current task."),
    field("queued_work", "number", "Waiting work", "Estimated seconds of work on tasks waiting to run."),
    field("expected_runtime", "number", "Expected runtime", "Expected processing time for this task on this machine, in seconds."),
    field("runtime_std_dev", "number", "Runtime standard deviation", "Variation in the task runtime estimate, in seconds."),
    field("battery_powered", "boolean", "Battery powered", "True when the machine runs on a battery."),
    field("battery_remaining", "number", "Remaining battery", "Current battery charge in joules, or null on grid power.", true),
    field("energy_rate", "number", "Processing energy rate", "Processing energy per KB, in joules."),
    field("machine_price", "number", "Machine price", "Machine's configured processing price."),
  ],
  "Source upload": [
    field("upload_time", "number", "Upload time", "Seconds already spent on the source upload."),
    field("upload_bandwidth", "number", "Upload bandwidth", "Source upload data rate in Kbps, or null if unavailable.", true),
    field("upload_energy", "number", "Upload energy", "Joules already spent on the source upload."),
  ],
  "Assignment estimates": [
    field("predicted_wait", "number", "Predicted wait", "Estimated seconds of work already ahead of this task."),
    field("predicted_finish", "number", "Predicted finish", "Current time plus estimated queue wait and runtime, in seconds."),
    field("deadline_margin", "number", "Deadline margin", "Deadline minus predicted finish, in seconds, or null if unset. A negative value predicts a late finish.", true),
    field("processing_energy", "number", "Processing energy", "Estimated joules to process this task on this machine."),
    field("battery_after", "number", "Battery after assignment", "Estimated battery left after processing, in joules, or null on grid power.", true),
    field("processing_cost", "number", "Processing cost", "Estimated charge for processing the task at the machine's configured price."),
  ],
};

export const RULE_VARIABLES = Object.freeze(
  Object.entries(groups).flatMap(([group, fields]) =>
    fields.map((variable) => Object.freeze({ ...variable, group })),
  ),
);
