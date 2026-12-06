import { createReadStream, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { claudeProjectsPath } from '../helper/history-import.mts';

const root = process.argv[2] ?? claudeProjectsPath();
const models = new Map<string, Set<string>>();
const sessions = new Set<string>(), projects = new Set<string>();
let first = Infinity, last = -Infinity, files = 0, invalid = 0;
for (const name of readdirSync(root,{recursive:true,encoding:'utf8'})) {
  if (!name.endsWith('.jsonl')) continue;
  files++;
  for await (const line of createInterface({input:createReadStream(join(root,name)),crlfDelay:Infinity})) {
    let row;
    try { row = JSON.parse(line); } catch { invalid++; continue; }
    const t = Date.parse(row?.timestamp);
    if (Number.isFinite(t)) { first=Math.min(first,t); last=Math.max(last,t); }
    if (row?.sessionId) sessions.add(row.sessionId);
    if (row?.cwd) projects.add(row.cwd);
    const m=row?.message;
    if (row?.type !== 'assistant' || !m?.model || !m.id) continue;
    if (!models.has(m.model)) models.set(m.model,new Set());
    models.get(m.model)!.add(m.id);
  }
}
console.log({root,files,invalid,sessions:sessions.size,projects:projects.size,first:new Date(first),last:new Date(last),
  distinctAssistantIds:Object.fromEntries([...models].map(([name,ids])=>[name,ids.size]))});
