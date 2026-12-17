import { compilePolicyRules } from "./policyRules.js";
import { compileJavaScriptPolicy } from "./javascriptPolicy.js";

export const MACHINE_RANKINGS = Object.freeze([
  Object.freeze({ value: "least-queued", label: "Shortest queue" }),
  Object.freeze({ value: "fastest-execution", label: "Fastest execution" }),
  Object.freeze({ value: "lowest-energy", label: "Lowest processing energy" }),
  Object.freeze({ value: "rules", label: "Custom if rules" }),
  Object.freeze({ value: "javascript", label: "JavaScript function" }),
]);

export const isRecipePolicyId = (id) =>
  typeof id === "string" && id.startsWith("custom:");

function assertMachineRanking(value) {
  if (!MACHINE_RANKINGS.some((ranking) => ranking.value === value)) {
    throw new Error("Choose a supported machine preference for the custom policy.");
  }
}

export function normalizePolicyRecipe(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("A custom policy must be an object.");
  }
  if (input.schemaVersion !== undefined && input.schemaVersion !== 1) {
    throw new Error("This custom policy uses an unsupported schema version.");
  }
  if (
    typeof input.id !== "string" ||
    !/^custom:[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(input.id)
  ) {
    throw new Error("A custom policy needs a valid custom: identifier.");
  }
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || name.length > 80) {
    throw new Error("Enter a custom policy name between 1 and 80 characters.");
  }
  assertMachineRanking(input.machineRanking);
  const recipe = {
    schemaVersion: 1,
    id: input.id,
    name,
    machineRanking: input.machineRanking,
  };
  if (input.machineRanking === "rules") {
    compilePolicyRules(input.ruleSource);
    recipe.ruleSource = input.ruleSource.trim();
  }
  if (input.machineRanking === "javascript") {
    compileJavaScriptPolicy(input.javascriptSource);
    recipe.javascriptSource = input.javascriptSource;
    if (typeof input.javascriptFileName === "string" && input.javascriptFileName.trim()) {
      recipe.javascriptFileName = input.javascriptFileName;
    }
  }
  return recipe;
}

export function validatePolicyRecipes(input = []) {
  if (!Array.isArray(input)) {
    throw new Error("Custom policies must be a list.");
  }
  const seen = new Set();
  return input.map((recipe) => {
    const normalized = normalizePolicyRecipe(recipe);
    if (seen.has(normalized.id)) {
      throw new Error(`Duplicate custom policy identifier: ${normalized.id}`);
    }
    seen.add(normalized.id);
    return normalized;
  });
}

export function getSelectedJavaScriptPolicies(policyAlias, nodes, policyRecipes) {
  const selected = new Set([policyAlias]);
  for (const node of nodes) {
    if (node.type === "LBNode") selected.add(node.data?.policyAlias);
  }
  return policyRecipes.filter((recipe) =>
    recipe.machineRanking === "javascript" && selected.has(recipe.id),
  );
}

const RANKING_METRICS = Object.freeze({
  "least-queued": "queueLength",
  "fastest-execution": "expectedExecutionTime",
  "lowest-energy": "processingEnergyJ",
});

// Rank read-only metric snapshots. Ties preserve the machine list's order;
// incomplete preview metrics sort last instead of becoming an accidental zero.
export function rankRecipeMachines(machines, machineRanking) {
  if (!Object.hasOwn(RANKING_METRICS, machineRanking)) {
    throw new Error("Choose a supported machine preference for the custom policy.");
  }
  if (!Array.isArray(machines)) {
    throw new Error("Machine snapshots must be a list.");
  }
  const metric = RANKING_METRICS[machineRanking];
  return machines
    .map((machine, index) => ({
      machine,
      index,
      value:
        typeof machine?.[metric] === "number" &&
        Number.isFinite(machine[metric]) &&
        machine[metric] >= 0
          ? machine[metric]
          : Infinity,
    }))
    .sort((first, second) =>
      first.value < second.value
        ? -1
        : first.value > second.value
          ? 1
          : first.index - second.index,
    )
    .map(({ machine }) => machine);
}
