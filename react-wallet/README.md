# Pocket — SocketFi client application

A React wallet with a small Node backend, built as a starting point for applications
using a SocketFi console project. The UI is a customer-facing wallet: configuration
and integration instructions live here, not in the app.

## What the application does

| Action                     | Hosted mode                                       | Direct / custom-domain mode                                 |
| -------------------------- | ------------------------------------------------- | ----------------------------------------------------------- |
| Create wallet / sign in    | SocketFi hosted approval                          | Passkey on your application domain                          |
| Restore session / sign out | Verified token → HttpOnly app session             | Passkey → HttpOnly app session, with current binding checks |
| Receive a deposit          | Account address and QR                            | Account address and QR                                      |
| Balances                   | Stellar RPC reads for configured assets             | Stellar RPC reads for configured assets                     |
| Withdraw                   | Fresh balance check, review, hosted authorization | Fresh balance check, review, direct passkey authorization   |
| Read a contract            | RPC simulation                                    | RPC simulation                                              |
| Invoke a contract          | Hosted transaction approval                       | Direct passkey approval and configured sponsorship          |
| Transaction activity       | This application's operation journal              | This application's operation journal                        |

A deposit is an incoming Stellar transfer to the displayed smart-account address.
This example does not include a fiat on-ramp, EVM bridge or CCTP interface. Activity
shows transactions initiated in this app, not a complete on-chain history indexer.
The withdrawal flow uses the asset contract's `transfer` function; it does not
support exchange memo requirements. Only use destinations that support the asset
and direct receipt without a memo.

## Run locally

Use **Node 24 LTS** (recommended; `.nvmrc` is included) or Node **22.12+**
on the 22.x line. Node 23 is not supported by the template’s dependencies.
npm is included with Node.

Clone the repository and install the template. It uses the published npm packages
`@socketfi/react@2.2.0` and `@socketfi/server@1.2.0`; no SDK source build is needed:

```sh
git clone https://github.com/Socket-Fi/templates.git
cd templates/react-wallet
npm ci
cp .env.hosted.example .env
```

For custom-domain passkeys, use `cp .env.custom.example .env` instead.
Both examples use `MODE=prod` (hosted SocketFi services) and `NETWORK=TESTNET`;
your application can still run on localhost. Fill in the project credentials.
Custom mode also requires the active tenant request ID and an exact matching
RP ID/origin registered in the console. The combined `.env.example` remains
available as a reference. Do not commit your populated `.env`.

Configure `.env` using the console steps below, then start the application:

```sh
npm run dev
```

You do not need to run the SocketFi API, console backend, Docker or a local
database to start this template. It connects to the standard SocketFi services.
Do not use project credentials from a separate local console with the hosted
services: the project must be registered in the environment that serves the SDK.

Open **http://localhost:5180**. Before credentials are configured, the welcome screen
is visible but sign-in is disabled. There are no fake balances or automatic account
creation. Changes to `.env` require a server restart.

This folder is self-contained. You can copy it into your own application repository;
keep its package lockfile to install the same dependency versions. No files from
the SocketFi API repository or other templates are required.

The template pins patched Axios and TOML versions through npm `overrides`, including
transitive dependencies of the published SDKs. Preserve those overrides when
copying the app and run `npm audit --omit=dev` after dependency updates.

## Create your app and configure its console project

### 1. Create a project

Open the [SocketFi developer console](https://console.socket.fi), sign in and
complete your developer profile if prompted. Go to **Projects → Create project**.
Enter your application's name and create it. The console generates a unique project
identifier; no React/React Native selection is needed.

Save the **Client ID** and **Client secret** when shown. The secret is displayed
only once. Confirm you have saved it, then open the project. The project identifier
is for management; use the Client ID for SDK configuration.

### 2. Register your application's origin

In the project, open **Settings → Website origins**. Add one exact origin per line
and select **Save changes**. For this template, add:

```text
http://localhost:5180
```

Use `https://your-application.example` for a deployed app. Include the scheme and
port where applicable, but no path. `localhost` and `127.0.0.1` are different
origins. If you change the local port, update `PORT`, `APP_ORIGIN` and the console
origin together. Website origins permit application requests; a custom passkey RP
is configured separately.

### 3. Choose how users sign in

| Experience                        | Template setting        | Console setup                                                              |
| --------------------------------- | ----------------------- | -------------------------------------------------------------------------- |
| SocketFi-hosted sign-in           | `SOCKETFI_MODE=hosted` (default) | Project credentials and website origins; no custom passkey domain required |
| Passkeys on your app's own domain | `SOCKETFI_MODE=custom`           | Project credentials, website origins and an active custom passkey domain   |

For custom mode, open **Overview → Configure passkey domain** and select your
project and network. For local TESTNET, select localhost development, set the exact
application origin/port. Choose **SocketFi-managed** account deployment, or provide
your own deployment authority's public address.
Register the configuration and wait until it is active. For a business domain,
configure the RP ID and origins, add the DNS verification record shown by the
console, verify it and complete registration. PUBLIC requires production approval.
Copy the resulting tenant request ID for the custom-mode settings below.

`NETWORK` defaults to `TESTNET`; `PUBLIC` means Stellar Mainnet. Network and mode
values are case-sensitive. Creating a console project does not by itself prove that
hosted paymaster setup, production access or BLS operators are ready. Confirm those
services for the chosen environment before testing account creation or payments.

### 4. Connect this template

Follow **Run locally** above, then edit this folder's `.env`:

- Copy Client ID to `SOCKETFI_CLIENT_ID`.
- Copy the saved secret to `SOCKETFI_CLIENT_SECRET`.
- Set `APP_ORIGIN` to the exact origin registered in step 2.
- Set `NETWORK` and `SOCKETFI_MODE` if changing their TESTNET/hosted defaults.
- Set `MODE=dev` to use your local API, or `MODE=prod` (default) for hosted SocketFi services.
- Add custom-domain settings only when using `SOCKETFI_MODE=custom`.

All credentials stay in the Node backend; none belong in a `VITE_` variable. If you
lost the secret, use **Credentials → Replace client secret**, save the replacement
and update your backend. Replacement revokes the previous secret, so do not rotate
it just to inspect the template. Restart after changing `.env`.

### 5. Test the integration

Open your registered local origin and create a TESTNET wallet. Sign out, sign back
in with the same method and check that the account address remains the same. Receive
a small test deposit, refresh balances, review a small withdrawal and inspect its
confirmed status. Use Contracts to simulate a read before testing a permitted write.
These are manual acceptance steps; starting the template does not perform them.

If sign-in reports a project/origin/network mismatch, check the Client ID, exact
allowed origin and selected network first. If a custom account is pending, sign in
with the same passkey to check its existing creation operation instead of creating
another. Never put keys or tokens into a support screenshot.

### Application name

You do not need an app-name environment variable. The template retrieves the
registered project's display name from SocketFi using its Client ID and uses it for
the wallet header, hosted branding and direct passkey registration label. It caches
the result for five minutes. This is display metadata, not authentication authority.

The current metadata endpoint reads SocketFi's API project registry. Console names
and renames must be reflected in that registration to appear here; automatic
console-to-registry synchronization is not implemented by this template. If metadata
is unavailable, the template keeps the last valid name or its initial **Pocket**
branding. It does not block authentication or claim that registration is complete.

### Hosted authentication

```dotenv
APP_ORIGIN=http://localhost:5180
PORT=5180
SOCKETFI_CLIENT_ID=your-console-client-id
SOCKETFI_CLIENT_SECRET=your-server-only-secret
NETWORK=TESTNET
MODE=prod
SOCKETFI_MODE=hosted
RPC_URL=https://soroban-testnet.stellar.org
```

The standard API (`https://api.socket.fi`) and hosted sign-in service
(`https://auth.socket.fi`) are built in. The server SDK pins the token issuer to
`https://socket.fi`; it identifies the authentication service, not the Stellar
network, so it is the same for TESTNET and PUBLIC. Issuer verification remains
enabled without an environment setting. Your application is identified by its
project client ID and `APP_ORIGIN`, not by changing the token issuer.

`RPC_URL` selects your Stellar RPC provider. It defaults to the public Stellar
TESTNET RPC when omitted on TESTNET; PUBLIC requires an explicit matching RPC.
The app verifies the RPC network before use. If upgrading an existing `.env`,
rename `SOCKETFI_NETWORK` to `NETWORK`, `SOCKETFI_AUTH_MODE` to `SOCKETFI_MODE`,
and `SOCKETFI_RPC_URL` to `RPC_URL`. If your previous file used `MODE=hosted` or
`MODE=custom`, move that value to `SOCKETFI_MODE` and set `MODE=prod` or `dev`.
Remove the old API/auth/issuer settings.
Project credentials and the allowed application origin are still required.

The browser calls `authenticate("signup" | "signin")`. The backend verifies the
returned access token using `@socketfi/server`, checking issuer, client ID, exact
origin, network and expiry. It issues a random HttpOnly, SameSite=Strict application
cookie. The token remains in server memory; it is not written to browser storage.
A transaction temporarily receives the token needed by the hosted SDK and obtains
fresh approval through `signAndSubmitTx`. Signing in alone never submits a payment.
The project's hosted paymaster must already be configured in SocketFi.

### Direct authentication on your own domain

1. Register and activate the tenant policy in the console. For local TESTNET,
   choose localhost development, RP ID `localhost` and the exact application origin.
   A public-domain configuration needs domain verification. PUBLIC activation needs
   SocketFi approval.
2. Set the following additional values. Use the active tenant request ID, not your
   project ID. Managed sponsorship is the default; no sponsor secret is required.

```dotenv
SOCKETFI_MODE=custom
SOCKETFI_TENANT_ID=your-64-character-tenant-id
SOCKETFI_RP_ID=localhost
SOCKETFI_LOCAL_DEVELOPMENT=true
SOCKETFI_MAX_FEE_STROOPS=10000000
SOCKETFI_ASSET_CONTRACTS=
SOCKETFI_WRITE_CONTRACTS=
```

3. Select **SocketFi-managed** account deployment in the console so the project's
   managed public G address becomes its tenant deployment authority. SocketFi must
   enable the project's sponsorship policy and the managed account must have funds
   on the selected network. Your application does not receive its private key.
   Existing tenants with another authority require an authorized policy change;
   selecting managed sponsorship does not alter a registered authority.
4. Confirm that SocketFi tenant account creation and its BLS operators are available
   for the project. SocketFi-managed operator configuration is a platform task, not
   an app environment secret. Account creation waits for canonical deployment
   **and recovery activation**; both networks require BLS.
5. Visit the configured application origin. Create wallet registers a resident
   ES256 passkey, then requests its proof of possession for the exact factory
   challenge. SocketFi verifies the request, simulates it, applies sponsorship limits
   and signs with the managed deployment authority. It does not show a wallet as ready
   while deployment or recovery activation is pending.
6. If creation is pending, sign in using the **same passkey**. The stable operation
   request ID resolves to the same API operation. Saved submission receipts allow
   reconciliation without allocating another wallet.
   Failed or expired creation is surfaced for support rather than silently replaced.

For an HTTPS business domain, set `APP_ORIGIN` and `SOCKETFI_RP_ID` accordingly and
set `SOCKETFI_LOCAL_DEVELOPMENT=false`. The ceremony runs on that eligible origin;
it does not redirect to SocketFi's RP. A passkey from hosted SocketFi is a different
credential and cannot simply be reused on the business domain.

SocketFi API and hosted sign-in endpoints are built into the template. Projects do
not need to configure them. Custom-domain passkey ceremonies use your configured
application origin while the tenant API remains SocketFi-managed.

## Fee sponsorship and your own paymaster

Authentication mode and sponsorship ownership are separate decisions. A project
can use hosted or custom-domain passkeys independently of who pays network fees.

| Sponsorship model | Who holds the fee-payer key?            | App environment                                                 |
| ----------------- | --------------------------------------- | --------------------------------------------------------------- |
| SocketFi-managed  | SocketFi's sponsorship service          | No sponsor secret in the app                                    |
| App-managed       | Your trusted backend or signing service | `SOCKETFI_SPONSOR_SECRET` for this template's local-key adapter |

With managed provisioning enabled, creating the console project also creates its
managed paymaster and shows the public address under
**Credentials → Fee sponsorship account**. Custom-domain setup offers
**SocketFi-managed** or **My own authority** for deployment. This is a deployment
choice; spending eligibility still comes from the project’s sponsorship policy.

New managed paymasters are automatically queued for Friendbot funding on TESTNET.
Funding runs separately from project creation, so a temporary Friendbot outage
does not discard the project’s credentials. SocketFi checks the account before
each attempt and retries pending funding after a service restart. PUBLIC accounts
are never funded by Friendbot and require separate funding.

Testnet developers should not need manual approval just to obtain a managed
project account. If the console reports that no managed account is available,
project provisioning is disabled, incomplete or unavailable in that environment;
it is not a requirement to bring your own key. Projects created while provisioning
was disabled need platform-side provisioning for their existing Client ID. Do not
rotate credentials or recreate a project as a workaround. The real TESTNET local
runner supports managed provisioning and Friendbot funding; simulated console
mode does not create or fund on-chain accounts.

The managed public address is not proof that it is funded or that every contract
call is eligible for sponsorship. Network activation, funding, budgets and BLS
account-creation readiness are separate checks. PUBLIC custom-domain activation
still requires SocketFi approval.

In custom mode, omit `SOCKETFI_SPONSOR_SECRET` or leave it empty to use managed
sponsorship. No separate sponsorship-mode setting is needed. The template obtains the managed public
address from the authenticated tenant API. SocketFi holds the fee-payer key;
users still approve their exact transaction with their passkey on your domain.
Calls without contract authorization also require a separate passkey approval.
The API checks the current binding, contract/function allowlist, fee ceiling,
daily budget and network before signing. Repeated submissions reuse a recorded
transaction; uncertain outcomes do not cause a replacement payment.

For an app-owned sponsor, set:

```dotenv
SOCKETFI_SPONSOR_SECRET=your-server-only-stellar-secret
```

Use a dedicated, funded account. For creation, this adapter also requires that
account to be the tenant's registered deployment authority. Never use an end-user
wallet or treasury key. The secret stays on your server; do not enter it in the
console, prefix it with `VITE_`, or ship it in a mobile application. A non-empty
secret automatically selects your own sponsor. An invalid secret stops startup;
it never silently falls back to managed sponsorship.

Hosted mode continues using the existing hosted sponsorship flow. The optional
sponsor secret configures this template's custom adapter; it does not change a
hosted project's backend policy. Custom managed creation currently supports passkeys, as used by
this template. It does not add managed Stellar/EVM tenant creation.

Managed sponsorship requires the updated API and server SDK, an active project
paymaster, operator-approved calls/budget, and a transaction-capable MongoDB
replica set. Creating a paymaster address alone does not enable unlimited funding.
See [managed sponsorship operations](https://github.com/Socket-Fi/socketfi-sdk/blob/main/projects/tenant-sponsorship.md) for
operator setup, rollout and recovery of uncertain submissions.

## Assets, withdrawals and contract interaction

Both hosted and custom mode show **XLM and Circle USDC** by default, even when
their balances are zero. The server selects their contracts for `NETWORK`; Testnet
assets are separate from Mainnet assets. Balances are read from your configured RPC.

To replace the defaults, copy `assets.example.json` to `assets.json`, edit the
selected network's list, and set this server environment variable:

```dotenv
SUPPORTED_ASSETS_FILE=./assets.json
```

Alternatively, use an environment value (without a `VITE_` prefix):

```dotenv
SUPPORTED_ASSETS_JSON='{"TESTNET":[{"code":"XLM"},{"code":"USDC"}],"PUBLIC":[{"code":"XLM"},{"code":"USDC"}]}'
```

Use one source, then restart the server. The selected network must have 1–20 unique
assets. Supported entries are `{"code":"XLM"}`, `{"code":"USDC"}`, a classic asset
`{"code":"ASSET","issuer":"G…"}`, or `{"contract":"C…","symbol":"ASSET"}`.
Replace abbreviated addresses with complete, valid addresses. The server derives
classic asset contracts for the selected network. Custom contract addresses must
be verified by the project owner; a valid address alone does not establish its
network, issuer or safety. Do not use `USDC` or `XLM` labels for other assets.
The defaults follow [Circle's Stellar USDC issuers](https://www.circle.com/multi-chain-usdc/stellar).

The older `SOCKETFI_ASSET_CONTRACTS` setting remains available for adding contracts
to the defaults; it cannot be combined with either new setting. Asset visibility
does **not** grant sponsorship permission: managed sponsorship must separately
allow the exact asset contract and `transfer` method within the project's budget.
Listing USDC does not fund the wallet or authorize spending from it.

Balances are always fetched live. Display metadata is cached for up to five minutes;
withdrawals fetch fresh decimals and balance for the selected asset before approval.
Failed reads show **Unavailable**, never a fabricated zero. Amounts use integer
atomic units and exact decimal conversion.

### Why a managed withdrawal can request two approvals

Signing in establishes an application session; it does not authorize a transfer.
In custom mode with managed sponsorship, one passkey assertion authorizes the
Soroban account transaction and a second authorizes its fee-sponsorship request.
The second request binds the account, project, network, transaction, nonce and fee
limit. The app labels both requests and shows their order. An ordinary Stellar
transaction does not inherently need two passkey prompts: this is the current
managed-sponsorship protocol. An own-sponsor transfer typically has one account
approval; complex calls can require more than one authorization entry.

The confirmation screen checks the existing transaction for up to 45 seconds,
then leaves it available in Activity. Polling never resubmits a transaction.
Closing the result clears the progress display while retaining the transaction
record. Errors use a dismissible top-right toast (below the header on mobile),
remain visible until dismissed or corrected, and do not block the form. Success
notifications dismiss after five seconds. Account creation still requires confirmed deployment and recovery activation
before the wallet is reported ready.

The Contracts tab accepts a contract address, function and ordered typed arguments:
address, string, symbol, boolean, u32, i64, u64, i128, u128, hexadecimal bytes and
base64 ScVal XDR. Reads simulate only and do not spend
fees or submit a transaction. For vectors, maps, structs and other contract-specific schemas, encode the argument
with the contract's generated SDK/spec and select **Encoded value (XDR)**. The
backend requires a canonical valid ScVal. Argument types must match the target
contract; simulation rejects incompatible calls.

For direct writes, add reviewed destination contracts to `SOCKETFI_WRITE_CONTRACTS`.
The app can invoke any configured contract through the same adapter; it is not tied
to a specific DeFi protocol. The allowlist protects the server's sponsorship key
from arbitrary untrusted calls. Asset withdrawals use the asset list instead.
Contracts can execute nested calls, so review their behavior before sponsoring them;
do not treat an address allowlist as a contract security audit. Keep the sponsor
minimally funded and add application spending/rate policies before public access.

The direct adapter rejects authorizations for third-party signers or its funding key,
supports up to eight wallet authorization entries and obtains a fresh passkey
assertion for each. Calls with no contract-account auth still require a one-use
passkey approval bound to the project, network, account and exact transaction.
The app checks the current binding and authorization nonce again before submission.
A new simulation cannot silently replace already approved auth entries.

## Configuration reference

| Variable                                       | Purpose                                                                  |
| ---------------------------------------------- | ------------------------------------------------------------------------ |
| `APP_ORIGIN`, `PORT`                           | Exact public app origin and local listener port                          |
| `SOCKETFI_CLIENT_ID`, `SOCKETFI_CLIENT_SECRET` | Console project credentials; secret is server-only                       |
| `NETWORK`                                      | `TESTNET` or `PUBLIC`                                                    |
| `MODE` | `prod` (default): hosted SocketFi API; `dev`: local TESTNET API |
| `SOCKETFI_MODE` | `hosted` (default) or `custom`: user sign-in flow |
| `RPC_URL`                                      | HTTPS Stellar RPC on the selected network; required for PUBLIC           |
| `SOCKETFI_TENANT_ID`, `SOCKETFI_RP_ID`         | Active direct-mode tenant and RP domain                                  |
| `SOCKETFI_LOCAL_DEVELOPMENT`                   | Explicit TESTNET localhost permission; false for business domains        |
| `SOCKETFI_GUARDIANS`                           | Optional initial G/C guardian addresses, comma-separated, maximum five   |
| `SOCKETFI_SPONSOR_SECRET` | Optional server-only authority / fee payer secret; omit or leave empty for managed sponsorship |
| `SOCKETFI_MAX_FEE_STROOPS`                     | Maximum total direct transaction fee; default 10,000,000 stroops / 1 XLM |
| `SUPPORTED_ASSETS_FILE` / `SUPPORTED_ASSETS_JSON` | Network-specific supported assets; XLM + USDC when omitted               |
| `SOCKETFI_ASSET_CONTRACTS`                     | Legacy additional asset contracts; cannot combine with explicit catalog |
| `SOCKETFI_WRITE_CONTRACTS`                     | Reviewed direct-mode contracts eligible for write sponsorship            |

There is no React/React Native project setting. SDK selection does not change the
project's identity or security policy. Native applications still require their own
platform associations. Guardians are emergency controls, not BLS recovery operators.

## State, cancellation and recovery

Prepared operations expire after five minutes. Direct passkey transaction challenges
expire after 90 seconds and also have a ledger expiry. Activity distinguishes
prepared, awaiting approval, submitted, unknown, confirmed, failed, cancelled and
expired. Confirmed outcomes include an explorer link.

The server stores an operation before authorization and the transaction hash before
direct submission. A timeout never proves failure. Refresh Activity to reconcile the
same hash. The app blocks another write while an unresolved operation exists.
Direct approvals can be cancelled only before submission starts. Hosted approval
outcomes without a hash remain unknown: they require investigation rather than an
automatic resend. A missing RPC transaction is not treated as a failed payment.

The `.data/` directory contains private, mode-0600 single-process files. Back it up
and never serve or commit it. `operations.json` holds unsigned activity metadata;
the scoped direct store holds public credentials, counters, account links and any
pending signed **creation** envelope needed to resume the same deployment. It holds
no passkey private keys. Server restarts clear sessions/challenges; users sign in
again, while account links and operation history persist. An unsubmitted direct
approval can be cancelled after restart. Never delete the store to fix a payment.

## Source map

- `src/main.jsx`, `src/styles.css`: customer wallet, forms, reviews and status UI.
- `shared/config.mjs`: validated, allowlisted public configuration.
- `server/app.mjs`: same-origin routes, sessions and operation state machine.
- `server/wallet.mjs`: typed calls, exact amounts, reads and confirmation matching.
- `server/direct.mjs`: tenant enrollment, WebAuthn verification and direct signing.
- `server/journal.mjs`: local durable operation journal.
- `server/project-display.mjs`: cached, validated project display metadata.
- `server/index.mjs`: env loading, SDK wiring and production/static server.
- `test/`: HTTP, amount, XDR, WebAuthn and workflow tests using synthetic fixtures.
- `scripts/browser-check.mjs`: local UI checks with isolated browser fixtures.

## Service availability

This template installs the published SocketFi SDKs from npm. It does not bundle
or deploy the SocketFi API. Hosted mode uses the existing hosted
services. Custom mode requires the tenant/account/sponsorship API release and real
BLS operators described above. A passing local build or mocked test cannot prove
that those services are enabled for your console project. Keep `NETWORK=TESTNET`
for initial integration testing.

## Running against a local SocketFi API

Choose infrastructure and authentication separately:

```env
MODE=dev
SOCKETFI_MODE=custom
NETWORK=TESTNET
```

`MODE=dev` selects `https://127.0.0.1:6062`. `MODE=prod` selects
`https://api.socket.fi`, even if a local override remains set. Switching MODE does
not change NETWORK: you can test against hosted services on TESTNET. Defaults are
`MODE=prod`, `SOCKETFI_MODE=hosted`, and `NETWORK=TESTNET`.

The local tenant API supports custom authentication only. `MODE=dev` rejects
hosted authentication, PUBLIC and `NODE_ENV=production` with a startup error.
For hosted sign-in, use `MODE=prod`; your application can still run on localhost.

Trust the local API certificate before starting Node:

```sh
NODE_EXTRA_CA_CERTS=/absolute/path/to/local-api-cert.pem npm run dev
```

For a different local API port, optionally set `SOCKETFI_LOCAL_API_URL` to an HTTPS
loopback origin. Never disable TLS verification. Use credentials and a tenant
created in the selected environment; local and hosted records are separate.
The registered origin must match `APP_ORIGIN`, including its port. Restart the
application after changing configuration. MODE chooses services; `npm run dev`
controls frontend hot reload independently.

Local HTTP readiness does not guarantee account creation is enabled. The API still
needs real configured BLS recovery operators, an active tenant, a funded deployment
authority, and an enabled/funded sponsorship policy for managed sponsorship. Local
servers use the real TESTNET contracts; account creation and transfers are live
TESTNET operations, not simulations.

## Build and test

```sh
npm test
npm run build
npm start
```

The tests do not spend funds. They include actual local ES256/WebAuthn verification
and SDK factory-operation round trips, with simulated tenant/RPC responses. Browser
fixtures are not a claim of live account deployment. Complete TESTNET acceptance
with your console project, passkey device, funded authority and BLS operators before
releasing an integration.

## Deploying an application based on this template

Serve the production build through the Node backend and an HTTPS reverse proxy that
preserves the configured Host. Static hosting alone cannot run the server routes.
Use a persistent volume for `.data/`; do not use ephemeral/serverless storage for
this adapter. Do not expose the Vite development server publicly.

Before multiple replicas or public/mainnet use, replace local files, in-memory
sessions/challenges, rate limits and process locks with transactional/shared storage
and a durable transaction coordinator. Add sponsor quotas, authentication abuse
controls, monitoring, recovery tooling and backups. Complete real passkey, network,
BLS activation and withdrawal acceptance. The template is an integration reference,
not an audited custody, sponsorship or enterprise authentication service.

### Continuing wallet setup

Custom-domain onboarding shows four confirmed milestones: passkey verification,
wallet approval, Stellar confirmation and recovery activation. A checkmark means
that stage was acknowledged by the server; elapsed time never marks a step done.
After submitting, the app checks the same operation for up to 90 seconds and then
offers **Continue setup** if confirmation is still pending. It does not create a
replacement operation or automatically duplicate an approved transaction.

If setup stops after creating a passkey, use **Sign in** with that same passkey.
The saved credential and stable request ID recover the original attempt. A
browser-bound continuation expires after 15 minutes and is cleared on sign-out
or completed setup. Signing in restores access after a server restart or expiry.
The wallet becomes available only after canonical account and recovery checks
pass. Keep the template’s server data directory when restarting development.

New custom-domain passkeys start with an editable name based on the console
project name and six random digits, such as `test-app-123445`. Users can accept
it or enter their own name (up to 32 characters and 48 UTF-8 bytes). Both WebAuthn
name fields receive the chosen name; no hidden suffix is added. Duplicate names
in the current project's credential store are rejected with a prompt to choose
another name or sign in. The six-digit reference is only a display label, not a
UUID, secret, credential ID, account address or authorization factor. Credential
user handles remain independently random. Password managers control how labels
are displayed. Existing passkeys keep their old labels.

Custom mode reads the console project name through the server-authenticated
`GET /api/tenants/project/profile` endpoint; hosted mode uses public project
metadata. The client secret stays on the template server. If metadata is
unavailable, the app retains its last valid display name or the default branding;
this never changes project authorization.

During account creation, status polling may overlap with background confirmation
and recovery activation. The API returns the latest saved state while its worker
holds the operation lease. If an older API returns `OPERATION_BUSY`, the template
continues bounded polling without replaying the passkey approval or marking any
additional step complete. After the polling window, users can continue with the
same passkey. A temporary polling conflict is not a failed deployment.


### Wallet loading and USD estimates

The app restores the server session behind a loading screen before showing either
sign-in or the wallet. A temporary restoration failure offers **Try again** without
clearing the session. Sessions are currently held in server memory: restarting the
Node server requires signing in again, but does not remove saved wallets or passkeys.

Asset balances refresh on opening the wallet, returning to the visible wallet tab,
and every 15 seconds while that tab is visible and no approval is in progress.
Refreshes are deduplicated. Use the refresh button after a deposit to check sooner.
Balances come from the selected network's RPC; a history indexer delay does not
prevent a confirmed token balance from appearing. USDC must match the configured
network and issuer; a different token with the same symbol is a different asset.

**Available balance** shows an estimated USD portfolio value, with token quantities
listed below. The template server calls the authenticated, read-only SocketFi
`POST /api/tenants/project/asset-prices` endpoint using its existing project
credentials. This endpoint must be included in your API deployment; no additional
browser key or pricing configuration is required. Quotes reuse SocketFi's Stellar
DEX order-book pricing service. The history indexer's transaction valuations are
not used as current balances.

Quotes use canonical USDC as the dollar reference, not an independent USD oracle.
TESTNET values are labelled as test estimates. Prices are unit-size indicative
quotes, not a guarantee of liquidation value for the entire portfolio. The API
checks asset code/issuer against its network-specific contract before pricing it;
unsupported or unverified assets remain unpriced. Client aggregation uses exact
integer arithmetic and rounds only the final displayed total to cents.

The proxy caches quotes for 10 seconds, rejects quotes older than 30 seconds, and
never blocks balance loading on pricing. Missing prices produce a labelled partial
estimate or an unavailable value, never a fabricated zero for positive holdings.
Price outages do not disable withdrawals. Pricing grants no sponsorship, changes
no fee limits and is never used to authorize spending.


### One confirmation for sponsored withdrawals

A normal custom-domain withdrawal asks for one passkey signature. Before prompting,
the server requests a short-lived sponsorship authorization from SocketFi. The API
simulates the exact call, records the current account binding and fee ceiling, and
returns the account's Soroban authorization challenge. The passkey signs that
challenge once. The API verifies the same signed authorization, enforces its fee
policy and daily budget, and signs the transaction envelope with the sponsor key.
There is no separate user signature to approve fee coverage.

This flow requires the API's `prepare-sponsorship` endpoint and the corresponding
server SDK release. Update the API before deploying this template. Existing clients
using the earlier separate sponsorship proof remain compatible. Calls with no
account authorization still request one backend intent approval; that proof is not
an on-chain account signature. Calls requiring multiple authorization entries are
rejected by this template before prompting. Prepared approval contexts expire after
at most 90 seconds and are invalidated by account-binding changes. Account creation
and login are separate ceremonies and are unaffected.

### Supported-asset sponsorship

With custom authentication and a managed sponsor, startup synchronizes the catalog
with the API. No `SUPPORTED_ASSETS_FILE` or `SUPPORTED_ASSETS_JSON` means open mode:
XLM and canonical USDC are displayed initially, and user-added asset transfers can
be sponsored. An explicit list replaces the defaults and restricts transfer fee
coverage to those contracts. Use the same configuration across all replicas for
one project/network. A failed synchronization stops startup instead of quietly
running with a different policy. Restart after changing the catalog.

This policy covers exact positive transfers from the authenticated smart account.
It does not approve arbitrary contract methods or raise fee limits. Providing your
own sponsor secret makes your server responsible for its own sponsorship policy.
Legacy hosted sponsorship remains on its existing API path.

The price proxy uses the public server SDK's `SocketFiPortfolio` client. Other apps
can use that same client for prices and exact portfolio totals; see the
[portfolio integration guide](https://github.com/Socket-Fi/socketfi-sdk/blob/main/projects/portfolio.md).
