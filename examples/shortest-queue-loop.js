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
