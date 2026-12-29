// Diagnostics deliberately exclude messages, payloads, identifiers and assertions.
export function setupDiagnostic(error, path) {
  return {
    operation: ["/api/direct/start", "/api/direct/verify", "/api/direct/continue"].includes(path) ? path.split("/").at(-1) : "unknown",
    kind: ["TypeError", "SyntaxError", "RangeError", "Error"].includes(error?.name) ? error.name : "Error",
    code: typeof error?.code === "string" && /^[A-Z_]{1,48}$/.test(error.code) ? error.code : "UNCLASSIFIED",
    locations: String(error?.stack || "").split("\n").slice(1, 7).flatMap(line => {
      const match = line.match(/([A-Za-z0-9_.-]+\.(?:mjs|js|ts)):(\d+):\d+/);
      return match ? [`${match[1]}:${match[2]}`] : [];
    }),
  };
}
