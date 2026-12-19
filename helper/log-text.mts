import { createReadStream, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { DatabaseSync } from 'node:sqlite';
import type { Readable } from 'node:stream';
import zlib from 'node:zlib';
import { archiveFolder, unpacking } from './archive.mts';
import { isObject } from './protocol.mts';

// Text that a question asks for is read from the log at that moment, or from the log's copy in the archive.
// The ledger holds none of it.

function unpacked(stored: string): Readable {
  const file = createReadStream(stored), text = zlib.createZstdDecompress({ params: unpacking });
  file.on('error', error => text.destroy(error));
  return file.pipe(text);
}

// Gives `see` each line of a log until it returns true: first the log itself, then its copies, the newest first.
// Answers whether any of them could be read, to the end or to what was looked for.
export async function readLog(db: DatabaseSync, dataFolder: string, path: string, see: (line: string) => boolean): Promise<boolean> {
  const places: (() => Readable)[] = [];
  if (existsSync(path)) places.push(() => createReadStream(path));
  for (const copy of db.prepare('SELECT stored FROM main.archive_files WHERE path = ? ORDER BY generation DESC').all(path)) {
    const stored = join(archiveFolder(dataFolder), String(copy.stored));
    if (existsSync(stored)) places.push(() => unpacked(stored));
  }
  let read = false;
  for (const open of places) {
    const stream = open();
    try {
      for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) if (see(line)) return true;
      read = true;
    } catch { /* This file cannot be read. Try the next place. */ } finally {
      stream.destroy();
    }
  }
  return read;
}

// What Claude was told when a call failed, from one line of a log.
function told(line: string, id: string): string | null {
  let content: unknown;
  try {
    const row: unknown = JSON.parse(line);
    content = isObject(row) && isObject(row.message) ? row.message.content : null;
  } catch { return null; /* Claude Code may still be writing this line. */ }
  if (!Array.isArray(content)) return null;
  const result: unknown = content.find(block => isObject(block) && block.type === 'tool_result' && block.tool_use_id === id);
  if (!isObject(result) || result.is_error !== true) return null;
  const text = typeof result.content === 'string' ? result.content
    : Array.isArray(result.content) ? result.content.map(block => (isObject(block) && typeof block.text === 'string' ? block.text : '')).join('\n') : '';
  return text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trim()
    .replace(/^<tool_use_error>([\s\S]*)<\/tool_use_error>$/, '$1').trim();
}

// A long text keeps its start, which names the error or the exit code, and its end, where a command usually says why.
export function shortened(text: string): string {
  const lines = text.split('\n');
  if (text.length <= 700 && lines.length <= 12) return text;
  const start = lines.slice(0, 2).join('\n').slice(0, 200).trimEnd(), rest = lines.slice(2).slice(-8);
  // Whole lines from the end, unless the last line alone is too long.
  while (rest.length > 1 && rest.join('\n').length > 450) rest.shift();
  return `${start}\n…\n${(rest.join('\n') || text).slice(-450).replace(/^\n+/, '')}`;
}

// The error of each failed call that the log gives one for, by the id of the call.
export async function callErrors(db: DatabaseSync, dataFolder: string, path: string, ids: readonly string[]) {
  const errors = new Map<string, string>(), wanted = new Map(ids.map(id => [id, `"tool_use_id":${JSON.stringify(id)}`]));
  const read = await readLog(db, dataFolder, path, line => {
    for (const [id, mark] of wanted) {
      if (!line.includes(mark)) continue;
      const error = told(line, id);
      if (error === null) continue;
      errors.set(id, error);
      wanted.delete(id);
    }
    return wanted.size === 0;
  });
  return { read, errors };
}
