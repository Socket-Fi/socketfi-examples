import { readFile, stat } from "node:fs/promises";
import { Asset, Networks, StrKey } from "@stellar/stellar-sdk";

const issuers = {
  TESTNET: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  PUBLIC: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
};
export function defaultAssets(network) {
  if (!Object.hasOwn(issuers, network)) throw new Error("Choose TESTNET or PUBLIC for supported assets.");
  return [
    { contract: Asset.native().contractId(Networks[network]), symbol: "XLM" },
    { contract: new Asset("USDC", issuers[network]).contractId(Networks[network]), symbol: "USDC" },
  ];
}
export function parseAssets(text, network) {
  const defaults = defaultAssets(network);
  let config;
  try {
    if (Buffer.byteLength(text) > 65536) throw new Error();
    config = JSON.parse(text);
    if (!config || Array.isArray(config) || Object.keys(config).some(k => !["TESTNET", "PUBLIC"].includes(k))) throw new Error();
    if (!Array.isArray(config[network]) || config[network].length < 1 || config[network].length > 20) throw new Error();
    const result = config[network].map(entry => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error();
      if (Object.keys(entry).some(k => !["code", "issuer", "contract", "symbol"].includes(k))) throw new Error();
      if (entry.contract && (entry.code || entry.issuer)) throw new Error();
      const standard = defaults.find(a => a.symbol === entry.code && !entry.issuer);
      const contract = entry.contract || standard?.contract || new Asset(entry.code, entry.issuer).contractId(Networks[network]);
      const symbol = entry.symbol || entry.code || "Token";
      if (!StrKey.isValidContract(contract) || typeof symbol !== "string" || !/^[A-Za-z0-9._-]{1,20}$/.test(symbol)) throw new Error();
      const reserved = defaults.find(a => a.symbol === symbol);
      if (reserved && reserved.contract !== contract) throw new Error();
      return { contract, symbol };
    });
    if (new Set(result.map(a => a.contract)).size !== result.length) throw new Error();
    return result;
  } catch { throw new Error("Supported assets must contain 1–20 unique, valid assets for the selected network. Check SUPPORTED_ASSETS_JSON or SUPPORTED_ASSETS_FILE."); }
}
export async function loadAssets(env, network) {
  const inline = env.SUPPORTED_ASSETS_JSON?.trim(), file = env.SUPPORTED_ASSETS_FILE?.trim();
  const legacy = (env.SOCKETFI_ASSET_CONTRACTS || "").split(/[\s,]+/).filter(Boolean);
  if ((inline && file) || ((inline || file) && legacy.length)) throw new Error("Choose one supported-asset configuration source.");
  if (file) {
    if ((await stat(file)).size > 65536) throw new Error("Supported-asset file exceeds 64 KB.");
    return parseAssets(await readFile(file, "utf8"), network);
  }
  if (inline) return parseAssets(inline, network);
  const result = defaultAssets(network);
  for (const contract of legacy) {
    if (!StrKey.isValidContract(contract)) throw new Error("Invalid SOCKETFI_ASSET_CONTRACTS address.");
    if (!result.some(a => a.contract === contract)) result.push({ contract, symbol: "Token" });
  }
  if (result.length > 20) throw new Error("Configure at most 20 supported assets.");
  return result;
}
