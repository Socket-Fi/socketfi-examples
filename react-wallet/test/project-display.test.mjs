import { test } from "node:test";
import assert from "node:assert/strict";
import { createProjectDisplay } from "../server/project-display.mjs";
const base = () => ({
  configured: true,
  appName: "Pocket",
  clientId: "fixture",
  apiUrl: "https://api.socket.fi",
  network: "TESTNET",
});
test("project display is matched to client ID, cached and limited to branding", async () => {
  const config = base();
  let calls = 0,
    time = 0;
  const refresh = createProjectDisplay(config, {
    now: () => time,
    transport: async (url, options) => {
      calls++;
      assert.equal(url.pathname, "/api/direct/projects/fixture");
      assert.equal(options.headers, undefined);
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            clientId: "fixture",
            name: calls === 1 ? "My app" : "New name",
            network: "PUBLIC",
            apiUrl: "https://other.example",
          },
        }),
      );
    },
  });
  await Promise.all([refresh(), refresh()]);
  assert.equal(calls, 1);
  assert.equal(config.appName, "My app");
  assert.equal(config.network, "TESTNET");
  assert.equal(config.apiUrl, "https://api.socket.fi");
  time = 300001;
  await refresh();
  assert.equal(config.appName, "New name");
});
test("metadata failures and mismatches preserve fallback branding", async () => {
  for (const data of [
    { clientId: "other", name: "Wrong" },
    { clientId: "fixture", name: "" },
    { clientId: "fixture", name: "bad\nname" },
  ]) {
    const config = base();
    await createProjectDisplay(config, {
      transport: async () =>
        new Response(JSON.stringify({ success: true, data })),
    })();
    assert.equal(config.appName, "Pocket");
  }
  const config = base();
  await createProjectDisplay(config, {
    transport: async () => {
      throw new Error("unavailable");
    },
  })();
  assert.equal(config.appName, "Pocket");
});
test("unconfigured preview never requests project metadata", async () => {
  const config = { ...base(), configured: false };
  await createProjectDisplay(config, {
    transport: async () => {
      assert.fail("unexpected request");
    },
  })();
});

test("custom branding uses authenticated server metadata without exposing credentials in config", async () => {
  const config = { ...base(), mode: "custom" };
  await createProjectDisplay(config, { clientSecret: "fixture-server-only-secret", transport: async (url, options) => {
    assert.equal(url.pathname, "/api/tenants/project/profile");
    assert.equal(options.headers["x-socketfi-client-id"], "fixture");
    assert.equal(options.headers["x-socketfi-client-secret"], "fixture-server-only-secret");
    assert.equal(options.redirect, "error");
    return new Response(JSON.stringify({ success: true, data: { clientId: "fixture", name: "Test app" } }));
  } })();
  assert.equal(config.appName, "Test app");
  assert.equal(JSON.stringify(config).includes("fixture-server-only-secret"), false);
});
