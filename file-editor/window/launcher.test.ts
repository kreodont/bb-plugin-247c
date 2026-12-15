import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { afterEach, expect, it, vi } from "vitest";
import { ReviewWindow, type WindowReport } from "./launcher.js";

function child() {
  const process = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    exitCode: null, signalCode: null, kill: vi.fn(),
  });
  return process as unknown as ChildProcessWithoutNullStreams;
}
const report = (index = 0): WindowReport => ({
  path: "/demo/diff with space.diff",
  preview: { review: { files: [], additions: 0, deletions: 0 }, index },
});
afterEach(() => vi.useRealTimers());

it("waits for the native window's reply and reuses the process until the user closes it", async () => {
  const a = child(), b = child();
  const launch = vi.fn().mockResolvedValueOnce(a).mockResolvedValueOnce(b);
  const win = new ReviewWindow(launch);
  const shown = vi.fn();
  const first = win.show(report()).then(shown);
  await vi.waitFor(() => expect((a.stdin as PassThrough).readableLength).toBeGreaterThan(0));
  expect(JSON.parse((a.stdin as PassThrough).read().toString())).toEqual(report());
  a.stdout.emit("data", Buffer.from("unexpected\nsho"));
  expect(shown).not.toHaveBeenCalled();
  a.stdout.emit("data", Buffer.from("wn\n"));
  await first;
  expect(shown).toHaveBeenCalledWith(true);
  const next = win.show(report(1));
  await vi.waitFor(() => expect((a.stdin as PassThrough).readableLength).toBeGreaterThan(0));
  expect(JSON.parse((a.stdin as PassThrough).read().toString())).toEqual(report(1));
  a.stdout.emit("data", Buffer.from("shown\n"));
  expect(await next).toBe(true);
  expect(launch).toHaveBeenCalledOnce();
  a.emit("exit", 0);
  const last = win.show(report(2));
  await vi.waitFor(() => expect((b.stdin as PassThrough).readableLength).toBeGreaterThan(0));
  b.stdout.emit("data", Buffer.from("shown\n"));
  expect(await last).toBe(true);
  expect(launch).toHaveBeenCalledTimes(2);
  win.dispose();
  expect(b.kill).toHaveBeenCalledOnce();
});

it("falls back on a missing toolchain, premature exit, broken pipe or renderer timeout", async () => {
  const a = child(), b = child(), c = child();
  const launch = vi.fn().mockRejectedValueOnce(new Error("not available"))
    .mockResolvedValueOnce(a).mockResolvedValueOnce(b).mockResolvedValueOnce(c);
  const win = new ReviewWindow(launch);
  expect(await win.show(report())).toBe(false);
  const exited = win.show(report());
  await vi.waitFor(() => expect((a.stdin as PassThrough).readableLength).toBeGreaterThan(0));
  a.emit("exit", 1);
  expect(await exited).toBe(false);
  const broken = win.show(report());
  await vi.waitFor(() => expect((b.stdin as PassThrough).readableLength).toBeGreaterThan(0));
  b.stdin.emit("error", new Error("broken pipe"));
  expect(await broken).toBe(false);
  vi.useFakeTimers();
  const hung = win.show(report());
  await vi.advanceTimersByTimeAsync(20_001);
  expect(await hung).toBe(false);
  expect(c.kill).toHaveBeenCalledOnce();
  win.dispose();
});

it("cancels a pending launch on plugin unload without sending a report", async () => {
  const proc = child();
  let ready!: (value: ChildProcessWithoutNullStreams) => void;
  const launch = vi.fn(() => new Promise<ChildProcessWithoutNullStreams>(resolve => { ready = resolve; }));
  const win = new ReviewWindow(launch);
  const request = win.show(report());
  await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce());
  win.dispose();
  ready(proc);
  expect(await request).toBe(false);
  expect(proc.kill).toHaveBeenCalledOnce();
  expect((proc.stdin as PassThrough).readableLength).toBe(0);
  expect(await win.show(report())).toBe(false);
});
