export const setupSteps = ["Verify passkey", "Approve wallet", "Confirm on Stellar", "Activate recovery"];
export function setupProgress(result, previous) {
  if (result.retry) return { index: previous?.index ?? 0, state: "pending", detail: "Your wallet setup is still processing…" };
  if (result.session) return { index: 4, state: "complete", detail: "Your wallet is ready." };
  if (result.pending) return { index: result.phase === "recovery" ? 3 : 2, state: "pending", detail: result.phase === "recovery" ? "Your wallet is confirmed. Finishing recovery setup…" : "Waiting for network confirmation…" };
  if (result.step === "preparing") return { index: 1, state: "working", detail: "Passkey verified. Preparing your wallet…" };
  if (result.step === "creation") return { index: 1, state: "working", detail: "Confirm the request to create your wallet." };
  return { index: 0, state: "working", detail: "Use your device to verify your passkey." };
}
export function setupStepState(progress, index) {
  if (index < progress.index) return "complete";
  if (index > progress.index) return "waiting";
  return progress.state === "error" ? "error" : progress.state === "paused" ? "paused" : "current";
}
