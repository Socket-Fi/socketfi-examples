import test from "node:test";
import assert from "node:assert/strict";
import { setupProgress, setupStepState, setupSteps } from "../shared/setup-progress.mjs";
test("only server-confirmed stages receive checkmarks", () => {
  assert.equal(setupSteps.length, 4);
  const verifying = setupProgress({ step: "signup" });
  assert.equal(setupStepState(verifying, 0), "current");
  assert.equal(setupStepState(verifying, 1), "waiting");
  const verified = setupProgress({ step: "preparing" });
  assert.equal(setupStepState(verified, 0), "complete");
  assert.equal(setupStepState(verified, 1), "current");
  const submitted = setupProgress({ pending: true, phase: "confirmation" });
  assert.equal(setupStepState(submitted, 2), "current");
  assert.equal(setupStepState(submitted, 3), "waiting");
  const confirmed = setupProgress({ pending: true, phase: "recovery" });
  assert.equal(setupStepState(confirmed, 2), "complete");
  assert.equal(setupStepState(confirmed, 3), "current");
  const ready = setupProgress({ session: { account: "fixture" } });
  assert.ok(setupSteps.every((_, i) => setupStepState(ready, i) === "complete"));
});
test("a failure or pause never marks its stage complete", () => {
  for (const state of ["error", "paused"]) {
    const progress = { ...setupProgress({ pending: true }), state };
    assert.equal(setupStepState(progress, 2), state);
    assert.equal(setupStepState(progress, 1), "complete");
    assert.equal(setupStepState(progress, 3), "waiting");
  }
});

test("busy status polling preserves every previously confirmed stage", () => {
  for (const index of [0, 1, 2, 3]) {
    const next = setupProgress({ retry: true }, { index, state: "working" });
    assert.equal(next.index, index); assert.equal(next.state, "pending");
    assert.equal(setupStepState(next, index), "current");
    assert.equal(setupStepState(next, index + 1), "waiting");
  }
});
