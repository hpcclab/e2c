import assert from "node:assert/strict";
import test from "node:test";
import JSZip from "jszip";
import { createWorkspaceArchive, readWorkspaceFile } from "../utils/workspaceArchive.js";

const policy = {
  schemaVersion: 1,
  id: "custom:first",
  name: "First available",
  machineRanking: "javascript",
  javascriptFileName: "choose.js",
  javascriptSource: "// Keep this comment and newline.\nfunction chooseMachine(input) {\n  return input.machines[0].id;\n}\n",
};
const workspace = {
  nodes: [{ id: "balancer", type: "LBNode", data: { policyAlias: policy.id } }],
  edges: [{ source: "balancer", target: "1" }],
  machines: [{ id: 1, processingEnergyPerKbJ: 0.002, localSchedulingPolicy: "SJF" }],
  iot: [{ id: 7 }],
  scenarioRows: [{ srcID: 7, numTasks: 3 }],
  simulationSeeds: ["professor-demo"],
  policyRecipes: [policy],
};

async function readZip(archive) {
  const bytes = await archive.generateAsync({ type: "uint8array" });
  return readWorkspaceFile(new File([bytes], "demo.zip"));
}

test("the workspace ZIP preserves each policy file, including unselected policies with the same filename", async () => {
  const secondPolicy = {
    ...policy, id: "custom:second", name: "Second", javascriptSource: "function chooseMachine() { return null; }\n",
  };
  const rules = {
    schemaVersion: 1, id: "custom:rules", name: "Rules", machineRanking: "rules",
    ruleSource: "if deadline_margin >= 0 then minimize processing_energy else minimize predicted_finish",
  };
  const original = { ...workspace, policyRecipes: [policy, secondPolicy, rules] };
  const blob = await createWorkspaceArchive(original);
  const archive = await JSZip.loadAsync(await blob.arrayBuffer());
  const manifest = JSON.parse(await archive.file("workspace.json").async("string"));
  const [first, second] = manifest.policyRecipes;
  assert.equal(first.javascriptFile, "policies/choose.js");
  assert.equal(second.javascriptFile, "policies/choose-2.js");
  assert.equal(first.javascriptSource, undefined);
  assert.equal(await archive.file(first.javascriptFile).async("string"), policy.javascriptSource);
  assert.equal(await archive.file(second.javascriptFile).async("string"), secondPolicy.javascriptSource);
  assert.deepEqual(await readWorkspaceFile(new File([blob], "demo.ZIP")), original);
});

test("import reads the edited JavaScript file from a re-compressed folder", async () => {
  const blob = await createWorkspaceArchive(workspace);
  const archive = await JSZip.loadAsync(await blob.arrayBuffer());
  const wrapped = new JSZip();
  wrapped.file("demo/workspace.json", await archive.file("workspace.json").async("string"));
  const edited = "function chooseMachine(input) {\n  return input.machines[1].id;\n}\n";
  wrapped.file("demo/policies/choose.js", edited);
  const imported = await readZip(wrapped);
  assert.equal(imported.policyRecipes[0].javascriptSource, edited);
  assert.equal(imported.nodes[0].data.policyAlias, policy.id);
});

test("an older JSON workspace with embedded JavaScript can be imported and exported as a ZIP", async () => {
  const legacy = { ...policy };
  delete legacy.javascriptFileName;
  const original = { ...workspace, policyRecipes: [legacy] };
  const data = await readWorkspaceFile(new File([JSON.stringify(original)], "legacy.json"));
  const blob = await createWorkspaceArchive(data);
  const archive = await JSZip.loadAsync(await blob.arrayBuffer());
  assert.equal(await archive.file("policies/First available.js").async("string"), legacy.javascriptSource);
  assert.deepEqual(await readZip(archive), original);
});

test("a workspace with only built-in policies also round-trips", async () => {
  const original = { ...workspace, nodes: [], policyAlias: "FCFS", policyRecipes: [] };
  const blob = await createWorkspaceArchive(original);
  const archive = await JSZip.loadAsync(await blob.arrayBuffer());
  assert.deepEqual(Object.keys(archive.files), ["workspace.json"]);
  assert.deepEqual(await readZip(archive), original);
});

test("an incomplete ZIP explains the missing file or invalid policy before import", async () => {
  const blob = await createWorkspaceArchive(workspace);
  const archive = await JSZip.loadAsync(await blob.arrayBuffer());
  archive.remove("policies/choose.js");
  await assert.rejects(readZip(archive), /missing policies\/choose\.js/);
  archive.file("policies/choose.js", "function other() {}");
  await assert.rejects(readZip(archive), /chooseMachine/);
  archive.remove("workspace.json");
  await assert.rejects(readZip(archive), /workspace\.json/);
});
