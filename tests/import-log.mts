// Started by history.test.mts as a process of its own: reads one log into a ledger and prints the result.
import { importHistory } from '../helper/history-import.mts';
import { openLedger } from '../helper/ledger.mts';

const [ledger, log] = process.argv.slice(2);
const db = openLedger(ledger!);
try { process.stdout.write(JSON.stringify(importHistory(db, [log!]))); } finally { db.close(); }
