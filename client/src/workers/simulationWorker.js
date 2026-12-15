import { SimulationEngine } from "../utils/simulationEngine.js";

const UPDATE_INTERVAL_MS = 50;

let engine = null;
let timer = null;
let paused = false;
let runStartedAt = 0;
let simulationStartedAt = 0;

function stopTimer() {
  if (timer !== null) clearInterval(timer);
  timer = null;
}

function reportFailure(error) {
  stopTimer();
  engine = null;
  paused = false;
  self.postMessage({
    type: "ERROR",
    message: error instanceof Error ? error.message : "The visible simulation failed.",
  });
}

function postSnapshot(type = "SNAPSHOT") {
  if (!engine) return;
  self.postMessage({ type, snapshot: engine.getSnapshot() });
}

function advanceFromElapsedTime() {
  if (!engine || paused) return;
  const elapsedSeconds = (performance.now() - runStartedAt) / 1000;
  engine.advanceTo(simulationStartedAt + elapsedSeconds);
  if (engine.isComplete()) {
    stopTimer();
    postSnapshot("COMPLETE");
  } else {
    postSnapshot();
  }
}

function startTimer() {
  stopTimer();
  runStartedAt = performance.now();
  simulationStartedAt = engine?.currentTime ?? 0;
  timer = setInterval(() => {
    try {
      advanceFromElapsedTime();
    } catch (error) {
      reportFailure(error);
    }
  }, UPDATE_INTERVAL_MS);
}

function handleMessage({ data }) {
  switch (data?.type) {
    case "START":
      stopTimer();
      engine = new SimulationEngine(data.payload);
      paused = false;
      postSnapshot();
      if (engine.isComplete()) postSnapshot("COMPLETE");
      else startTimer();
      break;
    case "PAUSE":
      if (!engine) break;
      advanceFromElapsedTime();
      if (engine.isComplete()) break;
      paused = true;
      stopTimer();
      postSnapshot("PAUSED");
      break;
    case "RESUME":
      if (!engine || engine.isComplete()) break;
      paused = false;
      startTimer();
      postSnapshot("RESUMED");
      break;
    case "STOP":
      stopTimer();
      engine = null;
      paused = false;
      self.postMessage({ type: "STOPPED" });
      break;
    default:
      break;
  }
}

self.onmessage = (event) => {
  try {
    handleMessage(event);
  } catch (error) {
    reportFailure(error);
  }
};
