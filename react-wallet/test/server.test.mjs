import { TenantProvisioningError } from "@socketfi/server";
import { Address } from "@stellar/stellar-sdk";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createApp } from "../server/app.mjs";
import { defaults } from "../shared/config.mjs";
async function fixture(t, overrides = {}, services = {}) {
  let time = Date.now();
  const config = {
    ...defaults,
    clientId: "fixture-project",
    configured: true,
    ...overrides,
  };
  let result = {
    clientId: config.clientId,
    network: config.network,
    origin: "",
    expiresAt: new Date(time + 60000),
    raw: { activeWallet: Address.contract(Buffer.alloc(32, 1)).toString() },
  };
  let tenant = {
    id: "aa".repeat(32),
    network: "TESTNET",
    status: "active",
    revision: 1,
    onChain: { revision: "1" },
    config: { rpId: "localhost", origins: [], localDevelopment: true },
  };
  let received;
  const handler = createApp({
    config,
    verify: async (token, options) => {
      received = { token, options };
      if (result instanceof Error) throw result;
      return result;
    },
    tenantStatus: async () => {
      if (tenant instanceof Error) throw tenant;
      return tenant;
    },
    ...services,
    now: () => time,
  });
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  config.appOrigin = base;
  result.origin = base;
  tenant.config.origins = [base];
  const call = (path, body, cookie, origin = base) =>
    fetch(base + "/api/" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        ...(body === undefined
          ? {}
          : { "Content-Type": "application/json", Origin: origin }),
        ...(cookie ? { Cookie: cookie } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return {
    config,
    call,
    setResult: (r) => {
      result = r;
    },
    result: () => result,
    setTenant: (r) => {
      tenant = r;
    },
    tenant: () => tenant,
    advance: (ms) => {
      time += ms;
    },
    received: () => received,
  };
}
test("verified session is HttpOnly, restores, expires and removes tokens", async (t) => {
  const f = await fixture(t);
  const token = "synthetic-token-value-12345";
  const response = await f.call("session", { accessToken: token });
  assert.equal(response.status, 200);
  const cookie = response.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  const data = await response.json();
  assert.equal(data.session.network, "TESTNET");
  assert.ok(!JSON.stringify(data).includes(token));
  assert.deepEqual(f.received().options, {
    network: "TESTNET",
    expectedOrigins: [f.config.appOrigin],
  });
  assert.ok(
    (await (await f.call("session", undefined, cookie)).json()).session,
  );
  f.advance(61000);
  assert.equal(
    (await (await f.call("session", undefined, cookie)).json()).session,
    null,
  );
});
test("sign-out invalidates server session", async (t) => {
  const f = await fixture(t);
  const r = await f.call("session", {
    accessToken: "synthetic-token-value-12345",
  });
  const cookie = r.headers.get("set-cookie");
  const logout = await f.call("logout", {}, cookie);
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get("set-cookie"), /Max-Age=0/);
  assert.equal(
    (await (await f.call("session", undefined, cookie)).json()).session,
    null,
  );
});
test("foreign origins, unverified tokens and mismatched claims fail closed", async (t) => {
  const f = await fixture(t);
  const body = { accessToken: "synthetic-token-value-12345" };
  assert.equal(
    (await f.call("session", body, undefined, "https://foreign.example"))
      .status,
    403,
  );
  const valid = f.result();
  for (const change of [
    { clientId: "other" },
    { network: "PUBLIC" },
    { origin: "https://other.example" },
    { expiresAt: new Date(0) },
    { expiresAt: undefined },
  ]) {
    f.setResult({ ...valid, ...change });
    assert.equal((await f.call("session", body)).status, 401);
  }
  f.setResult(new Error("secret-bearing upstream details"));
  const r = await f.call("session", body);
  assert.equal(r.status, 401);
  assert.ok(!(await r.text()).includes("secret-bearing"));
});
test("missing credentials cannot start sessions and exported config contains no secret", async (t) => {
  const f = await fixture(t, { configured: false });
  assert.equal(
    (await f.call("session", { accessToken: "synthetic-token-value-12345" }))
      .status,
    409,
  );
  assert.equal(
    (await (await f.call("config")).json()).config.configured,
    false,
  );
});

test("HTTP wallet flow isolates accounts, persists idempotency and preserves unknown outcomes", async (t) => {
  const { memoryJournal } = await import("../server/journal.mjs");
  const journal = memoryJournal();
  let preparations = 0;
  const wallet = {
    prepare: async (input) => {
      preparations++;
      return {
        ...input,
        label: "Call balance",
        contractId: Address.contract(Buffer.alloc(32, 2)).toString(),
        callFunction: { name: "balance" },
        args: [],
        argsXdr: [],
      };
    },
    transaction: async (hash) => ({ status: "submitted", txHash: hash }),
  };
  const f = await fixture(t, {}, { wallet, journal });
  const login = await f.call("session", {
      accessToken: "synthetic-token-value-12345",
    }),
    cookie = login.headers.get("set-cookie");
  const id = "00000000-0000-4000-8000-000000000001",
    input = { requestId: id, kind: "contract" };
  const prep = await f.call("transactions/prepare", input, cookie);
  assert.equal(prep.status, 200);
  assert.equal(
    (await f.call("transactions/prepare", input, cookie)).status,
    200,
  );
  assert.equal(preparations, 1);
  assert.equal(
    (
      await f.call(
        "transactions/prepare",
        { ...input, kind: "withdraw" },
        cookie,
      )
    ).status,
    409,
  );
  const auth = await f.call(`transactions/${id}/authorize`, {}, cookie);
  assert.equal(auth.status, 200);
  assert.equal(
    (await f.call(`transactions/${id}/authorize`, {}, cookie)).status,
    409,
  );
  const unknown = await (
    await f.call(`transactions/${id}/report`, {}, cookie)
  ).json();
  assert.equal(unknown.operation.status, "unknown");
  assert.equal(
    (await f.call(`transactions/${id}/cancel`, {}, cookie)).status,
    409,
  );
  const report = await (
    await f.call(
      `transactions/${id}/report`,
      { txHash: "ab".repeat(32) },
      cookie,
    )
  ).json();
  assert.equal(report.operation.status, "submitted");
  assert.equal(
    (
      await f.call(
        "transactions/prepare",
        { requestId: "00000000-0000-4000-8000-000000000002", kind: "contract" },
        cookie,
      )
    ).status,
    409,
  );
  f.setResult({
    ...f.result(),
    raw: { activeWallet: Address.contract(Buffer.alloc(32, 3)).toString() },
  });
  const other = (
    await f.call("session", { accessToken: "synthetic-token-value-67890" })
  ).headers.get("set-cookie");
  assert.equal(
    (await f.call(`transactions/${id}/refresh`, {}, other)).status,
    404,
  );
  assert.equal(
    (await (await f.call("transactions", undefined, other)).json()).operations
      .length,
    0,
  );
});
test("wallet availability errors never instruct an existing wallet to repeat setup", async t => {
  const f = await fixture(t, {}, { wallet: { balances: async () => {
    throw new TenantProvisioningError("TENANT_UNAVAILABLE", "upstream private detail", 503);
  } } });
  const login = await f.call("session", { accessToken: "synthetic-token-value-12345" });
  const response = await f.call("wallet", undefined, login.headers.get("set-cookie"));
  const data = await response.json();
  assert.equal(response.status, 503);
  assert.match(data.error, /transaction status is unchanged/);
  assert.doesNotMatch(data.error, /passkey|setup|private detail/);
});
test("prepared approvals expire without submitting", async (t) => {
  const f = await fixture(
    t,
    {},
    {
      wallet: {
        prepare: async (input) => ({
          ...input,
          label: "Call",
          contractId: "fixture",
          callFunction: { name: "read" },
          args: [],
        }),
      },
    },
  );
  const cookie = (
    await f.call("session", { accessToken: "synthetic-token-value-12345" })
  ).headers.get("set-cookie");
  const id = "00000000-0000-4000-8000-000000000001";
  await f.call(
    "transactions/prepare",
    { requestId: id, kind: "contract" },
    cookie,
  );
  f.advance(300001);
  // A renewed verified login observes the persisted expiry.
  f.setResult({ ...f.result(), expiresAt: new Date(Date.now() + 600000) });
  const next = (
    await f.call("session", { accessToken: "synthetic-token-value-12345" })
  ).headers.get("set-cookie");
  assert.equal(
    (await (await f.call("transactions", undefined, next)).json()).operations[0]
      .status,
    "expired",
  );
  assert.equal(
    (await f.call(`transactions/${id}/authorize`, {}, next)).status,
    409,
  );
});


test("direct onboarding shows safe sponsorship errors without suggesting a submitted transaction", async (t) => {
  let error = new TenantProvisioningError("SPONSOR_UNAVAILABLE", "synthetic-private-upstream-value", 503);
  const f = await fixture(t, { mode: "custom" }, { direct: { start: async () => { throw error; } } });
  for (const [code, pattern] of [["SPONSOR_UNAVAILABLE", /fees aren't configured/], ["SPONSOR_UNFUNDED", /needs funding/], ["FEE_LIMIT_EXCEEDED", /exceeds this app.s sponsorship limit/], ["INVALID_SIMULATION", /invalid fee estimate/]]) {
    error = new TenantProvisioningError(code, "synthetic-private-upstream-value", 503);
    const r = await f.call("direct/start", { action: "signup" });
    assert.equal(r.status, 503); const b = await r.json();
    assert.equal(b.code, code); assert.match(b.error, pattern);
    assert.doesNotMatch(b.error, /synthetic-private|Activity/);
  }
  for (const unknown of [new Error("synthetic-private-detail"), new TenantProvisioningError("UNRECOGNIZED", "synthetic-private-detail", 500)]) {
    error = unknown; const b = await (await f.call("direct/start", { action: "signup" })).json();
    assert.match(b.error, /Couldn't connect/); assert.doesNotMatch(b.error, /synthetic-private|Activity/);
  }
});

test("HTTP setup continuation binds the flow cookie, rejects foreign origins and clears on completion/logout", async t => {
  let browser, completed = false, clears = 0;
  const direct = {
    start: async id => { browser = id; return { step: "signup" }; },
    continueOnboarding: async id => {
      if (!id || id !== browser) throw Object.assign(new Error("Sign in with the same passkey."), { safe: true, status: 401 });
      return completed ? { session: { account: Address.contract(Buffer.alloc(32, 1)).toString(), network: "TESTNET", expiresAt: Date.now() + 60000 } } : { pending: true, phase: "recovery" };
    },
    clearOnboarding: id => { assert.equal(id, browser); clears++; },
  };
  const f = await fixture(t, { mode: "custom" }, { direct });
  const start = await f.call("direct/start", { action: "signup" });
  const cookie = start.headers.get("set-cookie").split(";")[0];
  assert.match(start.headers.get("set-cookie"), /HttpOnly/);
  assert.equal((await f.call("direct/continue", {})).status, 401);
  assert.equal((await f.call("direct/continue", {}, cookie, "https://foreign.example")).status, 403);
  assert.deepEqual(await (await f.call("direct/continue", {}, cookie)).json(), { pending: true, phase: "recovery" });
  completed = true;
  const response = await f.call("direct/continue", {}, cookie);
  assert.equal(response.status, 200); assert.match(response.headers.get("set-cookie"), /HttpOnly/);
  assert.ok((await response.json()).session.account); assert.equal(clears, 1);
  await f.call("logout", {}, cookie); assert.equal(clears, 2);
});

test("only continuation lock contention becomes a retryable polling response", async t => {
  const busy = () => { throw new TenantProvisioningError("OPERATION_BUSY", "private-upstream-detail", 409); };
  const f = await fixture(t, { mode: "custom" }, { direct: { continueOnboarding: busy, start: busy } });
  const result = await f.call("direct/continue", {});
  assert.equal(result.status, 202); assert.equal(result.headers.get("retry-after"), "2");
  assert.deepEqual(await result.json(), { retry: true });
  const start = await f.call("direct/start", { action: "signup" });
  assert.notEqual(start.status, 202);
  const body = await start.json(); assert.equal(body.code, "OPERATION_BUSY");
  assert.doesNotMatch(body.error, /private-upstream/);
});
