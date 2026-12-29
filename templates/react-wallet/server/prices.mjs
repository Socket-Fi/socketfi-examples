/** Read-only server proxy. Project credentials never reach the browser. */
import { SocketFiPortfolio } from "@socketfi/server";
export function createPrices(config, contracts, { clientSecret, transport = fetch, now = Date.now } = {}) {
  let cached, refreshAt = 0, inFlight;
  const client = config.configured && clientSecret ? new SocketFiPortfolio({ clientId: config.clientId, secretKey: clientSecret, apiUrl: config.apiUrl, fetch: transport }) : null;
  const empty = () => ({ network: config.network, quoteCurrency: "USD", basis: "USDC", prices: [] });
  return async function prices() {
    if (!config.configured || !clientSecret) return empty();
    if (inFlight) return inFlight;
    if (now() < refreshAt) return cached;
    inFlight = (async () => {
      let result = empty();
      try {
        const data = await client.getAssetPrices({ network: config.network, contracts });
        const seen = new Set();
        result = { ...empty(), prices: data.prices.filter(p => {
          if (!contracts.includes(p.contract) || seen.has(p.contract)) return false;
          seen.add(p.contract);
          const age = now() - Date.parse(p.updatedAt);
          return p.status === "available" && typeof p.usd === "string" && /^(0|[1-9][0-9]{0,11})(\.[0-9]{1,12})?$/.test(p.usd) && age >= -5000 && age <= 30000;
        }).map(p => ({ contract: p.contract, usd: p.usd, status: p.status, updatedAt: p.updatedAt, source: "stellar-sdex" })) };
      } catch { /* Quote failure does not hide token balances or prevent transacting. */ }
      cached = result; refreshAt = now() + 10000;
      return result;
    })();
    try { return await inFlight; } finally { inFlight = null; }
  };
}
