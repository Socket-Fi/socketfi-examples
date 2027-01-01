import { setupDiagnostic } from "./diagnostics.mjs";
import { TenantProvisioningError } from "@socketfi/server";
import { StrKey } from "@stellar/stellar-sdk";
import { fail } from "./wallet.mjs";
import { memoryJournal } from "./journal.mjs";
import { randomBytes, createHash } from "node:crypto";
const json = (res, status, body) => {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
};
async function body(req) {
  let text = "";
  for await (const chunk of req) {
    text += chunk;
    if (Buffer.byteLength(text) > 16384) throw new Error("BODY");
  }
  return JSON.parse(text || "{}");
}
export function createApp({
  config,
  projectDisplay,
  prices,
  verify,
  direct,
  wallet,
  journal = memoryJournal(),
  now = Date.now,
  report = event => console.warn("[wallet/setup]", JSON.stringify(event)),
}) {
  const sessions = new Map(),
    rates = new Map();
  const secure = config.appOrigin.startsWith("https:");
  const cookieName = secure
    ? "__Host-socketfi_starter"
    : "socketfi_starter_local";
  const cookie = (value, age) =>
    `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? "; Secure" : ""}`;
  const flowName = secure ? "__Host-wallet_flow" : "wallet_flow_local";
  const flowId = (req) =>
    (req.headers.cookie || "")
      .split(";")
      .map((x) => x.trim())
      .find((x) => x.startsWith(flowName + "="))
      ?.slice(flowName.length + 1);
  const getId = (req) =>
    (req.headers.cookie || "")
      .split(";")
      .map((x) => x.trim())
      .find((x) => x.startsWith(`${cookieName}=`))
      ?.slice(cookieName.length + 1);
  function clean() {
    for (const [id, s] of sessions)
      if (s.expiresAt <= now()) sessions.delete(id);
    for (const [id, r] of rates) if (r.until <= now()) rates.delete(id);
  }
  const publicSession = (s) =>
    s
      ? { account: s.account, network: s.network, expiresAt: s.expiresAt }
      : null;
  const publicOperation = (o) => ({
    id: o.id,
    kind: o.request.kind,
    label: o.request.label,
    status: o.status,
    createdAt: o.createdAt,
    expiresAt: o.expiresAt,
    txHash: o.txHash || null,
    review: {
      contract: o.request.contractId,
      method: o.request.callFunction.name,
      args: o.request.args,
      destination: o.request.destination,
      amount: o.request.amount,
      symbol: o.request.symbol,
    },
  });
  const owner = (s) =>
    createHash("sha256")
      .update(JSON.stringify([config.clientId, s.network, s.account]))
      .digest("hex");
  const terminal = (o) =>
    ["confirmed", "failed", "cancelled", "expired"].includes(o.status);
  async function persist() {
    try {
      await journal.save();
    } catch {
      throw fail(
        503,
        "Your transaction status could not be saved. Do not retry the payment; check activity first.",
      );
    }
  }
  return async function handle(req, res) {
    const path = new URL(req.url, config.appOrigin).pathname;
    if (!path.startsWith("/api/")) return false;
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (req.headers.host !== new URL(config.appOrigin).host) {
      json(res, 403, { error: "Open the configured application origin." });
      return true;
    }
    clean();
    const key = req.socket.remoteAddress || "unknown";
    if (!rates.has(key) && rates.size >= 10000) {
      json(res, 503, { error: "The service is busy. Try again later." });
      return true;
    }
    const rate = rates.get(key) || { count: 0, until: now() + 60000 };
    rate.count++;
    rates.set(key, rate);
    if (rate.count > 90 || rates.size > 10000) {
      json(res, 429, {
        error: "Too many requests. Wait a minute and try again.",
      });
      return true;
    }
    if (
      req.method !== "GET" &&
      (req.headers.origin !== config.appOrigin ||
        !String(req.headers["content-type"] || "").startsWith(
          "application/json",
        ))
    ) {
      json(res, 403, {
        error: "Use this application's approved origin and JSON requests.",
      });
      return true;
    }
    try {
      if (path === "/api/config" && req.method === "GET")
        json(res, 200, {
          config: projectDisplay ? await projectDisplay() : config,
        });
      else if (path === "/api/session" && req.method === "GET") {
        const session = sessions.get(getId(req));
        if (session?.credentialId) await direct.validateSession(session);
        json(res, 200, { session: publicSession(session) });
      } else if (path.startsWith("/api/direct/") && req.method === "POST") {
        if (!direct || !config.configured || config.mode !== "custom")
          throw fail(503, "Wallet services are temporarily unavailable.");
        const input = await body(req);
        let browser = flowId(req),
          result;
        if (path === "/api/direct/start") {
          if (!/^[0-9a-f]{64}$/.test(browser || ""))
            browser = randomBytes(32).toString("hex");
          res.setHeader(
            "Set-Cookie",
            `${flowName}=${browser}; Path=/; HttpOnly; SameSite=Strict; Max-Age=900${secure ? "; Secure" : ""}`,
          );
          result = await direct.start(browser, input.action, input.walletName);
        } else if (path === "/api/direct/continue")
          result = await direct.continueOnboarding(browser);
        else if (path === "/api/direct/verify")
          result = await direct.verified(browser, input);
        else throw fail(404, "Endpoint not found.");
        if (result.session) {
          direct.clearOnboarding?.(browser);
          if (sessions.size >= 1000)
            throw fail(503, "Please try again shortly.");
          sessions.delete(getId(req));
          const id = randomBytes(32).toString("hex");
          sessions.set(id, result.session);
          res.setHeader(
            "Set-Cookie",
            cookie(id, Math.floor((result.session.expiresAt - now()) / 1000)),
          );
          result = { session: publicSession(result.session) };
        }
        json(res, 200, result);
      } else if (path === "/api/logout" && req.method === "POST") {
        direct?.clearOnboarding?.(flowId(req));
        sessions.delete(getId(req));
        res.setHeader("Set-Cookie", cookie("", 0));
        json(res, 200, { ok: true });
      } else if (path === "/api/session" && req.method === "POST") {
        if (!config.configured || config.mode !== "hosted") {
          json(res, 409, {
            error: "Configure hosted project credentials on the server first.",
          });
          return true;
        }
        const input = await body(req);
        if (
          typeof input.accessToken !== "string" ||
          input.accessToken.length < 20 ||
          input.accessToken.length > 14000
        ) {
          json(res, 400, { error: "A SocketFi access token is required." });
          return true;
        }
        let result;
        try {
          result = await verify(input.accessToken, {
            expectedOrigins: [config.appOrigin],
            network: config.network,
          });
        } catch {
          json(res, 401, {
            error:
              "Sign-in could not be verified. Check the project, network and allowed origin, then sign in again.",
          });
          return true;
        }
        if (
          result.clientId !== config.clientId ||
          result.network !== config.network ||
          result.origin !== config.appOrigin ||
          !result.expiresAt ||
          result.expiresAt.getTime() <= now()
        ) {
          json(res, 401, {
            error:
              "The sign-in response does not match this project or has expired.",
          });
          return true;
        }
        const expiresAt = Math.min(result.expiresAt.getTime(), now() + 3600000);
        const wallet = result.wallet;
        const candidate = [
          result.raw?.activeWallet,
          wallet?.[config.network],
          result.accountId,
          typeof wallet === "string" ? wallet : wallet?.address,
          wallet?.contractId,
          wallet?.accountId,
        ].find(
          (value) => typeof value === "string" && StrKey.isValidContract(value),
        );
        if (!candidate)
          throw fail(
            401,
            "Your wallet address could not be verified. Please sign in again.",
          );
        const session = {
          account: candidate,
          network: config.network,
          expiresAt,
          accessToken: input.accessToken,
          username: result.username,
        };
        if (sessions.size >= 1000) {
          json(res, 503, {
            error: "Session capacity reached. Try again later.",
          });
          return true;
        }
        sessions.delete(getId(req));
        const id = randomBytes(32).toString("hex");
        sessions.set(id, session);
        res.setHeader(
          "Set-Cookie",
          cookie(id, Math.floor((expiresAt - now()) / 1000)),
        );
        json(res, 200, { session: publicSession(session) });
      } else if (
        path.startsWith("/api/wallet") ||
        path.startsWith("/api/transactions") ||
        path === "/api/contracts/read"
      ) {
        const session = sessions.get(getId(req));
        if (!session?.account)
          throw fail(401, "Sign in to access your wallet.");
        if (session.credentialId) await direct.validateSession(session);
        if (!wallet)
          throw fail(503, "Wallet services are temporarily unavailable.");
        const ownerId = owner(session);
        const owned = () => journal.records.filter((o) => o.owner === ownerId);
        for (const op of owned())
          if (op.status === "prepared" && op.expiresAt <= now()) {
            op.status = "expired";
            await persist();
          }
        if (path === "/api/wallet" && req.method === "GET")
          json(res, 200, { assets: await wallet.balances(session, { sessionValidated: true }) });
        else if (path === "/api/wallet/prices" && req.method === "GET")
          json(res, 200, prices ? await prices() : { network: config.network, prices: [] });
        else if (path === "/api/wallet/deposit" && req.method === "GET")
          json(res, 200, await wallet.receive(session));
        else if (path === "/api/contracts/read" && req.method === "POST")
          json(res, 200, await wallet.read(await body(req)));
        else if (path === "/api/transactions" && req.method === "GET")
          json(res, 200, {
            operations: owned().slice(-50).reverse().map(publicOperation),
          });
        else if (
          path === "/api/transactions/prepare" &&
          req.method === "POST"
        ) {
          const input = await body(req);
          if (!/^[0-9a-f-]{36}$/.test(input.requestId || ""))
            throw fail(400, "The request reference is invalid.");
          const fingerprint = createHash("sha256")
            .update(JSON.stringify(input))
            .digest("hex");
          const existing = owned().find((o) => o.id === input.requestId);
          if (existing) {
            if (existing.fingerprint !== fingerprint)
              throw fail(409, "This request reference has already been used.");
            json(res, 200, { operation: publicOperation(existing) });
            return true;
          }
          if (owned().some((o) => !terminal(o)))
            throw fail(
              409,
              "Finish or check your pending transaction before starting another.",
            );
          const request = await wallet.prepare(input, session);
          // Recheck after the asynchronous balance read; two clicks cannot prepare two grants.
          if (owned().some((o) => !terminal(o)))
            throw fail(409, "A transaction is already awaiting your review.");
          if (journal.records.length >= 5000)
            throw fail(
              503,
              "Transaction storage is full. Please contact support.",
            );
          const operation = {
            id: input.requestId,
            owner: ownerId,
            fingerprint,
            request,
            status: "prepared",
            createdAt: now(),
            expiresAt: now() + 300000,
            txHash: null,
          };
          journal.records.push(operation);
          await persist();
          json(res, 200, { operation: publicOperation(operation) });
        } else {
          const match = path.match(
            /^\/api\/transactions\/([0-9a-f-]{36})\/(authorize|cancel|submit|report|refresh)$/,
          );
          if (!match || req.method !== "POST")
            throw fail(404, "Endpoint not found.");
          const op = owned().find((o) => o.id === match[1]);
          if (!op)
            throw fail(
              404,
              "This transaction is not available for your wallet.",
            );
          const input = await body(req);
          if (match[2] === "cancel") {
            if (session.credentialId && op.status === "awaiting_approval") {
              direct.cancel(op);
              op.status = "prepared";
            }
            if (op.status !== "prepared")
              throw fail(
                409,
                "This transaction may already be submitted. Check its status instead.",
              );
            op.status = "cancelled";
            await persist();
            json(res, 200, { operation: publicOperation(op) });
          } else if (match[2] === "authorize") {
            if (op.status !== "prepared" || op.expiresAt <= now())
              throw fail(
                409,
                "This approval is expired or has already started.",
              );
            if (op.request.kind === "withdraw")
              await wallet.prepare(
                {
                  kind: "withdraw",
                  asset: op.request.contractId,
                  destination: op.request.destination,
                  amount: op.request.amount,
                },
                session,
              );
            if (op.status !== "prepared" || op.expiresAt <= now())
              throw fail(409, "Approval has already started or expired.");
            const directApproval = session.credentialId
              ? await direct.authorize(op, session)
              : null;
            if (op.status !== "prepared" || op.expiresAt <= now())
              throw fail(409, "Approval has already started or expired.");
            op.status = "awaiting_approval";
            await persist();
            json(
              res,
              200,
              directApproval || {
                accessToken: session.accessToken,
                request: {
                  contractId: op.request.contractId,
                  callFunction: op.request.callFunction,
                  argsXdr: op.request.argsXdr,
                  displayMode: "full",
                },
              },
            );
          } else if (match[2] === "submit") {
            if (!session.credentialId || op.status !== "awaiting_approval")
              throw fail(409, "Review this transaction before approving.");
            await direct.submit(op, session, input.responses, persist);
            json(res, 200, { operation: publicOperation(op) });
          } else {
            if (session.credentialId && input.txHash !== undefined)
              throw fail(400, "Use the recorded transaction reference.");
            if (terminal(op)) {
              json(res, 200, { operation: publicOperation(op) });
              return true;
            }
            if (op.status === "prepared")
              throw fail(409, "Review and approve this transaction first.");
            if (input.txHash !== undefined) {
              if (
                !/^[a-f0-9]{64}$/i.test(input.txHash) ||
                (op.txHash && op.txHash !== input.txHash)
              )
                throw fail(400, "The transaction reference does not match.");
              op.txHash = input.txHash;
              op.status = "submitted";
              await persist();
            }
            if (op.txHash) {
              const result = await wallet.transaction(
                op.txHash,
                op.request,
                session,
                op.reconciliation,
              );
              op.status = result.status;
            } else if (!session.credentialId) op.status = "unknown";
            await persist();
            json(res, 200, { operation: publicOperation(op) });
          }
        }
      } else json(res, 404, { error: "Endpoint not found." });
    } catch (error) {
      if (path === "/api/direct/continue" && error instanceof TenantProvisioningError && error.code === "OPERATION_BUSY") {
        // Continue only polls/resumes the existing flow. Never replay an owner
        // assertion or turn a lock conflict into a completed setup stage.
        res.setHeader("Retry-After", "2");
        json(res, 202, { retry: true });
        return;
      }
      if (path.startsWith("/api/direct/")) report(setupDiagnostic(error, path));
      // Never relay arbitrary upstream messages: they may contain private data.
      const known = {
        CHAIN_UNAVAILABLE: "The network could not prepare your wallet yet. Continue setup with the same passkey shortly.",
        TENANT_UNAVAILABLE: "Wallet setup is temporarily unavailable. Your passkey is saved; sign in with it to continue.",
        OUTCOME_UNKNOWN: "Confirmation is taking longer than expected. Continue with the same passkey to check your wallet; don’t create another one.",
        INVALID_RESPONSE: "Wallet setup could not be verified. Continue with the same passkey or contact support.",
        NODE_UNAVAILABLE: "Recovery setup is temporarily unavailable. Continue with the same passkey shortly.",
        SPONSOR_UNAVAILABLE: "Transaction fees aren't configured for this app yet. Please contact support.",
        SPONSOR_UNFUNDED: "This app's fee-paying account needs funding before you can continue. Please contact support.",
        TENANT_ACCOUNTS_UNAVAILABLE: "Wallet creation isn't available for this app yet. Please contact support.",
        UNAUTHORIZED: "This app couldn't connect to its wallet service. Please contact support.",
        NETWORK_NOT_ENABLED: "Wallet services aren't enabled on this network for this app.",
        APPROVAL_CHANGED: "This approval expired or your account changed. Close it and review the transaction again.",
        AUTHORIZATION_UNSUPPORTED: "This contract call cannot be approved with one account signature. Choose a supported call.",
        SEQUENCE_CHANGED: "The transaction needs to be refreshed. Close it and review it again.",
        CALL_NOT_SPONSORED: "This app doesn't cover fees for this contract call.",
        FEE_LIMIT_EXCEEDED: "The estimated network fee exceeds this app's sponsorship limit. Your passkey is saved. Please contact support before retrying.",
        OPERATION_BUSY: "Your wallet setup is still processing. Continue with the same passkey shortly.",
        INVALID_SIMULATION: "The network returned an invalid fee estimate. Your passkey is saved; try again shortly.",
        SPONSOR_BUDGET_EXCEEDED: "This app's daily transaction-fee limit has been reached. Please try again later.",
      };
      const code = error instanceof TenantProvisioningError && Object.hasOwn(known, error.code) ? error.code : null;
      const starting = path === "/api/direct/start";
      const onboarding = path.startsWith("/api/direct/");
      const transactionMessages = {
        TENANT_UNAVAILABLE: "Wallet services are temporarily unavailable. Your transaction status is unchanged. Check Activity again shortly before sending another payment.",
        CHAIN_UNAVAILABLE: "Stellar could not be reached. Your transaction status is unchanged. Check Activity again shortly.",
        OUTCOME_UNKNOWN: "Submission could not be confirmed. Check Activity before sending another payment.",
        INVALID_RESPONSE: "The transaction response could not be verified. Check Activity before sending another payment.",
        FEE_LIMIT_EXCEEDED: "This transaction exceeds the app’s fee coverage limit. Contact support before trying again.",
        OPERATION_BUSY: "Another request is processing. Check Activity shortly.",
        INVALID_SIMULATION: "The network could not estimate this transaction. Check Activity before trying again.",
      };
      const message = error.safe ? error.message : code ? (!onboarding && transactionMessages[code]) || known[code] : starting
        ? "Couldn't connect to wallet services. Please try again shortly."
        : onboarding ? "Wallet setup could not finish. Sign in with the same passkey to continue; don’t create another wallet."
        : "The request could not be completed. Check Activity before retrying a transaction.";
      json(res, error.safe ? error.status : error instanceof SyntaxError ? 400 : 503,
        { error: message, ...(code ? { code } : {}) });
    }
    return true;
  };
}
