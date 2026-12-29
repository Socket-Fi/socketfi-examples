import test from "node:test";
import assert from "node:assert/strict";
import { suggestWalletName } from "../shared/passkey-name.mjs";
const fixed = value => ({ getRandomValues(array) { array[0] = value; return array; } });
test("project names become readable six-digit editable suggestions", () => {
  assert.equal(suggestWalletName("Test app", fixed(123445)), "test-app-123445");
  assert.equal(suggestWalletName(" Test  APP! ", fixed(42)), "test-app-000042");
  assert.equal(suggestWalletName(undefined, fixed(42)), "wallet-000042");
  assert.equal(suggestWalletName("👋", fixed(42)), "wallet-000042");
});
test("long and multilingual suggestions fit registration name limits", () => {
  for (const name of ["a".repeat(200), "𓀀".repeat(40), "مشروع اختبار ".repeat(20)]) {
    const result = suggestWalletName(name, fixed(123445));
    assert.ok(Array.from(result).length <= 32);
    assert.ok(Buffer.byteLength(result) <= 48);
    assert.match(result, /-123445$/);
  }
});
test("sampling rejects values outside the evenly divisible range", () => {
  const values = [4294967295, 123445];
  assert.equal(suggestWalletName("Test app", { getRandomValues(array) { array[0] = values.shift(); return array; } }), "test-app-123445");
  assert.equal(values.length, 0);
});
