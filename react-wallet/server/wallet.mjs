import {
  Account,
  Address,
  Contract,
  Networks,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import QRCode from "qrcode";
export function getAddressCredentials(credentials) {
  return ["sorobanCredentialsAddress", "sorobanCredentialsAddressV2"].includes(
    credentials?.type,
  )
    ? credentials.value
    : null;
}
export const fail = (status, message) =>
  Object.assign(new Error(message), { status, safe: true });
export function atomicAmount(text, decimals) {
  if (
    typeof text !== "string" ||
    !/^(0|[1-9][0-9]*)(\.[0-9]+)?$/.test(text) ||
    text.length > 80 ||
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 18
  )
    throw fail(400, "Enter a valid amount.");
  const [whole, fraction = ""] = text.split(".");
  if (fraction.length > decimals)
    throw fail(400, `This asset supports up to ${decimals} decimal places.`);
  const value =
    BigInt(whole) * 10n ** BigInt(decimals) +
    BigInt(fraction.padEnd(decimals, "0") || "0");
  if (value <= 0n || value >= 1n << 127n)
    throw fail(
      400,
      "Enter an amount greater than zero and within the supported range.",
    );
  return value;
}
export function decimalAmount(value, decimals) {
  const raw = BigInt(value)
    .toString()
    .padStart(decimals + 1, "0");
  return decimals
    ? `${raw.slice(0, -decimals)}.${raw.slice(-decimals)}`.replace(/\.?0+$/, "")
    : raw;
}
export function contractCall(input) {
  if (!StrKey.isValidContract(input.contractId || ""))
    throw fail(400, "Enter a valid Stellar contract address.");
  if (
    typeof input.method !== "string" ||
    !/^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(input.method)
  )
    throw fail(400, "Enter a valid contract function name.");
  if (!Array.isArray(input.args) || input.args.length > 20)
    throw fail(400, "Use up to 20 contract arguments.");
  const args = input.args.map((arg) => {
    if (!arg || typeof arg.value !== "string" || arg.value.length > 2000)
      throw fail(400, "Check the contract arguments.");
    try {
      switch (arg.type) {
        case "address":
          if (
            !StrKey.isValidContract(arg.value) &&
            !StrKey.isValidEd25519PublicKey(arg.value)
          )
            throw new Error();
          return new Address(arg.value).toScVal();
        case "string":
          return nativeToScVal(arg.value, { type: "string" });
        case "symbol":
          if (!/^[A-Za-z0-9_]{1,32}$/.test(arg.value)) throw new Error();
          return nativeToScVal(arg.value, { type: "symbol" });
        case "bool":
          if (!["true", "false"].includes(arg.value)) throw new Error();
          return nativeToScVal(arg.value === "true", { type: "bool" });
        case "u32":
          if (
            !/^(0|[1-9][0-9]*)$/.test(arg.value) ||
            BigInt(arg.value) > 4294967295n
          )
            throw new Error();
          return nativeToScVal(Number(arg.value), { type: "u32" });
        case "bytes":
          if (!/^(?:[0-9a-fA-F]{2})*$/.test(arg.value)) throw new Error();
          return xdr.ScVal.scvBytes(Buffer.from(arg.value, "hex"));
        case "xdr": {
          if (!/^[A-Za-z0-9+/]+={0,2}$/.test(arg.value)) throw new Error();
          const encoded = xdr.ScVal.fromXDR(arg.value, "base64");
          if (encoded.toXDR("base64") !== arg.value) throw new Error();
          return encoded;
        }
        case "u64":
        case "u128":
        case "i64": {
          const bits = arg.type === "u128" ? 128n : 64n;
          const signed = arg.type === "i64";
          if (
            !(signed ? /^-?(0|[1-9][0-9]*)$/ : /^(0|[1-9][0-9]*)$/).test(
              arg.value,
            )
          )
            throw new Error();
          const n = BigInt(arg.value),
            limit = 1n << (signed ? bits - 1n : bits);
          if (n < (signed ? -limit : 0n) || n >= limit) throw new Error();
          return nativeToScVal(n, { type: arg.type });
        }
        case "i128":
          if (
            !/^-?(0|[1-9][0-9]*)$/.test(arg.value) ||
            BigInt(arg.value) < -(1n << 127n) ||
            BigInt(arg.value) >= 1n << 127n
          )
            throw new Error();
          return nativeToScVal(BigInt(arg.value), { type: "i128" });
        default:
          throw new Error();
      }
    } catch {
      throw fail(400, `Check the ${arg.type || "unknown"} argument.`);
    }
  });
  return {
    contractId: input.contractId,
    callFunction: { name: input.method },
    argsXdr: args.map((arg) => arg.toXDR("base64")),
    args: input.args.map(({ type, value }) => ({ type, value })),
  };
}
export function normalizeBalances(data, session) {
  if (
    !data?.success ||
    data.network !== session.network ||
    data.walletAddress !== session.account ||
    !Array.isArray(data.tokens) ||
    data.tokens.length > 100
  )
    throw fail(502, "Balances could not be verified. Please refresh.");
  const seen = new Set();
  return data.tokens.map((t) => {
    if (
      !StrKey.isValidContract(t.contract || "") ||
      seen.has(t.contract) ||
      !Number.isInteger(t.decimals) ||
      t.decimals < 0 ||
      t.decimals > 18
    )
      throw fail(502, "The asset list could not be verified.");
    seen.add(t.contract);
    const available =
      t.balanceStatus === "fresh" &&
      typeof t.atomicBalance === "string" &&
      /^(0|[1-9][0-9]*)$/.test(t.atomicBalance) &&
      t.atomicBalance.length <= 39;
    return {
      contract: t.contract,
      symbol: String(t.symbol || "Token").slice(0, 20),
      decimals: t.decimals,
      atomicBalance: available ? t.atomicBalance : null,
      balance: available ? decimalAmount(t.atomicBalance, t.decimals) : null,
      status: available ? "available" : "unavailable",
    };
  });
}
export class WalletService {
  constructor({ config, rpcUrl, transport = fetch, assetCatalog = null, clock = Date.now }) {
    this.assetCatalog = assetCatalog;
    this.metadata = new Map();
    this.clock = clock;
    this.config = config;
    this.rpcUrl = rpcUrl;
    this.transport = transport;
    this.passphrase = Networks[config.network];
  }
  async rpc(method, params) {
    let response;
    try {
      response = await this.transport(this.rpcUrl, {
        method: "POST",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(15000),
      });
      const data = await response.json();
      if (!response.ok || data.error || !data.result) throw new Error();
      return data.result;
    } catch {
      throw fail(
        503,
        "The Stellar network is unavailable. Please try again shortly.",
      );
    }
  }
  async checkNetwork() {
    const result = await this.rpc("getNetwork", {});
    if (result.passphrase !== this.passphrase)
      throw fail(503, "The wallet network could not be verified.");
  }
  async balances(session, { sessionValidated = false, asset, freshMetadata = false } = {}) {
    if (session.credentialId && this.direct)
      return this.direct.balances(session, { sessionValidated, asset, freshMetadata });
    if (this.assetCatalog) return this.assetBalances(session, { asset, freshMetadata });
    if (!session.username)
      throw fail(409, "Sign in again to load your assets.");
    const url = new URL("/api/wallet/tokens", this.config.apiUrl);
    url.search = new URLSearchParams({
      network: session.network,
      walletAddress: session.account,
      username: session.username,
    }).toString();
    let data;
    try {
      const res = await this.transport(url, {
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          "x-socketfi-client-id": this.config.clientId,
        },
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new Error();
      data = await res.json();
    } catch {
      throw fail(503, "Your assets could not be loaded. Please refresh.");
    }
    return normalizeBalances(data, session);
  }
  async assetBalances(session, { asset, freshMetadata = false } = {}) {
    if (session.network !== this.config.network) throw fail(409, "The wallet network could not be verified.");
    const catalog = this.assetCatalog || this.direct?.assets.map(contract => ({ contract, symbol: "Token" })) || [];
    const selected = asset ? catalog.filter(a => a.contract === asset) : catalog;
    if (asset && selected.length !== 1) throw fail(400, "This asset is not supported by this application.");
    // One verified network check per batch. Balances are always read live.
    await this.checkNetwork();
    const readAsset = async item => {
      const { contract } = item;
      try {
        const call = (method, args = []) => this.read({ contractId: contract, method, args }, { networkVerified: true });
        const key = `${session.network}:${contract}`;
        const cached = this.metadata.get(key);
        const metadata = !freshMetadata && cached?.expiresAt > this.clock()
          ? Promise.resolve(cached)
          : Promise.all([call("decimals"), call("symbol")]).then(([d, s]) => {
              if (!Number.isInteger(d.value) || d.value < 0 || d.value > 18 || typeof s.value !== "string" || !s.value.length) throw new Error();
              const value = { decimals: d.value, symbol: item.symbol === "Token" ? s.value.slice(0, 20) : item.symbol, expiresAt: this.clock() + 300000 };
              if (this.metadata.size >= 20 && !this.metadata.has(key)) this.metadata.delete(this.metadata.keys().next().value);
              this.metadata.set(key, value);
              return value;
            });
        const [b, m] = await Promise.all([call("balance", [{ type: "address", value: session.account }]), metadata]);
        if (!/^(0|[1-9][0-9]*)$/.test(String(b.value)) || BigInt(b.value) >= 1n << 127n) throw new Error();
        return { contract, symbol: m.symbol, decimals: m.decimals, atomicBalance: String(b.value), balance: decimalAmount(b.value, m.decimals), status: "available" };
      } catch {
        return { contract, symbol: item.symbol, decimals: null, atomicBalance: null, balance: null, status: "unavailable" };
      }
    };
    // Bound fan-out for larger project catalogs; keep stable display order.
    const results = new Array(selected.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(4, selected.length) }, async () => {
      while (next < selected.length) {
        const index = next++;
        results[index] = await readAsset(selected[index]);
      }
    }));
    return results;
  }
  async receive(session) {
    return {
      account: session.account,
      network: session.network,
      qr: await QRCode.toDataURL(session.account, {
        margin: 2,
        width: 300,
        errorCorrectionLevel: "M",
      }),
    };
  }
  async prepare(input, session) {
    if (input.kind === "withdraw") {
      if (
        !StrKey.isValidContract(input.destination || "") &&
        !StrKey.isValidEd25519PublicKey(input.destination || "")
      )
        throw fail(400, "Enter a valid Stellar wallet address.");
      if (input.destination === session.account)
        throw fail(400, "Choose a different destination wallet.");
      const assets = await this.balances(session, { asset: input.asset, freshMetadata: true });
      const asset = assets.find((a) => a.contract === input.asset);
      if (!asset || asset.atomicBalance === null)
        throw fail(409, "Refresh your asset balance before continuing.");
      const amount = atomicAmount(input.amount, asset.decimals);
      if (amount > BigInt(asset.atomicBalance))
        throw fail(400, "The amount is higher than your available balance.");
      const call = contractCall({
        contractId: asset.contract,
        method: "transfer",
        args: [
          { type: "address", value: session.account },
          { type: "address", value: input.destination },
          { type: "i128", value: amount.toString() },
        ],
      });
      return {
        ...call,
        kind: "withdraw",
        label: `Withdraw ${decimalAmount(amount, asset.decimals)} ${asset.symbol}`,
        destination: input.destination,
        amount: decimalAmount(amount, asset.decimals),
        symbol: asset.symbol,
      };
    }
    if (input.kind !== "contract")
      throw fail(400, "Choose a supported wallet action.");
    return {
      ...contractCall(input),
      kind: "contract",
      label: `Call ${input.method}`,
    };
  }
  async read(input, { networkVerified = false } = {}) {
    const call = contractCall(input);
    if (!networkVerified) await this.checkNetwork();
    // Simulation only: no funded signer or secret is used, and nothing is submitted.
    const source = new Account(
      StrKey.encodeEd25519PublicKey(Buffer.alloc(32)),
      "0",
    );
    const tx = new TransactionBuilder(source, {
      fee: "100",
      networkPassphrase: this.passphrase,
    })
      .addOperation(
        new Contract(call.contractId).call(
          call.callFunction.name,
          ...call.argsXdr.map((value) => xdr.ScVal.fromXDR(value, "base64")),
        ),
      )
      .setTimeout(60)
      .build();
    const result = await this.rpc("simulateTransaction", {
      transaction: tx.toXDR(),
    });
    if (result.error || !result.results?.[0]?.xdr)
      throw fail(
        400,
        "This contract call could not be simulated. Check the function and arguments.",
      );
    const native = scValToNative(
      xdr.ScVal.fromXDR(result.results[0].xdr, "base64"),
    );
    return {
      value: JSON.parse(
        JSON.stringify(native, (_key, value) =>
          typeof value === "bigint" ? value.toString() : value,
        ),
      ),
      simulated: true,
    };
  }
  async transaction(hash, operation, session, reconciliation) {
    if (!/^[a-f0-9]{64}$/i.test(hash))
      throw fail(400, "The transaction reference is invalid.");
    await this.checkNetwork();
    const result = await this.rpc("getTransaction", { hash });
    if (result.status === "NOT_FOUND") {
      // NOT_FOUND is not failure. Expiry is conclusive only if RPC retains the
      // entire possible inclusion range and its latest closed ledger is past
      // this exact transaction's maximum time. Never infer from the local clock.
      const first = reconciliation?.firstLedger;
      const maxTime = reconciliation?.maxTime;
      const latestTime = result.latestLedgerCloseTime;
      const positiveTime = value => /^(?:[1-9][0-9]{0,19})$/.test(String(value));
      const expired = Number.isSafeInteger(first) && first > 0 &&
        Number.isSafeInteger(result.oldestLedger) && result.oldestLedger > 0 &&
        Number.isSafeInteger(result.latestLedger) && result.latestLedger >= first &&
        result.oldestLedger <= first && positiveTime(maxTime) && positiveTime(latestTime) &&
        BigInt(latestTime) > BigInt(maxTime);
      return { status: expired ? "expired" : "unknown", txHash: hash };
    }
    if (
      !["SUCCESS", "FAILED"].includes(result.status) ||
      typeof result.envelopeXdr !== "string"
    )
      throw fail(502, "The transaction outcome is not available yet.");
    const parsed = TransactionBuilder.fromXDR(
      result.envelopeXdr,
      this.passphrase,
    );
    const tx = parsed.innerTransaction || parsed;
    if (
      Buffer.from(parsed.hash()).toString("hex") !== hash.toLowerCase() ||
      tx.operations.length !== 1
    )
      throw fail(409, "This transaction does not match your request.");
    const op = tx.operations[0];
    const expected = new Contract(operation.contractId).call(
      operation.callFunction.name,
      ...operation.argsXdr.map((x) => xdr.ScVal.fromXDR(x, "base64")),
    );
    if (
      op.type !== "invokeHostFunction" ||
      op.func.toXDR("base64") !==
        expected.body.value.hostFunction.toXDR("base64")
    )
      throw fail(409, "This transaction does not match your request.");
    if (
      operation.kind === "withdraw" &&
      result.status === "SUCCESS" &&
      !(op.auth || []).some((a) => {
        try {
          return (
            Address.fromScAddress(
              getAddressCredentials(a.credentials).address,
            ).toString() === session.account
          );
        } catch {
          return false;
        }
      })
    )
      throw fail(409, "This transaction does not authorize your account.");
    return {
      status: result.status === "SUCCESS" ? "confirmed" : "failed",
      txHash: hash,
    };
  }
}
