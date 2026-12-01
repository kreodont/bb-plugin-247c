import type { SourceCoverage, UpdaterHealthState } from "./updater-health-contracts.js";

const names = { clickup: "ClickUp", teams: "Teams", outlook: "Outlook", gmail: "Gmail", slack: "Slack", jira: "Jira" };
export function incompleteCoverage(rows: SourceCoverage[] = []) {
  return rows.filter(row => row.status === "partial");
}

export function coverageDetail(rows: SourceCoverage[], timeZone: string) {
  const format = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone });
  return rows.map(row => {
    const since = format.format(new Date(row.fullyCheckedThrough ?? row.since));
    const through = format.format(new Date(row.collectedAt));
    return `${names[row.source]}: coverage not confirmed from ${since} to ${through} (${timeZone}).${row.chatScan ? ` Messages queued: ${row.chatScan.pendingMessages}.` : ""}${row.gaps[0] ? ` ${row.gaps[0]}` : ""}`;
  }).join("\n");
}

export function coverageHealth(base: UpdaterHealthState): UpdaterHealthState | null {
  const rows = incompleteCoverage(base.sourceCoverage);
  if (!rows.length) return null;
  // Use the collection boundary, not wall time: a quiet night or weekend alone
  // must not turn a recent partial scan into a stale-coverage incident.
  const stale = rows.some(row => Date.parse(row.collectedAt) - Date.parse(row.fullyCheckedThrough ?? row.since) >= 24 * 60 * 60_000);
  return { ...base, alert: true, status: stale ? "attention" : "partial",
    title: stale ? "Source collection has gaps older than 24 hours" : "Source collection is incomplete",
    detail: `${coverageDetail(rows, base.timeZone)}\nSome work may be missing from Proposals. Open Updates for collection gaps. A successful analysis does not resolve unread source records.`,
    // Analysis successes must neither dismiss nor repeatedly reopen this incident.
    incidentId: `coverage/${stale ? "stale" : "partial"}/${rows.map(row => `${row.source}:${row.fullyCheckedThrough ?? row.since}`).sort().join("/")}` };
}

// Older external collectors report gap reasons as text. Recognize only their
// exact boundary-deferral messages; unknown or mixed gaps keep the warning.
export function isRoutineCoverageDeferral(data: UpdaterHealthState | null): boolean {
  if (!data || data.status !== "partial" || data.calendarAlert || data.attentionBatches
    || !data.incidentId?.startsWith("coverage/partial/")
    || (!data.running && data.nextRunAt === null)
    || data.sourceCoverage?.some(row => row.status === "unavailable")) return false;
  const rows = incompleteCoverage(data.sourceCoverage);
  return rows.length > 0 && rows.every(row => {
    if (!row.gaps.length || row.budgetPause
      || Date.parse(row.collectedAt) - Date.parse(row.fullyCheckedThrough ?? row.since) >= 24 * 60 * 60_000) return false;
    if (row.source === "clickup") return row.gaps.every(gap =>
      /^Task [a-zA-Z0-9_-]+: updated after the collection boundary; deferred to the next run\.$/.test(gap));
    if (row.source !== "teams" || !row.chatScan || row.chatScan.checked !== row.chatScan.available) return false;
    const messages = new Set<string>();
    for (const gap of row.gaps) {
      const message = /^Teams message (\d+): changed after this collection boundary; retained for the next run while other messages continue\.$/.exec(gap);
      if (message) { messages.add(message[1]); continue; }
      const queued = /^(\d+) messages are queued for full reading\.$/.exec(gap);
      if (!queued || Number(queued[1]) !== row.chatScan.pendingMessages) return false;
    }
    return messages.size > 0 && messages.size === row.chatScan.pendingMessages;
  });
}
