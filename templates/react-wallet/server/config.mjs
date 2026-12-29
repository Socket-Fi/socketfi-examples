/** Server-only RPC configuration; never included in the public app config. */
export function readRpcUrl(env, network) {
  if (!["TESTNET", "PUBLIC"].includes(network))
    throw new Error("Choose TESTNET or PUBLIC.");
  if (env.SOCKETFI_RPC_URL && !env.RPC_URL)
    throw new Error("Rename SOCKETFI_RPC_URL to RPC_URL in your .env file.");
  const value =
    env.RPC_URL ||
    (network === "TESTNET" ? "https://soroban-testnet.stellar.org" : "");
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.hash)
      throw new Error();
  } catch {
    throw new Error("Configure an HTTPS RPC_URL for the selected network.");
  }
  return value;
}
