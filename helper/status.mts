import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { archiveStatus } from './archive.mts';
import { transcriptParserVersion } from './history-parser.mts';

// What the answers rest on: the period covered, the logs read, the archive, the last pass, and anything that
// needs attention. An answer about a change is only as good as the records behind it, so this is asked first.

// Null when the files are not installed as a plugin.
export function pluginVersion(): string | null {
  try { return JSON.parse(readFileSync(join(import.meta.dirname, '..', '.claude-plugin', 'plugin.json'), 'utf8')).version; } catch { return null; }
}

const iso = (ms: unknown) => (typeof ms === 'number' ? new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z') : null);
const day = 86_400_000;

export function status(db: DatabaseSync, path: string, dataFolder: string, waiting: { changed: number; toReadAgain: number } | null) {
  const requests = db.prepare(`SELECT count(*) AS requests, count(DISTINCT owner_session_id) AS conversations, min(observed_at) AS first, max(observed_at) AS last
    FROM main.transcript_responses WHERE stop_reason IS NOT NULL`).get()!;
  const sent = db.prepare('SELECT count(*) AS requests, min(observed_at) AS first, max(observed_at) AS last FROM main.sent_requests').get()!;
  const shapes = Number(db.prepare('SELECT count(*) AS n FROM main.sent_shapes').get()!.n);
  const logs = db.prepare(`SELECT count(*) AS logs, COALESCE(sum(committed_bytes), 0) AS bytes, COALESCE(sum(invalid_rows), 0) AS unreadable,
    COALESCE(sum(parser_version < ?), 0) AS older FROM main.ingestion_cursors`).get(transcriptParserVersion)!;
  // Logs read by an older parser that are gone from the disk and have no copy can never be read again.
  let lost = 0;
  for (const row of db.prepare(`SELECT path FROM main.ingestion_cursors AS cursor WHERE parser_version < ?
      AND NOT EXISTS (SELECT 1 FROM main.archive_files AS copy WHERE copy.path = cursor.path)`).iterate(transcriptParserVersion)) {
    if (!existsSync(String(row.path))) lost += 1;
  }
  const archive = archiveStatus(db, dataFolder) as ReturnType<typeof archiveStatus> & Record<string, unknown>;
  const runs = db.prepare('SELECT started_at, ended_at, result FROM main.collector_runs ORDER BY id').all().map(run => {
    let result: Record<string, any> = {};
    try { result = JSON.parse(String(run.result)); } catch { /* shown as a pass without detail */ }
    return { started: Number(run.started_at), ended: Number(run.ended_at), result };
  });
  const last = runs.at(-1) ?? null;
  const lastHook = runs.filter(run => run.result.by === 'hook').at(-1) ?? null;
  const firstNamed = runs.find(run => typeof run.result.by === 'string') ?? null;

  const problems: string[] = [];
  const now = Date.now();
  if (!last) problems.push('No pass has run yet. Run "cc-insights scan".');
  if (last?.result.error) problems.push(`The last pass failed: ${last.result.error}`);
  if (last?.result.index?.problem) problems.push(`The last pass could not index: ${last.result.index.problem}`);
  if (last?.result.archive?.failed) problems.push(`${last.result.archive.failed} logs could not be copied into the archive: ${(last.result.archive.problems ?? []).slice(0, 3).join('; ')}`);
  if (waiting && waiting.toReadAgain) problems.push(`${waiting.toReadAgain} logs wait to be read again after an update of cc-insights. Run "cc-insights scan --all".`);
  if (waiting && waiting.changed > 5) problems.push(`${waiting.changed} logs wait to be read. Run "cc-insights scan --all".`);
  if (!archive.enabled) problems.push('The archive is off: logs that Claude Code deletes are not kept. "cc-insights archive on" turns it on.');
  // The hook is what keeps history when nobody asks: say so when it has not run for days although sessions did.
  // Only judged once passes that name their starter go back three days, so that an upgrade is not taken for a fault.
  if (firstNamed && now - firstNamed.started > 3 * day && (!lastHook || now - lastHook.started > 3 * day) &&
      typeof requests.last === 'number' && now - requests.last < 3 * day) {
    problems.push(`The session-start hook has not run a pass ${lastHook ? `since ${iso(lastHook.started)}` : 'in the passes on record'}. ` +
      'It starts "node" from the path Claude Code was started with: check that Node.js 24 or later is on it, and that the plugin is enabled.');
  }
  const version = pluginVersion();
  const size = (file: string) => { try { return statSync(file).size; } catch { return 0; } };
  return {
    version, node: process.version, dataFolder, ledgerBytes: size(path) + size(`${path}-wal`),
    requests: { count: Number(requests.requests), conversations: Number(requests.conversations), from: iso(requests.first), to: iso(requests.last) },
    whatWasSent: { requests: Number(sent.requests), shapes, from: iso(sent.first), to: iso(sent.last) },
    logs: { read: Number(logs.logs), bytes: Number(logs.bytes), waiting: waiting?.changed ?? null, toReadAgain: waiting?.toReadAgain ?? null,
      goneBeforeTheArchive: lost, unreadableLines: Number(logs.unreadable) },
    archive: { on: archive.enabled, embeddedFiles: archive.images === 'keep' ? 'kept' : 'left out', logs: Number(archive.logs),
      bytes: Number(archive.storedBytes), bytesOfLogs: Number(archive.rawBytes), logsGoneFromDisk: archive.originalsGone },
    lastPass: last ? { at: iso(last.started), seconds: (last.ended - last.started) / 1000, startedBy: last.result.by ?? null,
      logsIndexed: last.result.index?.logs ?? null, requestsAdded: last.result.index?.requests ?? null,
      logsCopied: last.result.archive ? last.result.archive.new + last.result.archive.grown + last.result.archive.rewritten : null } : null,
    lastPassByTheHook: lastHook ? iso(lastHook.started) : null,
    problems,
  };
}

const bytes = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(0)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
const count = (n: number) => n.toLocaleString('en-US');

export function statusText(result: ReturnType<typeof status>): string {
  const lines = [
    `cc-insights ${result.version ?? ''}  (Node.js ${result.node})`,
    `Data          ${result.dataFolder}  (ledger ${bytes(result.ledgerBytes)})`,
    `Requests      ${count(result.requests.count)} in ${count(result.requests.conversations)} conversations, ${result.requests.from ?? 'none'} to ${result.requests.to ?? 'none'}`,
    `What was sent ${count(result.whatWasSent.requests)} requests with a record, ${count(result.whatWasSent.shapes)} request shapes, from ${result.whatWasSent.from ?? 'no date'}`,
    `Logs          ${count(result.logs.read)} read (${bytes(result.logs.bytes)})` +
      (result.logs.waiting === null ? '' : `, ${result.logs.waiting} waiting`) +
      (result.logs.toReadAgain ? `, ${result.logs.toReadAgain} to read again` : '') +
      (result.logs.goneBeforeTheArchive ? `, ${result.logs.goneBeforeTheArchive} gone before the archive existed` : '') +
      (result.logs.unreadableLines ? `, ${result.logs.unreadableLines} lines that could not be read` : ''),
    `Archive       ${result.archive.on ? 'on' : 'off'}, ${count(result.archive.logs)} logs in ${bytes(result.archive.bytes)} (the logs: ${bytes(result.archive.bytesOfLogs)}), ` +
      `embedded files ${result.archive.embeddedFiles}, ${result.archive.logsGoneFromDisk} logs kept that Claude Code has deleted`,
    result.lastPass
      ? `Last pass     ${result.lastPass.at}, ${result.lastPass.seconds.toFixed(1)} s${result.lastPass.startedBy ? `, started by ${result.lastPass.startedBy === 'hook' ? 'the session-start hook' : result.lastPass.startedBy === 'command' ? 'this command' : 'hand'}` : ''}` +
        `${result.lastPass.logsIndexed === null ? '' : `: logs indexed ${result.lastPass.logsIndexed}, requests added ${result.lastPass.requestsAdded}`}` +
        `${result.lastPass.logsCopied === null ? '' : `, logs copied ${result.lastPass.logsCopied}`}`
      : 'Last pass     none',
    `Hook          ${result.lastPassByTheHook ? `last pass at a session start ${result.lastPassByTheHook}` : 'no pass at a session start on record'}`,
  ];
  lines.push('', ...(result.problems.length ? ['Needs attention', ...result.problems.map(problem => `- ${problem}`)] : ['Nothing needs attention.']));
  return lines.join('\n');
}
