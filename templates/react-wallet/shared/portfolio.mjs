// Exact fixed-point arithmetic for display only; never a spending authorization.
export function portfolio(assets, quotes, network, now = Date.now()) {
  if (!Array.isArray(assets)) return { value: null, status: "loading" };
  const prices = quotes?.network === network && quotes.quoteCurrency === "USD" && quotes.basis === "USDC" ? quotes.prices || [] : [];
  let total = 0n, missing = 0, priced = 0, positive = 0;
  for (const asset of assets) {
    if (asset.status !== "available" || typeof asset.atomicBalance !== "string" || !/^[0-9]{1,39}$/.test(asset.atomicBalance) || !Number.isInteger(asset.decimals) || asset.decimals < 0 || asset.decimals > 18) { missing++; continue; }
    const balance = BigInt(asset.atomicBalance);
    if (balance === 0n) continue;
    positive++;
    const price = prices.find(p => p.contract === asset.contract);
    const age = now - Date.parse(price?.updatedAt);
    if (price?.status !== "available" || typeof price.usd !== "string" || !/^(0|[1-9][0-9]{0,11})(\.[0-9]{1,12})?$/.test(price.usd) || age < -5000 || !(age <= 30000)) { missing++; continue; }
    const [whole, fraction = ""] = price.usd.split(".");
    const units = BigInt(whole) * 10n ** 12n + BigInt(fraction.padEnd(12, "0"));
    if (units <= 0n) { missing++; continue; }
    // Common precision of 30 decimals preserves 18-decimal assets and 12-decimal quotes.
    total += balance * units * 10n ** BigInt(18 - asset.decimals);
    priced++;
  }
  if (missing && !priced) return { value: null, status: "unavailable" };
  const cents = (total + 5n * 10n ** 27n) / 10n ** 28n;
  const text = cents.toString().padStart(3, "0");
  return { value: text.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ",") + "." + text.slice(-2), status: missing ? "partial" : "complete", positive };
}
