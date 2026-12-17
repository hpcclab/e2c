import JSZip from "jszip";
import { isRecipePolicyId, validatePolicyRecipes } from "./policyRecipes.js";
import { SCHEDULING_MODES } from "./scheduling.js";

export function validateWorkspace(data) {
  for (const field of ["machines", "iot", "edges"]) {
    if (!Array.isArray(data?.[field])) {
      throw new Error("The workspace must contain a " + field + " list.");
    }
  }
  const nodes = data.nodes ?? [];
  if (!Array.isArray(nodes)) {
    throw new Error("The workspace must contain a list of nodes.");
  }
  for (const list of [nodes, data.edges, data.machines, data.iot]) {
    for (const item of list) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw new Error("Each node, connection and device must be an object.");
      }
    }
  }
  const recipes = validatePolicyRecipes(data.policyRecipes);
  const recipeIds = new Set();
  for (const recipe of recipes) {
    recipeIds.add(recipe.id);
  }
  function checkSelection(settings, name) {
    if (!isRecipePolicyId(settings?.policyAlias)) {
      return;
    }
    if (!recipeIds.has(settings.policyAlias)) {
      throw new Error(name + " references a missing custom policy.");
    }
    if (settings.schedulingMode === SCHEDULING_MODES.PERIODIC_BATCH) {
      throw new Error(name + " must use immediate scheduling with a custom policy.");
    }
  }
  checkSelection(data, "The workspace");
  for (const node of nodes) {
    if (node.type === "LBNode") {
      checkSelection(node.data, node.data?.name || "Load balancer");
    }
  }
  return { ...data, nodes, policyRecipes: recipes };
}

function choosePolicyPath(recipe, usedPaths) {
  const name = recipe.javascriptFileName || recipe.name;
  const leafName = name.split(/[/\\]/).pop();
  const extension = leafName.match(/\.js$/i)?.[0] || ".js";
  let stem = leafName.replace(/\.js$/i, "").replace(/[\p{Cc}<>:"|?*]/gu, "-");
  stem = stem.replace(/^[. ]+|[. ]+$/g, "") || "policy";
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(stem)) {
    stem = "policy-" + stem;
  }
  let path = "policies/" + stem + extension;
  let copy = 2;
  while (usedPaths.has(path.normalize().toLowerCase())) {
    path = "policies/" + stem + "-" + copy + extension;
    copy++;
  }
  usedPaths.add(path.normalize().toLowerCase());
  return path;
}

export async function createWorkspaceArchive(workspace) {
  const data = validateWorkspace(workspace);
  const archive = new JSZip();
  const usedPaths = new Set();
  const recipes = [];
  for (const recipe of data.policyRecipes) {
    if (recipe.machineRanking === "javascript") {
      const { javascriptSource, ...metadata } = recipe;
      metadata.javascriptFile = choosePolicyPath(recipe, usedPaths);
      archive.file(metadata.javascriptFile, javascriptSource);
      recipes.push(metadata);
    } else {
      recipes.push(recipe);
    }
  }
  const manifest = { ...data, policyRecipes: recipes };
  archive.file("workspace.json", JSON.stringify(manifest, null, 2));
  return archive.generateAsync({ type: "blob", compression: "DEFLATE" });
}

export async function readWorkspaceFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith(".json")) {
    return validateWorkspace(JSON.parse(await file.text()));
  }
  if (!name.endsWith(".zip")) {
    throw new Error("Choose a workspace ZIP or JSON file.");
  }
  const archive = await JSZip.loadAsync(await file.arrayBuffer());
  let manifest = archive.file("workspace.json");
  if (!manifest) {
    // Compressing an extracted folder can add its name above workspace.json.
    const nested = archive.file(/^[^/]+\/workspace\.json$/);
    if (nested.length !== 1) {
      throw new Error("The ZIP must contain one workspace.json file.");
    }
    manifest = nested[0];
  }
  const folder = manifest.name.slice(0, manifest.name.lastIndexOf("/") + 1);
  const data = JSON.parse(await manifest.async("string"));
  const recipes = data?.policyRecipes ?? [];
  if (!Array.isArray(recipes)) {
    throw new Error("Custom policies must be a list.");
  }
  for (const recipe of recipes) {
    if (recipe?.machineRanking === "javascript") {
      const path = recipe.javascriptFile;
      if (typeof path !== "string" || !/^policies\/[^/\\]+\.js$/i.test(path)) {
        throw new Error("Missing or invalid JavaScript file path for " + recipe.name + ".");
      }
      const source = archive.file(folder + path);
      if (!source) {
        throw new Error("The ZIP is missing " + path + ".");
      }
      recipe.javascriptSource = await source.async("string");
      delete recipe.javascriptFile;
    }
  }
  return validateWorkspace(data);
}
