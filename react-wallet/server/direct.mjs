import { randomBytes, createHash } from "node:crypto";
import { suggestWalletName } from "../shared/passkey-name.mjs";
import { readFile, mkdir, writeFile, rename } from "node:fs/promises";
import { dirname } from "node:path";
import * as webauthn from "@simplewebauthn/server";
import cbor from "cbor";
import { p256 } from "@noble/curves/p256";
import {
  Address,
  Asset,
  Contract,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  authorizeEntry,
  buildAuthorizationEntryPreimage,
  hash,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { fail, getAddressCredentials } from "./wallet.mjs";

const digest = (value) => createHash("sha256").update(value).digest("hex");
const random = () => randomBytes(32).toString("hex");
const denied = () =>
  fail(401, "Your passkey could not be verified. Please sign in again.");
const sameOrigins = (a, b) =>
  Array.isArray(a) &&
  JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
export function passkeyProof(response) {
  return {
    type: "Passkey",
    signature: p256.Signature.fromDER(
      Buffer.from(response.response.signature, "base64url"),
    )
      .normalizeS()
      .toCompactHex(),
    authenticatorData: Buffer.from(
      response.response.authenticatorData,
      "base64url",
    ).toString("hex"),
    clientDataJson: Buffer.from(
      response.response.clientDataJSON,
      "base64url",
    ).toString("hex"),
  };
}
export function proofScVal(proof) {
  return xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("Passkey"),
    xdr.ScVal.scvMap(
      [
        ["authenticator_data", proof.authenticatorData],
        ["client_data_json", proof.clientDataJson],
        ["signature", proof.signature],
      ].map(
        ([key, value]) =>
          new xdr.ScMapEntry({
            key: xdr.ScVal.scvSymbol(key),
            val: xdr.ScVal.scvBytes(Buffer.from(value, "hex")),
          }),
      ),
    ),
  ]);
}
// Public credentials/counters and pending envelopes are confidential server data.
// A single process owns this file; replace with transactional storage before scaling.
export async function openDirectStore(path, scope) {
  let data = { scope, credentials: [] };
  try {
    data = JSON.parse(await readFile(path, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT")
      throw new Error("Restore the direct wallet store before starting.");
  }
  if (
    data.scope !== scope ||
    !Array.isArray(data.credentials) ||
    data.credentials.length > 5000
  )
    throw new Error(
      "Direct wallet storage does not match this project and network.",
    );
  let queue = Promise.resolve();
  return {
    data,
    save() {
      const snapshot = JSON.stringify(data);
      const next = queue.then(async () => {
        await mkdir(dirname(path), { recursive: true, mode: 0o700 });
        await writeFile(path + ".tmp", snapshot, { mode: 0o600 });
        await rename(path + ".tmp", path);
      });
      queue = next.catch(() => {});
      return next;
    },
  };
}
export class DirectWallet {
  constructor({
    config,
    tenants,
    wallet,
    store,
    sponsor,
    maxFee = "10000000",
    assets = [],
    writeContracts = [],
    verifier = webauthn,
    clock = Date.now,
    server,
  }) {
    this.config = config;
    this.tenants = tenants;
    this.wallet = wallet;
    this.store = store;
    // The optional server secret is the only sponsor-selection setting.
    // A supplied invalid secret fails startup; it never falls back to managed.
    this.sponsor = null;
    try {
      if (sponsor != null && typeof sponsor !== "string") throw new Error();
      const secret = sponsor?.trim();
      if (secret) this.sponsor = Keypair.fromSecret(secret);
    } catch {
      throw new Error("Set a valid server-only SOCKETFI_SPONSOR_SECRET or leave it empty for managed sponsorship.");
    }
    if (!/^[1-9][0-9]*$/.test(maxFee) || BigInt(maxFee) > 4294967295n)
      throw new Error("Set a valid SOCKETFI_MAX_FEE_STROOPS.");
    this.maxFee = BigInt(maxFee);
    this.verifier = verifier;
    this.clock = clock;
    this.server = server || new rpc.Server(wallet.rpcUrl);
    this.challenges = new Map();
    this.onboarding = new Map();
    this.locks = new Set();
    this.pending = new Map();
    this.writeContracts = new Set(writeContracts);
    if (
      writeContracts.length > 100 ||
      writeContracts.some((a) => !StrKey.isValidContract(a))
    )
      throw new Error("Configure valid sponsored contract addresses.");
    this.assets = [...new Set(wallet.assetCatalog ? wallet.assetCatalog.map(a => a.contract) : [Asset.native().contractId(Networks[config.network]), ...assets])];
    if (
      this.assets.length > 20 ||
      this.assets.some((a) => !StrKey.isValidContract(a))
    )
      throw new Error("Configure up to 20 valid asset contracts.");
    this.context = {
      network: config.network,
      tenantId: config.tenantId,
      rpId: config.rpId,
      origins: [config.appOrigin],
      localDevelopment: config.localDevelopment,
    };
  }
  async locked(key, work) {
    if (this.locks.has(key))
      throw fail(
        409,
        "This request is already being processed. Check its status before trying again.",
      );
    this.locks.add(key);
    try {
      return await work();
    } finally {
      this.locks.delete(key);
    }
  }
  async sponsorAddress() {
    if (this.sponsor) return this.sponsor.publicKey();
    const result = await this.tenants.managedSponsor(this.config.tenantId);
    if (result.id !== this.config.tenantId || result.network !== this.config.network || result.status !== "active" ||
        !StrKey.isValidEd25519PublicKey(result.sponsor?.publicKey || "")) throw fail(503, "Managed sponsorship is unavailable.");
    return result.sponsor.publicKey;
  }
  managedChallenge(row, tx, nonce) {
    return Buffer.from(digest(JSON.stringify(["SocketFiManagedSponsorV1", this.config.clientId, this.config.network,
      row.account, row.operationId, nonce, tx.source, tx.sequence, tx.timeBounds.maxTime,
      tx.operations[0].func.toXDR("base64"), String(this.maxFee)])), "hex").toString("base64url");
  }
  async policy() {
    const t = await this.tenants.status(this.config.tenantId);
    if (
      t.id !== this.config.tenantId ||
      t.network !== this.config.network ||
      t.status !== "active" ||
      !t.onChain ||
      t.config.rpId !== this.config.rpId ||
      !t.config.origins.includes(this.config.appOrigin) ||
      Boolean(t.config.localDevelopment) !== this.config.localDevelopment
    )
      throw fail(
        503,
        "Wallet creation is unavailable on this domain. Please contact support.",
      );
    if (t.config.authority !== await this.sponsorAddress())
      throw fail(503, "Wallet creation is temporarily unavailable.");
    return t;
  }
  async binding(row, nonce) {
    const r = await this.tenants.accountBinding(
        this.config.tenantId,
        row.operationId,
      ),
      a = r.authorization;
    if (
      r.network !== this.config.network ||
      r.tenantId !== this.config.tenantId ||
      r.id !== row.operationId ||
      r.status !== "active" ||
      !r.recoveryReady ||
      !a ||
      a.account !== r.account ||
      (row.account && row.account !== r.account) ||
      a.bindings?.passkey !== row.publicKey ||
      a.policy?.rpId !== this.config.rpId ||
      !sameOrigins(a.policy.origins, row.origins) ||
      !a.policy.origins.includes(this.config.appOrigin) ||
      !/^(0|[1-9][0-9]*)$/.test(a.authConfigNonce) ||
      (nonce !== undefined && nonce !== a.authConfigNonce)
    )
      throw denied();
    return a;
  }
  async validateSession(session) {
    const row = this.store.data.credentials.find(
      (c) => c.id === session.credentialId && c.account === session.account,
    );
    if (
      !row ||
      session.network !== this.config.network ||
      session.expiresAt <= this.clock()
    )
      throw denied();
    await this.binding(row, session.authConfigNonce);
    return row;
  }
  issue(
    browser,
    purpose,
    values = {},
    challenge = randomBytes(32).toString("base64url"),
  ) {
    for (const [id, c] of this.challenges)
      if (c.expiresAt <= this.clock()) this.challenges.delete(id);
    if (this.challenges.size >= 1000)
      throw fail(503, "Please try again shortly.");
    const id = random();
    this.challenges.set(id, {
      browser,
      purpose,
      ...values,
      challenge,
      expiresAt: this.clock() + 180000,
    });
    return { id, challenge };
  }
  consume(browser, id, purpose) {
    const c = this.challenges.get(id);
    if (
      !c ||
      c.browser !== browser ||
      c.purpose !== purpose ||
      c.expiresAt <= this.clock()
    )
      throw denied();
    this.challenges.delete(id);
    return c;
  }
  async options(row, challenge) {
    return this.verifier.generateAuthenticationOptions({
      rpID: this.config.rpId,
      challenge: Buffer.from(challenge, "base64url"),
      userVerification: "required",
      ...(row
        ? {
            allowCredentials: [{ id: row.id, type: "public-key" }],
          }
        : {}),
    });
  }
  clearOnboarding(browser) { this.onboarding.delete(browser); }
  async start(browser, action, name) {
    this.clearOnboarding(browser);
    if (!["signup", "signin"].includes(action))
      throw fail(400, "Choose create wallet or sign in.");
    // A cancelled registration may be retried in the same browser with its label.
    const nameTaken = value => this.store.data.credentials.some(row => row.passkeyName === value) ||
      [...this.challenges.values()].some(row => row.passkeyName === value && row.browser !== browser && row.expiresAt > this.clock());
    let label;
    if (action === "signup") {
      if (name !== undefined && typeof name !== "string") throw fail(400, "Enter a wallet name.");
      if (name === undefined) {
        for (let attempt = 0; attempt < 20; attempt++) {
          name = suggestWalletName(this.config.appName);
          if (!nameTaken(name)) break;
        }
      }
      label = name.normalize("NFKC").trim().replace(/\s+/g, " ");
      if (!label || Array.from(label).length > 32 || Buffer.byteLength(label, "utf8") > 48 || /[\p{Cc}\p{Cf}]/u.test(label))
        throw fail(400, "Choose a short wallet name, up to 32 characters, without special control characters.");
    }
    if (action === "signup" && nameTaken(label))
      throw fail(409, "A passkey already uses this name. Choose another name or sign in.");
    const c = this.issue(browser, action);
    if (action === "signin")
      return {
        step: "signin",
        challengeId: c.id,
        context: this.context,
        options: await this.options(null, c.challenge),
      };
    const passkeyName = label;
    Object.assign(this.challenges.get(c.id), { label, passkeyName });
    try {
      const tenant = await this.policy();
      Object.assign(this.challenges.get(c.id), { origins: tenant.config.origins, label, passkeyName });
      const options = await this.verifier.generateRegistrationOptions({
        rpName: this.config.appName,
        rpID: this.config.rpId,
        userID: randomBytes(32),
        userName: passkeyName,
        userDisplayName: passkeyName,
        challenge: Buffer.from(c.challenge, "base64url"),
        supportedAlgorithmIDs: [-7],
        attestationType: "none",
        authenticatorSelection: {
          residentKey: "required",
          userVerification: "required",
        },
      });
      return {
        step: "signup",
        challengeId: c.id,
        context: this.context,
        options,
      };
    } catch (error) {
      this.challenges.delete(c.id);
      throw error;
    }
  }
  async assertion(row, challenge, response) {
    if (!row || response?.id !== row.id) throw denied();
    return this.locked(`credential:${row.id}`, async () => {
      const result = await this.verifier.verifyAuthenticationResponse({
        response,
        expectedChallenge: challenge,
        expectedOrigin: [this.config.appOrigin],
        expectedRPID: this.config.rpId,
        requireUserVerification: true,
        credential: {
          id: row.id,
          publicKey: Buffer.from(row.cose, "base64"),
          counter: row.counter,
        },
      });
      if (!result.verified || !result.authenticationInfo) throw denied();
      row.counter = result.authenticationInfo.newCounter;
      await this.store.save();
      return passkeyProof(response);
    });
  }
  async verified(browser, input) {
    const c = this.consume(browser, input.challengeId, input.step);
    return this.locked("identity", async () => {
      let row;
      if (input.step === "signup") {
        const r = await this.verifier.verifyRegistrationResponse({
          response: input.response,
          expectedChallenge: c.challenge,
          expectedOrigin: [this.config.appOrigin],
          expectedRPID: this.config.rpId,
          requireUserVerification: true,
          supportedAlgorithmIDs: [-7],
        });
        if (!r.verified || !r.registrationInfo) throw denied();
        const info = r.registrationInfo,
          key = cbor.decodeFirstSync(info.credential.publicKey);
        if (
          !(key instanceof Map) ||
          key.get(1) !== 2 ||
          key.get(3) !== -7 ||
          key.get(-1) !== 1 ||
          key.get(-2)?.length !== 32 ||
          key.get(-3)?.length !== 32
        )
          throw denied();
        const id = info.credential.id;
        if (
          this.store.data.credentials.some((c) => c.id === id) ||
          this.store.data.credentials.length >= 5000
        )
          throw fail(
            409,
            "Sign in with your existing passkey or contact support.",
          );
        row = {
          id,
          cose: Buffer.from(info.credential.publicKey).toString("base64"),
          counter: info.credential.counter,
          publicKey: Buffer.concat([
            Buffer.from([4]),
            key.get(-2),
            key.get(-3),
          ]).toString("hex"),
          origins: c.origins,
          label: c.label,
          passkeyName: c.passkeyName,
          requestId: random(),
        };
        this.store.data.credentials.push(row);
        await this.store.save();
      } else {
        row = this.store.data.credentials.find(
          (r) => r.id === input.response?.id,
        );
        await this.assertion(row, c.challenge, input.response);
        if (input.step === "creation")
          return this.submitCreation(browser, row, input.response, c);
        if (input.step !== "signin") throw denied();
      }
      if (row.account) return this.session(row);
      this.rememberOnboarding(browser, row);
      return { step: "preparing" };
    });
  }
  rememberOnboarding(browser, row) {
    for (const [key, flow] of this.onboarding)
      if (flow.expiresAt <= this.clock()) this.onboarding.delete(key);
    if (!this.onboarding.has(browser) && this.onboarding.size >= 1000)
      throw fail(503, "Please try again shortly.");
    const previous = this.onboarding.get(browser);
    this.onboarding.set(browser, { credentialId: row.id,
      expiresAt: previous?.credentialId === row.id ? previous.expiresAt : this.clock() + 900000 });
  }
  async continueOnboarding(browser) {
    const flow = this.onboarding.get(browser);
    if (!flow || flow.expiresAt <= this.clock())
      throw fail(401, "Sign in with the same passkey to continue your wallet setup.");
    const row = this.store.data.credentials.find(r => r.id === flow.credentialId);
    if (!row) throw denied();
    return this.locked("identity", async () => {
      const result = row.account ? await this.session(row) : await this.creation(browser, row);
      if (result.session) this.onboarding.delete(browser);
      return result;
    });
  }
  async session(row) {
    const a = await this.binding(row);
    row.account = a.account;
    delete row.envelope;
    await this.store.save();
    return {
      session: {
        account: a.account,
        network: this.config.network,
        credentialId: row.id,
        authConfigNonce: a.authConfigNonce,
        expiresAt: this.clock() + 3600000,
      },
    };
  }
  checkCreation(r, row) {
    if (
      r.id !== row.operationId ||
      r.tenantId !== this.config.tenantId ||
      r.network !== this.config.network ||
      !StrKey.isValidContract(r.factory)
    )
      throw fail(502, "The wallet creation response could not be verified.");
    return r;
  }
  async creation(browser, row) {
    this.rememberOnboarding(browser, row);
    const tenant = await this.policy();
    let r;
    if (row.started)
      r = await this.tenants.accountStatus(
        this.config.tenantId,
        row.operationId,
      );
    else {
      // A stable request ID survives a lost response. The API derives its own
      // operation ID from project/network/tenant/request; they are not identical.
      row.requestId ||= row.operationId || random();
      await this.store.save();
      r = await this.tenants.createAccount(this.config.tenantId, {
        requestId: row.requestId,
        owner: { type: "Passkey", key: row.publicKey },
        guardians: this.config.guardians.split(/[\s,]+/).filter(Boolean),
      });
      const expectedId = digest(JSON.stringify(["SOCKETFI_TENANT_ACCOUNT_V1", this.config.clientId, this.config.network, this.config.tenantId, row.requestId]));
      if (r.id !== expectedId) throw fail(502, "The wallet creation response could not be verified.");
      row.operationId = r.id;
      this.checkCreation(r, row);
      row.started = true;
      await this.store.save();
    }
    this.checkCreation(r, row);
    if (r.status === "active" && r.recoveryReady) return this.session(row);
    if (!this.sponsor && r.status === "submitted") {
      r = this.checkCreation(await this.tenants.submitManagedAccount(this.config.tenantId, row.operationId), row);
      if (r.status === "active" && r.recoveryReady) return this.session(row);
    }
    if (row.envelope && !["active", "failed", "expired"].includes(r.status)) {
      r = this.checkCreation(
        await this.tenants.submitAccount(
          this.config.tenantId,
          row.operationId,
          row.envelope,
        ),
        row,
      );
      if (r.status === "active" && r.recoveryReady) return this.session(row);
    }
    if (r.status === "expired")
      throw Object.assign(fail(409,
        "This wallet-creation approval has expired. Keep your passkey. Contact support to renew setup rather than creating another passkey."), { code: "CREATION_EXPIRED" });
    if (r.status === "failed")
      throw Object.assign(fail(409,
        "Wallet creation failed. Keep your passkey and contact support before starting another creation request."), { code: "CREATION_FAILED" });
    if (
      ["submitted", "activating"].includes(r.status) ||
      row.envelope
    )
      return {
        pending: true, phase: r.status === "activating" ? "recovery" : "confirmation",
        message:
          "Your wallet is being confirmed. Sign in with the same passkey to check its progress.",
      };
    r = this.checkCreation(
      await this.tenants.prepareAccount(this.config.tenantId, row.operationId),
      row,
    );
    if (
      !/^[0-9a-f]{64}$/.test(r.challenge || "") ||
      r.request?.owner?.key !== row.publicKey ||
      r.request?.tenantId !== this.config.tenantId ||
      r.factory !== tenant.factory
    )
      throw fail(502, "The wallet approval could not be verified.");
    const c = this.issue(
      browser,
      "creation",
      { credentialId: row.id, factory: r.factory, request: r.request },
      Buffer.from(r.challenge, "hex").toString("base64url"),
    );
    return {
      step: "creation",
      challengeId: c.id,
      context: this.context,
      options: await this.options(row, c.challenge),
    };
  }
  async submitCreation(browser, row, response, challenge) {
    if (challenge.credentialId !== row.id) throw denied();
    return this.locked("sponsor", async () => {
      await this.policy();
      await this.wallet.checkNetwork();
      if (!this.sponsor) {
        const result = this.checkCreation(await this.tenants.submitManagedAccount(
          this.config.tenantId, row.operationId, passkeyProof(response)), row);
        if (result.status === "active" && result.recoveryReady) return this.session(row);
        return { pending: true, phase: result.status === "activating" ? "recovery" : "confirmation", message: "Your wallet is being confirmed. Continue with the same passkey to check its progress." };
      }
      const r = this.checkCreation(
        await this.tenants.buildAccount(
          this.config.tenantId,
          row.operationId,
          passkeyProof(response),
        ),
        row,
      );
      if (
        r.factory !== challenge.factory ||
        JSON.stringify(r.request) !== JSON.stringify(challenge.request)
      )
        throw fail(409, "Wallet creation changed. Sign in again to review it.");
      const operation = xdr.Operation.fromXDR(r.operationXdr, "base64");
      const invoke = operation.body.value?.hostFunction;
      if (
        operation.sourceAccount ||
        operation.body.type !== "invokeHostFunction" ||
        invoke?.type !== "hostFunctionTypeInvokeContract" ||
        Address.fromScAddress(invoke.value.contractAddress).toString() !==
          challenge.factory ||
        String(invoke.value.functionName) !== "create_tenant_account"
      )
        throw fail(409, "The deployment request could not be verified.");
      // The API cannot substitute a different account owner, policy, expiry or guardian set.
      const encoded = scValToNative(invoke.value.args[0]),
        proofs = scValToNative(invoke.value.args[1]);
      const expected = challenge.request,
        proof = passkeyProof(response);
      const hex = (value) =>
        value instanceof Uint8Array ? Buffer.from(value).toString("hex") : null;
      if (
        invoke.value.args.length !== 2 ||
        hex(encoded.tenant_id) !== expected.tenantId ||
        encoded.policy_version !== expected.policyVersion ||
        String(encoded.tenant_revision) !== expected.tenantRevision ||
        encoded.owner?.[0] !== "Passkey" ||
        hex(encoded.owner[1]) !== row.publicKey ||
        hex(encoded.nonce) !== expected.nonce ||
        encoded.live_until_ledger !== expected.liveUntilLedger ||
        JSON.stringify(encoded.guardians) !==
          JSON.stringify(expected.guardians) ||
        JSON.stringify(encoded.bls_keys?.map(hex)) !==
          JSON.stringify(expected.blsKeys) ||
        proofs.owner?.[0] !== "Passkey" ||
        hex(proofs.owner?.[1]?.signature) !== proof.signature ||
        hex(proofs.owner?.[1]?.authenticator_data) !==
          proof.authenticatorData ||
        hex(proofs.owner?.[1]?.client_data_json) !== proof.clientDataJson ||
        JSON.stringify(proofs.bls_keys?.map((p) => hex(p.key))) !==
          JSON.stringify(expected.blsKeys)
      )
        throw fail(
          409,
          "The deployment operation does not match your wallet approval.",
        );
      let tx = await this.build(operation);
      const sim = await this.simulate(tx);
      const expiry = sim.latestLedger + 50;
      const entries = [];
      for (const entry of sim.result?.auth || []) {
        const address = getAddressCredentials(entry.credentials);
        if (
          address &&
          Address.fromScAddress(address.address).toString() !==
            this.sponsor.publicKey()
        )
          throw fail(409, "An unexpected deployment signer was requested.");
        entries.push(
          await authorizeEntry(
            entry,
            this.sponsor,
            expiry,
            this.wallet.passphrase,
          ),
        );
      }
      tx = this.withAuth(tx, entries);
      tx = await this.assemble(tx);
      tx.sign(this.sponsor);
      row.envelope = tx.toXDR();
      await this.store.save();
      const result = this.checkCreation(
        await this.tenants.submitAccount(
          this.config.tenantId,
          row.operationId,
          row.envelope,
        ),
        row,
      );
      if (result.status === "active" && result.recoveryReady)
        return this.session(row);
      return {
        pending: true, phase: result.status === "activating" ? "recovery" : "confirmation",
        message:
          "Your wallet is being confirmed. Sign in with the same passkey to check its progress.",
      };
    });
  }
  async build(operation) {
    const source = await this.server.getAccount(await this.sponsorAddress());
    return new TransactionBuilder(source, {
      fee: "100",
      networkPassphrase: this.wallet.passphrase,
    })
      .addOperation(operation)
      .setTimeout(120)
      .build();
  }
  async simulate(tx, mode = "record") {
    const sim = await this.server.simulateTransaction(tx, undefined, mode);
    if (!rpc.Api.isSimulationSuccess(sim) || sim.restorePreamble)
      throw fail(
        400,
        "This transaction could not be simulated. Check the call or restore archived contract data first.",
      );
    if (
      !Number.isInteger(sim.latestLedger) ||
      BigInt(sim.minResourceFee) + 100n > this.maxFee
    )
      throw fail(
        400,
        "The estimated network fee exceeds this application's transaction limit.",
      );
    return sim;
  }
  withAuth(tx, auth) {
    return TransactionBuilder.cloneFrom(tx)
      .clearOperations()
      .addOperation(
        Operation.invokeHostFunction({ func: tx.operations[0].func, auth }),
      )
      .build();
  }
  async assemble(tx) {
    const sim = await this.simulate(tx, "enforce"),
      assembled = rpc.assembleTransaction(tx, sim).build();
    if (BigInt(assembled.fee) > this.maxFee)
      throw fail(
        400,
        "The network fee exceeds this application's transaction limit.",
      );
    return assembled;
  }
  async balances(session, { sessionValidated = false, ...options } = {}) {
    if (!sessionValidated) await this.validateSession(session);
    return this.wallet.assetBalances(session, options);
  }
  async authorize(op, session) {
    return this.locked("sponsor", async () => {
      if (
        op.request.kind !== "withdraw" &&
        !this.writeContracts.has(op.request.contractId)
      )
        throw fail(
          403,
          "This application does not sponsor transactions to this contract. Contact support to enable it.",
        );
      const row = await this.validateSession(session);
      await this.wallet.checkNetwork();
      const call = new Contract(op.request.contractId).call(
        op.request.callFunction.name,
        ...op.request.argsXdr.map((v) => xdr.ScVal.fromXDR(v, "base64")),
      );
      const tx = await this.build(call),
        sim = await this.simulate(tx),
        entries = sim.result?.auth || [];
      // Do not let arbitrary contract calls exercise the application's funding key.
      if (
        entries.some(
          (e) =>
            ![
              "sorobanCredentialsAddress",
              "sorobanCredentialsAddressV2",
            ].includes(e.credentials.type) ||
            Address.fromScAddress(
              getAddressCredentials(e.credentials).address,
            ).toString() !== session.account,
        ) ||
        entries.length > 8
      )
        throw fail(
          400,
          "This call requires another signer and cannot be approved by this wallet alone.",
        );
      let expiry = sim.latestLedger + 50;
      const digests = entries.length
        ? entries.map((e) =>
            Buffer.from(
              hash(
                buildAuthorizationEntryPreimage(
                  e,
                  expiry,
                  this.wallet.passphrase,
                ).toXDR(),
              ),
            ).toString("base64url"),
          )
        : [
            Buffer.from(
              digest(
                JSON.stringify([
                  "SocketFiClientApprovalV1",
                  this.config.clientId,
                  session.network,
                  session.account,
                  op.id,
                  tx.toXDR(),
                  session.authConfigNonce,
                ]),
              ),
              "hex",
            ).toString("base64url"),
          ];
      let authorizationId;
      if (entries.length > 1) throw fail(400, "This call needs multiple account authorizations. Use a supported single-authorization call.");
      if (!this.sponsor && entries.length === 1) {
        const prepared = this.checkCreation(await this.tenants.prepareSponsorship(this.config.tenantId, row.operationId, {
          transaction: tx.toXDR(), maxFee: String(this.maxFee),
        }), row).sponsorshipAuthorization;
        if (!prepared || !/^[0-9a-f]{64}$/.test(prepared.id) || prepared.authConfigNonce !== session.authConfigNonce ||
            !Number.isSafeInteger(prepared.expiresAt) || prepared.expiresAt <= this.clock() || prepared.expiresAt > this.clock() + 95000) throw fail(409, "This approval changed. Review the transaction again.");
        let entry;
        try { entry = xdr.SorobanAuthorizationEntry.fromXDR(prepared.entry, "base64"); } catch { throw fail(502, "The account authorization could not be verified."); }
        const credentials = getAddressCredentials(entry.credentials);
        if (!credentials || Address.fromScAddress(credentials.address).toString() !== session.account ||
            entry.rootInvocation.toXDR("base64") !== entries[0].rootInvocation.toXDR("base64")) throw fail(502, "The account authorization does not match your transaction.");
        expiry = credentials.signatureExpirationLedger;
        if (!Number.isInteger(expiry) || expiry <= sim.latestLedger || expiry > sim.latestLedger + 100) throw fail(409, "This approval expired. Review the transaction again.");
        const challenge = Buffer.from(hash(buildAuthorizationEntryPreimage(entry, expiry, this.wallet.passphrase).toXDR())).toString("base64url");
        if (challenge !== prepared.challenge) throw fail(502, "The account authorization could not be verified.");
        entries.splice(0, entries.length, entry); digests.splice(0, digests.length, challenge);
        authorizationId = prepared.id;
      } else if (!this.sponsor) {
        digests.splice(0, digests.length, this.managedChallenge(row, tx, session.authConfigNonce));
      }
      this.pending.set(op.id, {
        tx,
        entries,
        expiry,
        digests,
        authorizationId,
        credentialId: row.id,
        authConfigNonce: session.authConfigNonce,
        expiresAt: this.clock() + 90000,
      });
      return {
        direct: true,
        context: this.context,
        approvals: digests.map(() => "Authorize transaction"),
        options: await Promise.all(digests.map((d) => this.options(row, d))),
      };
    });
  }
  cancel(op) {
    if (this.locks.has("sponsor") || op.txHash)
      throw fail(409, "Check this transaction's status before continuing.");
    this.pending.delete(op.id);
  }
  async submit(op, session, responses, persist) {
    return this.locked("sponsor", async () => {
      const p = this.pending.get(op.id);
      this.pending.delete(op.id);
      if (
        !p ||
        p.expiresAt <= this.clock() ||
        session.credentialId !== p.credentialId ||
        session.authConfigNonce !== p.authConfigNonce ||
        !Array.isArray(responses) ||
        responses.length !== p.digests.length
      )
        throw fail(
          409,
          "This approval expired. Cancel it and review a new request.",
        );
      const row = await this.validateSession(session);
      await this.wallet.checkNetwork();
      const proofs = [];
      for (let i = 0; i < responses.length; i++)
        proofs.push(await this.assertion(row, p.digests[i], responses[i]));
      const auth = [];
      for (let i = 0; i < p.entries.length; i++)
        auth.push(
          await authorizeEntry(
            p.entries[i],
            async () => ({
              signatureScVal: proofScVal(proofs[i]),
              address: session.account,
            }),
            p.expiry,
            this.wallet.passphrase,
          ),
        );
      const source = await this.server.getAccount(await this.sponsorAddress());
      if (BigInt(source.sequenceNumber()) + 1n !== BigInt(p.tx.sequence))
        throw fail(
          409,
          "The network request changed. Cancel this approval and review a new request.",
        );
      const latest = await this.server.getLatestLedger();
      if (latest.sequence >= p.expiry)
        throw fail(
          409,
          "This approval expired. Cancel it and review a new request.",
        );
      const tx = await this.assemble(this.withAuth(p.tx, auth));
      // Recheck binding after simulation, before the only network submission.
      await this.validateSession(session);
      if (this.sponsor) tx.sign(this.sponsor);
      op.txHash = Buffer.from(tx.hash()).toString("hex");
      op.reconciliation = { firstLedger: latest.sequence, maxTime: tx.timeBounds.maxTime };
      op.status = "submitting";
      await persist(); // On timeout/restart the hash remains available for reconciliation.
      try {
        if (this.sponsor) {
          const result = await this.server.sendTransaction(tx);
          op.status = ["PENDING", "DUPLICATE"].includes(result.status) ? "submitted" : "unknown";
        }
        else {
          const result = this.checkCreation(await this.tenants.sponsorTransaction(this.config.tenantId, row.operationId, {
            transaction: tx.toXDR(), maxFee: String(this.maxFee),
            ...(p.authorizationId ? { authorizationId: p.authorizationId } : { approval: proofs.at(-1) }),
          }), row);
          if (result.sponsored?.transactionHash !== op.txHash) throw fail(502, "The sponsored transaction response could not be verified.");
          op.status = ["submitted", "confirmed", "failed"].includes(result.sponsored.status) ? result.sponsored.status : "unknown";
        }
      } catch (error) {
        // A timeout or rejected response alone is not proof that no payment was
        // accepted. Keep the exact hash until ledger confirmation or proven expiry.
        op.status = "unknown";
        await persist();
        throw error;
      }
      await persist();
      return { txHash: op.txHash };
    });
  }
}
