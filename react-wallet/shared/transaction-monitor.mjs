export const terminalStatuses = ["confirmed", "failed", "cancelled", "expired"];

// Observe an existing transaction only. The caller owns session lifetime; closing
// a sheet is deliberately not part of the monitor's inputs. Never submit here.
export function monitorTransaction({ check, update, unavailable, schedule = setTimeout, clear = clearTimeout }) {
  let stopped = false, timer, failures = 0;
  async function tick() {
    try {
      const operation = await check();
      if (stopped) return;
      failures = 0;
      update(operation);
      if (terminalStatuses.includes(operation.status)) return;
    } catch {
      if (stopped) return;
      failures++;
      unavailable?.();
    }
    if (!stopped) timer = schedule(tick, Math.min(15000, 3000 * (failures + 1)));
  }
  timer = schedule(tick, 1500);
  return () => { stopped = true; clear(timer); };
}
