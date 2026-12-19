# E2C Architecture

This document describes the browser application and simulation architecture implemented in this repository.

## System architecture

The application is a client-only React and Vite system. A React context owns the workspace state, while Web Workers keep simulation execution outside the UI thread. JavaScript custom policies are compiled and evaluated inside the selected simulation worker.

```mermaid
flowchart TD
    User[Desktop browser user]

    subgraph Browser[Browser application]
        App[React app and HashRouter]
        Sim[SimDashboard]
        Reports[Reports]
        Global[GlobalProvider and global state]
        XY[React Flow topology editor]
        Archive[ZIP and JSON workspace I/O]
        Worker[simulationWorker visible run]
        BatchWorkers[batchSimulationWorker background runs]

        App --> Sim
        App --> Reports
        App --> Archive
        Sim --> XY
        Sim --> Global
        Reports --> Global
        Global --> Worker
        Global --> BatchWorkers
    end

    subgraph Engine[Simulation engine]
        SimulationEngine[SimulationEngine]
        SchedulerRegistry[Scheduler registry]
        BaseScheduler[BaseScheduler]
        Builtins[Built-in schedulers]
        Recipes[RecipeScheduler]
        PolicyInputs[Rules or JavaScript policy]

        Worker --> SimulationEngine
        BatchWorkers --> SimulationEngine
        SimulationEngine --> SchedulerRegistry
        SchedulerRegistry --> BaseScheduler
        BaseScheduler --> Builtins
        BaseScheduler --> Recipes
        Recipes --> PolicyInputs
    end

    subgraph Data[Workspace data]
        Nodes[Topology nodes]
        Devices[Machines and sources]
        Edges[Network edges]
        Workload[Generated tasks]
        Results[Snapshots and reports]
    end

    XY --> Nodes
    XY --> Devices
    XY --> Edges
    Archive --> Data
    SimulationEngine --> Results
    Results --> Global
    Results --> Reports
    User --> App
```

## Core simulation class structure

`SimulationEngine` owns time, generated tasks, machines, sources, network topology, load-balancer contexts, and aggregate results. Each load balancer has an independent scheduler context. Scheduling implementations derive from `BaseScheduler`; custom recipes use the `RecipeScheduler` subclass.

```mermaid
classDiagram
    class SimulationEngine {
        +number currentTime
        +Machine[] machines
        +IoTSource[] iot
        +Task[] pendingGeneration
        +SchedulerContext[] schedulerContexts
        +step() Snapshot
        +advanceTo(targetTime) Snapshot
        +isComplete() boolean
        +getSnapshot() Snapshot
        +enqueue(machineId, task)
        +dequeue(machineId)
    }

    class BaseScheduler {
        +Task[] batchQueue
        +Task[] unmappedTask
        +Map machineStats
        +schedule()*
        +map(machine)
        +addTask(task)
        +expireWaitingTasks()
        +processMachines()
        +getEligibleMachines(task)
    }

    class FCFS
    class MECT
    class MEET
    class RAND
    class URI
    class LC
    class RecipeScheduler {
        +compileRules()
        +selectJavaScriptMachine()
        +selectRuleMachine()
        +selectPresetMachine()
    }
    class BatchHeuristicScheduler {
        +scheduleBatch()
    }
    class MM
    class MMU
    class MSD

    class Machine {
        +id
        +name
        +eet
        +queue
        +batteryRemainingJ
        +localSchedulingPolicy
    }

    class IoTSource {
        +id
        +properties
        +batteryRemainingJ
    }

    class Task {
        +id
        +source_id
        +task_type
        +arrival_time
        +deadline
        +assigned_machine
        +status
    }

    class SchedulerContext {
        +id
        +scheduler
        +policyAlias
        +schedulingMode
        +batchIntervalSeconds
    }

    BaseScheduler <|-- FCFS
    BaseScheduler <|-- MECT
    BaseScheduler <|-- MEET
    BaseScheduler <|-- RAND
    BaseScheduler <|-- URI
    BaseScheduler <|-- LC
    BaseScheduler <|-- RecipeScheduler
    BaseScheduler <|-- BatchHeuristicScheduler
    BatchHeuristicScheduler <|-- MM
    BatchHeuristicScheduler <|-- MMU
    BatchHeuristicScheduler <|-- MSD
    SimulationEngine "1" *-- "many" SchedulerContext
    SchedulerContext "1" *-- "1" BaseScheduler
    SimulationEngine "1" *-- "many" Machine
    SimulationEngine "1" *-- "many" IoTSource
    BaseScheduler "1" o-- "many" Task
```

## Simulation run lifecycle

A simulation batch runs the visible workload in `simulationWorker.js` and optional repeated runs in bounded background `batchSimulationWorker.js` instances. Every worker constructs the same `SimulationEngine`; deterministic seeds make repeated runs reproducible.

```mermaid
sequenceDiagram
    actor User
    participant Dashboard as SimDashboard
    participant Context as GlobalProvider
    participant Visible as Simulation Worker
    participant Batch as Batch Workers
    participant Engine as SimulationEngine
    participant Report as Reports

    User->>Dashboard: Configure topology and workload
    Dashboard->>Context: startSimulationBatch(payload)
    Context->>Visible: START with run 1 payload
    loop Every 50 ms
        Visible->>Engine: advanceTo(elapsed time)
        Engine->>Engine: release tasks
        Engine->>Engine: schedule tasks
        Engine->>Engine: process machine queues
        Engine-->>Visible: snapshot
        Visible-->>Context: SNAPSHOT
        Context-->>Dashboard: update live state
    end

    par Background repetitions
        Context->>Batch: RUN with seeded payload
        Batch->>Engine: construct engine
        loop Until complete
            Engine->>Engine: step()
        end
        Engine-->>Batch: final snapshot
        Batch-->>Context: COMPLETE
    end

    Visible-->>Context: COMPLETE
    Context-->>Report: final snapshot and batch summaries
```

## Engine step sequence

The engine advances in 0.01-second ticks. Each tick first releases generated tasks, then dispatches each load-balancer scheduler, processes machine execution queues, applies local scheduling policies, and records battery, cost, and utilization changes.

```mermaid
sequenceDiagram
    participant Worker
    participant Engine as SimulationEngine
    participant Context as Scheduler Context
    participant Scheduler as BaseScheduler
    participant Machine
    participant Local as Local Scheduling

    Worker->>Engine: step() or advanceTo(time)
    Engine->>Engine: increment 0.01 seconds
    Engine->>Engine: releaseGeneratedTasks()
    Engine->>Engine: failImpossibleFutureTasks()

    loop For each scheduler context
        Engine->>Context: setTime(context)
        Engine->>Scheduler: expireWaitingTasks()
        alt Periodic batch mode
            Engine->>Scheduler: dispatch batch at interval
        else Immediate mode
            Engine->>Scheduler: sort waiting tasks
            Engine->>Scheduler: schedule()
            Scheduler->>Machine: map(task)
        end
    end

    loop For each scheduler context
        Engine->>Scheduler: processMachines()
        Scheduler->>Machine: dequeue completed or expired tasks
    end

    loop For machines with local scheduling
        Engine->>Local: processLocalMachine()
    end

    Engine->>Engine: syncMachineStats()
    Engine-->>Worker: getSnapshot()
```

## Workspace import and export state

The workspace is a portable graph containing topology nodes, machines, sources, edges, scheduling settings, and custom-policy recipes. ZIP exports store the JSON manifest separately from JavaScript policy source files.

```mermaid
stateDiagram-v2
    [*] --> Editing: Open or create workspace
    Editing --> ValidatedJSON: Import JSON
    Editing --> ValidatedZIP: Import ZIP

    Editing --> Exporting: Download ZIP
    Exporting --> ExportedJSON: workspace.json
    Exporting --> ExportedPolicy: policies/*.js
    ExportedJSON --> Editing
    ExportedPolicy --> Editing

    ValidatedJSON --> Editing: Restore topology
    ValidatedZIP --> Editing: Restore topology and policy sources

    Editing --> ReadyToRun: Generate workload
    ReadyToRun --> Running: Start simulation
    Running --> ReportsReady: Simulation complete
    ReportsReady --> Editing: Edit or reset workspace
```

## Build and deployment

GitHub Actions runs tests and a Vite production build. Successful pushes to `main` publish `client/dist` to GitHub Pages at the repository's configured Pages URL.

```mermaid
flowchart LR
    Push[Push or pull request] --> CI[GitHub Actions]
    CI --> Checkout[checkout@v4]
    Checkout --> Install[npm ci]
    Install --> Test[npm test]
    Test --> Build[npm run build]
    Build --> Passing{main branch push?}
    Passing -->|No| End[Checks complete]
    Passing -->|Yes| Pages[Deploy client/dist]
    Pages --> Browser[GitHub Pages browser app]
```
