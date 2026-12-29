import { createPrices } from "./prices.mjs";
import { loadAssets } from "./assets.mjs";
import { createProjectDisplay } from "./project-display.mjs";
import { readRpcUrl } from "./config.mjs";
import { DirectWallet, openDirectStore } from "./direct.mjs";
import { createHash } from "node:crypto";
import { WalletService } from "./wallet.mjs";
import { openJournal } from "./journal.mjs";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { SocketFi, SocketFiTenants } from "@socketfi/server";
import { readConfig } from "../shared/config.mjs";
import { createApp } from "./app.mjs";
try {
  process.loadEnvFile();
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const config = readConfig(process.env);
const credentials = config.configured
  ? {
      clientId: config.clientId,
      secretKey: process.env.SOCKETFI_CLIENT_SECRET,
      apiUrl: config.apiUrl,
    }
  : null;
const auth = credentials ? new SocketFi(credentials) : null;
const rpcUrl = readRpcUrl(process.env, config.network);
const assetCatalog = await loadAssets(process.env, config.network);
const wallet = new WalletService({ config, rpcUrl, assetCatalog });
const journal = await openJournal(
  fileURLToPath(new URL("../.data/operations.json", import.meta.url)),
);
const scope = createHash("sha256")
  .update(
    JSON.stringify([
      config.clientId,
      config.network,
      config.tenantId,
      config.appOrigin,
    ]),
  )
  .digest("hex");
const direct =
  config.mode === "custom" && credentials
    ? new DirectWallet({
        config,
        wallet,
        tenants: new SocketFiTenants(credentials),
        store: await openDirectStore(
          fileURLToPath(
            new URL(`../.data/direct-${scope}.json`, import.meta.url),
          ),
          scope,
        ),
        sponsor: process.env.SOCKETFI_SPONSOR_SECRET,
        writeContracts: (process.env.SOCKETFI_WRITE_CONTRACTS || "")
          .split(/[\s,]+/)
          .filter(Boolean),
        maxFee: process.env.SOCKETFI_MAX_FEE_STROOPS || "10000000",
        assets: assetCatalog.map(asset => asset.contract),
      })
    : null;
wallet.direct = direct;
if (direct && !direct.sponsor) {
  try {
    const restricted = Boolean(process.env.SUPPORTED_ASSETS_FILE?.trim() || process.env.SUPPORTED_ASSETS_JSON?.trim());
    await direct.tenants.configureSponsoredAssets(config.network, restricted
      ? { mode: "restricted", contracts: assetCatalog.map(asset => asset.contract) }
      : { mode: "open" });
  } catch {
    throw new Error("Supported-asset sponsorship could not be synchronized. Check the API version, project access and sponsor configuration, then restart the application.");
  }
}
const app = createApp({
  config,
  prices: createPrices(config, assetCatalog.map(asset => asset.contract), { clientSecret: credentials?.secretKey }),
  projectDisplay: createProjectDisplay(config, { clientSecret: credentials?.secretKey }),
  verify: (...args) => auth.verifyAuth(...args),
  wallet,
  journal,
  direct,
});
const dev = process.env.STARTER_DEV === "1";
const vite = dev
  ? await (
      await import("vite")
    ).createServer({ server: { middlewareMode: true }, appType: "spa" })
  : null;
const root = new URL("../dist/", import.meta.url);
const mime = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".html": "text/html",
  ".svg": "image/svg+xml",
};
async function serve(req, res) {
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  if (await app(req, res)) return;
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405);
    res.end();
    return;
  }
  if (vite) {
    vite.middlewares(req, res);
    return;
  }
  res.setHeader(
    "Content-Security-Policy",
    `default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' ${config.apiUrl}; img-src 'self' data:; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'`,
  );
  // Serve only generated assets and the SPA entry. Never serve repository files or .env.
  const path = new URL(req.url, config.appOrigin).pathname;
  const asset = /^\/assets\/[a-zA-Z0-9_.-]+$/.test(path);
  const target = asset
    ? new URL(`.${path}`, root)
    : new URL("index.html", root);
  try {
    const bytes = await readFile(fileURLToPath(target));
    res.writeHead(200, {
      "Content-Type":
        mime[target.pathname.slice(target.pathname.lastIndexOf("."))] ||
        "application/octet-stream",
      "Cache-Control": asset ? "public,max-age=31536000,immutable" : "no-store",
    });
    res.end(req.method === "HEAD" ? undefined : bytes);
  } catch {
    res.writeHead(404);
    res.end("Build the application before starting the production server.");
  }
}
const server = createServer((req, res) => {
  serve(req, res).catch(() => {
    if (!res.headersSent) res.writeHead(500);
    res.end("The application request could not be completed.");
  });
});
server.requestTimeout = 15000;
server.headersTimeout = 10000;
const port = Number(process.env.PORT || 5180);
server.listen(port, "127.0.0.1", () =>
  console.log(
    `SocketFi starter available at ${config.appOrigin}. Project credentials ${config.configured ? "configured" : "not configured"}.`,
  ),
);
