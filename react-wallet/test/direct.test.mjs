import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign, createHash } from "node:crypto";
import cbor from "cbor";
import {
  Account,
  Address,
  Contract,
  Keypair,
  Networks,
  SorobanDataBuilder,
  buildAuthorizationEntryPreimage,
  scValToNative,
  hash,
  xdr,
} from "@stellar/stellar-sdk";
import { SocketFiTenantFactory } from "@socketfi/server";
import { DirectWallet, proofScVal, passkeyProof } from "../server/direct.mjs";
import { WalletService, contractCall } from "../server/wallet.mjs";
function fixture() {
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" }),
    jwk = keys.publicKey.export({ format: "jwk" });
  const x = Buffer.from(jwk.x, "base64url"),
    y = Buffer.from(jwk.y, "base64url");
  const account = Address.contract(Buffer.alloc(32, 1)).toString(),
    token = Address.contract(Buffer.alloc(32, 2)).toString();
  const row = {
    id: Buffer.from("fixture-credential").toString("base64url"),
    counter: 0,
    publicKey: Buffer.concat([Buffer.from([4]), x, y]).toString("hex"),
    cose: cbor
      .encode(
        new Map([
          [1, 2],
          [3, -7],
          [-1, 1],
          [-2, x],
          [-3, y],
        ]),
      )
      .toString("base64"),
    account,
    operationId: "bb".repeat(32),
    origins: ["http://localhost:5180"],
  };
  const config = {
    network: "TESTNET",
    tenantId: "aa".repeat(32),
    clientId: "fixture",
    rpId: "localhost",
    appOrigin: row.origins[0],
    localDevelopment: true,
  };
  let binding = {
    id: row.operationId,
    tenantId: config.tenantId,
    network: "TESTNET",
    status: "active",
    recoveryReady: true,
    account,
    authorization: {
      account,
      authConfigNonce: "1",
      bindings: { passkey: row.publicKey },
      policy: { rpId: "localhost", origins: row.origins },
    },
  };
  const sponsor = Keypair.random(),
    wallet = new WalletService({ config, rpcUrl: "https://rpc.example" });
  wallet.checkNetwork = async () => {};
  let entries = [],
    submissions = 0,
    durable = false,
    captured;
  const server = {
    getAccount: async () => new Account(sponsor.publicKey(), "3"),
    getLatestLedger: async () => ({ sequence: 101 }),
    simulateTransaction: async () => ({
      _parsed: true,
      latestLedger: 100,
      minResourceFee: "100",
      transactionData: new SorobanDataBuilder().setResourceFee("100"),
      result: { auth: entries, retval: xdr.ScVal.scvVoid() },
      events: [],
    }),
    sendTransaction: async (tx) => {
      assert.equal(durable, true);
      submissions++;
      captured = tx;
      return { status: "PENDING" };
    },
  };
  const service = new DirectWallet({
    config,
    tenants: { accountBinding: async () => binding },
    wallet,
    sponsor: sponsor.secret(),
    store: { data: { credentials: [row] }, save: async () => {} },
    server,
  });
  const session = {
    account,
    credentialId: row.id,
    authConfigNonce: "1",
    network: "TESTNET",
    expiresAt: Date.now() + 60000,
  };
  function response(
    challenge,
    { origin = config.appOrigin, counter = row.counter + 1, flags = 5 } = {},
  ) {
    const client = Buffer.from(
      JSON.stringify({ type: "webauthn.get", challenge, origin }),
    );
    const count = Buffer.alloc(4);
    count.writeUInt32BE(counter);
    const auth = Buffer.concat([
      createHash("sha256").update("localhost").digest(),
      Buffer.from([flags]),
      count,
    ]);
    return {
      id: row.id,
      rawId: row.id,
      type: "public-key",
      clientExtensionResults: {},
      response: {
        authenticatorData: auth.toString("base64url"),
        clientDataJSON: client.toString("base64url"),
        signature: sign(
          "sha256",
          Buffer.concat([auth, createHash("sha256").update(client).digest()]),
          keys.privateKey,
        ).toString("base64url"),
        userHandle: null,
      },
    };
  }
  const op = {
    id: "operation",
    request: {
      ...contractCall({
        contractId: token,
        method: "transfer",
        args: [
          { type: "address", value: account },
          { type: "address", value: Keypair.random().publicKey() },
          { type: "i128", value: "1" },
        ],
      }),
      kind: "withdraw",
    },
    status: "awaiting_approval",
  };
  function entry(address = account) {
    return new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
        new xdr.SorobanAddressCredentials({
          address: new Address(address).toScAddress(),
          nonce: 9n,
          signatureExpirationLedger: 0,
          signature: xdr.ScVal.scvVoid(),
        }),
      ),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function:
          xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
            new Contract(token).call(
              "transfer",
              ...op.request.argsXdr.map((v) => xdr.ScVal.fromXDR(v, "base64")),
            ).body.value.hostFunction.value,
          ),
        subInvocations: [],
      }),
    });
  }
  return {
    service,
    session,
    row,
    op,
    response,
    entry,
    sponsor,
    setEntries: (v) => {
      entries = v;
    },
    setBinding: (v) => {
      binding = v;
    },
    binding: () => binding,
    saved: async () => {
      durable = true;
    },
    submissions: () => submissions,
    captured: () => captured,
  };
}
test("direct login uses real ES256 verification, exact origin and one-use challenges", async () => {
  const f = fixture(),
    start = await f.service.start("browser", "signin");
  await assert.rejects(
    f.service.verified("other-browser", {
      challengeId: start.challengeId,
      step: "signin",
      response: f.response(start.options.challenge),
    }),
    /verified/,
  );
  const result = await f.service.verified("browser", {
    challengeId: start.challengeId,
    step: "signin",
    response: f.response(start.options.challenge),
  });
  assert.equal(result.session.account, f.session.account);
  await assert.rejects(
    f.service.verified("browser", {
      challengeId: start.challengeId,
      step: "signin",
      response: f.response(start.options.challenge),
    }),
    /verified/,
  );
  const bad = await f.service.start("browser", "signin");
  await assert.rejects(
    f.service.verified("browser", {
      challengeId: bad.challengeId,
      step: "signin",
      response: f.response(bad.options.challenge, {
        origin: "https://foreign.example",
      }),
    }),
  );
});
test("rotation invalidates an established direct session", async () => {
  const f = fixture();
  await f.service.validateSession(f.session);
  f.setBinding({
    ...f.binding(),
    authorization: { ...f.binding().authorization, authConfigNonce: "2" },
  });
  await assert.rejects(f.service.validateSession(f.session), /verified/);
});
test("direct withdrawal signs exact Soroban auth, persists before submission and cannot replay", async () => {
  const f = fixture();
  f.setEntries([f.entry()]);
  const auth = await f.service.authorize(f.op, f.session);
  assert.equal(auth.options.length, 1);
  await f.service.submit(
    f.op,
    f.session,
    [f.response(auth.options[0].challenge)],
    f.saved,
  );
  assert.equal(f.op.status, "submitted");
  assert.match(f.op.txHash, /^[a-f0-9]{64}$/);
  assert.equal(f.submissions(), 1);
  assert.equal(
    f.captured().operations[0].auth[0].credentials.value.signature.type,
    "scvVec",
  );
  await assert.rejects(f.service.submit(f.op, f.session, [], f.saved));
  assert.equal(f.submissions(), 1);
});
test("lost submission response stays unknown with durable expiry evidence and cannot replay", async () => {
  const f = fixture();
  f.setEntries([f.entry()]);
  let calls = 0;
  f.service.server.sendTransaction = async () => { calls++; throw new Error("transport lost"); };
  const approval = await f.service.authorize(f.op, f.session);
  await assert.rejects(f.service.submit(f.op, f.session, [f.response(approval.options[0].challenge)], f.saved), /transport lost/);
  assert.equal(f.op.status, "unknown");
  assert.equal(f.op.reconciliation.firstLedger, 101);
  assert.ok(BigInt(f.op.reconciliation.maxTime) > 0n);
  await assert.rejects(f.service.submit(f.op, f.session, [], f.saved));
  assert.equal(calls, 1);
});
test("unexpected sponsor/third-party authorization fails before passkey prompt", async () => {
  const f = fixture();
  f.setEntries([f.entry(Keypair.random().publicKey())]);
  await assert.rejects(f.service.authorize(f.op, f.session), /another signer/);
  assert.equal(f.submissions(), 0);
});
test("bad proof or changed binding never submits", async () => {
  const f = fixture();
  f.setEntries([f.entry()]);
  const auth = await f.service.authorize(f.op, f.session);
  await assert.rejects(
    f.service.submit(
      f.op,
      f.session,
      [f.response(auth.options[0].challenge, { flags: 1 })],
      f.saved,
    ),
  );
  assert.equal(f.submissions(), 0);
});

test("custom contract invocations are supported with explicit sponsorship", async () => {
  const f = fixture();
  f.op.request.kind = "contract";
  await assert.rejects(
    f.service.authorize(f.op, f.session),
    /does not sponsor/,
  );
  f.service.writeContracts.add(f.op.request.contractId);
  const approval = await f.service.authorize(f.op, f.session);
  await f.service.submit(
    f.op,
    f.session,
    [f.response(approval.options[0].challenge)],
    f.saved,
  );
  assert.equal(f.submissions(), 1);
});
test("cancelled and expired approvals cannot submit", async () => {
  const f = fixture();
  const approval = await f.service.authorize(f.op, f.session);
  f.service.cancel(f.op);
  await assert.rejects(
    f.service.submit(
      f.op,
      f.session,
      [f.response(approval.options[0].challenge)],
      f.saved,
    ),
  );
  const next = await f.service.authorize(f.op, f.session);
  f.service.pending.get(f.op.id).expiresAt = 0;
  await assert.rejects(
    f.service.submit(
      f.op,
      f.session,
      [f.response(next.options[0].challenge)],
      f.saved,
    ),
  );
  assert.equal(f.submissions(), 0);
});
for (const managed of [false, true]) test(`factory creation (${managed ? "managed" : "own"}) uses the API operation ID and prepares allocations before BLS activation`, async () => {
  const f = fixture(),
    factory = Address.contract(Buffer.alloc(32, 8)).toString();
  delete f.row.account;
  f.row.requestId = "cc".repeat(32);
  const operationId = createHash("sha256").update(JSON.stringify(["SOCKETFI_TENANT_ACCOUNT_V1", f.service.config.clientId, "TESTNET", f.service.config.tenantId, f.row.requestId])).digest("hex");
  if (managed) { f.service.sponsor = null; }
  f.service.tenants.managedSponsor = async () => ({ id: f.service.config.tenantId, network: "TESTNET", status: "active", sponsor: { publicKey: f.sponsor.publicKey(), maxFee: "10000000" } });
  const request = {
    tenantId: f.service.config.tenantId,
    policyVersion: 1,
    tenantRevision: "1",
    owner: { type: "Passkey", key: f.row.publicKey },
    blsKeys: ["11".repeat(96), "22".repeat(96)],
    guardians: [],
    nonce: "cc".repeat(32),
    liveUntilLedger: 200,
  };
  const operation = {
    id: operationId,
    tenantId: request.tenantId,
    network: "TESTNET",
    factory,
    status: "prepared",
    recoveryReady: false,
    request,
    challenge: "dd".repeat(32),
  };
  let submitted = 0;
  f.service.config.guardians = "";
  f.service.tenants.status = async () => ({
    id: request.tenantId,
    network: "TESTNET",
    status: "active",
    onChain: {},
    factory,
    config: {
      rpId: "localhost",
      origins: f.row.origins,
      localDevelopment: true,
      authority: f.sponsor.publicKey(),
    },
  });
  f.service.tenants.createAccount = async (_tenant, input) => {
    assert.equal(input.requestId, f.row.requestId);
    return { ...operation, status: "allocating" };
  };
  let prepared = 0;
  f.service.tenants.prepareAccount = async (_tenant, id) => { assert.equal(id, operationId); prepared++; return operation; };
  f.service.tenants.submitManagedAccount = async (_tenant, id, proof) => {
    assert.equal(id, operationId); assert.equal(proof.type, "Passkey"); submitted++;
    return { ...operation, status: "activating" };
  };
  f.service.tenants.buildAccount = async (_tenant, _id, proof) => ({
    ...operation,
    operationXdr: new SocketFiTenantFactory(factory)
      .create(
        {
          tenant_id: Buffer.from(request.tenantId, "hex"),
          policy_version: 1,
          tenant_revision: 1n,
          owner: {
            tag: "Passkey",
            values: [Buffer.from(f.row.publicKey, "hex")],
          },
          bls_keys: request.blsKeys.map((k) => Buffer.from(k, "hex")),
          guardians: [],
          nonce: Buffer.from(request.nonce, "hex"),
          live_until_ledger: 200,
        },
        {
          owner: {
            tag: "Passkey",
            values: [
              {
                signature: Buffer.from(proof.signature, "hex"),
                authenticator_data: Buffer.from(proof.authenticatorData, "hex"),
                client_data_json: Buffer.from(proof.clientDataJson, "hex"),
              },
            ],
          },
          bls_keys: request.blsKeys.map((k) => ({
            key: Buffer.from(k, "hex"),
            sig: Buffer.alloc(192, 1),
          })),
        },
      )
      .toXDR("base64"),
  });
  f.service.tenants.submitAccount = async () => {
    submitted++;
    return { ...operation, status: "activating" };
  };
  const c = await f.service.creation("browser", f.row);
  assert.equal(c.step, "creation");
  const result = await f.service.verified("browser", {
    challengeId: c.challengeId,
    step: "creation",
    response: f.response(c.options.challenge),
  });
  assert.equal(result.pending, true);
  assert.equal(result.session, undefined);
  assert.equal(submitted, 1);
  assert.equal(Boolean(f.row.envelope), !managed);
  assert.equal(prepared, 1);
  assert.equal(f.row.operationId, operationId);
});

test("registration verifies an actual resident ES256 credential with UV", async () => {
  const f = fixture();
  f.service.store.data.credentials = [];
  f.service.policy = async () => ({ config: { origins: f.row.origins } });
  f.service.creation = async (_browser, row) => ({
    registered: row.id,
    publicKey: row.publicKey,
  });
  const options = await f.service.start("browser", "signup"),
    id = Buffer.from(f.row.id, "base64url");
  const len = Buffer.alloc(2);
  len.writeUInt16BE(id.length);
  const authData = Buffer.concat([
    createHash("sha256").update("localhost").digest(),
    Buffer.from([0x45]),
    Buffer.alloc(4),
    Buffer.alloc(16),
    len,
    Buffer.from(id),
    Buffer.from(f.row.cose, "base64"),
  ]);
  const response = {
    id: f.row.id,
    rawId: f.row.id,
    type: "public-key",
    clientExtensionResults: { credProps: { rk: true } },
    response: {
      clientDataJSON: Buffer.from(
        JSON.stringify({
          type: "webauthn.create",
          challenge: options.options.challenge,
          origin: f.row.origins[0],
        }),
      ).toString("base64url"),
      attestationObject: cbor
        .encode({ fmt: "none", attStmt: {}, authData })
        .toString("base64url"),
      transports: ["internal"],
    },
  };
  const result = await f.service.verified("browser", {
    challengeId: options.challengeId,
    step: "signup",
    response,
  });
  assert.equal(result.step, "preparing");
  await assert.rejects(f.service.continueOnboarding("foreign-browser"), /same passkey/);
  const continuation = await f.service.continueOnboarding("browser");
  assert.equal(continuation.registered, f.row.id);
  assert.equal(continuation.publicKey, f.row.publicKey);
  f.service.onboarding.get("browser").expiresAt = 0;
  await assert.rejects(f.service.continueOnboarding("browser"), /same passkey/);

});

for (const authRequired of [true, false]) test(`managed transaction (${authRequired ? "contract auth" : "intent only"}) approves exact call without a local secret`, async () => {
  const f = fixture(); f.service.sponsor = null;
  f.service.tenants.managedSponsor = async () => ({ id: f.service.config.tenantId, network: "TESTNET", status: "active", sponsor: { publicKey: f.sponsor.publicKey(), maxFee: "10000000" } });
  if (authRequired) f.setEntries([f.entry()]);
  let prepared;
  f.service.tenants.prepareSponsorship = async () => {
    const entry = f.entry(); entry.credentials.value.signatureExpirationLedger = 150;
    prepared = { id: "cc".repeat(32), challenge: Buffer.from(hash(buildAuthorizationEntryPreimage(entry, 150, Networks.TESTNET).toXDR())).toString("base64url"), entry: entry.toXDR("base64"), expiresAt: Date.now() + 90000, authConfigNonce: "1" };
    return { ...f.binding(), factory: Address.contract(Buffer.alloc(32, 8)).toString(), sponsorshipAuthorization: prepared };
  };
  let submitted = 0, submissionError;
  f.service.tenants.sponsorTransaction = async (_tenant, operationId, input) => {
    try {
    const { TransactionBuilder } = await import("@stellar/stellar-sdk");
    const tx = TransactionBuilder.fromXDR(input.transaction, Networks.TESTNET);
    assert.equal(tx.signatures.length, 0); assert.equal(operationId, f.row.operationId);
    if (authRequired) {
      assert.equal(input.approval, undefined); assert.equal(input.authorizationId, prepared.id);
      const proof = tx.operations[0].auth[0].credentials.value.signature.value[1].value;
      const client = JSON.parse(Buffer.from(scValToNative(proof.find(f => f.key.value === "client_data_json").val)));
      assert.equal(client.challenge, prepared.challenge);
    } else {
      const client = JSON.parse(Buffer.from(input.approval.clientDataJson, "hex"));
      assert.equal(client.challenge, f.service.managedChallenge(f.row, tx, f.session.authConfigNonce));
    }
    assert.equal(tx.operations[0].auth.length, authRequired ? 1 : 0);
    assert.equal(f.op.status, "submitting"); assert.equal(f.op.txHash, Buffer.from(tx.hash()).toString("hex"));
    submitted++;
    return { ...f.binding(), factory: Address.contract(Buffer.alloc(32, 8)).toString(), sponsored: { transactionHash: f.op.txHash, status: "submitted" } };
    } catch (error) { submissionError = error; throw error; }
  };
  const auth = await f.service.authorize(f.op, f.session);
  assert.equal(auth.options.length, 1);
  assert.deepEqual(auth.approvals, ["Authorize transaction"]);
  const responses = auth.options.map((option, i) => f.response(option.challenge, { counter: f.row.counter + i + 1 }));
  await f.service.submit(f.op, f.session, responses, f.saved);
  if (submissionError) throw submissionError;
  assert.equal(submitted, 1);
});
test("an omitted or blank sponsor secret resolves the managed paymaster", async () => {
  const f = fixture(); let lookups = 0;
  const tenants = { managedSponsor: async () => {
    lookups++;
    return { id: f.service.config.tenantId, network: "TESTNET", status: "active", sponsor: { publicKey: f.sponsor.publicKey() } };
  } };
  for (const sponsor of [undefined, "", " \t\n"]) {
    const service = new DirectWallet({ config: f.service.config, tenants, wallet: f.service.wallet, store: f.service.store, sponsor });
    assert.equal(service.sponsor, null);
    assert.equal(await service.sponsorAddress(), f.sponsor.publicKey());
  }
  assert.equal(lookups, 3);
});
test("a supplied sponsor secret selects its own account without a managed lookup", async () => {
  const f = fixture();
  const service = new DirectWallet({ config: f.service.config, wallet: f.service.wallet, store: f.service.store,
    sponsor: `  ${f.sponsor.secret()}  `,
    tenants: { managedSponsor: async () => { assert.fail("Own sponsorship must not resolve the managed paymaster"); } },
  });
  assert.equal(await service.sponsorAddress(), f.sponsor.publicKey());
});
test("an invalid supplied secret fails without falling back or exposing its value", () => {
  const f = fixture(), bad = "invalid-fixture-secret";
  assert.throws(() => new DirectWallet({ config: f.service.config, tenants: {}, wallet: f.service.wallet, store: f.service.store, sponsor: bad }), error => {
    assert.match(error.message, /valid server-only SOCKETFI_SPONSOR_SECRET/);
    assert.equal(error.message.includes(bad), false);
    return true;
  });
});

test("continuation preserves a verified credential after preparation failure and clears on sign-in restart", async () => {
  const f = fixture(); delete f.row.account;
  f.service.rememberOnboarding("browser", f.row);
  let calls = 0;
  f.service.creation = async (_browser, row) => {
    assert.equal(row.id, f.row.id); calls++;
    if (calls === 1) throw new Error("fixture preparation outage");
    return { pending: true, phase: "recovery" };
  };
  await assert.rejects(f.service.continueOnboarding("browser"), /outage/);
  assert.deepEqual(await f.service.continueOnboarding("browser"), { pending: true, phase: "recovery" });
  assert.equal(f.submissions(), 0);
  await f.service.start("browser", "signin");
  await assert.rejects(f.service.continueOnboarding("browser"), /same passkey/);
  f.service.rememberOnboarding("browser", f.row);
  f.service.clearOnboarding("browser");
  await assert.rejects(f.service.continueOnboarding("browser"), /same passkey/);
});

test("new passkeys use project defaults or the exact edited name", async () => {
  const f = fixture(); f.service.config.appName = "Test app";
  f.service.policy = async () => ({ config: { origins: f.row.origins } });
  const first = await f.service.start("first-browser", "signup");
  const second = await f.service.start("second-browser", "signup");
  assert.match(first.options.user.name, /^test-app-[0-9]{6}$/);
  assert.equal(first.options.user.displayName, first.options.user.name);
  assert.notEqual(first.options.user.name, second.options.user.name);
  assert.notEqual(first.options.user.id, second.options.user.id);
  const edited = await f.service.start("edited-browser", "signup", " Savings ");
  assert.equal(edited.options.user.name, "Savings");
  assert.equal(edited.options.user.displayName, "Savings");
  const challenge = f.service.challenges.get(edited.challengeId);
  assert.equal(challenge.label, "Savings"); assert.equal(challenge.passkeyName, "Savings");
  await assert.rejects(f.service.start("other-browser", "signup", "Savings"), error => error.safe && error.status === 409);
  assert.equal((await f.service.start("edited-browser", "signup", "Savings")).options.user.name, "Savings");
  f.service.store.data.credentials.push({ passkeyName: "Existing" });
  await assert.rejects(f.service.start("new-browser", "signup", "Existing"), error => error.safe && error.status === 409);
  for (const name of ["", " ", "x".repeat(33), "bad\u202ename", {}, "𓀀".repeat(20)])
    await assert.rejects(f.service.start("invalid", "signup", name), error => error.safe && error.status === 400);
  assert.equal((await f.service.start("signin-browser", "signin")).step, "signin");
});

test("name reservations prevent concurrent duplicates and release after policy failure", async () => {
  const f = fixture(); let rejectPolicy;
  f.service.policy = () => new Promise((_resolve, reject) => { rejectPolicy = reject; });
  const pending = f.service.start("first", "signup", "Shared name");
  const rejected = assert.rejects(pending, /fixture outage/);
  await assert.rejects(f.service.start("second", "signup", "Shared name"), error => error.status === 409);
  rejectPolicy(new Error("fixture outage")); await rejected;
  f.service.policy = async () => ({ config: { origins: f.row.origins } });
  assert.equal((await f.service.start("second", "signup", "Shared name")).options.user.name, "Shared name");
});

for (const status of ["expired", "failed"]) for (const savedEnvelope of [false, true])
  test(`terminal creation ${status} stays explicit with saved envelope=${savedEnvelope}`, async () => {
    const f = fixture(); delete f.row.account; f.row.started = true;
    if (savedEnvelope) f.row.envelope = "fixture-previous-envelope";
    f.service.policy = async () => ({});
    f.service.tenants.accountStatus = async () => ({ id: f.row.operationId, tenantId: f.service.config.tenantId,
      network: "TESTNET", factory: Address.contract(Buffer.alloc(32, 8)).toString(), status });
    for (const method of ["prepareAccount", "createAccount", "submitAccount", "submitManagedAccount"])
      f.service.tenants[method] = async () => { assert.fail("Terminal setup must not automatically create or resubmit"); };
    await assert.rejects(f.service.creation("browser", f.row), error => {
      assert.equal(error.code, status === "expired" ? "CREATION_EXPIRED" : "CREATION_FAILED");
      assert.match(error.message, status === "expired" ? /approval has expired/ : /creation failed/);
      assert.doesNotMatch(error.message, /needs attention|being confirmed/);
      return true;
    });
    assert.equal(f.submissions(), 0);
  });

test("managed preparation rejects changed account epoch, challenge, invocation and expiry before prompting", async () => {
  for (const change of ["nonce", "challenge", "invocation", "expired"]) {
    const f = fixture(); f.service.sponsor = null; f.setEntries([f.entry()]);
    f.service.tenants.managedSponsor = async () => ({ id: f.service.config.tenantId, network: "TESTNET", status: "active", sponsor: { publicKey: f.sponsor.publicKey() } });
    f.service.tenants.prepareSponsorship = async () => {
      const entry = f.entry(); entry.credentials.value.signatureExpirationLedger = 150;
      if (change === "invocation") entry.rootInvocation.subInvocations.push(f.entry().rootInvocation);
      const prepared = { id: "cc".repeat(32), challenge: Buffer.from(hash(buildAuthorizationEntryPreimage(entry, 150, Networks.TESTNET).toXDR())).toString("base64url"), entry: entry.toXDR("base64"), expiresAt: Date.now() + 90000, authConfigNonce: "1" };
      if (change === "nonce") prepared.authConfigNonce = "2";
      if (change === "challenge") prepared.challenge = "unrelated";
      if (change === "expired") prepared.expiresAt = 1;
      return { ...f.binding(), factory: Address.contract(Buffer.alloc(32, 8)).toString(), sponsorshipAuthorization: prepared };
    };
    await assert.rejects(f.service.authorize(f.op, f.session)); assert.equal(f.service.pending.size, 0);
  }
});
