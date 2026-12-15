import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { promisify } from "node:util";
import type { PatchPreview } from "../lib/patch.js";

export type WindowReport = { path: string; preview: PatchPreview };

export async function launchReview(directory: string) {
  // Avoid triggering the system developer-tools installer on a plain Mac.
  await promisify(execFile)("/usr/bin/xcode-select", ["-p"], { timeout: 2000 });
  return spawn("/usr/bin/swift", [join(directory, "Review.swift")], {
    shell: false, cwd: directory,
    env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, USER: process.env.USER },
  });
}

// Keep a single review window. Send data only over the pipe, never in the
// command, a page URL or a temporary file. A successful spawn is not enough:
// wait until WebKit has rendered the selected file before consuming a link.
export class ReviewWindow {
  private child?: ChildProcessWithoutNullStreams;
  private pending?: (shown: boolean) => void;
  private queue = Promise.resolve();
  private revision = 0;
  private disposed = false;

  constructor(private readonly launch: () => Promise<ChildProcessWithoutNullStreams>) {}

  show(report: WindowReport): Promise<boolean> {
    const revision = ++this.revision;
    const run = this.queue.then(async () => {
      if (this.disposed) return false;
      if (revision !== this.revision) return true;
      if (!this.child) {
        const child = await this.launch();
        this.child = child;
        const stop = () => this.stop(child);
        child.once("error", stop);
        child.once("exit", stop);
        child.stdin.on("error", stop);
        child.stderr.resume();
        const lines = createInterface({ input: child.stdout });
        lines.on("line", line => {
          if (this.child === child && line === "shown") this.pending?.(true);
        });
        lines.on("close", stop);
        if (this.disposed) { stop(); return false; }
      }
      const child = this.child;
      return new Promise<boolean>(resolve => {
        const timeout = setTimeout(() => this.stop(child), 20_000);
        this.pending = shown => {
          clearTimeout(timeout);
          this.pending = undefined;
          resolve(shown);
        };
        child.stdin.write(JSON.stringify(report) + "\n", error => { if (error) this.stop(child); });
      });
    }).catch(() => { this.stop(this.child); return false; });
    this.queue = run.then(() => {});
    return run;
  }

  private stop(child: ChildProcessWithoutNullStreams | undefined) {
    if (!child || this.child !== child) return;
    this.child = undefined;
    this.pending?.(false);
    child.stdin.end();
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }

  dispose() {
    this.disposed = true;
    this.stop(this.child);
  }
}
