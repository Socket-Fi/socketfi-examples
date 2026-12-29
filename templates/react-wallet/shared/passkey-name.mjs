// Display metadata only. The credential user handle remains independently random.
export function suggestWalletName(projectName, random = globalThis.crypto) {
  const slug = String(projectName || "wallet").normalize("NFKC").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
  let prefix = "";
  for (const char of slug) {
    if (Array.from(prefix).length === 25 || new TextEncoder().encode(prefix + char).length > 41) break;
    prefix += char;
  }
  prefix = prefix.replace(/-+$/, "") || "wallet";
  // Rejection sampling avoids a biased six-digit range.
  let value;
  do { value = random.getRandomValues(new Uint32Array(1))[0]; } while (value >= 4294000000);
  return `${prefix}-${String(value % 1000000).padStart(6, "0")}`;
}
