import assert from "node:assert/strict";
import { test } from "node:test";
import { overallState, workflowState, jobState } from "../site/status-lib.mjs";

const skipped = { status: "completed", conclusion: "skipped" };
const success = { status: "completed", conclusion: "success" };
const failure = { status: "completed", conclusion: "failure" };
const running = { status: "in_progress", conclusion: null };

test("a skipped workflow supplies no verification evidence, just like a skipped job", () => {
  assert.equal(workflowState(skipped), "unknown");
  assert.equal(workflowState(skipped), jobState(skipped));
});

test("skipped compatibility or CI is inconclusive when the other workflow passed", () => {
  assert.equal(overallState(skipped, success), "unknown");
  assert.equal(overallState(success, skipped), "unknown");
});

test("a skipped workflow does not obscure a running or failed check", () => {
  assert.equal(overallState(skipped, running), "checking");
  assert.equal(overallState(failure, skipped), "blocked");
  assert.equal(overallState(skipped, success, [failure]), "blocked");
});
