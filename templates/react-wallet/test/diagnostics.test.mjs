import test from "node:test";
import assert from "node:assert/strict";
import { setupDiagnostic } from "../server/diagnostics.mjs";
test("setup diagnostics retain source locations but omit secret-bearing messages and paths", () => {
  const error = Object.assign(new TypeError("fixture-private-assertion"), { code: "fixture-private-token" });
  error.stack = "TypeError: fixture-private-assertion\n at assert (/private/user-name/server/direct.mjs:342:14)";
  const result = setupDiagnostic(error, "/api/direct/verify");
  assert.deepEqual(result, { operation: "verify", kind: "TypeError", code: "UNCLASSIFIED", locations: ["direct.mjs:342"] });
  assert.ok(!JSON.stringify(result).includes("private"));
});
