import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Address, Asset, Networks } from "@stellar/stellar-sdk";
import { defaultAssets, loadAssets, parseAssets } from "../server/assets.mjs";
import { WalletService } from "../server/wallet.mjs";
const account = Address.contract(Buffer.alloc(32, 1)).toString();
test("default catalog includes network-specific XLM and Circle USDC", async () => {
  for (const network of ["TESTNET", "PUBLIC"]) {
    const assets = await loadAssets({}, network);
    assert.deepEqual(assets.map(a => a.symbol), ["XLM", "USDC"]);
    assert.equal(assets[0].contract, Asset.native().contractId(Networks[network]));
    assert.notEqual(assets[1].contract, defaultAssets(network === "TESTNET" ? "PUBLIC" : "TESTNET")[1].contract);
  }
  assert.throws(() => defaultAssets("mainnet"));
});
test("project JSON replaces defaults and rejects ambiguous or wrong-network catalogs", async () => {
  assert.deepEqual(parseAssets('{"TESTNET":[{"code":"USDC"}]}', "TESTNET"), [defaultAssets("TESTNET")[1]]);
  for (const config of [
    { TESTNET: [] }, { PUBLIC: [{ code: "XLM" }] }, { TESTNET: [{ code: "XLM" }, { code: "XLM" }] },
    { TESTNET: [{ contract: defaultAssets("PUBLIC")[1].contract, symbol: "USDC" }] },
    { TESTNET: [{ code: "XLM", contract: account }] }, { TESTNET: [{ code: "BAD", issuer: "invalid" }] },
    { TESTNET: [{ contract: account, symbol: "bad label" }] }, { TESTNET: [{ code: "XLM", ignored: true }] },
  ]) assert.throws(() => parseAssets(JSON.stringify(config), "TESTNET"));
  await assert.rejects(loadAssets({ SUPPORTED_ASSETS_JSON: "{}", SUPPORTED_ASSETS_FILE: "assets.json" }, "TESTNET"));
  await assert.rejects(loadAssets({ SUPPORTED_ASSETS_JSON: "{}", SOCKETFI_ASSET_CONTRACTS: account }, "TESTNET"));
  assert.throws(() => parseAssets(" ".repeat(65537), "TESTNET"));
});
test("file configuration and legacy additional contracts are supported", async () => {
  const dir = await mkdtemp(join(tmpdir(), "socketfi-assets-"));
  try {
    const file = join(dir, "assets.json");
    await writeFile(file, JSON.stringify({ TESTNET: [{ contract: account, symbol: "TEST" }] }));
    assert.deepEqual(await loadAssets({ SUPPORTED_ASSETS_FILE: file }, "TESTNET"), [{ contract: account, symbol: "TEST" }]);
    assert.equal((await loadAssets({ SOCKETFI_ASSET_CONTRACTS: account }, "TESTNET")).length, 3);
  } finally { await rm(dir, { recursive: true }); }
});
test("balances verify the network once per batch, cache only metadata and refresh selected withdrawal asset", async () => {
  const assets = defaultAssets("TESTNET"), calls = [];
  let balance = "12345678", now = 0, checks = 0;
  const wallet = new WalletService({ config: { network: "TESTNET" }, assetCatalog: assets, clock: () => now });
  wallet.checkNetwork = async () => { checks++; };
  wallet.read = async (call, opts) => {
    assert.equal(opts.networkVerified, true); calls.push(call);
    return { value: call.method === "balance" ? balance : call.method === "decimals" ? 7 : "USDC" };
  };
  const session = { network: "TESTNET", account };
  assert.equal((await wallet.balances(session))[0].balance, "1.2345678");
  assert.equal(checks, 1); assert.equal(calls.length, 6);
  calls.length = 0; balance = "0";
  assert.equal((await wallet.balances(session))[0].balance, "0");
  assert.equal(checks, 2); assert.equal(calls.length, 2);
  calls.length = 0; balance = "10000000";
  const destination = Address.contract(Buffer.alloc(32, 2)).toString();
  const prepared = await wallet.prepare({ kind: "withdraw", asset: assets[1].contract, destination, amount: "0.5" }, session);
  assert.equal(prepared.args[2].value, "5000000");
  assert.equal(calls.length, 3); assert.ok(calls.every(c => c.contractId === assets[1].contract));
  now = 300001; calls.length = 0;
  await wallet.balances(session); assert.equal(calls.length, 6);
  await assert.rejects(wallet.balances({ ...session, network: "PUBLIC" }), /network/);
  await assert.rejects(wallet.prepare({ kind: "withdraw", asset: account, destination, amount: "1" }, session), /not supported/);
  wallet.checkNetwork = async () => { throw new Error("network mismatch"); };
  await assert.rejects(wallet.balances(session), /network mismatch/);
});
test("RPC failures retain asset identity without fabricating a spendable balance", async () => {
  const wallet = new WalletService({ config: { network: "TESTNET" }, assetCatalog: defaultAssets("TESTNET") });
  wallet.checkNetwork = async () => {};
  wallet.read = async () => { throw new Error("unavailable"); };
  const result = await wallet.balances({ network: "TESTNET", account });
  assert.deepEqual(result.map(a => a.symbol), ["XLM", "USDC"]);
  assert.ok(result.every(a => a.atomicBalance === null && a.balance === null && a.status === "unavailable"));
});
