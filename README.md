# SocketFi Templates

Build applications with SocketFi smart accounts using runnable, independently
installable templates. Each template connects to SocketFi through published npm
SDKs. You do not need to clone or run the SocketFi API repository.

## Templates

| Template | Stack | Includes |
| --- | --- | --- |
| [React wallet](templates/react-wallet/) | React + Vite + Node.js | Hosted or custom-domain passkeys, wallet creation, sign-in, balances, USD estimates, deposits, withdrawals, activity and contract interaction |

The React wallet is a working client application named **Pocket**. Its interface
shows wallet functionality; integration instructions belong in its README.

## Get started

Use Node.js 24 or a supported Node.js 22 release (22.12 or newer).

```sh
git clone https://github.com/Socket-Fi/socketfi-templates.git
cd socketfi-templates/templates/react-wallet
npm ci
cp .env.example .env
```

Create a project in the [developer console](https://console.socket.fi), register
`http://localhost:5180` as an application origin, then set its client ID and
server-only client secret in `.env`. Follow the [configuration guide](templates/react-wallet/README.md#create-your-app-and-configure-its-console-project)
for hosted sign-in or custom-domain passkeys.

```sh
npm run dev
```

Open **http://localhost:5180**. The welcome screen also runs without credentials;
wallet actions become available after project configuration. Defaults are:

```dotenv
MODE=prod
NETWORK=TESTNET
SOCKETFI_MODE=hosted
```

`MODE=prod` uses the hosted SocketFi API. It does not switch to Mainnet.
`SOCKETFI_MODE=custom` uses passkeys on your own registered origin and requires
an active tenant. Start with TESTNET and a project registered in the hosted
environment. A project created only in a separate local console is not automatically
available to the hosted API.

## Use a template in your own project

Copy `templates/react-wallet/` into your application repository, including its
package lockfile and `.env.example`. Each template owns its dependencies and runs
without root workspaces, sibling packages or an SDK source build. Do not copy
another developer's `.env`, `.data` directory or wallet records.

The first template uses `@socketfi/react@2.2.0` and `@socketfi/server@1.2.0`.
Its security overrides are intentional; keep them when copying the app.

## Test and deploy

From the template folder:

```sh
npm test
npm run build
npm start
```

This is a browser application **and a Node backend**, not a static-only site.
For deployment, run the Node process behind HTTPS, register the deployed origin
and retain its private `.data` directory on persistent storage. Keep credentials
on the server, never in `VITE_` variables. Read the template's
[deployment requirements](templates/react-wallet/README.md#deploying-an-application-based-on-this-template)
before hosting it. Its single-process storage adapter needs shared transactional
storage before horizontal scaling or production/mainnet rollout.

CI checks each template independently on Node 22 and 24: clean install, dependency
audit, tests, production build and an unconfigured-server smoke test. CI uses
synthetic fixtures and does not create wallets or send payments.

## Adding templates

New applications belong under `templates/<name>/`, each with its own README,
configuration example, dependency lock and tests. See [CONTRIBUTING.md](CONTRIBUTING.md).
The repository currently contains the React wallet; additional template types
will be added as they are implemented and validated.

## Resources

- [Developer console](https://console.socket.fi)
- [SocketFi](https://socket.fi)
- [SDKs and integration guides](https://github.com/Socket-Fi/socketfi-sdk)
- [Support on Telegram](https://t.me/tinkerpal)

## License

[Apache-2.0](LICENSE). See [NOTICE](NOTICE) for the starter's source provenance.
