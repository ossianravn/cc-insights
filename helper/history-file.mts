import { createHash } from 'node:crypto';
import { fstatSync, readSync, statSync, type BigIntStats } from 'node:fs';
import { TextDecoder } from 'node:util';
import { parseHistoryRecord, type HistoryRecord } from './history-parser.mts';

const blockBytes = 256 * 1024;
const maxRecordBytes = 8 * 1024 * 1024;
const maxLinesPerBatch = 128;
const decoder = new TextDecoder('utf-8', { fatal: true });

type Snapshot = { identity: string; size: number; modifiedNs: string };
type Batch = { offset: number; records: HistoryRecord[]; invalid: number };

function snapshot(stat: BigIntStats): Snapshot {
  const size = Number(stat.size);
  if (!stat.isFile() || !Number.isSafeInteger(size) || size < 0) {
    throw new Error('Expected a regular transcript file of a supported size.');
  }
  return { identity: `${stat.dev}:${stat.ino}:${stat.birthtimeNs}`, size, modifiedNs: String(stat.mtimeNs) };
}

export function openedSnapshot(fd: number): Snapshot {
  return snapshot(fstatSync(fd, { bigint: true }));
}

export function fileUnchanged(path: string, initial: Snapshot): boolean {
  try {
    const current = snapshot(statSync(path, { bigint: true }));
    return current.identity === initial.identity &&
      (current.size > initial.size || (current.size === initial.size && current.modifiedNs === initial.modifiedNs));
  } catch {
    return false;
  }
}

function readAt(fd: number, offset: number, length: number): Buffer {
  const buffer = Buffer.allocUnsafe(length);
  let total = 0;
  while (total < length) {
    const read = readSync(fd, buffer, total, length - total, offset + total);
    if (read === 0) break;
    total += read;
  }
  return buffer.subarray(0, total);
}

export function checkpoint(fd: number, offset: number): string {
  const span = Math.min(4096, offset);
  const head = readAt(fd, 0, span);
  const tail = readAt(fd, offset - span, span);
  return createHash('sha256').update(head).update(tail).digest('hex');
}

function addLine(batch: Batch, line: Buffer) {
  let text: string;
  try {
    text = decoder.decode(line);
  } catch {
    batch.invalid += 1;
    return;
  }
  if (!text.trim()) return;
  const parsed = parseHistoryRecord(text);
  if (parsed === 'invalid') batch.invalid += 1;
  else if (parsed !== null) batch.records.push(parsed);
}

function longLine(fd: number, first: Buffer, batch: Batch, end: number) {
  let position = batch.offset + first.length;
  let fragments = [first];
  let tooLong = false;
  while (position < end) {
    const chunk = readAt(fd, position, Math.min(blockBytes, end - position));
    if (!chunk.length) break;
    const newline = chunk.indexOf(10);
    const length = newline === -1 ? chunk.length : newline;
    tooLong ||= position + length - batch.offset > maxRecordBytes;
    if (tooLong) fragments = [];
    else fragments.push(chunk.subarray(0, length));
    if (newline !== -1) {
      if (tooLong) batch.invalid += 1;
      else addLine(batch, Buffer.concat(fragments));
      batch.offset = position + newline + 1;
      return;
    }
    position += chunk.length;
  }
}

export function readBatch(fd: number, offset: number, end: number): Batch {
  const batch: Batch = { offset, records: [], invalid: 0 };
  const block = readAt(fd, offset, Math.min(blockBytes, end - offset));
  if (block.indexOf(10) === -1) {
    if (block.length) longLine(fd, block, batch, end);
    return batch;
  }
  let start = 0;
  for (let lines = 0; lines < maxLinesPerBatch; lines += 1) {
    const newline = block.indexOf(10, start);
    if (newline === -1) break;
    addLine(batch, block.subarray(start, newline));
    start = newline + 1;
  }
  batch.offset += start;
  return batch;
}
