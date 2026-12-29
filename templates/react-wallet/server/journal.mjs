import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { dirname } from "node:path";
// Single-process reference store. Persist unsigned operation metadata, never tokens or signatures.
export async function openJournal(path) {
  let records = [];
  try {
    records = JSON.parse(await readFile(path, "utf8"));
    if (
      !Array.isArray(records) ||
      records.length > 5000 ||
      records.some((r) => !r.id || !r.owner || !r.request || !r.status)
    )
      throw new Error("Invalid operation journal");
  } catch (error) {
    if (error.code !== "ENOENT")
      throw new Error(
        "The operation journal could not be opened. Restore it before starting the wallet.",
      );
  }
  let queue = Promise.resolve();
  return {
    records,
    save() {
      const data = JSON.stringify(records);
      const task = queue.then(async () => {
        await mkdir(dirname(path), { recursive: true, mode: 0o700 });
        await writeFile(path + ".tmp", data, { mode: 0o600 });
        await rename(path + ".tmp", path);
      });
      queue = task.catch(() => {});
      return task;
    },
  };
}
export function memoryJournal() {
  return { records: [], save: async () => {} };
}
