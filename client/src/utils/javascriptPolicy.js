export const DEFAULT_JAVASCRIPT_POLICY = `function chooseMachine({ machines }) {
  const idle = machines.find((machine) => machine.queueLength === 0);
  if (idle) return idle.id;
  return machines.reduce((shortest, machine) =>
    machine.queueLength < shortest.queueLength ? machine : shortest
  ).id;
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
