import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { parseViewQuery } from '../core/views.ts';
import { appendBatch, databasePath, openLedger, report } from './ledger.mts';
import { parseBatch } from './protocol.mts';
import { enrichReasoning } from './reasoning.mts';
import { exportRequests, readView } from './views.mts';

try {
  const [operation, sessionId, ...transcripts] = process.argv.slice(2);
  if (operation !== 'append' && operation !== 'report' && operation !== 'enrich-reasoning' &&
      operation !== 'view' && operation !== 'export') {
    throw new Error('Usage: node helper/main.mts append|report|enrich-reasoning|view|export [session-id] [transcripts ...]');
  }
  const path = databasePath();
  const db = openLedger(path);
  try {
    if (operation === 'append') {
      appendBatch(db, parseBatch(readFileSync(0, 'utf8')));
      process.stdout.write(JSON.stringify({ version: 1, committed: true }));
    } else if (operation === 'report') {
      process.stdout.write(JSON.stringify({ path, ...report(db, sessionId ?? null) }, null, 2));
    } else if (operation === 'view') {
      const query = parseViewQuery(JSON.parse(readFileSync(0, 'utf8')));
      process.stdout.write(JSON.stringify({ version: 1, ...readView(db, query) }));
    } else if (operation === 'export') {
      for (const row of exportRequests(db, sessionId ?? null)) {
        if (!process.stdout.write(JSON.stringify(row) + '\n')) await once(process.stdout, 'drain');
      }
    } else {
      if (!sessionId || !transcripts.length) {
        throw new Error('Usage: node helper/main.mts enrich-reasoning <session-id> <transcript.jsonl> [more transcripts]');
      }
      process.stdout.write(JSON.stringify(await enrichReasoning(db, sessionId, transcripts), null, 2) + '\n');
    }
  } finally {
    db.close();
  }
} catch (error) {
  process.stderr.write(error instanceof Error ? error.message + '\n' : 'Insights helper failed.\n');
  process.exitCode = 1;
}
