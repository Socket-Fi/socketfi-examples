import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openJournal } from "../server/journal.mjs";
import { openDirectStore } from "../server/direct.mjs";
test("pending metadata survives restart and storage corruption fails closed", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "wallet-fixture-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, "operations.json"),
    journal = await openJournal(path);
  journal.records.push({
    id: "fixture",
    owner: "fixture-owner",
    request: { kind: "contract" },
    status: "submitted",
    txHash: "aa".repeat(32),
  });
  await journal.save();
  const restored = await openJournal(path);
  assert.equal(restored.records[0].status, "submitted");
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  await writeFile(path, "invalid");
  await assert.rejects(openJournal(path), /Restore/);
});
test("direct credentials cannot be reopened under another project/network scope", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "direct-fixture-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, "direct.json"),
    store = await openDirectStore(path, "scope-a");
  store.data.credentials.push({ id: "synthetic-id", counter: 3 });
  await store.save();
  assert.equal(
    (await openDirectStore(path, "scope-a")).data.credentials[0].counter,
    3,
  );
  await assert.rejects(openDirectStore(path, "scope-b"), /does not match/);
});
