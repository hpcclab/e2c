import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_POLICY_RULE_SOURCE } from "../utils/policyRuleVariables.js";
import {
  POLICY_RULE_MAX_LENGTH,
  compilePolicyRules,
} from "../utils/policyRules.js";

test("the deadline example prioritizes on-time machines before comparing energy", () => {
  const select = compilePolicyRules(DEFAULT_POLICY_RULE_SOURCE);
  assert.deepEqual(select({
    deadline_margin: 0, processing_energy: 12, predicted_finish: 5,
  }), { priority: 0, score: 12 });
  assert.deepEqual(select({
    deadline_margin: 2, processing_energy: 4, predicted_finish: 3,
  }), { priority: 0, score: 4 });
  assert.deepEqual(select({
    deadline_margin: -1, processing_energy: 1, predicted_finish: 6,
  }), { priority: 1, score: 6 });
});

test("multi-branch rules support grouped boolean conditions and both ranking directions", () => {
  const select = compilePolicyRules(`
    IF reachable AND (NOT busy OR queue_length == 1) THEN minimize expected_runtime
    ELSE IF task_type == "image" AND battery_powered THEN maximize battery_after
    ELSE minimize queue_length
  `);
  assert.deepEqual(select({
    reachable: true, busy: true, queue_length: 1, expected_runtime: 4,
    task_type: "image", battery_powered: true, battery_after: 10,
  }), { priority: 0, score: 4 });
  assert.deepEqual(select({
    reachable: true, busy: true, queue_length: 2,
    task_type: "image", battery_powered: true, battery_after: 10,
  }), { priority: 1, score: -10 });
  assert.deepEqual(select({
    reachable: false, busy: false, queue_length: 1, task_type: "image",
  }), { priority: 2, score: 1 });
});

test("and binds more tightly than or and comparisons use strict types", () => {
  const select = compilePolicyRules(`
    if deadline_margin >= 1e-1 or reachable and source_id == "7"
    then minimize predicted_wait
    else minimize queue_length
  `);
  assert.deepEqual(select({
    deadline_margin: 0.1, reachable: false, predicted_wait: 0.8, queue_length: 2,
  }), { priority: 0, score: 0.8 });
  assert.deepEqual(select({
    deadline_margin: "1", reachable: true, source_id: 7, queue_length: 2,
  }), { priority: 1, score: 2 });
});

test("unavailable fields can be checked with null and never turn into zero scores", () => {
  const select = compilePolicyRules(`
    if battery_remaining != null then maximize battery_remaining
    else minimize expected_runtime
  `);
  assert.deepEqual(select({
    battery_remaining: null, expected_runtime: 3,
  }), { priority: 1, score: 3 });
  assert.deepEqual(select({
    battery_remaining: 2, expected_runtime: 3,
  }), { priority: 0, score: -2 });
  const rank = compilePolicyRules("maximize battery_remaining");
  assert.deepEqual(rank({ battery_remaining: null }), { priority: 0, score: Infinity });
  assert.deepEqual(rank({ battery_remaining: Infinity }), { priority: 0, score: Infinity });
  assert.deepEqual(rank(Object.create({ battery_remaining: 50 })), { priority: 0, score: Infinity });
});

test("syntax failures give line and column and distinguish unsupported fields and types", () => {
  assert.throws(
    () => compilePolicyRules("if reachable then minimize processing_energy\nelse maximize deadline_margn"),
    /Line 2, column 15: Unknown variable "deadline_margn"/,
  );
  assert.throws(() => compilePolicyRules("minimize task_id"), /numeric ranking variable/);
  assert.throws(() => compilePolicyRules('if source_id == 7 then minimize queue_length else minimize predicted_finish'), /same type/);
  assert.throws(() => compilePolicyRules('if machine_name < "Fast CPU" then minimize queue_length else minimize predicted_finish'), /require numbers/);
  assert.throws(() => compilePolicyRules("if reachable then minimize queue_length"), /fallback/);
  assert.throws(() => compilePolicyRules(""), /Enter an if statement/);
});

test("rules reject general code and inputs exceeding the language limits", () => {
  assert.throws(() => compilePolicyRules("minimize fetch(queue_length)"), /Unknown variable "fetch"/);
  assert.throws(() => compilePolicyRules("minimize queue_length.toString()"), /Unexpected character/);
  assert.throws(() => compilePolicyRules("minimize queue_length; maximize processing_energy"), /Unexpected character/);
  assert.throws(() => compilePolicyRules(" ".repeat(POLICY_RULE_MAX_LENGTH) + "minimize queue_length"), /characters/);
  assert.throws(
    () => compilePolicyRules(`if ${"(".repeat(25)}reachable${")".repeat(25)} then minimize queue_length else minimize predicted_finish`),
    /nested too deeply/,
  );
});
