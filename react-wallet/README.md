# Pocket — SocketFi React wallet example

A working React + Vite application with a Node backend. Use it to create and access
a smart account, receive deposits, withdraw assets, inspect balances and USD
estimates, and read or invoke a Stellar contract. Configuration stays on the server;
the wallet UI is an example customer experience.

## Start here

1. [Configure your console project](#create-your-app-and-configure-its-console-project).
2. [Run the app](#run-locally) with the appropriate environment example.
3. Use the [complete configuration reference](#configuration-reference) for defaults,
   required values and optional features.
4. Before changing domains, read [domain and port changes](#changing-a-domain-port-or-network).

| Environment file | Use it for |
| --- | --- |
| [.env.custom.example](.env.custom.example) | Your own passkeys on `http://localhost:5180`, using hosted SocketFi services on TESTNET |
| [.env.custom.https.example](.env.custom.https.example) | Your own HTTPS application domain on TESTNET |
| [.env.custom.public.example](.env.custom.public.example) | Your own HTTPS domain on PUBLIC, after Mainnet provisioning |
| [.env.hosted.example](.env.hosted.example) | Existing SocketFi-hosted sign-in integrations on TESTNET |
| [.env.example](.env.example) | Combined variable reference, with the runtime's hosted defaults |

The console's custom-domain flow is the starting point for new integrations. The
example still supports hosted authentication and its **runtime default remains
`SOCKETFI_MODE=hosted`**. Copy the custom example to select your own passkey domain.

## Run locally

Use Node **24** (see `.nvmrc`) or Node **22.12+** on the 22.x line.

```sh
git clone https://github.com/Socket-Fi/socketfi-examples.git
cd socketfi-examples/react-wallet
npm ci
cp .env.custom.example .env
```

Edit `.env` with your console project's credentials and active tenant ID, then run:

```sh
npm run dev
```

Open **http://localhost:5180**. Run commands from this app directory so `.env` and
relative asset-file paths resolve correctly. Restart the server after changing
environment values. Existing process environment values take precedence over `.env`.
Never overwrite a populated `.env` just to change one setting.

The example uses published `@socketfi/react@2.2.0` and `@socketfi/server@1.2.0`.
It does not require a checkout of the SDK, a local SocketFi API, Docker or a local
database when `MODE=prod`. Keep `package-lock.json` and the security overrides in
`package.json` when copying the app. A custom configuration must have a valid tenant
ID even before startup; empty credentials alone do not complete setup.

## Create your app and configure its console project

### 1. Create a project and save credentials

Sign in at [console.socket.fi](https://console.socket.fi) and create a project.
The console generates the project identifier. In **Credentials**, save the Client
ID and Client secret; the secret is shown only when issued.

| Console value | App setting | Meaning |
| --- | --- | --- |
| Client ID | `SOCKETFI_CLIENT_ID` | Identifies your integration |
| Client secret | `SOCKETFI_CLIENT_SECRET` | Authenticates this app's Node backend |
| Tenant ID in the active domain configuration | `SOCKETFI_TENANT_ID` | Selects the registered network/factory/passkey policy; 64 lowercase hex characters |
| Passkey domain / RP ID | `SOCKETFI_RP_ID` | Domain only, without scheme, port or path |
| Exact application URL | `APP_ORIGIN` | Browser origin, including scheme and non-default port |
| Managed paymaster address | No secret setting | Public deployment/sponsorship account; SocketFi holds its key |
| Factory address | No template setting | Resolved through the selected tenant; do not paste it into `SOCKETFI_TENANT_ID` |

The project name, project identifier, Client ID, tenant ID and wallet address are
different values. Copy the tenant ID from the activated domain configuration;
do not generate or calculate one in the application.

### 2. Configure Domains & origins

Open the project's **Domains & origins** tab and select **Testnet**. Register
`http://localhost:5180` as an application origin. For your passkey configuration,
choose localhost development, RP ID `localhost`, and that same exact origin.

Application origins allow integration requests. Passkey origins are part of the
tenant's authorization policy. They should match where appropriate, but saving an
application origin does not update an already registered on-chain passkey policy.

Choose **SocketFi-managed** deployment unless you intend to operate your own
deployment/sponsorship account. Activate the configuration and wait for **Active**
before copying its tenant ID. TESTNET provisioning runs automatically after the
required checks. A saved draft or submitted request is not an active tenant.

For a business domain, use an origin such as `https://wallet.your-domain.com` and
an RP ID such as `your-domain.com`. You must control the domain and complete the
console's DNS verification. Enter the DNS host/name and TXT value as shown; DNS
providers that append the zone name may expect only the relative host label.
Verify the record, then activate the policy. TESTNET business domains still require
domain verification; the localhost option is the explicit exception.

### 3. Copy the configuration into the app

For the default local custom-mode setup:

```dotenv
MODE=prod
NETWORK=TESTNET
SOCKETFI_MODE=custom
APP_ORIGIN=http://localhost:5180
PORT=5180
SOCKETFI_CLIENT_ID=replace-with-client-id
SOCKETFI_CLIENT_SECRET=replace-with-server-only-secret
SOCKETFI_TENANT_ID=replace-with-active-64-character-tenant-id
SOCKETFI_RP_ID=localhost
SOCKETFI_LOCAL_DEVELOPMENT=true
RPC_URL=https://soroban-testnet.stellar.org
SOCKETFI_SPONSOR_SECRET=
SOCKETFI_MAX_FEE_STROOPS=10000000
```

Replace all placeholders. Keep `SOCKETFI_SPONSOR_SECRET` blank for managed
sponsorship. Do not copy a public G address into that secret field.

The tenant must belong to the same project and network as your credentials, and
its active RP ID, permitted origin and localhost flag must match these settings.
Credentials created only in a separate local console are not automatically valid
against hosted SocketFi services.

### 4. Verify the complete flow

Create a TESTNET wallet, sign out, and sign in with the same passkey. Confirm that
the account address is unchanged. Deposit a small amount of the configured test
asset, refresh the balance, then review and submit a small withdrawal. For contract
interaction, simulate a read before enabling a write target.

Wallet setup is complete only after Stellar confirmation **and BLS recovery-key
activation**. Both TESTNET and PUBLIC require the configured BLS operators. If setup
is pending, use **Continue setup** or sign in with the same passkey. Do not create a
replacement wallet because a response timed out. These are manual acceptance steps;
`npm test` does not deploy wallets or transfer assets.

## Configuration reference

All values below belong in this app's server environment or `.env`, without a
`VITE_` prefix. Only an allowlisted public configuration reaches the browser.
Secrets, RPC credentials and signing keys must remain on the server.

### Services, authentication and network

| Variable | Default / accepted values | When and how to set it |
| --- | --- | --- |
| `MODE` | `prod`; `prod` or `dev` | Selects SocketFi infrastructure. `prod` uses `https://api.socket.fi`, including for a localhost app on TESTNET. `dev` uses a separately running local tenant API. |
| `NETWORK` | `TESTNET`; `TESTNET` or `PUBLIC` | Selects Stellar network. `PUBLIC` means Mainnet. It is independent of `MODE`. |
| `SOCKETFI_MODE` | `hosted`; `custom` or `hosted` | `custom` performs passkey ceremonies on your app's origin. `hosted` uses SocketFi-hosted sign-in. |
| `SOCKETFI_CLIENT_ID` | Empty | Required for wallet actions. Copy from Credentials. This is not the project slug. |
| `SOCKETFI_CLIENT_SECRET` | Empty | Required server-only credential. Restart after a deliberate credential rotation; rotating it is not a fix for a domain mismatch. |
| `APP_ORIGIN` | `http://localhost:5180` | Exact browser-facing origin. No path, query, fragment or trailing slash. PUBLIC requires HTTPS; custom localhost testing requires literal `localhost`. |
| `PORT` | `5180` | Node's local listening port; the server binds `127.0.0.1`. Set a valid free TCP port. Changing it does not update `APP_ORIGIN` or the console. Behind an HTTPS proxy, the internal port may differ from the public origin's port. |
| `RPC_URL` | `https://soroban-testnet.stellar.org` on TESTNET; no PUBLIC default | HTTPS Stellar RPC for the selected network. PUBLIC requires your own matching URL. URL paths are allowed; embedded username/password and fragments are rejected. |

Values are case-sensitive. `MODE=prod` does **not** select Mainnet, and
`npm run dev` does **not** select a local SocketFi API.

### Custom passkeys, sponsorship and calls

| Variable | Default / format | When and how to set it |
| --- | --- | --- |
| `SOCKETFI_TENANT_ID` | Empty; 64 lowercase hex characters | Required in custom mode. Copy the active tenant ID for this project and network. The server resolves its factory and policy. |
| `SOCKETFI_RP_ID` | `localhost` | Required to match the active custom policy. Lowercase domain only, e.g. `your-domain.com`. The origin hostname must equal it or be a subdomain. |
| `SOCKETFI_LOCAL_DEVELOPMENT` | `true`; exactly `true` or `false` | In custom mode, `true` requires TESTNET, RP ID `localhost`, and an origin with hostname `localhost`. Set **false explicitly** for every business-domain configuration, including TESTNET. |
| `SOCKETFI_SPONSOR_SECRET` | Empty | Custom mode only. Empty selects managed sponsorship. A non-empty Stellar secret selects this example's app-owned sponsor adapter. Its public account must match the tenant deployment authority and be funded. Invalid secrets fail startup. |
| `SOCKETFI_MAX_FEE_STROOPS` | `10000000` (1 XLM) | Custom adapter's per-transaction total fee ceiling. Positive integer string, maximum `4294967295`. Includes resource fees; it is not the base fee or a transfer amount. Also applies to locally assembled own-sponsor creation. Managed account creation has a separate API sponsorship budget. |
| `SOCKETFI_WRITE_CONTRACTS` | Empty | Up to 100 full C contract addresses, separated by commas or whitespace. Allows the custom adapter to review non-withdrawal write calls to those targets. Empty blocks those writes. Managed API policy must also allow the exact call; this setting cannot widen that policy. Reads do not require this list. |
| `SOCKETFI_GUARDIANS` | Empty | Up to five distinct full G/C addresses, separated by commas or whitespace, for **new accounts** in both modes. Changing this value does not edit an existing wallet's guardians. Guardians are distinct from BLS recovery operators. |

There is no `SPONSOR_MODE` setting. A sponsor pays fees and authorizes deployment;
it does not become an owner of the user's smart account. User authorization remains
required for operations using the account.

### Supported assets

| Variable | Default / format | Behavior |
| --- | --- | --- |
| `SUPPORTED_ASSETS_FILE` | Empty; path to a JSON file | Replaces the displayed defaults with the selected network's list. Relative paths resolve from the process working directory. File limit: 64 KB. |
| `SUPPORTED_ASSETS_JSON` | Empty; JSON object | Inline alternative to the file. Same schema and size limit. Use one source, not both. |
| `SOCKETFI_ASSET_CONTRACTS` | Empty; comma/whitespace-separated C addresses | Legacy option that adds contracts to XLM + USDC, with a total limit of 20. Cannot be combined with either setting above. Prefer the explicit JSON catalog for new integrations. |

With neither explicit JSON setting, XLM and canonical network-specific USDC appear
by default. In custom mode with managed sponsorship, startup configures open asset
transfer sponsorship: user-added asset transfers can be eligible, within the API's
other checks and budgets. Supplying a JSON list selects restricted sponsorship for
the listed contracts. Even an explicit list of just XLM and USDC is **restricted**.
An empty list is invalid; it does not mean open mode.

```sh
cp assets.example.json assets.json
```

```dotenv
SUPPORTED_ASSETS_FILE=./assets.json
```

```json
{
  "TESTNET": [{ "code": "XLM" }, { "code": "USDC" }],
  "PUBLIC": [{ "code": "XLM" }, { "code": "USDC" }]
}
```

Alternatively, put the JSON on one line in `.env`:

```dotenv
SUPPORTED_ASSETS_JSON='{"TESTNET":[{"code":"XLM"},{"code":"USDC"}]}'
```

The selected network needs 1–20 unique assets. Accepted entries are `{"code":"XLM"}`,
`{"code":"USDC"}`, `{"code":"ASSET","issuer":"full-G-address"}`, or
`{"contract":"full-C-address","symbol":"ASSET"}`. Replace address placeholders.
Do not combine `contract` with `code`/`issuer` in one entry. Symbols use 1–20 letters,
digits, dots, underscores or hyphens. XLM/USDC labels cannot identify another asset.
Classic asset contracts are derived for the selected network; verify a custom
contract's network and behavior yourself.

The managed custom adapter synchronizes this sponsorship policy before startup;
failure stops startup. Keep the same catalog across replicas for a project/network.
The policy covers exact positive asset transfers, not arbitrary contract methods.
Hosted sponsorship follows its existing service policy. An own-sponsor backend is
responsible for its own funding and authorization policy.

### Local infrastructure and runtime controls

| Variable | Default / behavior | Use |
| --- | --- | --- |
| `SOCKETFI_LOCAL_API_URL` | `https://127.0.0.1:6062` when `MODE=dev` | Optional HTTPS loopback origin for a local tenant API; no path or trailing slash. Ignored in `MODE=prod`. |
| `NODE_EXTRA_CA_CERTS` | Node's normal trust configuration | Optional PEM CA bundle for local HTTPS. Set in the launching shell before Node starts, as shown below. Never disable certificate verification. |
| `NODE_ENV` | Not set by this example | Use `production` for a deployed Node process. `MODE=dev` is rejected with `NODE_ENV=production`. This is separate from Stellar network selection. |
| `STARTER_DEV` | Set to `1` by `npm run dev` | Internal switch for Vite middleware. Do not put it in a deployed environment; use the package scripts. |

`MODE=dev` is only for developers operating a local SocketFi tenant API. It requires
`SOCKETFI_MODE=custom`, `NETWORK=TESTNET`, and a non-production Node environment.
The API, project registration, active tenant, real BLS operators and funded sponsor
must already be configured in that environment. It is not a simulation mode.

```dotenv
MODE=dev
NETWORK=TESTNET
SOCKETFI_MODE=custom
SOCKETFI_LOCAL_API_URL=https://127.0.0.1:6062
```

```sh
NODE_EXTRA_CA_CERTS=/absolute/path/to/local-api-ca.pem npm run dev
```

For a localhost app using hosted SocketFi, keep **`MODE=prod`** instead.

### Values you do not need to configure

- API and hosted-auth origins are built in. `SOCKETFI_API_URL` and
  `SOCKETFI_AUTH_URL` are not endpoint overrides for this example.
- The hosted token issuer is `https://socket.fi`, enforced by the SDK. It is not
  your project's website, and does not change between TESTNET and PUBLIC.
- The display name is retrieved from project metadata, with Pocket as fallback.
  There is no `SOCKETFI_APP_NAME` requirement. A name does not authorize access.
- Factory addresses, account WASM hashes and BLS operator credentials are resolved
  by SocketFi services. Do not put governance keys or BLS keys in this application.
- Session and persistence settings are not configurable through invented variables
  such as `SESSION_SECRET` or `DATABASE_URL`; see the storage section below.

Older configuration names must be updated: `SOCKETFI_NETWORK` → `NETWORK`,
`SOCKETFI_AUTH_MODE` → `SOCKETFI_MODE`, and `SOCKETFI_RPC_URL` → `RPC_URL`.
If an old file has `MODE=custom` or `MODE=hosted`, move that value to
`SOCKETFI_MODE` and set `MODE=prod` or `dev` separately.

## Changing a domain, port or network

For a localhost port change, update the console application origin and the
TESTNET passkey origin, then activate the policy update. Wait for confirmation.
Update `PORT` and `APP_ORIGIN` together and restart this app. The RP ID remains
`localhost`; never add the port to `SOCKETFI_RP_ID`.

For an HTTPS domain, use `.env.custom.https.example`: set your public `APP_ORIGIN`,
the registered `SOCKETFI_RP_ID`, and `SOCKETFI_LOCAL_DEVELOPMENT=false`. Complete
DNS verification and activation before trying wallet creation. A valid example
pair is RP ID `your-domain.com` and origin `https://wallet.your-domain.com`.
Passkey ceremonies run on that origin, not inside a SocketFi-hosted redirect.

On a physical phone, `localhost` refers to the phone, not your development computer.
Use a registered HTTPS development domain to test the computer-hosted app from
another device. A LAN IP is not a replacement for this template's custom localhost
policy. A hosted SocketFi passkey also cannot simply be reused under your own RP ID.

**Configuration changes do not migrate existing wallets.** Deployed accounts keep
their original passkey policy. This example also scopes its local credential store
by Client ID, network, tenant ID and application origin. Changing any of those
selects a different store. Preserve the previous configuration and `.data` files;
this example does not implement cross-domain credential/store migration. Use a
separate development setup for a fresh-policy test rather than deleting old data.

For Mainnet, configure the project's **Mainnet** domain policy and complete SocketFi
production provisioning. Use `.env.custom.public.example`, the active PUBLIC tenant
ID, an HTTPS origin and a PUBLIC RPC. Client credentials identify the project, but
tenant activation, account addresses, balances, policies and funding remain
network-specific. Never reuse a TESTNET tenant ID or assume a test balance exists
on Mainnet. `MODE=prod` alone does not grant Mainnet access.

## Fee sponsorship and approvals

Managed sponsorship is selected by leaving `SOCKETFI_SPONSOR_SECRET` empty. The
console displays the project's managed public account. TESTNET funding is queued
through Friendbot and may still be pending after project creation; PUBLIC requires
funding separately. A public account address alone does not prove funding or an
enabled sponsorship budget. Creation must also match the tenant deployment authority.

For your own sponsor, select its public deployment authority in the console and
set that dedicated account's secret only on this Node server. It must be funded
on the selected network. This adapter uses that same account for deployment and
transaction fees. Do not use an end-user wallet or treasury key.

The custom adapter simulates calls and applies `SOCKETFI_MAX_FEE_STROOPS`. This is
a ceiling, not a fixed charge or an inclusion-fee bid. Managed creation's platform
budget is separate; raising the app's setting cannot override it. Never bypass a
fee rejection by skipping simulation or changing already signed transaction data.

A normal managed custom withdrawal uses **one passkey approval**. The server obtains
the sponsorship context before that prompt; the account authorization is verified
before the sponsor signs the transaction envelope. Login is separate from transfer
authorization. Account creation has registration and creation-proof steps and may
show multiple system prompts. Calls with no on-chain account authorization still
require an intent approval. Unsupported multi-authorization calls are rejected.

## Wallet behavior, storage and deployment

Deposits are incoming Stellar transfers to the displayed account. There is no
fiat on-ramp, CCTP UI or exchange memo support in this example. Activity is the
application's operation journal, not complete indexer history.

### Withdrawal submission and confirmation

With managed sponsorship, this server forwards the approved transaction to
SocketFi; SocketFi verifies authorization, signs the fee-paying envelope and
submits it to Stellar. With `SOCKETFI_SPONSOR_SECRET`, this server signs and
submits the envelope itself. A passkey approval is not a submission acknowledgement.

The wallet distinguishes `submitting`, `submitted`, `unknown`, `confirmed`,
`failed` and `expired`. Closing the result panel does not stop confirmation
checks while the wallet is open. Returning to the app loads the saved operation
and resumes checks. The browser does not run after its tab is closed; this example
does not provide an always-on background worker.

An unresolved operation temporarily disables another withdrawal to avoid duplicate
payments. A missing RPC result alone never clears that protection. New custom-mode
operations store their exact transaction expiry and starting ledger as unsigned
metadata. Only a closed ledger past that expiry, with complete retained history,
can establish that a missing transaction expired. Older journal records without
this evidence require operator reconciliation; do not delete `.data` or create a
replacement wallet to clear them. Status checks never resend transactions.

XLM/USDC balances come from the selected RPC and refresh when the wallet opens,
returns to view and periodically while idle. Withdrawals recheck amounts and balances.
USD estimates use the SDK portfolio service and DEX quotes referenced to USDC;
unpriced holdings produce a partial/unavailable estimate, not a fabricated zero.
Pricing is informational and never grants spending or sponsorship permission.

The Node backend keeps HttpOnly, SameSite=Strict sessions in memory. HTTPS uses
Secure cookies. A restart requires sign-in again. The `.data` directory persists
credential/account mappings, pending creation state and operation history; retain
it across deployments. Never delete it as a fix for an uncertain transaction.
Continue pending setup with the same passkey and reconcile the original operation.

```sh
npm test
npm run build
npm start
```

Run the Node backend behind HTTPS with the configured Host preserved. It binds
`127.0.0.1:PORT`; configure a reverse proxy accordingly. A static-only deployment
cannot serve the wallet's backend routes. Use persistent private storage for `.data`.
Before multiple replicas or public/Mainnet rollout, replace local files, in-memory
sessions/challenges, process locks and rate limits with shared transactional storage
and durable coordination. Complete device, sponsorship and recovery acceptance.
This is a reference application, not a certification of production readiness.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Invalid configuration fields at startup | Custom tenant ID must be 64 lowercase hex characters; use a domain-only RP ID and exact origin. Set the localhost flag explicitly for HTTPS domains. |
| Sign-in is disabled | Supply both Client ID and server secret, then restart. |
| Project access unavailable / unauthorized | Use a live project and credentials registered in the selected environment. Archived projects and replaced secrets are rejected. |
| Wallet creation unavailable on this domain | Confirm tenant is Active and project, network, RP ID, origin, localhost flag and deployment authority all match. A saved draft is insufficient. |
| Origin rejected after changing port | Update both console origin settings, activate the passkey policy update, update `.env`, and restart. Existing-wallet policy/store migration is separate. |
| `rpId: Local development requires TESTNET` | For localhost, set `NETWORK=TESTNET`, `SOCKETFI_RP_ID=localhost`, and `SOCKETFI_LOCAL_DEVELOPMENT=true`. Use `MODE=prod` for hosted SocketFi services, even while `npm run dev` runs your app locally. |
| `Sponsorship setup failed (SPONSOR_UNAVAILABLE)` | A managed paymaster key alone is insufficient. SocketFi must enable its TESTNET default policy or an explicit project/network sponsorship policy. This is an API operator setting, not an application RP-ID or asset-list fix. |
| Other sponsorship setup errors | Follow the reported credential, connectivity or API compatibility guidance. Startup remains blocked until the intended asset policy is synchronized; do not bypass this check. |
| Fee limit exceeded | Inspect the simulated total and relevant app/platform budget. Increasing the app cap cannot override managed creation limits. |
| Contract write is not sponsored | Add a reviewed target to `SOCKETFI_WRITE_CONTRACTS`; managed API policy must separately permit its method. Reads and asset withdrawals use different checks. |
| Setup pending, cancelled or expired | Keep the passkey and `.data`. Continue/sign in with the same credential; failed/expired creation needs reconciliation/support, not repeated new wallets. |
| Deposited USDC is missing | Verify network, issuer/contract, confirmation and the configured asset list. A matching symbol alone is not the same asset. |
| Wallet disappears after a config edit | Changing project/network/tenant/origin selects another local store. Restore the previous configuration; do not delete or arbitrarily rename credential files. |
| Local API TLS failure | Trust its CA with `NODE_EXTRA_CA_CERTS` before Node starts; do not disable TLS verification. |

When asking for help, provide the error code, selected network and whether you use
custom/hosted mode. Do not share client secrets, passkey assertions, signed payloads
or populated `.env` files.

## Source and further reading

- `shared/config.mjs`: public configuration validation and defaults.
- `server/index.mjs`: environment loading, SDK wiring and server startup.
- `server/direct.mjs`: custom passkeys, policy checks, sponsorship and confirmation.
- `server/assets.mjs`: network-specific asset catalog validation.
- `server/app.mjs`, `server/journal.mjs`: sessions and operation persistence.
- `test/`: synthetic HTTP, WebAuthn, XDR and wallet-flow fixtures.
- [Tenant integration](https://github.com/Socket-Fi/socketfi-sdk/blob/main/projects/tenant-accounts.md).
- [Sponsorship](https://github.com/Socket-Fi/socketfi-sdk/blob/main/projects/tenant-sponsorship.md).
- [Portfolio prices and totals](https://github.com/Socket-Fi/socketfi-sdk/blob/main/projects/portfolio.md).
- [Developer console](https://console.socket.fi) · [Telegram support](https://t.me/tinkerpal).
