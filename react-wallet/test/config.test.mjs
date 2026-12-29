import { test } from "node:test";
import assert from "node:assert/strict";
import {
  defaults,
  readConfig,
  validateConfig,
  envText,
} from "../shared/config.mjs";
test("public configuration never exposes server secrets", () => {
  const config = readConfig({
    SOCKETFI_CLIENT_ID: "test-client",
    SOCKETFI_CLIENT_SECRET: "synthetic-secret",
  });
  assert.equal(config.configured, true);
  assert.ok(!JSON.stringify(config).includes("synthetic-secret"));
  const text = envText(config);
  assert.ok(text.includes('SOCKETFI_CLIENT_SECRET=""'));
  assert.ok(!text.includes("synthetic-secret"));
});
test("reject unknown networks and unsafe service origins", () => {
  const c = { ...defaults, clientId: "test-client" };
  assert.deepEqual(validateConfig(c), {});
  for (const url of [
    "http://remote.example",
    "javascript:alert(1)",
    "https://api.example/path",
    "https://user:pass@api.example",
    "https://api.example?key=value",
  ]) {
    assert.ok(validateConfig({ ...c, apiUrl: url }).apiUrl);
  }
  assert.ok(validateConfig({ ...c, network: "unknown" }).network);
  assert.ok(validateConfig({ ...c, network: "PUBLIC" }).appOrigin);
  assert.deepEqual(
    validateConfig({
      ...c,
      network: "PUBLIC",
      appOrigin: "https://app.example.com",
    }),
    {},
  );
});
test("custom RP distinguishes localhost, exact origin and production", () => {
  const c = {
    ...defaults,
    clientId: "test-client",
    mode: "custom",
    tenantId: "ab".repeat(32),
  };
  assert.deepEqual(validateConfig(c), {});
  assert.ok(validateConfig({ ...c, appOrigin: "http://127.0.0.1:5180" }).rpId);
  assert.ok(validateConfig({ ...c, network: "PUBLIC" }).rpId);
  assert.ok(validateConfig({ ...c, localDevelopment: false }).rpId);
  const production = {
    ...c,
    network: "PUBLIC",
    localDevelopment: false,
    appOrigin: "https://app.example.com",
    rpId: "example.com",
  };
  assert.deepEqual(validateConfig(production), {});
  assert.ok(validateConfig({ ...production, rpId: "other.example" }).rpId);
  assert.ok(
    validateConfig({ ...production, rpId: "https://example.com" }).rpId,
  );
});
test("guardian and required-field errors do not produce a configuration", () => {
  assert.throws(() => envText(defaults));
  const g = "G" + "A".repeat(55);
  assert.ok(
    validateConfig({ ...defaults, clientId: "x", guardians: `${g},${g}` })
      .guardians,
  );
  assert.throws(() => readConfig({ NETWORK: "invalid" }));
});

test("standard service origins do not depend on project environment overrides", () => {
  for (const network of ["TESTNET", "PUBLIC"]) {
    const c = readConfig({
      NETWORK: network,
      APP_ORIGIN: "https://app.example.com",
      SOCKETFI_API_URL: "https://other.example",
      SOCKETFI_AUTH_URL: "https://other.example",
    });
    assert.equal(c.apiUrl, "https://api.socket.fi");
    assert.equal(c.authUrl, "https://auth.socket.fi");
    const text = envText({ ...c, clientId: "fixture" });
    assert.doesNotMatch(text, /SOCKETFI_(API_URL|AUTH_URL|ISSUER)/);
  }
});
test("RPC_URL selects the server RPC without cross-network or legacy fallback", async () => {
  const { readRpcUrl } = await import("../server/config.mjs");
  assert.equal(
    readRpcUrl({}, "TESTNET"),
    "https://soroban-testnet.stellar.org",
  );
  assert.equal(
    readRpcUrl({ RPC_URL: "https://rpc.example/path" }, "PUBLIC"),
    "https://rpc.example/path",
  );
  assert.throws(() => readRpcUrl({}, "PUBLIC"), /RPC_URL/);
  assert.throws(
    () => readRpcUrl({ SOCKETFI_RPC_URL: "https://old.example" }, "TESTNET"),
    /Rename/,
  );
  for (const url of [
    "http://rpc.example",
    "https://user:pass@rpc.example",
    "https://rpc.example/#fragment",
  ])
    assert.throws(() => readRpcUrl({ RPC_URL: url }, "TESTNET"), /RPC_URL/);
});

test("NETWORK and MODE select the integration without silent legacy fallback", () => {
  const c = readConfig({ NETWORK: "PUBLIC", SOCKETFI_MODE: "custom", APP_ORIGIN: "https://app.example.com", SOCKETFI_TENANT_ID: "ab".repeat(32), SOCKETFI_RP_ID: "example.com", SOCKETFI_LOCAL_DEVELOPMENT: "false" });
  assert.equal(c.network, "PUBLIC");
  assert.equal(c.mode, "custom");
  assert.throws(() => readConfig({ MODE: "invalid" }));
  assert.throws(() => readConfig({ SOCKETFI_NETWORK: "PUBLIC" }), /Rename SOCKETFI_NETWORK to NETWORK/);
  assert.throws(() => readConfig({ SOCKETFI_AUTH_MODE: "custom" }), /Rename SOCKETFI_AUTH_MODE to SOCKETFI_MODE/);
});


test("MODE selects infrastructure independently of authentication and network", () => {
  assert.equal(readConfig({}).environment, "prod");
  assert.equal(readConfig({}).mode, "hosted");
  const env = { MODE: "dev", SOCKETFI_MODE: "custom", SOCKETFI_TENANT_ID: "ab".repeat(32) };
  const local = readConfig(env);
  assert.equal(local.apiUrl, "https://127.0.0.1:6062");
  assert.equal(local.network, "TESTNET");
  const production = readConfig({ ...env, MODE: "prod", SOCKETFI_LOCAL_API_URL: "https://127.0.0.1:9999" });
  assert.equal(production.apiUrl, defaults.apiUrl);
  assert.equal(production.network, "TESTNET");
  assert.equal(production.mode, "custom");
  const text = envText({ ...local, clientId: "fixture" });
  assert.match(text, /MODE="dev"/);
  assert.match(text, /SOCKETFI_MODE="custom"/);
  assert.throws(() => readConfig({ MODE: "custom" }), /Move MODE/);
  assert.throws(() => readConfig({ SOCKETFI_MODE: "invalid" }), /Invalid configuration/);
  for (const override of [{ NODE_ENV: "production" }, { NETWORK: "PUBLIC" }, { SOCKETFI_MODE: "hosted" }])
    assert.throws(() => readConfig({ ...env, ...override }), /MODE=dev requires/);
});

test("local API overrides cannot redirect credentials to remote or unsafe URLs", () => {
  const env = { MODE: "dev", SOCKETFI_MODE: "custom", SOCKETFI_TENANT_ID: "ab".repeat(32) };
  assert.equal(readConfig({ ...env, SOCKETFI_LOCAL_API_URL: "https://localhost:6064" }).apiUrl, "https://localhost:6064");
  for (const value of ["http://127.0.0.1:6062", "https://api.example", "https://localhost.evil.example",
      "https://user:pass@localhost:6062", "https://localhost:6062/path", "https://localhost:6062/",
      "https://localhost:6062?secret=x", "https://localhost:6062#x", ""])
    assert.throws(() => readConfig({ ...env, SOCKETFI_LOCAL_API_URL: value }), /SOCKETFI_LOCAL_API_URL/);
});
