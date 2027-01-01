import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Account,
  Address,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  xdr,
  nativeToScVal,
} from "@stellar/stellar-sdk";
import {
  WalletService,
  atomicAmount,
  decimalAmount,
  contractCall,
  normalizeBalances,
} from "../server/wallet.mjs";
const account = Address.contract(Buffer.alloc(32, 1)).toString(),
  token = Address.contract(Buffer.alloc(32, 2)).toString();
const config = {
  network: "TESTNET",
  apiUrl: "https://api.example",
  clientId: "test",
};
test("NOT_FOUND expires only with exact bounds and complete ledger coverage", async () => {
  const wallet = new WalletService({ config });
  let result = { status: "NOT_FOUND", oldestLedger: 95, latestLedger: 120, latestLedgerCloseTime: "2001" };
  wallet.rpc = async method => method === "getNetwork" ? { passphrase: Networks.TESTNET } : result;
  const metadata = { firstLedger: 100, maxTime: "2000" };
  const check = bounds => wallet.transaction("aa".repeat(32), {}, { account }, bounds);
  assert.equal((await check(metadata)).status, "expired");
  for (const bounds of [undefined, { ...metadata, maxTime: "0" }, { ...metadata, maxTime: "invalid" }, { ...metadata, firstLedger: -1 }])
    assert.equal((await check(bounds)).status, "unknown");
  for (const patch of [
    { oldestLedger: 101 }, { latestLedger: 99 }, { latestLedgerCloseTime: "2000" },
    { latestLedgerCloseTime: "1999" }, { latestLedgerCloseTime: undefined }, { oldestLedger: undefined },
  ]) {
    const original = result; result = { ...result, ...patch };
    assert.equal((await check(metadata)).status, "unknown"); result = original;
  }
});
test("decimal amounts remain exact and reject excess precision or invalid ranges", () => {
  assert.equal(
    atomicAmount("9007199254740993.0000001", 7),
    90071992547409930000001n,
  );
  assert.equal(decimalAmount("10000001", 7), "1.0000001");
  for (const value of ["1e3", "NaN", "-1", "0", "1.00000001", " 1"])
    assert.throws(() => atomicAmount(value, 7));
});
test("contract arguments use validated typed ScVals", () => {
  const c = contractCall({
    contractId: token,
    method: "balance",
    args: [{ type: "address", value: account }],
  });
  assert.equal(c.argsXdr.length, 1);
  for (const input of [
    { contractId: "Cbad", method: "balance", args: [] },
    { contractId: token, method: "bad name", args: [] },
    {
      contractId: token,
      method: "x",
      args: [{ type: "u32", value: "4294967296" }],
    },
  ])
    assert.throws(() => contractCall(input));
});
test("unavailable and mismatched balances never become spendable zeroes", () => {
  const data = {
    success: true,
    network: "TESTNET",
    walletAddress: account,
    tokens: [
      {
        contract: token,
        decimals: 7,
        symbol: "XLM",
        balanceStatus: "stale",
        atomicBalance: "10000000",
      },
    ],
  };
  assert.equal(
    normalizeBalances(data, { account, network: "TESTNET" })[0].atomicBalance,
    null,
  );
  assert.throws(() => normalizeBalances(data, { account, network: "PUBLIC" }));
});
test("withdrawals recheck balances and reject overspending", async () => {
  const wallet = new WalletService({ config });
  wallet.balances = async () => [
    { contract: token, symbol: "XLM", decimals: 7, atomicBalance: "10000000" },
  ];
  const input = {
    kind: "withdraw",
    destination: Keypair.random().publicKey(),
    asset: token,
    amount: "1.1",
  };
  await assert.rejects(wallet.prepare(input, { account }), /higher/);
  assert.equal(
    (await wallet.prepare({ ...input, amount: "1" }, { account })).args[2]
      .value,
    "10000000",
  );
});
test("read simulation checks network and never submits", async () => {
  const calls = [],
    wallet = new WalletService({ config });
  wallet.rpc = async (method) => {
    calls.push(method);
    return method === "getNetwork"
      ? { passphrase: Networks.TESTNET }
      : {
          results: [
            { xdr: nativeToScVal(27n, { type: "i128" }).toXDR("base64") },
          ],
        };
  };
  assert.equal(
    (
      await wallet.read({
        contractId: token,
        method: "balance",
        args: [{ type: "address", value: account }],
      })
    ).value,
    "27",
  );
  assert.deepEqual(calls, ["getNetwork", "simulateTransaction"]);
  wallet.rpc = async () => ({ passphrase: Networks.PUBLIC });
  await assert.rejects(
    wallet.read({ contractId: token, method: "x", args: [] }),
    /network/,
  );
});
test("confirmation matches the exact on-chain contract invocation and hash", async () => {
  const wallet = new WalletService({ config }),
    request = contractCall({
      contractId: token,
      method: "balance",
      args: [{ type: "address", value: account }],
    });
  const tx = new TransactionBuilder(
    new Account(Keypair.random().publicKey(), "1"),
    { networkPassphrase: Networks.TESTNET, fee: "100" },
  )
    .addOperation(
      new Contract(token).call(
        "balance",
        ...request.argsXdr.map((v) => xdr.ScVal.fromXDR(v, "base64")),
      ),
    )
    .setTimeout(60)
    .build();
  const hash = Buffer.from(tx.hash()).toString("hex");
  wallet.rpc = async (method) =>
    method === "getNetwork"
      ? { passphrase: Networks.TESTNET }
      : { status: "SUCCESS", envelopeXdr: tx.toXDR() };
  assert.equal(
    (await wallet.transaction(hash, request, { account })).status,
    "confirmed",
  );
  await assert.rejects(
    wallet.transaction(
      hash,
      { ...request, callFunction: { name: "transfer" } },
      { account },
    ),
    /match/,
  );
  await assert.rejects(
    wallet.transaction("aa".repeat(32), request, { account }),
    /match/,
  );
  wallet.rpc = async (method) =>
    method === "getNetwork"
      ? { passphrase: Networks.TESTNET }
      : { status: "NOT_FOUND" };
  assert.equal(
    (await wallet.transaction(hash, request, { account })).status,
    "unknown",
  );
});

test("complex ScVal arguments round-trip and unsigned integer ranges remain exact", () => {
  const value = nativeToScVal(["fixture", 12n]).toXDR("base64");
  assert.equal(
    contractCall({
      contractId: token,
      method: "custom",
      args: [{ type: "xdr", value }],
    }).argsXdr[0],
    value,
  );
  assert.throws(() =>
    contractCall({
      contractId: token,
      method: "custom",
      args: [{ type: "xdr", value: "AAAA" }],
    }),
  );
  assert.throws(() =>
    contractCall({
      contractId: token,
      method: "custom",
      args: [{ type: "u64", value: "18446744073709551616" }],
    }),
  );
  assert.equal(
    contractCall({
      contractId: token,
      method: "custom",
      args: [{ type: "u64", value: "18446744073709551615" }],
    }).argsXdr.length,
    1,
  );
});
