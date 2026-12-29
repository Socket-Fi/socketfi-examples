import { test } from "node:test";
import assert from "node:assert/strict";
import { portfolio } from "../shared/portfolio.mjs";
import { StrKey } from "@stellar/stellar-sdk";
import { createPrices } from "../server/prices.mjs";
const now = Date.now();
const asset = (contract, atomicBalance, decimals = 7) => ({ contract, atomicBalance, decimals, status: "available" });
const quote = (contract, usd) => ({ contract, usd, status: "available", source: "stellar-sdex", updatedAt: new Date(now).toISOString() });
const quotes = prices => ({ network: "TESTNET", quoteCurrency: "USD", basis: "USDC", prices });
test("USD portfolio sums XLM and USDC with exact atomic balances", () => {
  assert.equal(portfolio([asset("xlm", "1000000000"), asset("usdc", "25000000")], quotes([quote("xlm", "0.25"), quote("usdc", "1")]), "TESTNET", now).value, "27.50");
  assert.equal(portfolio([asset("usdc", "90071992547409930000000")], quotes([quote("usdc", "1")]), "TESTNET", now).value, "9,007,199,254,740,993.00");
  assert.equal(portfolio([asset("a", "4999999999999999", 18), asset("b", "1", 18)], quotes([quote("a", "1"), quote("b", "1")]), "TESTNET", now).value, "0.01");
});
test("missing, stale, future and wrong-network prices never turn holdings into zero dollars", () => {
  const assets = [asset("xlm", "1000000000"), asset("usdc", "25000000")];
  assert.equal(portfolio(assets, quotes([quote("usdc", "1")]), "TESTNET", now).status, "partial");
  assert.equal(portfolio(assets, quotes([]), "TESTNET", now).value, null);
  assert.equal(portfolio(assets, quotes([quote("usdc", "1")]), "PUBLIC", now).value, null);
  for (const age of [31000, -6000]) assert.equal(portfolio(assets, quotes([{ ...quote("usdc", "1"), updatedAt: new Date(now - age).toISOString() }]), "TESTNET", now).value, null);
  assert.equal(portfolio([asset("a", "0")], quotes([]), "TESTNET", now).value, "0.00");
  assert.equal(portfolio([{ ...asset("a", "0"), status: "unavailable" }], quotes([]), "TESTNET", now).value, null);
});
test("price proxy keeps credentials server-side, deduplicates requests and rejects foreign quotes", async () => {
  let calls = 0, time = now;
  const usdc = StrKey.encodeContract(Buffer.alloc(32, 22));
  const config = { configured: true, apiUrl: "https://api.example", clientId: "fixture", network: "TESTNET" };
  const get = createPrices(config, [usdc], { clientSecret: "synthetic-secret", now: () => time, transport: async (url, options) => {
    calls++; assert.equal(options.headers["x-socketfi-client-secret"], "synthetic-secret");
    assert.deepEqual(JSON.parse(options.body), { network: "TESTNET", contracts: [usdc] });
    return new Response(JSON.stringify({ success: true, data: quotes([quote(usdc, "1")]) }));
  } });
  const values = await Promise.all([get(), get()]);
  assert.equal(calls, 1); assert.equal(values[0].prices.length, 1);
  assert.equal(JSON.stringify(values).includes("synthetic-secret"), false);
  await get(); assert.equal(calls, 1);
  time += 31000; assert.equal((await get()).prices.length, 0);
  const wrongNetwork = createPrices(config, [usdc], { clientSecret: "fixture", transport: async () => new Response(JSON.stringify({ success: true, data: { ...quotes([quote(usdc, "1")]), network: "PUBLIC" } })) });
  assert.equal((await wrongNetwork()).prices.length, 0);
  const down = createPrices(config, [usdc], { clientSecret: "fixture", transport: async () => { throw new Error("Offline"); } });
  assert.equal((await down()).prices.length, 0);
});
