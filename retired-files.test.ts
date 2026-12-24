import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { fixture } from "./test-support.js";

const hosts: Awaited<ReturnType<typeof fixture>>[] = [];
afterEach(async () => { for (const f of hosts.splice(0)) await f.harness.lifecycle.dispose(); });

it("deletes what the retired usage recorder left behind and nothing else", async () => {
  const f = await fixture(); hosts.push(f); const task = await f.create();
  const data = dirname(f.bb.storage.database().name), old = join(data, "ux-recording"), kept = join(data, "notes.txt");
  expect(isAbsolute(data)).toBe(true);
  mkdirSync(old, { recursive: true }); writeFileSync(join(old, "state.json"), "{}"); writeFileSync(join(old, "2026-10-26T10-000000.jsonl"), "{}\n"); writeFileSync(kept, "mine");
  await f.reload();
  expect(existsSync(old)).toBe(false); expect(existsSync(kept)).toBe(true);
  expect((await f.detail(task.id)).task.title).toBe(task.title);
  // A second start has nothing to delete and must not complain.
  await f.reload(); expect((await f.detail(task.id)).task.id).toBe(task.id);
});
