import NumberInput from "./NumberInput";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { nanoid } from "nanoid";
import BatchSchedulingHelp from "./BatchSchedulingHelp";
import DeadlinePolicyHelp from "./DeadlinePolicyHelp";
import SchedulingPolicyHelp from "./SchedulingPolicyHelp";
import {
  MACHINE_RANKINGS,
  normalizePolicyRecipe,
} from "../utils/policyRecipes.js";
import { compileJavaScriptPolicy } from "../utils/javascriptPolicy.js";
import { compilePolicyRules } from "../utils/policyRules.js";
import {
  DEFAULT_POLICY_RULE_SOURCE,
  RULE_VARIABLES,
} from "../utils/policyRuleVariables.js";
import {
  MAX_BATCH_INTERVAL_SECONDS,
  MIN_BATCH_INTERVAL_SECONDS,
  SCHEDULING_MODES,
  getSchedulingPolicyOptions,
  normalizeBatchIntervalSeconds,
  normalizeMachineQueueLimit,
  normalizeMachineQueueLimits,
  normalizeSchedulingPolicyAlias,
} from "../utils/scheduling";

const EMPTY_POLICY_RECIPES = Object.freeze([]);

const recipeDescription = (recipe) => {
  if (recipe.machineRanking === "javascript") {
    return "Choose an eligible machine for each arriving task with JavaScript.";
  }
  if (recipe.machineRanking === "rules") {
    return "Assign tasks in arrival order and rank eligible machines using your rules.";
  }
  const preference = {
    "least-queued": "the fewest queued tasks",
    "fastest-execution": "the shortest expected execution time",
    "lowest-energy": "the lowest estimated processing energy",
  }[recipe.machineRanking];
  return `Assign tasks in arrival order. Choose the eligible machine with ${preference}. Break ties using machine order.`;
};

const policyLabel = (policy, recipes) =>
  recipes.some((recipe) => recipe.id === policy.alias)
    ? `${policy.name} (Custom)`
    : `${policy.name} (${policy.alias})`;

const makeDraft = ({
  policyAlias,
  deadlinePolicy,
  schedulingMode,
  batchIntervalSeconds,
  connectedMachines,
  machineQueueLimits,
  machineQueueLimit,
  policyRecipes,
}) => {
  const legacyLimit = normalizeMachineQueueLimit(machineQueueLimit);
  const queueLimits = Object.fromEntries(
    Object.entries(machineQueueLimits ?? {}).map(([machineId, value]) => [
      String(machineId),
      value ?? "",
    ]),
  );
  connectedMachines.forEach((machine) => {
    const machineId = String(machine.id);
    if (!Object.prototype.hasOwnProperty.call(queueLimits, machineId)) {
      queueLimits[machineId] = legacyLimit ?? "";
    }
  });

  return {
    policyAlias,
    deadlinePolicy,
    schedulingMode,
    batchIntervalSeconds,
    machineQueueLimits: queueLimits,
    policyRecipes: [...policyRecipes],
  };
};

const machineName = (machine) =>
  machine?.name || machine?.data?.machine?.name || `Machine ${machine?.id}`;

const ReadOnlyValue = ({ children }) => (
  <div className="w-full rounded border bg-gray-100 px-3 py-2 text-sm text-gray-800">
    {children}
  </div>
);

const RecipeDetails = ({ recipe, onCopy }) => {
  const javascript = recipe.machineRanking === "javascript";
  const source = javascript ? recipe.javascriptSource : recipe.ruleSource;
  return (
    <>
      <p className="text-xs leading-5 text-gray-600">{recipeDescription(recipe)}</p>
      {source && (
        <details className="rounded border border-gray-200 bg-gray-50 px-3 py-2">
          <summary className="cursor-pointer text-xs font-semibold text-gray-700">
            {javascript ? "View JavaScript code" : "View policy rules"}
          </summary>
          <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words text-xs leading-5 text-gray-800">
            {source}
          </pre>
          {onCopy && (
            <button
              type="button"
              onClick={onCopy}
              className="mt-2 text-xs font-semibold text-blue-700 hover:underline"
            >
              {javascript ? "Copy with another file" : "Copy and edit rules"}
            </button>
          )}
        </details>
      )}
    </>
  );
};

const ruleVariableGroups = Array.from(new Set(RULE_VARIABLES.map(({ group }) => group)));

const RuleVariableReference = ({ javascript }) => (
  <details className="rounded border border-blue-200 bg-white px-3 py-2">
    <summary className="cursor-pointer text-xs font-semibold text-gray-700">
      {javascript ? "Policy inputs" : "Available variables"}
    </summary>
    <div className="mt-2 max-h-64 space-y-3 overflow-auto">
      {javascript && (
        <p className="text-xs leading-5 text-gray-600">
          Each candidate has string fields <code>id</code> and <code>name</code>,
          a numeric <code>queueLength</code>, and the fields listed below.
          The task also has a string <code>id</code>.
        </p>
      )}
      {ruleVariableGroups.map((group) => (
        <section key={group}>
          <h5 className="text-xs font-semibold text-gray-700">{group}</h5>
          <dl className="mt-1 space-y-2">
            {RULE_VARIABLES.filter((variable) => variable.group === group).map(
              ({ name, label, description, type }) => (
                <div key={name} className="text-xs leading-5">
                  <dt className="break-words font-medium text-gray-800">
                    <code>
                      {javascript && (group === "Task" || group === "Source upload"
                        ? "task."
                        : "machines[0].")}
                      {name}
                    </code>
                    <span className="ml-1 font-normal text-gray-500">({type})</span>
                  </dt>
                  <dd className="text-gray-600">{description || label}</dd>
                </div>
              ),
            )}
          </dl>
        </section>
      ))}
    </div>
  </details>
);

const JavaScriptPolicyFile = ({ file, error, loading, onFile }) => (
  <div className="space-y-2">
    <label htmlFor="new-policy-javascript" className="block text-sm font-medium text-gray-700">
      JavaScript policy file
    </label>
    <p id="new-policy-javascript-help" className="text-xs leading-5 text-gray-600">
      Choose a <code>.js</code> file with a synchronous <code>chooseMachine(&#123; task, machines &#125;)</code> function.
      Return an eligible machine’s string <code>id</code> or <code>null</code> to wait.
      The code runs locally when you start the simulation.
    </p>
    <input
      id="new-policy-javascript"
      type="file"
      accept=".js"
      aria-describedby={error ? "new-policy-javascript-help javascript-file-error" : "new-policy-javascript-help"}
      aria-invalid={Boolean(error) || undefined}
      onChange={({ currentTarget }) => {
        const selected = currentTarget.files?.[0];
        currentTarget.value = "";
        if (selected) onFile(selected);
      }}
      className="block w-full rounded border border-blue-200 bg-white p-2 text-xs file:mr-2 file:rounded file:border-0 file:bg-blue-50 file:px-2 file:py-1 file:font-semibold file:text-blue-700"
    />
    {error && <p id="javascript-file-error" role="alert" className="text-xs text-red-700">{error}</p>}
    {loading && <p role="status" className="text-xs text-gray-600">Reading file…</p>}
    {file && (
      <div className="rounded border border-blue-200 bg-white px-3 py-2">
        <p role="status" className="break-all text-xs font-semibold text-gray-700">{file.name} · Syntax valid</p>
        <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-xs leading-5 text-gray-800">
          {file.source}
        </pre>
      </div>
    )}
    <RuleVariableReference javascript />
  </div>
);

const PolicyRulesEditor = ({ value, onChange, check, onCheck }) => (
    <div className="space-y-2">
      <label htmlFor="new-policy-rules" className="block text-sm font-medium text-gray-700">
        Policy rules
      </label>
      <p id="policy-rules-help" className="text-xs leading-5 text-gray-600">
        Each eligible machine uses the first branch that matches it. Machines in earlier
        branches rank first. Within a branch, use <code>minimize</code> or <code>maximize</code> to rank by a number.
      </p>
      <textarea
        id="new-policy-rules"
        aria-describedby={check ? "policy-rules-help policy-rule-check" : "policy-rules-help"}
        aria-invalid={check?.error || undefined}
        autoCapitalize="off"
        spellCheck={false}
        rows={5}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded border bg-white px-3 py-2 font-mono text-xs leading-5 text-gray-800"
      />
      <p className="text-xs leading-5 text-gray-600">
        Join comparisons with <code>and</code> or <code>or</code>.
        Put text values in quotes, like <code>"Fast CPU"</code>.
      </p>
      <RuleVariableReference />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onCheck}
          className="rounded border border-blue-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100"
        >
          Check rules
        </button>
        {check && (
          <span
            id="policy-rule-check"
            role={check.error ? "alert" : "status"}
            className={`text-xs font-medium ${check.error ? "text-red-700" : "text-green-800"}`}
          >
            {check.message}
          </span>
        )}
      </div>
    </div>
);

const schedulingModeDescription = (mode) =>
  mode === SCHEDULING_MODES.PERIODIC_BATCH
    ? "Tasks accumulate at the load balancer and are sent to machines together at each batch period."
    : "Each task is sent to a machine as soon as it arrives at the load balancer.";

const EditLoadBalancerProperties = ({
  policyAlias,
  deadlinePolicy,
  schedulingMode,
  batchIntervalSeconds,
  connectedMachines = [],
  machineQueueLimits = {},
  machineQueueLimit,
  policyRecipes = EMPTY_POLICY_RECIPES,
  onSave,
}) => {
  const settings = useMemo(
    () => ({
      policyAlias,
      deadlinePolicy,
      schedulingMode,
      batchIntervalSeconds,
      connectedMachines,
      machineQueueLimits,
      machineQueueLimit,
      policyRecipes,
    }),
    [
      batchIntervalSeconds,
      connectedMachines,
      deadlinePolicy,
      machineQueueLimits,
      machineQueueLimit,
      policyAlias,
      policyRecipes,
      schedulingMode,
    ],
  );
  const [editMode, setEditMode] = useState(false);
  const [draft, setDraft] = useState(() => makeDraft(settings));
  const [addingPolicy, setAddingPolicy] = useState(false);
  const [newPolicyName, setNewPolicyName] = useState("");
  const [newMachineRanking, setNewMachineRanking] = useState("javascript");
  const [newRuleSource, setNewRuleSource] = useState(DEFAULT_POLICY_RULE_SOURCE);
  const [javaScriptFile, setJavaScriptFile] = useState(null);
  const [fileError, setFileError] = useState("");
  const [readingFile, setReadingFile] = useState(false);
  const fileRead = useRef(0);
  const [sourceCheck, setSourceCheck] = useState(null);
  const [policyError, setPolicyError] = useState("");
  const newPolicyUsesJavaScript = newMachineRanking === "javascript";

  useEffect(() => {
    if (!editMode) setDraft(makeDraft(settings));
  }, [editMode, settings]);

  const selectedPolicyOptions = useMemo(
    () => getSchedulingPolicyOptions(schedulingMode, policyRecipes),
    [schedulingMode, policyRecipes],
  );
  const selectedPolicy =
    selectedPolicyOptions.find((option) => option.alias === policyAlias);
  const selectedRecipe = policyRecipes.find((recipe) => recipe.id === policyAlias);
  const draftPolicyOptions = useMemo(
    () => getSchedulingPolicyOptions(draft.schedulingMode, draft.policyRecipes),
    [draft.schedulingMode, draft.policyRecipes],
  );
  const draftPolicyExists = draftPolicyOptions.some((option) => option.alias === draft.policyAlias);
  const draftRecipe = draft.policyRecipes.find((recipe) => recipe.id === draft.policyAlias);

  const closePolicyBuilder = () => {
    setAddingPolicy(false);
    setNewPolicyName("");
    setNewMachineRanking("javascript");
    setNewRuleSource(DEFAULT_POLICY_RULE_SOURCE);
    fileRead.current += 1;
    setJavaScriptFile(null);
    setFileError("");
    setReadingFile(false);
    setSourceCheck(null);
    setPolicyError("");
  };

  const copyPolicy = (recipe) => {
    setNewPolicyName(`${recipe.name.slice(0, 75)} copy`);
    setNewMachineRanking(recipe.machineRanking);
    if (recipe.machineRanking === "rules") setNewRuleSource(recipe.ruleSource);
    setSourceCheck(null);
    setPolicyError("");
    setAddingPolicy(true);
  };

  const checkPolicySource = () => {
    try {
      compilePolicyRules(newRuleSource);
      setSourceCheck({ message: "Rules are valid.", error: false });
    } catch (error) {
      setSourceCheck({ message: error.message, error: true });
    }
  };

  const loadJavaScriptFile = async (file) => {
    const read = ++fileRead.current;
    setJavaScriptFile(null);
    setFileError("");
    setPolicyError("");
    setReadingFile(true);
    try {
      if (!/\.js$/i.test(file.name)) throw new Error("Choose a .js policy file.");
      const source = await file.text();
      if (read !== fileRead.current) return;
      compileJavaScriptPolicy(source);
      setJavaScriptFile({ name: file.name, source });
      setNewPolicyName((name) => name.trim() || file.name.slice(0, -3).slice(0, 80));
    } catch (error) {
      if (read === fileRead.current) setFileError(error.message);
    } finally {
      if (read === fileRead.current) setReadingFile(false);
    }
  };

  const handleAddPolicy = () => {
    if (newPolicyUsesJavaScript && !javaScriptFile) return;
    try {
      const recipe = normalizePolicyRecipe({
        schemaVersion: 1,
        id: `custom:policy-${nanoid()}`,
        name: newPolicyName,
        machineRanking: newMachineRanking,
        ...(newMachineRanking === "rules" ? { ruleSource: newRuleSource } : {}),
        ...(newPolicyUsesJavaScript ? { javascriptSource: javaScriptFile.source } : {}),
      });
      if (draftPolicyOptions.some((option) => option.name.toLowerCase() === recipe.name.toLowerCase())) {
        throw new Error("A policy with this name already exists. Choose another name.");
      }
      setDraft((current) => ({
        ...current,
        policyAlias: recipe.id,
        policyRecipes: [...current.policyRecipes, recipe],
      }));
      closePolicyBuilder();
    } catch (error) {
      setPolicyError(error.message);
    }
  };

  const handleSave = () => {
    if (!draftPolicyExists || addingPolicy) return;
    const normalized = {
      ...draft,
      policyAlias: normalizeSchedulingPolicyAlias(
        draft.policyAlias,
        draft.schedulingMode,
        draft.policyRecipes,
      ),
      batchIntervalSeconds: normalizeBatchIntervalSeconds(
        draft.batchIntervalSeconds,
      ),
      machineQueueLimits: normalizeMachineQueueLimits(
        draft.machineQueueLimits,
      ),
      machineQueueLimit: null,
    };
    onSave(normalized);
    setDraft(normalized);
    setEditMode(false);
    closePolicyBuilder();
  };

  const handleCancel = () => {
    setDraft(makeDraft(settings));
    setEditMode(false);
    closePolicyBuilder();
  };

  if (editMode) {
    return (
      <div className="space-y-6">
        <h3 className="text-lg font-semibold text-gray-800">
          Edit Load Balancer Properties
        </h3>

        <div className="space-y-2">
          <label className="flex items-center text-sm font-medium text-gray-700">
            Scheduling mode
            <BatchSchedulingHelp />
          </label>
          <select
            value={draft.schedulingMode}
            onChange={(event) => {
              closePolicyBuilder();
              setDraft((current) => {
                const nextMode = event.target.value;
                return {
                  ...current,
                  schedulingMode: nextMode,
                  policyAlias: normalizeSchedulingPolicyAlias(
                    current.policyAlias,
                    nextMode,
                    current.policyRecipes,
                  ),
                };
              });
            }}
            className="w-full rounded border bg-white px-3 py-2 text-sm"
          >
            <option value={SCHEDULING_MODES.IMMEDIATE}>
              Immediate (event-based)
            </option>
            <option value={SCHEDULING_MODES.PERIODIC_BATCH}>
              Periodic (batch)
            </option>
          </select>
          <p className="text-xs leading-5 text-gray-500">
            {schedulingModeDescription(draft.schedulingMode)}
          </p>
        </div>

        {draft.schedulingMode === SCHEDULING_MODES.PERIODIC_BATCH && (
          <div className="space-y-5">
            <div className="space-y-2">
              <label
                htmlFor="batch-period-seconds"
                className="block text-sm font-medium text-gray-700"
              >
                Batch period (seconds)
              </label>
              <NumberInput
                id="batch-period-seconds"
                type="number"
                min={MIN_BATCH_INTERVAL_SECONDS}
                max={MAX_BATCH_INTERVAL_SECONDS}
                step="0.01"
                value={draft.batchIntervalSeconds}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    batchIntervalSeconds: event.target.value,
                  }))
                }
                className="w-full rounded border px-3 py-2 text-sm"
              />
              <p className="text-xs leading-5 text-gray-500">
                Arrived tasks wait for batch times at this interval. The first
                batch occurs after one complete period.
              </p>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-sm font-medium text-gray-700">
                  Machine queue limits
                </label>
                <p className="mt-1 text-xs leading-5 text-gray-500">
                  Set a separate limit for each connected machine. Leave a
                  field blank to give that machine an unlimited queue.
                </p>
              </div>
              {connectedMachines.length ? (
                <div className="divide-y rounded border bg-gray-50">
                  {connectedMachines.map((machine) => {
                    const machineId = String(machine.id);
                    return (
                      <div
                        key={machineId}
                        className="grid grid-cols-[minmax(0,1fr)_8rem] items-center gap-3 p-3"
                      >
                        <label
                          htmlFor={`machine-queue-limit-${machineId}`}
                          className="min-w-0 text-sm font-medium text-gray-700"
                        >
                          <span className="block truncate">
                            {machineName(machine)}
                          </span>
                          <span className="block truncate text-xs font-normal text-gray-500">
                            ID: {machineId}
                          </span>
                        </label>
                        <NumberInput
                          id={`machine-queue-limit-${machineId}`}
                          type="number"
                          min="1"
                          step="1"
                          placeholder="Unlimited"
                          value={draft.machineQueueLimits[machineId] ?? ""}
                          onChange={(event) =>
                            setDraft((current) => ({
                              ...current,
                              machineQueueLimits: {
                                ...current.machineQueueLimits,
                                [machineId]: event.target.value,
                              },
                            }))
                          }
                          className="w-full rounded border bg-white px-3 py-2 text-sm"
                        />
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="rounded border border-dashed bg-gray-50 p-3 text-sm text-gray-500">
                  Connect a machine to this load balancer to configure its
                  queue limit.
                </p>
              )}
            </div>
          </div>
        )}

        <div className="space-y-2">
          <label htmlFor="load-balancing-policy" className="flex items-center text-sm font-medium text-gray-700">
            Load Balancing Policy
            <SchedulingPolicyHelp
              selectedPolicy={draft.policyAlias}
              schedulingMode={draft.schedulingMode}
            />
          </label>
          <select
            id="load-balancing-policy"
            value={draft.policyAlias}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                policyAlias: event.target.value,
              }))
            }
            className="w-full rounded border bg-white px-3 py-2 text-sm"
          >
            {!draftPolicyExists && (
              <option value={draft.policyAlias} disabled>
                Unavailable policy ({draft.policyAlias})
              </option>
            )}
            {draftPolicyOptions.map((policy) => (
              <option key={policy.alias} value={policy.alias}>
                {policyLabel(policy, draft.policyRecipes)}
              </option>
            ))}
          </select>
          {!draftPolicyExists && (
            <p role="alert" className="text-xs leading-5 text-red-700">
              This policy is unavailable for the selected scheduling mode. Choose an available policy before saving.
            </p>
          )}
          {draftRecipe && (
            <RecipeDetails
              recipe={draftRecipe}
              onCopy={!addingPolicy ? () => copyPolicy(draftRecipe) : undefined}
            />
          )}
          {draft.schedulingMode === SCHEDULING_MODES.IMMEDIATE && !addingPolicy && (
            <button
              type="button"
              onClick={() => setAddingPolicy(true)}
              className="rounded border border-blue-600 px-3 py-1.5 text-sm font-semibold text-blue-700 hover:bg-blue-50"
            >
              + Add policy
            </button>
          )}
          {draft.schedulingMode === SCHEDULING_MODES.IMMEDIATE && addingPolicy && (
            <div className="space-y-3 rounded border border-blue-200 bg-blue-50 p-3">
              <h4 className="text-sm font-semibold text-gray-800">Create a policy</h4>
              <div className="space-y-1">
                <label htmlFor="new-policy-name" className="block text-sm font-medium text-gray-700">
                  Policy name
                </label>
                <input
                  id="new-policy-name"
                  maxLength={80}
                  value={newPolicyName}
                  onChange={(event) => {
                    setNewPolicyName(event.target.value);
                    setPolicyError("");
                  }}
                  placeholder="e.g. My FCFS"
                  className="w-full rounded border bg-white px-3 py-2 text-sm"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="new-policy-ranking" className="block text-sm font-medium text-gray-700">
                  Machine selection method
                </label>
                <select
                  id="new-policy-ranking"
                  value={newMachineRanking}
                  onChange={(event) => {
                    setNewMachineRanking(event.target.value);
                    fileRead.current += 1;
                    setReadingFile(false);
                    setSourceCheck(null);
                    setPolicyError("");
                  }}
                  className="w-full rounded border bg-white px-3 py-2 text-sm"
                >
                  {MACHINE_RANKINGS.map(({ value, label }) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </div>
              {newPolicyUsesJavaScript ? (
                <JavaScriptPolicyFile
                  file={javaScriptFile}
                  error={fileError}
                  loading={readingFile}
                  onFile={loadJavaScriptFile}
                />
              ) : newMachineRanking === "rules" ? (
                <PolicyRulesEditor
                  value={newRuleSource}
                  onChange={(value) => {
                    setNewRuleSource(value);
                    setSourceCheck(null);
                    setPolicyError("");
                  }}
                  check={sourceCheck}
                  onCheck={checkPolicySource}
                />
              ) : (
                <p className="text-xs leading-5 text-gray-600">
                  {recipeDescription({ machineRanking: newMachineRanking })}
                </p>
              )}
              {policyError && <p role="alert" className="text-xs leading-5 text-red-700">{policyError}</p>}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleAddPolicy}
                  disabled={newPolicyUsesJavaScript && !javaScriptFile}
                  className="rounded bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-gray-400"
                >
                  Add and select
                </button>
                <button
                  type="button"
                  onClick={closePolicyBuilder}
                  className="rounded border border-gray-300 bg-white px-3 py-1.5 text-sm font-semibold text-gray-700 hover:bg-gray-50"
                >
                  Cancel policy
                </button>
              </div>
              <p className="text-xs leading-5 text-gray-500">Save the load balancer to apply your new policy.</p>
            </div>
          )}
        </div>

        <div className="space-y-2">
          <label className="flex items-center text-sm font-medium text-gray-700">
            Upon missing deadline <DeadlinePolicyHelp />
          </label>
          <select
            value={draft.deadlinePolicy}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                deadlinePolicy: event.target.value,
              }))
            }
            className="w-full rounded border bg-white px-3 py-2 text-sm"
          >
            <option value="drop">Drop task at deadline</option>
            <option value="continue">Finish all tasks</option>
          </select>
        </div>

        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={handleSave}
            disabled={!draftPolicyExists || addingPolicy}
            className="flex-1 rounded bg-green-600 px-4 py-2 font-semibold text-white hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Save
          </button>
          <button
            type="button"
            onClick={handleCancel}
            className="flex-1 rounded bg-gray-500 px-4 py-2 font-semibold text-white hover:bg-gray-600"
          >
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-semibold text-gray-800">
          Load Balancer Properties
        </h3>
        <button
          type="button"
          onClick={() => setEditMode(true)}
          className="rounded bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-700"
        >
          Edit
        </button>
      </div>

      <div className="space-y-2">
        <label className="flex items-center text-sm font-medium text-gray-700">
          Scheduling mode
          <BatchSchedulingHelp />
        </label>
        <ReadOnlyValue>
          {schedulingMode === SCHEDULING_MODES.PERIODIC_BATCH
            ? "Periodic (batch)"
            : "Immediate (event-based)"}
        </ReadOnlyValue>
        <p className="text-xs leading-5 text-gray-500">
          {schedulingModeDescription(schedulingMode)}
        </p>
      </div>

      {schedulingMode === SCHEDULING_MODES.PERIODIC_BATCH && (
        <div className="space-y-5">
          <div className="space-y-2">
            <label className="block text-sm font-medium text-gray-700">
              Batch period (seconds)
            </label>
            <ReadOnlyValue>
              {normalizeBatchIntervalSeconds(batchIntervalSeconds)}
            </ReadOnlyValue>
          </div>
          <div className="space-y-2">
            <label className="block text-sm font-medium text-gray-700">
              Machine queue limits
            </label>
            {connectedMachines.length ? (
              <div className="divide-y rounded border bg-gray-100">
                {connectedMachines.map((machine) => {
                  const machineId = String(machine.id);
                  const explicitLimit = normalizeMachineQueueLimit(
                    machineQueueLimits?.[machineId],
                  );
                  const legacyLimit = normalizeMachineQueueLimit(
                    machineQueueLimit,
                  );
                  return (
                    <div
                      key={machineId}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
                    >
                      <span className="min-w-0 truncate text-gray-800">
                        {machineName(machine)}
                      </span>
                      <span className="shrink-0 font-medium text-gray-700">
                        {explicitLimit ?? legacyLimit ?? "Unlimited"}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <ReadOnlyValue>No connected machines</ReadOnlyValue>
            )}
          </div>
        </div>
      )}

      <div className="space-y-2">
        <label className="flex items-center text-sm font-medium text-gray-700">
          Load Balancing Policy
          <SchedulingPolicyHelp
            selectedPolicy={policyAlias}
            schedulingMode={schedulingMode}
          />
        </label>
        <ReadOnlyValue>
          {selectedPolicy
            ? policyLabel(selectedPolicy, policyRecipes)
            : `Unavailable policy (${policyAlias})`}
        </ReadOnlyValue>
        {selectedRecipe && <RecipeDetails recipe={selectedRecipe} />}
        {!selectedPolicy && <p role="alert" className="text-xs leading-5 text-red-700">Edit the load balancer to choose an available policy.</p>}
      </div>

      <div className="space-y-2">
        <label className="flex items-center text-sm font-medium text-gray-700">
          Upon missing deadline <DeadlinePolicyHelp />
        </label>
        <ReadOnlyValue>
          {deadlinePolicy === "continue"
            ? "Finish all tasks"
            : "Drop task at deadline"}
        </ReadOnlyValue>
      </div>
    </div>
  );
};

export default EditLoadBalancerProperties;
