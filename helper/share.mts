import type { DatabaseSync } from 'node:sqlite';
import { userInfo } from 'node:os';
import type { Changed, Report } from './report.mts';

// The version of a report that can leave this computer. Two things keep names out of it. What the command wrote
// itself is made without them here. What the agent wrote, and what a query returned, is searched for every name this
// ledger knows, and a report that still holds one is not written: only its author can reword a sentence well.

export const someProject = '<one project>';

// The report without the findings kept private, and without the names of projects and of the user's own setup.
export function shared(report: Report): Report {
  return { ...report, findings: report.findings.filter(item => !item.private).map(item => ({ ...item,
    command: item.compare?.filters.project === undefined ? item.command : item.command.replace(/--project (?:"(?:[^"\\]|\\.)*"|\S+)/, `--project ${JSON.stringify(someProject)}`),
    ...(item.compare ? { compare: { ...item.compare,
      filters: item.compare.filters.project === undefined ? item.compare.filters : { ...item.compare.filters, project: someProject },
      differs: item.compare.differs.map(entry => (entry.dimension === 'project' ? { ...entry, value: null } : entry)) } } : {}),
    ...(item.changes ? { changes: { ...item.changes, rows: nameless(item.changes.rows) } } : {}),
  })) };
}

// The setup's changes as counts: "3 skills added". What Claude Code itself changed keeps its name.
function nameless(rows: readonly Changed[]): Changed[] {
  const kept: Changed[] = [], counted = new Map<string, Changed>();
  for (const row of rows) {
    if (!row.own) { kept.push(row); continue; }
    const key = `${row.day}|${row.kind}|${row.change}`, held = counted.get(key);
    if (held) { held.count += row.count; held.before = held.after = null; continue; }
    const made = { ...row, name: null };
    counted.set(key, made);
    kept.push(made);
  }
  return kept;
}

// Folder names and words that give nothing away. A name made up of these alone is not searched for; a project that
// is called by one of them is not betrayed by it.
const ordinary = new Set(`a about account accounts action actions active add admin after agent agents ai all alpha an analysis analytics and android animation annotations
  anonymous anthropic any api app appdata apps archive are art article articles artifacts as ask asked asset assets assistant astro at audio audit auth author authoring back backend
  backup base bash basic batch batches before beta better big bin block blocks blog board book books box branch browser build builder builds bundle button by cache calendar call
  calls card cards case cases cc change changes chart charts chat check checkout checks chrome claude cli client clients cloud code codex color colors command commands comment
  comments commit common community compare component components compose computer concept concepts config connection connections connector console content contents context control
  controls copy core count course cover cowork create css current custom cwd daily dashboard data database date day days db debug deck default demo demos deploy design desktop dev
  develop developer development devops dir direction directory display dist doc docs document documents domain download downloads draft drafts drive edit editor effect effects
  effort email engine engines entry env error errors eval evals event events evidence example examples experiment experiments exploration explorations explore export exports
  extension extra factor factors fast feature features fetch field fields figure figures file files finding findings first fix fixture fixtures flow folder font fonts for form
  format forms frontend full function functions game games general generator get git github global go google graph group groups guide guides handoff help helper helpers history
  home hook hooks host html icon icons idea ideas identity image images import in index info input insight insights install installed instructions integration internal invite
  invites ios is issue issues it item items java job jobs js json keyword keywords kit lab language large last layout legacy level lib library light limit line link links list
  listening live local log login logs long mac macos mail main manager map maps mcp media meeting memory menu message messages meta metric metrics migration misc mobile mock mockup
  mockups mod mode model models moderation module modules more music my name names native net network new news next no node note notes notifications now npm object objects of off
  office old on one only open option options or order other out output outputs overview own package packages page pages pane panel part parts pattern patterns people perf
  performance personal photo photos pipeline plan planner planning plans platform play player plugin plugins pnpm portal post posts presentation presentations preset presets
  preview price prices private probe process product production products profile program programs project projects prompt prompts prototype prototypes public python quality query
  question questions rank rate rates raw react read reader readme real record records redesign reference refs release remote repo repos report reporting reports request requests
  research resource resources response result results review reviews right roaming root route router routes rule rules run runner runs sales sample samples sandbox save scan
  scanner schema scratch scratchpad screen screens script scripts sdk search second section sections seed sent server servers service services session sessions set settings setup
  shape shapes share shared shares sheet sheets shell shop short shots show side sidebar simple single site sites size sketch sketches skill skills slide slides small smoke
  snapshot social source sources space spec specs specimen speed spike spikes sql src stage standard start state static statistics stats status step steps storage store stories
  story studies studio study style styles support sync system systems tab table tables task tasks team teams temp template templates terminal test testing tests text that the
  theme themes this three time timeline title tmp to toast token tokens tool tools top tracking training translation tree two type types typography ui update updates upload usage
  use user users util utils v variant variants vendor version versions video videos view views visual visualize vs vscode wait web website websites weekly widget widgets window
  windows wip with word words work worker workers workflow workflows workspace workspaces worktree worktrees write writer www year you your`.split(/\s+/));
const parts = (name: string) => name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const telling = (name: string) => parts(name).some(part => part.length > 1 && !/^\d+$/.test(part) && !ordinary.has(part));

type Name = { name: string; what: string };
export function namesOf(db: DatabaseSync): Name[] {
  const found = new Map<string, string>();
  const add = (name: string, what: string) => { if (telling(name) && !found.has(name.toLowerCase())) found.set(name.toLowerCase(), what); };
  const folders = (path: string) => { for (const folder of path.split(/[\\/]+/)) if (!/^[a-z]:$/i.test(folder)) add(folder, 'a folder of yours'); };
  add(userInfo().username, 'your user name');
  for (const row of db.prepare('SELECT DISTINCT project FROM requests WHERE project IS NOT NULL').all()) folders(String(row.project));
  for (const row of db.prepare("SELECT DISTINCT kind, name FROM setups WHERE kind IN ('instruction file', 'mcp server')").all()) {
    const name = String(row.name);
    if (row.kind === 'instruction file') { folders(name.replace(/[^\\/]+$/, '')); continue; }
    for (const part of name.replace(/^claude\.ai /, '').split(':')) add(part, 'an MCP server of yours');
  }
  for (const row of db.prepare("SELECT DISTINCT substr(name, 1, instr(name, ':') - 1) AS plugin FROM main.listed_skills WHERE instr(name, ':') > 1").all()) add(String(row.plugin), 'a plugin of yours');
  for (const row of db.prepare("SELECT DISTINCT query_source AS source FROM requests WHERE query_source LIKE 'agent:%' AND query_source NOT LIKE 'agent:builtin:%'").all()) {
    for (const part of String(row.source).split(':').slice(2)) add(part, 'an agent of yours');
  }
  return [...found].map(([name, what]) => ({ name, what }));
}

const shapes: [RegExp, string][] = [
  [/(?<![\p{L}\p{N}])[a-z]:[\\/][^\s"'`<>|]*/giu, 'a path'], [/\\\\[\w.-]+\\[^\s"'`]+/g, 'a path'],
  [/(?<![\p{L}\p{N}.~])\/(?:home|users|mnt|root|var|opt|srv|tmp|etc|volumes)\/[^\s"'`]+/giu, 'a path'],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, 'an address'], [/\barn:[\w-]+:\S+/g, 'an identifier'],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, 'an identifier'], [/\b(?:req|msg|toolu)_\w{8,}/g, 'an identifier'],
];

export type Leak = { place: string; text: string; what: string };

// Every text in the report but the command's own vocabulary. A field added later is searched without being named here.
const vocabulary = new Set(['measure', 'unit', 'of', 'basis', 'built', 'cli', 'platform', 'dimension', 'kind', 'change', 'day', 'from', 'to', 'version', 'versions']);
function* texts(value: unknown, place: string): Generator<[place: string, text: string]> {
  if (typeof value === 'string') yield [place, value];
  else if (Array.isArray(value)) for (const item of value) yield* texts(item, place);
  else if (typeof value === 'object' && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      if (vocabulary.has(key)) continue;
      if (key === 'findings') for (const finding of item as { number: number }[]) yield* texts(finding, `finding ${finding.number}`);
      else yield* texts(item, place === '' ? key : /^finding \d+$/.test(place) ? `${place}, ${key}` : place);
    }
  }
}

// What would give something away, with where it stands. `allowed` are words the user lets through.
export function leaks(db: DatabaseSync, report: Report, allowed: readonly string[]): Leak[] {
  const same = (name: string) => parts(name).join(' '), free = allowed.map(same).filter(Boolean);
  const what = new Map(namesOf(db).map(item => [same(item.name), item.what]));
  for (const name of free) what.delete(name);
  // "my-project" is also found as "my project" and "my_project", and with the s of a genitive.
  const finder = (names: readonly string[]) => (names.length ? new RegExp(`(?<![\\p{L}\\p{N}])(${[...names].sort((a, b) => b.length - a.length)
    .map(name => name.split(' ').join('[^\\p{L}\\p{N}]{0,3}')).join('|')})(?=s?(?![\\p{L}\\p{N}]))`, 'giu') : null);
  const names = finder([...what.keys()]), through = finder(free);
  const found = new Map<string, Leak>();
  for (const [place, whole] of texts(report, '')) {
    const add = (text: string, kind: string) => found.set(`${place}|${text.toLowerCase()}`, { place, text, what: kind });
    // Paths and identifiers first, whole. What is let through is taken out before the names inside it are looked for.
    let left = shapes.reduce((rest, [shape, kind]) => rest.replace(shape, match => { if (!free.includes(same(match))) add(match, kind); return ' '; }), whole.replaceAll(someProject, ' '));
    if (through) left = left.replace(through, ' ');
    if (names) for (const match of left.matchAll(names)) add(match[1]!, what.get(same(match[1]!)) ?? 'a name of yours');
  }
  return [...found.values()];
}

export function leaksText(found: readonly Leak[]): string {
  return ['The shared version was not written, because it would give away:', ...found.map(item => `  ${item.place}: "${item.text}" is ${item.what}`),
    'Reword it, or give the finding "private": true to leave it out. A word that may be public goes through with --allow <word>; whether it may is the user\'s call.'].join('\n');
}
