export const defaults = {
  appName: "Pocket",
  clientId: "",
  network: "TESTNET",
  mode: "hosted",
  environment: "prod",
  appOrigin: "http://localhost:5180",
  apiUrl: "https://api.socket.fi",
  authUrl: "https://auth.socket.fi",
  tenantId: "",
  rpId: "localhost",
  localDevelopment: true,
  guardians: "",
};
export function validateConfig(c, { allowEmpty = false } = {}) {
  const errors = {};
  if (!["dev", "prod"].includes(c.environment ?? "prod"))
    errors.environment = "Choose dev or prod for MODE.";
  if (!c.appName?.trim() || c.appName.length > 120 || /[\r\n]/.test(c.appName))
    errors.appName = "Enter an application name of 1–120 characters.";
  if (
    (!c.clientId && !allowEmpty) ||
    (c.clientId && !/^[a-zA-Z0-9_.-]{1,160}$/.test(c.clientId))
  )
    errors.clientId = "Copy the client ID from Project → Credentials.";
  if (!["TESTNET", "PUBLIC"].includes(c.network))
    errors.network = "Choose Testnet or Mainnet.";
  if (!["hosted", "custom"].includes(c.mode))
    errors.mode = "Choose hosted sign-in or a custom passkey domain.";
  for (const key of ["appOrigin", "apiUrl", "authUrl"]) {
    try {
      const u = new URL(c[key]);
      if (
        u.origin !== c[key] ||
        u.username ||
        u.password ||
        (u.protocol !== "https:" &&
          !(
            c.network === "TESTNET" &&
            u.protocol === "http:" &&
            ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)
          ))
      )
        throw new Error();
    } catch {
      errors[key] =
        "Use an HTTPS origin without a path or trailing slash. Testnet also allows loopback HTTP.";
    }
  }
  if (c.mode === "custom") {
    if (!c.apiUrl.startsWith("https://"))
      errors.apiUrl =
        "The tenant server SDK requires an HTTPS API origin, including for local development.";
    if (!/^[0-9a-f]{64}$/.test(c.tenantId))
      errors.tenantId =
        "Enter the 64-character tenant request ID from your domain configuration.";
    if (
      !c.rpId ||
      c.rpId !== c.rpId.toLowerCase() ||
      /[/:@?#\\\s]/.test(c.rpId)
    )
      errors.rpId = "Enter the RP domain only, without a scheme, path or port.";
    try {
      const hostname = new URL(c.appOrigin).hostname;
      if (c.localDevelopment || c.rpId === "localhost") {
        if (
          !c.localDevelopment ||
          c.network !== "TESTNET" ||
          c.rpId !== "localhost" ||
          hostname !== "localhost"
        )
          errors.rpId =
            "Local development requires TESTNET, RP ID localhost and a literal localhost application origin.";
      } else if (!(hostname === c.rpId || hostname.endsWith(`.${c.rpId}`)))
        errors.rpId = "The application origin must belong to this RP domain.";
    } catch {
      /* Origin error is reported above. */
    }
  }
  const guardians = c.guardians.split(/[\s,]+/).filter(Boolean);
  if (
    guardians.length > 5 ||
    new Set(guardians).size !== guardians.length ||
    guardians.some((g) => !/^[GC][A-Z2-7]{55}$/.test(g))
  )
    errors.guardians =
      "Use up to five distinct Stellar G or C addresses, separated by commas.";
  return errors;
}
export function envText(c) {
  if (Object.keys(validateConfig(c)).length)
    throw new Error("Complete the project configuration first.");
  return (
    Object.entries({
      APP_ORIGIN: c.appOrigin,
      PORT: new URL(c.appOrigin).port || "5180",
      SOCKETFI_CLIENT_ID: c.clientId,
      SOCKETFI_CLIENT_SECRET: "",
      NETWORK: c.network,
      MODE: c.environment ?? "prod",
      SOCKETFI_MODE: c.mode,
      SOCKETFI_TENANT_ID: c.tenantId,
      SOCKETFI_RP_ID: c.rpId,
      SOCKETFI_LOCAL_DEVELOPMENT: String(c.localDevelopment),
      SOCKETFI_GUARDIANS: c.guardians,
    })
      .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
      .join("\n") + "\n"
  );
}
export function readConfig(env) {
  for (const [oldName, newName] of [
    ["SOCKETFI_NETWORK", "NETWORK"],
    ["SOCKETFI_AUTH_MODE", "SOCKETFI_MODE"],
  ]) {
    if (env[oldName] !== undefined && env[newName] === undefined)
      throw new Error(`Rename ${oldName} to ${newName} in your .env file.`);
  }
  if (
    env.SOCKETFI_LOCAL_DEVELOPMENT !== undefined &&
    !["true", "false"].includes(env.SOCKETFI_LOCAL_DEVELOPMENT)
  )
    throw new Error("SOCKETFI_LOCAL_DEVELOPMENT must be true or false.");
  const config = {
    appName: defaults.appName,
    clientId: env.SOCKETFI_CLIENT_ID ?? "",
    network: env.NETWORK ?? "TESTNET",
    mode: env.SOCKETFI_MODE ?? "hosted",
    environment: env.MODE ?? "prod",
    appOrigin: env.APP_ORIGIN ?? defaults.appOrigin,
    apiUrl: defaults.apiUrl,
    authUrl: defaults.authUrl,
    tenantId: env.SOCKETFI_TENANT_ID ?? "",
    rpId: env.SOCKETFI_RP_ID ?? "localhost",
    localDevelopment: (env.SOCKETFI_LOCAL_DEVELOPMENT ?? "true") === "true",
    guardians: env.SOCKETFI_GUARDIANS ?? "",
  };
  if (["hosted", "custom"].includes(env.MODE))
    throw new Error("Move MODE=hosted/custom to SOCKETFI_MODE. Set MODE to dev or prod.");
  if (!["dev", "prod"].includes(config.environment))
    throw new Error("MODE must be dev or prod.");
  // Local infrastructure is an explicit environment, separate from sign-in mode.
  // Hosted OAuth is not implemented by the local tenant API.
  if (config.environment === "dev") {
    if (env.NODE_ENV === "production" || config.network !== "TESTNET" || config.mode !== "custom")
      throw new Error("MODE=dev requires TESTNET and SOCKETFI_MODE=custom outside NODE_ENV=production. Local hosted authentication is not available.");
    const value = env.SOCKETFI_LOCAL_API_URL ?? "https://127.0.0.1:6062";
    let url;
    try { url = new URL(value); } catch {}
    if (!url || url.protocol !== "https:" ||
        !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
        url.origin !== value || url.username || url.password)
      throw new Error("SOCKETFI_LOCAL_API_URL must be an HTTPS loopback origin without a path.");
    config.apiUrl = url.origin;
  }
  // MODE=prod always uses hosted services, even if a local override remains set.
  const errors = validateConfig(config, { allowEmpty: true });
  if (Object.keys(errors).length)
    throw new Error(
      `Invalid configuration: ${Object.entries(errors).map(([field, message]) => `${field}: ${message}`).join(" ")}`,
    );
  return {
    ...config,
    configured: Boolean(config.clientId && env.SOCKETFI_CLIENT_SECRET),
  };
}
