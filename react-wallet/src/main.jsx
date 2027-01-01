import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  SocketFi,
  createTenantPasskey,
  authenticateTenantPasskey,
} from "@socketfi/react";
import "./styles.css";
import { portfolio } from "../shared/portfolio.mjs";
import { suggestWalletName } from "../shared/passkey-name.mjs";
import { setupProgress, setupStepState } from "../shared/setup-progress.mjs";
import { monitorTransaction, terminalStatuses } from "../shared/transaction-monitor.mjs";
async function request(path, body) {
  const response = await fetch(`/api/${path}`, {
    method: body === undefined ? "GET" : "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(20000),
  });
  const data = await response.json();
  if (!response.ok)
    throw Object.assign(
      new Error(data.error || "Something went wrong. Please try again."),
      { status: response.status },
    );
  return data;
}
const short = (value) =>
  value ? `${value.slice(0, 7)}…${value.slice(-5)}` : "";
const finalStatuses = terminalStatuses;
function Icon({ name }) {
  const paths = {
    wallet: "M3 6h17v14H3z M3 6V3h14v3 M15 12h5v5h-5z",
    down: "M12 3v15 M5 11l7 7 7-7 M4 21h16",
    up: "M12 21V6 M5 13l7-7 7 7 M4 3h16",
    copy: "M8 8h12v13H8z M4 16H2V2h12v2",
    arrow: "M4 12h16 M13 5l7 7-7 7",
    code: "M8 6l-6 6 6 6 M16 6l6 6-6 6 M14 3l-4 18",
    refresh: "M20 7a9 9 0 1 0 1 9 M20 2v6h-6",
    close: "M5 5l14 14 M19 5L5 19",
    check: "M4 12l5 5L20 6",
  };
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name] || paths.wallet} />
    </svg>
  );
}
function Sheet({ title, children, onClose, busy }) {
  const ref = useRef();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) closeRef.current();
      }}
      aria-labelledby="sheet-title"
    >
      <div className="sheet-head">
        <h2 id="sheet-title">{title}</h2>
        <button
          className="icon"
          aria-label="Close"
          disabled={busy}
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      {children}
    </dialog>
  );
}
function Notification({ notice, onDismiss }) {
  const ref = useRef();
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  useEffect(() => {
    const el = ref.current;
    el.showPopover?.();
    // Success is transient. Errors stay readable until dismissed or corrected.
    const timer = notice.type === "success" ? setTimeout(() => dismissRef.current(), 5000) : null;
    return () => { clearTimeout(timer); el.hidePopover?.(); };
  }, [notice]);
  return <aside ref={ref} popover="manual" className={`notification-toast ${notice.type}`} aria-label="Notification">
    <span className="notification-symbol" aria-hidden="true">{notice.type === "success" ? <Icon name="check" /> : "!"}</span>
    <div role={notice.type === "error" ? "alert" : "status"} aria-atomic="true">
      <strong>{notice.title}</strong><p>{notice.text}</p>
    </div>
    <button type="button" className="icon" aria-label="Dismiss notification" onClick={onDismiss}><Icon name="close" /></button>
  </aside>;
}
function Spinner() { return <span className="spinner" aria-hidden="true" />; }
function Progress({ title, labels, progress }) {
  return <section className="setup-progress" aria-label={`${title} progress`} aria-busy={["working", "pending"].includes(progress.state)}>
    <div className="setup-heading"><strong>{title}</strong><span>{Math.min(progress.index, labels.length)} of {labels.length} complete</span></div>
    <ol>{labels.map((label, index) => {
      const state = setupStepState(progress, index);
      return <li key={label} className={`setup-step ${state}`} aria-current={state === "current" ? "step" : undefined}>
        <span className="setup-marker" aria-hidden="true">{state === "complete" ? <Icon name="check" /> : state === "current" ? <Spinner /> : state === "error" ? "!" : index + 1}</span>
        <span>{label}<span className="sr-only"> — {state}</span></span>
      </li>;
    })}</ol>
    <p className={`setup-detail ${progress.state}`} role={progress.state === "error" ? "alert" : "status"} aria-live="polite">{progress.detail}</p>
  </section>;
}
function App() {
  const [config, setConfig] = useState(null),
    [bootstrap, setBootstrap] = useState("loading"),
    [bootstrapAttempt, setBootstrapAttempt] = useState(0),
    [session, setSession] = useState(null),
    [tab, setTab] = useState("wallet"),
    [assets, setAssets] = useState(null),
    [quotes, setQuotes] = useState(null),
    [, setQuoteClock] = useState(Date.now()),
    [operations, setOperations] = useState([]),
    [notice, setNotice] = useState(null),
    [busy, setBusy] = useState(false),
    [setup, setSetup] = useState(null),
    [transactionProgress, setTransactionProgress] = useState(null),
    [walletName, setWalletName] = useState(""),
    [refreshing, setRefreshing] = useState(false),
    [sheet, setSheet] = useState(null),
    [receive, setReceive] = useState(null),
    [review, setReview] = useState(null),
    [walletError, setWalletError] = useState(false);
  const [withdraw, setWithdraw] = useState({
      asset: "",
      destination: "",
      amount: "",
    }),
    [contract, setContract] = useState({
      contractId: "",
      method: "",
      args: [],
    }),
    [contractMode, setContractMode] = useState("read"),
    [readResult, setReadResult] = useState();
  const busyRef = useRef(false);
  const refreshRef = useRef(null);
  const lastRefresh = useRef(0);
  const accountRef = useRef(session?.account);
  accountRef.current = session?.account;
  const client = useMemo(
    () =>
      config?.configured && config.mode === "hosted"
        ? new SocketFi({
            clientId: config.clientId,
            network: config.network,
            apiUrl: config.apiUrl,
            authUrl: config.authUrl,
            guardians: config.guardians.split(/[\s,]+/).filter(Boolean),
            brand: { appName: config.appName },
          })
        : null,
    [config],
  );
  const active = operations.find((op) => !finalStatuses.includes(op.status));
  const network =
    config?.network === "PUBLIC" ? "Stellar Mainnet" : "Stellar Testnet";
  const explorer = (kind, value) =>
    `https://stellar.expert/explorer/${config?.network === "PUBLIC" ? "public" : "testnet"}/${kind}/${encodeURIComponent(value)}`;
  const notify = (text, type = "error", title = type === "success" ? "Done" : "Couldn’t continue") => setNotice({ text, type, title });
  async function run(fn) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setNotice(null);
    try {
      await fn();
    } catch (error) {
      notify(
        error.name === "TimeoutError"
          ? "The request took too long. Refresh activity before trying again."
          : error.message,
        "error",
        error.title || (error.name === "TimeoutError" ? "Taking longer than expected" : "Couldn’t continue"),
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function loadActivity() {
    const account = accountRef.current;
    const data = await request("transactions");
    if (accountRef.current === account) setOperations(data.operations);
    return data.operations;
  }
  async function refresh() {
    const account = accountRef.current;
    if (!account) return;
    if (refreshRef.current?.account === account) return refreshRef.current.promise;
    lastRefresh.current = Date.now();
    setRefreshing(true);
    const promise = (async () => {
      await Promise.allSettled([
        request("wallet").then(data => {
          if (accountRef.current !== account) return;
          setAssets(data.assets); setWalletError(false);
        }).catch(error => {
          if (accountRef.current !== account) return;
          setWalletError(true);
          if (error.status === 401) setSession(null);
        }),
        request("wallet/prices").then(data => {
          if (accountRef.current === account) { setQuotes(data); setQuoteClock(Date.now()); }
        }).catch(() => { if (accountRef.current === account) setQuotes({ prices: [] }); }),
        loadActivity().catch(() => { if (accountRef.current === account) notify("Your recent activity could not be loaded. Please refresh."); }),
      ]);
      if (accountRef.current !== account) return;
      setRefreshing(false);
    })();
    refreshRef.current = { account, promise };
    try { await promise; }
    finally { if (refreshRef.current?.promise === promise) refreshRef.current = null; }
  }
  async function authenticate(action, resume = false) {
    if (config.mode === "hosted") return accept(await client.authenticate(action));
    let progress = { index: 0, state: "working", detail: "Connecting securely…", resume: false, retryAction: action };
    if (resume && setup) progress = { ...setup, state: "working", detail: "Checking your wallet…" };
    setSetup(progress);
    const update = (result) => {
      progress = { ...setupProgress(result, progress), retryAction: progress.retryAction, resume: progress.resume || result.step === "preparing" || result.step === "creation" || Boolean(result.pending) || result.retry === true };
      setSetup(progress);
    };
    try {
      let result = await request(resume ? "direct/continue" : "direct/start", resume ? {} : { action, ...(action === "signup" ? { walletName } : {}) });
      const deadline = Date.now() + 90000;
      for (let step = 0; step < 40; step++) {
        update(result);
        if (result.session) { setSetup(null); setSession(result.session); setNotice(null); return; }
        if (result.retry || result.pending || result.step === "preparing") {
          if (Date.now() >= deadline) break;
          if (result.retry || result.pending) await new Promise(resolve => setTimeout(resolve, 2500));
          result = await request("direct/continue", {});
          continue;
        }
        if (!["signup", "signin", "creation"].includes(result.step)) throw new Error("Wallet setup could not be verified. Sign in with the same passkey to continue.");
        const response = result.step === "signup"
          ? await createTenantPasskey(result.context, result.options)
          : await authenticateTenantPasskey(result.context, result.options);
        if (result.step === "signup") progress.retryAction = "signin";
        setSetup({ ...progress, detail: result.step === "creation" ? "Verifying your approval…" : "Verifying your passkey…" });
        result = await request("direct/verify", { step: result.step, challengeId: result.challengeId, response });
      }
      setSetup({ ...progress, state: "paused", detail: "Confirmation is still pending. Check again to continue this wallet." });
    } catch (error) {
      const cancelled = error.name === "NotAllowedError";
      const detail = cancelled
        ? `The passkey request was cancelled or timed out. ${progress.resume ? "Select Continue setup to try again when you’re ready." : "You can try again when you’re ready."}`
        : error.name === "TimeoutError"
          ? "Confirmation is taking longer than expected. Continue with the same passkey to check your wallet."
          : error.message;
      setSetup({ ...progress, state: cancelled ? "paused" : "error", resume: progress.resume && error.status !== 401, detail: "Setup paused. Continue when you’re ready." });
      notify(detail, "error", cancelled ? "Passkey request not completed" : "Wallet setup needs attention");
    }
  }
  async function accept(value) {
    const token =
      value?.session?.socketfiAccessToken ||
      value?.socketfiAccessToken ||
      value?.session?.accessToken ||
      value?.accessToken;
    if (!token)
      throw new Error("We couldn't complete sign-in. Please try again.");
    const data = await request("session", { accessToken: token });
    if (!data.session?.account)
      throw new Error(
        "Your wallet address is unavailable. Please sign in again.",
      );
    setSetup(null);
    setSession(data.session);
    setNotice(null);
  }
  useEffect(() => {
    let live = true;
    setBootstrap("loading");
    Promise.all([
      request("config"),
      request("session").catch(error => { if (error.status === 401) return { session: null }; throw error; }),
    ]).then(([{ config }, data]) => {
      if (!live) return;
      setConfig(config);
      setWalletName(current => current || suggestWalletName(config.appName));
      setSession(data.session);
      const redirect = config.mode === "hosted" && !data.session && new URLSearchParams(location.search).get("socketfi_auth") === "success";
      setBootstrap(redirect ? "redirect" : "ready");
    }).catch(() => { if (live) setBootstrap("error"); });
    return () => { live = false; };
  }, [bootstrapAttempt]);
  useEffect(() => {
    if (session) refresh();
    else {
      setSetup(null);
      setReview(null);
      setTransactionProgress(null);
      setSheet(null);
      setAssets(null);
      setQuotes(null);
      setRefreshing(false);
      setOperations([]);
    }
  }, [session?.account]);
  useEffect(() => {
    if (!client || bootstrap !== "redirect") return;
    let live = true;
    (async () => {
      try {
        const value = await client.onSuccessRedirect();
        if (!live) return;
        if (!value) throw new Error("Sign-in could not be restored.");
        await accept(value);
        if (live) setBootstrap("ready");
      } catch { if (live) setBootstrap("error"); }
    })();
    return () => { live = false; };
  }, [client, bootstrap]);
  useEffect(() => {
    if (!session || tab !== "wallet") return;
    const update = () => {
      if (document.visibilityState === "visible" && !busyRef.current && Date.now() - lastRefresh.current >= 5000) refresh();
    };
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    const timer = setInterval(() => { setQuoteClock(Date.now()); update(); }, 15000);
    return () => { clearInterval(timer); window.removeEventListener("focus", update); document.removeEventListener("visibilitychange", update); };
  }, [session?.account, tab]);
  useEffect(() => {
    if (!session) return;
    const timer = setTimeout(
      () => {
        setSession(null);
        setSheet(null);
        notify("Your session expired. Sign in again to continue.");
      },
      Math.max(0, session.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [session]);
  useEffect(() => {
    if (!session || !active?.txHash) return;
    const account = session.account;
    return monitorTransaction({
      check: async () => (await request(`transactions/${active.id}/refresh`, {})).operation,
      update: operation => {
        if (accountRef.current !== account) return;
        setOperations(current => current.map(op => op.id === operation.id ? operation : op));
        setReview(current => current?.id === operation.id ? operation : current);
        if (finalStatuses.includes(operation.status)) refresh();
      },
      unavailable: () => {
        if (accountRef.current === account)
          setTransactionProgress({ index: 3, state: "paused", detail: "Status is temporarily unavailable. We’ll keep checking; don’t send this payment again." });
      },
    });
  }, [active?.id, Boolean(active?.txHash), session?.account, session?.expiresAt]);
  async function copy(value) {
    try {
      await navigator.clipboard.writeText(value);
      notify("Address copied.", "success");
    } catch {
      notify("Copy isn't available. Select and copy the address below.");
    }
  }
  function changeWithdrawal(key, value) {
    setWithdraw((d) => ({ ...d, [key]: value }));
    setNotice(null);
  }
  function changeContract(key, value) {
    setContract((d) => ({ ...d, [key]: value }));
    setReadResult(undefined);
    setNotice(null);
  }
  async function prepare(input) {
    setTransactionProgress(null);
    setReview(null);
    try {
      const data = await request("transactions/prepare", {
        ...input,
        requestId: crypto.randomUUID(),
      });
      setReview(data.operation);
      setSheet("review");
      await loadActivity();
    } catch (error) {
      await loadActivity().catch(() => {});
      throw error;
    }
  }
  function dismissTransaction() {
    setSheet(null);
    setReview(null);
    setTransactionProgress(null);
    setNotice(null);
  }
  async function closeSheet() {
    if (busyRef.current) return;
    if (sheet === "review" && review?.status === "prepared") {
      await run(async () => {
        await request(`transactions/${review.id}/cancel`, {});
        await loadActivity();
        dismissTransaction();
      });
    } else {
      dismissTransaction();
    }
  }
  async function approve() {
    let started = false;
    setTransactionProgress({ index: 0, state: "working", detail: "Checking your transaction and network fee…" });
    try {
      const auth = await request(`transactions/${review.id}/authorize`, {});
      started = true;
      setReview({ ...review, status: "awaiting_approval" });
      let data;
      if (auth.direct) {
        const responses = [];
        for (const [index, options] of auth.options.entries()) {
          setTransactionProgress({ index: 1, state: "working", detail: `${auth.approvals?.[index] || "Authorize transaction"}${auth.options.length > 1 ? ` · ${index + 1} of ${auth.options.length}` : ""}` });
          responses.push(await authenticateTenantPasskey(auth.context, options));
        }
        setTransactionProgress({ index: 2, state: "working", detail: "Sending your approved transaction…" });
        data = await request(`transactions/${review.id}/submit`, { responses });
      } else {
        setTransactionProgress({ index: 1, state: "working", detail: "Approve the transaction in the secure window…" });
        const result = await client.signAndSubmitTx({
          ...auth.request,
          accessToken: auth.accessToken,
        });
        if (!/^[a-f0-9]{64}$/i.test(result?.txHash || ""))
          throw new Error("The transaction result is incomplete.");
        data = await request(`transactions/${review.id}/report`, {
          txHash: result.txHash,
        });
      }
      setReview(data.operation);
      setTransactionProgress({ index: 3, state: "pending", detail: "Waiting for confirmation on Stellar…" });
      setSheet("result");
      refresh();
    } catch (error) {
      setTransactionProgress(null);
      if (started && config.mode === "custom") {
        // Cancellation is allowed only if the server has not started a submission.
        const cancelled = await request(
          `transactions/${review.id}/cancel`,
          {},
        ).catch(() => null);
        setSheet(null);
        await loadActivity().catch(() => {});
        if (cancelled)
          throw new Error(
            error.name === "NotAllowedError"
              ? "Approval cancelled. No transaction was submitted."
              : error.message,
          );
        throw new Error(
          "The transaction may have been submitted. Check Activity before sending again.",
        );
      }
      if (started) {
        await request(`transactions/${review.id}/report`, {}).catch(() => {});
        setSheet(null);
        await loadActivity().catch(() => {});
        throw new Error(
          "The transaction outcome is not confirmed. Check its status in Activity before sending again.",
        );
      }
      throw error;
    }
  }
  if (bootstrap !== "ready" || (session && assets === null && !walletError)) {
    const failed = bootstrap === "error";
    return <main className="loading-overlay" aria-busy={!failed}>
      <div className="loading-content">
        <span className="loading-emblem" aria-hidden="true"><Icon name="wallet" /></span>
        {failed ? <>
          <h1>We couldn’t load your wallet</h1>
          <p>Your session hasn’t been cleared. Check your connection and try again.</p>
          <button className="primary" onClick={() => setBootstrapAttempt(value => value + 1)}>Try again</button>
        </> : <><Spinner /><p role="status" aria-live="polite">{session ? "Loading your wallet…" : "Opening your wallet…"}</p></>}
      </div>
    </main>;
  }
  const valuation = portfolio(assets, quotes, config?.network, Date.now());
  return (
    <div className="app">
      <header className="topbar">
        <a href="/" className="brand">
          <span className="brand-icon">
            <Icon name="wallet" />
          </span>
          {config?.appName || "Pocket"}
        </a>
        <span className="network">
          <i />
          {network}
        </span>
        {session && (
          <button
            className="quiet signout"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await request("logout", {});
                setSession(null);
                setSheet(null);
                setTab("wallet");
              })
            }
          >
            Sign out
          </button>
        )}
      </header>
      {!session ? (
        <main className="welcome">
          <section>
            <span className="eyebrow">YOUR EVERYDAY WALLET</span>
            <h1>
              Your money.
              <br />
              Within reach.
            </h1>
            <p>
              Create a wallet in moments. Receive funds, send payments and
              connect with apps, all in one place.
            </p>
            {config?.mode === "custom" && (!setup || setup.retryAction === "signup") && (
              <div className="wallet-name-field">
                <label htmlFor="wallet-name">Wallet name</label>
                <input id="wallet-name" value={walletName} maxLength={32} disabled={busy} autoComplete="off"
                  aria-describedby="wallet-name-help" placeholder="e.g. Personal or Savings"
                  onChange={event => { setWalletName(event.target.value); setNotice(null); if (setup?.state === "error") setSetup(null); }} />
                <small id="wallet-name-help">Shown in your password manager to help you choose the right passkey.</small>
              </div>
            )}
            <div className="welcome-actions">
              <button
                className="primary"
                disabled={!config?.configured || busy}
                onClick={() => run(() => authenticate(setup?.retryAction || "signup", Boolean(setup?.resume)))}
              >
                {busy ? "Setting up your wallet…" : setup ? setup.resume ? "Continue setup" : setup.retryAction === "signup" ? "Create wallet" : "Continue with passkey" : "Create wallet"}
                <Icon name="arrow" />
              </button>
              <button
                className="secondary"
                disabled={!config?.configured || busy}
                onClick={() => run(() => authenticate("signin"))}
              >
                Sign in
              </button>
            </div>
            {setup && (
              <Progress title="Wallet setup" labels={["Passkey", "Approval", "On-chain", "Recovery"]} progress={setup} />
            )}
            {config && !config.configured && (
              <p className="service-note" role="status">
                Wallet services are temporarily unavailable. Please try again
                shortly.
              </p>
            )}
            <div className="trust">
              <span>
                <Icon name="check" />
                You control your wallet
              </span>
              <span>
                <Icon name="check" />
                No seed phrase to manage
              </span>
            </div>
          </section>
          <div className="welcome-art" aria-hidden="true">
            <div className="art-orbit one" />
            <div className="art-orbit two" />
            <div className="art-card">
              <span className="art-logo">
                <Icon name="wallet" />
              </span>
              <span>
                Your wallet.
                <br />
                Your possibilities.
              </span>
              <div className="art-dots">
                <i />
                <i />
                <i />
              </div>
            </div>
          </div>
        </main>
      ) : (
        <main className="dashboard">
          <nav aria-label="Wallet sections">
            {[
              ["wallet", "Wallet"],
              ["activity", "Activity"],
              ["contracts", "Contracts"],
            ].map(([key, label]) => (
              <button
                key={key}
                aria-current={tab === key ? "page" : undefined}
                onClick={() => {
                  setTab(key);
                  setNotice(null);
                  setReview(null);
                  setTransactionProgress(null);
                }}
              >
                {label}
              </button>
            ))}
          </nav>
          {tab === "wallet" && (
            <>
              <div className="page-heading">
                <div>
                  <p className="eyebrow">YOUR ACCOUNT</p>
                  <h1>Wallet</h1>
                </div>
                <button
                  className="address-button"
                  aria-label="Copy wallet address"
                  onClick={() => copy(session.account)}
                >
                  {short(session.account)}
                  <Icon name="copy" />
                </button>
              </div>
              <section className="balance-card">
                <div>
                  <span className="eyebrow">AVAILABLE BALANCE</span>
                  <div className="balance">
                    {walletError || valuation.value === null ? "—" : `$${valuation.value}`}
                    <span>USD</span>
                  </div>
                  <span className="balance-caption">
                    {walletError
                      ? "Balance unavailable"
                      : assets === null
                        ? "Loading your assets…"
                        : quotes === null ? "Updating USD estimate…"
                        : valuation.status === "unavailable" ? "USD estimate unavailable · Asset balances shown below"
                        : valuation.status === "partial" ? "Partial estimate · Some assets couldn’t be priced"
                        : config.network === "TESTNET" ? "Testnet USD estimate · Based on USDC markets"
                        : "USD estimate · Based on USDC markets"}
                  </span>
                </div>
                <div className="wallet-actions">
                  <button
                    onClick={() => {
                      setReceive(null);
                      setSheet("deposit");
                      run(async () =>
                        setReceive(await request("wallet/deposit")),
                      );
                    }}
                  >
                    <Icon name="down" />
                    Deposit
                  </button>
                  <button
                    disabled={
                      busy ||
                      Boolean(active) ||
                      !assets?.some((a) => a.status === "available")
                    }
                    onClick={() => {
                      setWithdraw({
                        asset:
                          assets.find((a) => a.status === "available")
                            ?.contract || "",
                        destination: "",
                        amount: "",
                      });
                      setSheet("withdraw");
                      setNotice(null);
                    }}
                  >
                    <Icon name="up" />
                    Withdraw
                  </button>
                </div>
              </section>
              {active && (
                <div className="pending-strip">
                  <span>
                    {active.status === "prepared"
                      ? "A transaction is ready for your review."
                      : "Withdrawals are paused while we check your previous transaction."}
                  </span>
                  <button className="quiet" onClick={() => setTab("activity")}>
                    View activity →
                  </button>
                </div>
              )}
              <section className="card">
                <div className="section-heading">
                  <h2>Your assets</h2>
                  <button
                    className="icon"
                    aria-label="Refresh balances"
                    disabled={refreshing}
                    onClick={refresh}
                  >
                    <Icon name="refresh" />
                  </button>
                </div>
                {walletError ? (
                  <div className="empty">
                    <p>Your assets couldn't be loaded.</p>
                    <button className="secondary" onClick={refresh}>
                      Try again
                    </button>
                  </div>
                ) : assets === null ? (
                  <p className="empty" role="status">
                    Loading assets…
                  </p>
                ) : assets.length === 0 ? (
                  <p className="empty">Deposit an asset to get started.</p>
                ) : (
                  <div className="assets">
                    {assets.map((a) => (
                      <div className="asset-row" key={a.contract}>
                        <span className="asset-icon">
                          {a.symbol.slice(0, 1)}
                        </span>
                        <div>
                          <strong>{a.symbol}</strong>
                          <span>
                            {a.symbol === "XLM"
                              ? "Stellar Lumens"
                              : short(a.contract)}
                          </span>
                        </div>
                        <div className="asset-balance">
                          <strong>{a.balance ?? "Unavailable"}</strong>
                          <span>{a.symbol}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
              <section className="contract-callout">
                <span className="code-icon">
                  <Icon name="code" />
                </span>
                <div>
                  <h2>Explore what your wallet can do.</h2>
                  <p>
                    Read data or approve a call to a Stellar smart contract.
                  </p>
                </div>
                <button className="quiet" onClick={() => setTab("contracts")}>
                  Open contracts →
                </button>
              </section>
            </>
          )}
          {tab === "activity" && (
            <>
              <div className="page-heading">
                <div>
                  <p className="eyebrow">YOUR WALLET IN MOTION</p>
                  <h1>Activity</h1>
                  <p>Transactions started in this app.</p>
                </div>
                <button
                  className="icon"
                  aria-label="Refresh activity"
                  disabled={busy}
                  onClick={() => run(loadActivity)}
                >
                  <Icon name="refresh" />
                </button>
              </div>
              <section className="card">
                {operations.length === 0 ? (
                  <div className="empty">
                    <Icon name="wallet" />
                    <h2>No activity yet</h2>
                    <p>Your transfers and contract calls will appear here.</p>
                  </div>
                ) : (
                  operations.map((op) => (
                    <div className="activity-row" key={op.id}>
                      <span className="activity-icon">
                        <Icon name={op.kind === "withdraw" ? "up" : "code"} />
                      </span>
                      <div className="activity-info">
                        <strong>{op.label}</strong>
                        <span>{new Date(op.createdAt).toLocaleString()}</span>
                        <span className={`status ${op.status}`}>
                          {op.status.replaceAll("_", " ")}
                        </span>
                        {op.status === "unknown" && (
                          <p>
                            The outcome is unknown. Check your account activity
                            before trying again.
                          </p>
                        )}
                      </div>
                      <div className="activity-actions">
                        {op.status === "prepared" ? (
                          <button
                            className="secondary"
                            disabled={busy}
                            onClick={() => {
                              setReview(op);
                              setSheet("review");
                              setNotice(null);
                            }}
                          >
                            Review
                          </button>
                        ) : (
                          !finalStatuses.includes(op.status) && (
                            <button
                              className="secondary"
                              disabled={busy}
                              onClick={() =>
                                run(async () => {
                                  await request(
                                    `transactions/${op.id}/refresh`,
                                    {},
                                  );
                                  await refresh();
                                })
                              }
                            >
                              Check status
                            </button>
                          )
                        )}
                        {op.txHash ? (
                          <a
                            href={explorer("tx", op.txHash)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            View transaction ↗
                          </a>
                        ) : (
                          op.status === "unknown" && (
                            <a
                              href={explorer("contract", session.account)}
                              target="_blank"
                              rel="noreferrer"
                            >
                              View account ↗
                            </a>
                          )
                        )}
                      </div>
                    </div>
                  ))
                )}
              </section>
            </>
          )}
          {tab === "contracts" && (
            <>
              <div className="page-heading">
                <div>
                  <p className="eyebrow">CONNECTED TO STELLAR</p>
                  <h1>Contracts</h1>
                  <p>
                    Read a contract or review a transaction before approving it.
                  </p>
                </div>
              </div>
              <form
                className="card contract-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  run(async () => {
                    if (contractMode === "read") {
                      setReadResult(undefined);
                      const data = await request("contracts/read", contract);
                      setReadResult(data.value);
                    } else await prepare({ ...contract, kind: "contract" });
                  });
                }}
              >
                <div
                  className="segmented"
                  role="group"
                  aria-label="Contract action"
                >
                  <button
                    type="button"
                    aria-pressed={contractMode === "read"}
                    onClick={() => {
                      setContractMode("read");
                      setNotice(null);
                    }}
                  >
                    Read data
                  </button>
                  <button
                    type="button"
                    aria-pressed={contractMode === "write"}
                    onClick={() => {
                      setContractMode("write");
                      setNotice(null);
                    }}
                  >
                    Make a transaction
                  </button>
                </div>
                <label>
                  Contract address
                  <input
                    required
                    value={contract.contractId}
                    placeholder="C…"
                    autoComplete="off"
                    onChange={(e) =>
                      changeContract("contractId", e.target.value.trim())
                    }
                  />
                </label>
                <label>
                  Function
                  <input
                    required
                    value={contract.method}
                    placeholder="e.g. balance"
                    autoComplete="off"
                    onChange={(e) => changeContract("method", e.target.value)}
                  />
                </label>
                <div className="section-heading">
                  <h2>Arguments</h2>
                  <button
                    className="quiet"
                    type="button"
                    disabled={contract.args.length >= 20}
                    onClick={() =>
                      changeContract("args", [
                        ...contract.args,
                        { type: "address", value: "" },
                      ])
                    }
                  >
                    + Add argument
                  </button>
                </div>
                {contract.args.length === 0 && (
                  <p className="hint">No arguments added.</p>
                )}
                {contract.args.map((arg, i) => (
                  <div className="argument" key={i}>
                    <select
                      aria-label={`Argument ${i + 1} type`}
                      value={arg.type}
                      onChange={(e) =>
                        changeContract(
                          "args",
                          contract.args.map((a, n) =>
                            n === i ? { ...a, type: e.target.value } : a,
                          ),
                        )
                      }
                    >
                      {[
                        ["address", "Address"],
                        ["i128", "Integer (i128)"],
                        ["u32", "Integer (u32)"],
                        ["i64", "Integer (i64)"],
                        ["u64", "Integer (u64)"],
                        ["u128", "Integer (u128)"],
                        ["bytes", "Bytes (hex)"],
                        ["xdr", "Encoded value (XDR)"],
                        ["string", "Text"],
                        ["symbol", "Symbol"],
                        ["bool", "Boolean"],
                      ].map(([v, t]) => (
                        <option key={v} value={v}>
                          {t}
                        </option>
                      ))}
                    </select>
                    <input
                      aria-label={`Argument ${i + 1} value`}
                      required
                      value={arg.value}
                      placeholder={
                        arg.type === "bool" ? "true or false" : "Value"
                      }
                      onChange={(e) =>
                        changeContract(
                          "args",
                          contract.args.map((a, n) =>
                            n === i ? { ...a, value: e.target.value } : a,
                          ),
                        )
                      }
                    />
                    <button
                      className="icon"
                      type="button"
                      aria-label={`Remove argument ${i + 1}`}
                      onClick={() =>
                        changeContract(
                          "args",
                          contract.args.filter((_, n) => n !== i),
                        )
                      }
                    >
                      <Icon name="close" />
                    </button>
                  </div>
                ))}
                <button
                  className="primary wide"
                  type="submit"
                  disabled={
                    busy || (contractMode === "write" && Boolean(active))
                  }
                >
                  {busy
                    ? "Please wait…"
                    : contractMode === "read"
                      ? "Read contract"
                      : "Review transaction"}
                  <Icon name="arrow" />
                </button>
                {contractMode === "write" && active && (
                  <p className="hint">
                    Finish or check your pending transaction in Activity first.
                  </p>
                )}
              </form>
              {readResult !== undefined && (
                <section className="card result">
                  <h2>Contract response</h2>
                  <p className="hint">
                    Simulated read. No transaction was submitted.
                  </p>
                  <pre>{JSON.stringify(readResult, null, 2)}</pre>
                </section>
              )}
            </>
          )}
        </main>
      )}
      {sheet && (
        <Sheet
          title={
            sheet === "deposit"
              ? "Deposit funds"
              : sheet === "withdraw"
                ? "Withdraw"
                : sheet === "review"
                  ? "Review transaction"
                  : "Transaction status"
          }
          onClose={closeSheet}
          busy={busy}
        >
          {sheet === "deposit" && (
            <div className="receive">
              <p>
                Send assets on <strong>{network}</strong> to your wallet.
              </p>
              {receive ? (
                <>
                  <img
                    src={receive.qr}
                    alt="Wallet deposit address QR code"
                    width="240"
                    height="240"
                  />
                  <p className="full-address">{receive.account}</p>
                  <button
                    className="primary wide"
                    onClick={() => copy(receive.account)}
                  >
                    <Icon name="copy" />
                    Copy address
                  </button>
                  <p className="hint">
                    Use a wallet that supports Stellar contract addresses. No
                    memo is needed.
                  </p>
                  <button
                    className="quiet"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await refresh();
                        setSheet(null);
                      })
                    }
                  >
                    I've sent funds · Refresh balance
                  </button>
                </>
              ) : (
                <p role="status">
                  {busy
                    ? "Loading deposit address…"
                    : "Deposit details are unavailable. Close and try again."}
                </p>
              )}
            </div>
          )}
          {sheet === "withdraw" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                run(() => prepare({ ...withdraw, kind: "withdraw" }));
              }}
            >
              <label>
                Asset
                <select
                  aria-label="Asset"
                  value={withdraw.asset}
                  onChange={(e) => changeWithdrawal("asset", e.target.value)}
                >
                  {assets
                    ?.filter((a) => a.status === "available")
                    .map((a) => (
                      <option key={a.contract} value={a.contract}>
                        {a.symbol} · {a.balance} available
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Destination address
                <input
                  required
                  value={withdraw.destination}
                  autoComplete="off"
                  placeholder="G… or C…"
                  onChange={(e) =>
                    changeWithdrawal("destination", e.target.value.trim())
                  }
                />
              </label>
              <label>
                Amount
                <div className="amount-field">
                  <input
                    required
                    inputMode="decimal"
                    aria-label="Amount"
                    value={withdraw.amount}
                    placeholder="0.00"
                    onChange={(e) => changeWithdrawal("amount", e.target.value)}
                  />
                  <button
                    type="button"
                    className="quiet"
                    onClick={() =>
                      changeWithdrawal(
                        "amount",
                        assets.find((a) => a.contract === withdraw.asset)
                          ?.balance || "",
                      )
                    }
                  >
                    Max
                  </button>
                </div>
              </label>
              <p className="hint">
                {network}. Confirm that the destination supports this asset.
              </p>
              <button className="primary wide" disabled={busy} type="submit">
                {busy ? "Checking balance…" : "Review withdrawal"}
                {busy ? <Spinner /> : <Icon name="arrow" />}
              </button>
            </form>
          )}
          {sheet === "review" && review && (
            <>
              <div className="review-summary">
                <span className="eyebrow">
                  {review.kind === "withdraw"
                    ? "YOU ARE SENDING"
                    : "CONTRACT TRANSACTION"}
                </span>
                <h3>
                  {review.kind === "withdraw"
                    ? `${review.review.amount} ${review.review.symbol}`
                    : review.review.method}
                </h3>
              </div>
              <dl className="review-details">
                <dt>Network</dt>
                <dd>{network}</dd>
                {review.review.destination && (
                  <>
                    <dt>To</dt>
                    <dd className="full-address">
                      {review.review.destination}
                    </dd>
                  </>
                )}
                <dt>Contract</dt>
                <dd className="full-address">{review.review.contract}</dd>
                <dt>Function</dt>
                <dd>{review.review.method}</dd>
                {review.kind === "contract" &&
                  review.review.args.map((arg, i) => (
                    <React.Fragment key={i}>
                      <dt>
                        Argument {i + 1} · {arg.type}
                      </dt>
                      <dd className="full-address">{arg.value}</dd>
                    </React.Fragment>
                  ))}
              </dl>
              <p className="hint">
                {config.mode === "custom"
                  ? "Your application covers the network fee. Confirm with your passkey to authorize this transaction."
                  : "Review network fees and the final details in the secure approval window."}
              </p>
              {transactionProgress && <Progress title="Transaction" labels={["Prepare", "Approve", "Send", "Confirm"]} progress={transactionProgress} />}
              <button
                className="primary wide"
                disabled={busy || review.status !== "prepared"}
                onClick={() => run(approve)}
              >
                {busy
                  ? "Processing…"
                  : config.mode === "custom"
                    ? "Confirm transaction"
                    : "Continue to approval"}
                {busy ? <Spinner /> : <Icon name="arrow" />}
              </button>
            </>
          )}
          {sheet === "result" && review && (
            <div className="receive">
              <span className="result-icon">
                {review.status === "confirmed" ? <Icon name="check" /> : ["failed", "expired", "unknown"].includes(review.status) ? "!" : transactionProgress?.state === "paused" ? <Icon name="refresh" /> : <Spinner />}
              </span>
              <h3>
                {review.status === "confirmed"
                  ? "Transaction confirmed"
                  : review.status === "failed" ? "Transaction failed"
                    : review.status === "expired" ? "Transaction expired"
                    : review.status === "unknown" ? "Submission not confirmed"
                    : review.status === "submitting" ? "Submitting transaction"
                    : "Transaction submitted"}
              </h3>
              <p>
                {review.status === "confirmed"
                  ? "Your transaction is confirmed on Stellar."
                  : review.status === "failed"
                    ? "The network reported that this transaction failed."
                    : review.status === "expired"
                      ? "This request expired without being included on Stellar. You can review a new transaction."
                      : review.status === "unknown"
                        ? "We could not confirm submission. We’ll keep checking this request before you can send again."
                        : "You can close this panel. We’ll keep checking confirmation while you use your wallet."}
              </p>
              <Progress title="Transaction" labels={["Prepare", "Approve", "Send", "Confirm"]} progress={review.status === "confirmed" ? { index: 4, state: "complete", detail: "All done." } : ["failed", "expired", "unknown"].includes(review.status) ? { index: 2, state: "paused", detail: review.status === "expired" ? "The transaction expired without confirmation." : "Check Activity before sending again." } : transactionProgress || { index: 3, state: "pending", detail: "Waiting for confirmation…" }} />
              {review.txHash && (
                <a
                  className="explorer-link"
                  href={explorer("tx", review.txHash)}
                  target="_blank"
                  rel="noreferrer"
                >
                  View on explorer ↗
                </a>
              )}
              <button
                className="primary wide"
                onClick={() => {
                  dismissTransaction();
                  setTab(review.status === "confirmed" ? "wallet" : "activity");
                }}
              >
                Done
              </button>
            </div>
          )}
          {notice && <Notification notice={notice} onDismiss={() => setNotice(null)} />}
        </Sheet>
      )}
      {notice && !sheet && <Notification notice={notice} onDismiss={() => setNotice(null)} />}
      <footer>
        <span>Powered by SocketFi</span>
        <span>Your wallet. Your control.</span>
      </footer>
    </div>
  );
}
createRoot(document.getElementById("root")).render(<App />);
