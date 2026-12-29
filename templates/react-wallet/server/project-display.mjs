/** Display metadata only. Never use branding as evidence of project authorization. */
export function createProjectDisplay(
  config,
  { transport = fetch, now = Date.now, clientSecret } = {},
) {
  let refreshAt = 0,
    inFlight;
  return async function refresh() {
    if (!config.configured) return config;
    if (inFlight) return inFlight;
    if (now() < refreshAt) return config;
    inFlight = (async () => {
      // Cache both success and failure; metadata outages must not prevent sign-in.
      refreshAt = now() + 300000;
      try {
        const response = await transport(
          new URL(
            config.mode === "custom" && clientSecret ? "/api/tenants/project/profile" : `/api/direct/projects/${encodeURIComponent(config.clientId)}`,
            config.apiUrl,
          ),
          {
            ...(config.mode === "custom" && clientSecret ? { headers: {
              "x-socketfi-client-id": config.clientId,
              "x-socketfi-client-secret": clientSecret,
            } } : {}),
            redirect: "error",
            cache: "no-store",
            signal: AbortSignal.timeout(5000),
          },
        );
        if (!response.ok) return config;
        const text = await response.text();
        if (text.length > 32000) return config;
        const data = JSON.parse(text);
        if (
          data.success !== true ||
          data.data?.clientId !== config.clientId ||
          typeof data.data.name !== "string"
        )
          return config;
        const name = data.data.name.trim();
        if (
          name.length < 1 ||
          name.length > 120 ||
          /[\u0000-\u001f\u007f]/.test(name)
        )
          return config;
        config.appName = name;
      } catch {
        /* Keep the last valid name, or the reference app's default. */
      }
      return config;
    })();
    try {
      return await inFlight;
    } finally {
      inFlight = null;
    }
  };
}
