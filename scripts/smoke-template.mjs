import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";

// Run only in a clean template checkout. This test uses no project or wallet.
for (const path of [".env", ".data"]) {
  const present = await access(path).then(() => true, () => false);
  assert.equal(present, false, `Use a clean checkout without ${path} for this smoke test.`);
}
const reservation = createServer();
await new Promise(resolve => reservation.listen(0, "127.0.0.1", resolve));
const port = reservation.address().port;
await new Promise(resolve => reservation.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ["server/index.mjs"], {
  cwd: process.cwd(),
  env: {
    PATH: process.env.PATH,
    NODE_ENV: "production",
    APP_ORIGIN: origin,
    PORT: String(port),
    MODE: "prod",
    NETWORK: "TESTNET",
    SOCKETFI_MODE: "hosted",
  },
  stdio: "ignore",
});
let exited = false;
const closed = new Promise(resolve => server.once("close", () => { exited = true; resolve(); }));
try {
  let response;
  for (let attempt = 0; attempt < 100; attempt++) {
    assert.equal(exited, false, "Production server exited before readiness.");
    response = await fetch(origin + "/api/config", { signal: AbortSignal.timeout(1000) }).catch(() => null);
    if (response?.ok) break;
    await delay(100);
  }
  assert.ok(response?.ok, "Production server did not become ready.");
  const { config } = await response.json();
  assert.equal(config.configured, false);
  assert.equal(config.network, "TESTNET");
  assert.equal(config.apiUrl, "https://api.socket.fi");
  assert.equal(config.environment, "prod");
  const page = await fetch(origin);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type"), /text\/html/);
  assert.match(await page.text(), /id="root"/);
  const { session } = await (await fetch(origin + "/api/session")).json();
  assert.equal(session, null);
  console.log("Production startup, built page, TESTNET/prod defaults and signed-out session passed; no live wallet actions.");
} finally {
  server.kill("SIGTERM");
  await Promise.race([closed, delay(3000)]);
  if (!exited) { server.kill("SIGKILL"); await closed; }
}
