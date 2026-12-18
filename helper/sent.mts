import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { isObject } from './protocol.mts';
import { metadataText } from './transcript-schema.mts';

// What was sent with each request: the log's records of request settings, request shapes (system prompt and
// tool definitions), the setup of a conversation, compaction, cost and the experiment marker of a session. Only
// names, settings, sizes and hashes leave this file; the wording stays in the log and its archived copy.

type Row = Record<string, unknown>;
const hash = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 24);
const count = (value: unknown) => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null);
const time = (value: unknown) => {
  const at = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isSafeInteger(at) && at >= 0 ? at : null;
};
const texts = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);
// A setting as it was sent, when it is small enough to be one.
const setting = (value: unknown) => {
  if (value === undefined || value === null) return null;
  const text = JSON.stringify(value);
  return text.length <= 2000 ? text : JSON.stringify({ hash: hash(text), size: text.length });
};

export function toolOrigin(name: string): { origin: 'built in' | 'mcp' | 'plugin'; server: string | null } {
  const server = /^mcp__(.+?)__/.exec(name)?.[1];
  if (!server) return { origin: 'built in', server: null };
  return { origin: server.startsWith('plugin_') ? 'plugin' : 'mcp', server };
}

export type SentRequest = {
  kind: 'request';
  requestId: string; sessionId: string; agentId: string | null; observedAt: number | null; clientVersion: string | null;
  querySource: string | null; shapeHash: string | null; model: string | null; effort: string | null; maxTokens: number | null;
  thinking: string | null; contextManagement: string | null; betas: string; cache: string | null; thread: string | null;
  keptMessages: number | null; otherSettings: string | null;
};
export type SentPart = { kind: 'system' | 'tool'; position: number; hash: string; name: string | null; origin: string | null; server: string | null; size: number };
export type SentShape = { kind: 'shape'; hash: string; observedAt: number | null; clientVersion: string | null; systemBlocks: number; parts: SentPart[] };
export type SetupItem = { kind: string; name: string; hash: string; size: number; count: number | null; detail: string | null };
export type SentSetup = {
  kind: 'setup'; sessionId: string; agentId: string | null; observedAt: number | null; items: SetupItem[];
  skills: { listing: string; entries: [name: string, digest: string][] } | null;
};
export type SentCompaction = {
  kind: 'compaction'; recordId: string; sessionId: string; agentId: string | null; observedAt: number | null;
  trigger: string | null; preTokens: number | null; postTokens: number | null; durationMs: number | null;
};
export type SentCost = {
  kind: 'cost'; sessionId: string; costUsd: number; apiMs: number | null; toolMs: number | null; wallMs: number | null;
  linesAdded: number | null; linesRemoved: number | null; startedAt: number | null;
};
// An identifier Claude Code gives a session, or an empty text when it gave none. What it stands for is not recorded.
export type SentExperiment = { kind: 'experiment'; sessionId: string; marker: string };
export type SentRecord = SentRequest | SentShape | SentSetup | SentCompaction | SentCost | SentExperiment;

// What the response's own record adds: which request it answers, and the usage fields the ledger did not keep.
export type ResponseDetails = {
  requestId: string | null; speed: string | null; serviceTier: string | null;
  cacheWrite1h: number | null; cacheWrite5m: number | null; cacheRequested: string | null;
};

export function responseDetails(row: Row, usage: unknown): ResponseDetails | null {
  const used = isObject(usage) ? usage : {};
  const written = isObject(used.cache_creation) ? used.cache_creation : {};
  const details = {
    requestId: metadataText(row.requestRef), speed: metadataText(used.speed), serviceTier: metadataText(used.service_tier),
    cacheWrite1h: count(written.ephemeral_1h_input_tokens), cacheWrite5m: count(written.ephemeral_5m_input_tokens),
    cacheRequested: metadataText(row.promptCacheRequested),
  };
  return Object.values(details).some(value => value !== null) ? details : null;
}

const knownSettings = new Set(['model', 'betas', 'max_tokens', 'thinking', 'context_management', 'output_config']);

function request(row: Row, sessionId: string): SentRequest | null {
  const requestId = metadataText(row.id);
  if (!requestId) return null;
  const params = isObject(row.params) ? row.params : {};
  const output = isObject(params.output_config) ? params.output_config : {};
  const other: Row = {};
  for (const [key, value] of Object.entries(params)) if (!knownSettings.has(key)) other[key] = value;
  for (const [key, value] of Object.entries(output)) if (key !== 'effort') other[`output_config.${key}`] = value;
  // Where the cache marks sit and how long they ask for: "system:1h:global system:1h messages:1h".
  const cache = Array.isArray(row.cacheControl) ? row.cacheControl.filter(isObject).map(mark => {
    const value = isObject(mark.value) ? mark.value : {};
    const place = Array.isArray(mark.path) ? String(mark.path[0]) : '?';
    return [place, metadataText(value.ttl) ?? 'default', ...(metadataText(value.scope) ? [String(value.scope)] : [])].join(':');
  }).join(' ') : null;
  return {
    kind: 'request', requestId, sessionId, agentId: metadataText(row.agentId), observedAt: time(row.timestamp),
    clientVersion: metadataText(row.version), querySource: metadataText(row.querySource), shapeHash: metadataText(row.shapeHash),
    model: metadataText(params.model), effort: metadataText(output.effort), maxTokens: count(params.max_tokens),
    thinking: setting(params.thinking), contextManagement: setting(params.context_management),
    betas: JSON.stringify(texts(params.betas).sort()), cache,
    thread: isObject(row.thread) ? metadataText(row.thread.type) : null, keptMessages: count(row.keep),
    otherSettings: Object.keys(other).length ? setting(other) : null,
  };
}

// A system prompt block in sections: a line that starts with "# " outside a code fence opens one. The sections
// that differ from one conversation to the next (memory, environment) then stand apart from the harness's own.
export function promptSections(text: string): { name: string; text: string }[] {
  const sections: { name: string; text: string }[] = [];
  let name = '(start)', start = 0, at = 0, fenced = false;
  for (const line of text.split('\n')) {
    if (line.startsWith('```')) fenced = !fenced;
    else if (!fenced && line.startsWith('# ')) {
      if (at > start) sections.push({ name, text: text.slice(start, at) });
      name = line.slice(0, 80).trimEnd();
      start = at;
    }
    at += line.length + 1;
  }
  if (text.length > start || !sections.length) sections.push({ name, text: text.slice(start) });
  return sections;
}

function shape(row: Row): SentShape | null {
  const shapeHash = metadataText(row.shapeHash);
  if (!shapeHash || !isObject(row.shape)) return null;
  const parts: SentPart[] = [];
  const system = Array.isArray(row.shape.system) ? row.shape.system : [];
  system.forEach((block, index) => {
    const text = isObject(block) && typeof block.text === 'string' ? block.text : JSON.stringify(block);
    for (const section of promptSections(text)) {
      // A section is known by its block's place too: the first block of three is not the first of two.
      const name = `${index + 1}/${system.length} · ${section.name}`;
      parts.push({ kind: 'system', position: parts.length, hash: hash(`system\n${name}\n${section.text}`), name,
        origin: null, server: null, size: section.text.length });
    }
  });
  (Array.isArray(row.shape.tools) ? row.shape.tools : []).forEach((tool, position) => {
    const text = JSON.stringify(tool);
    const name = (isObject(tool) && metadataText(tool.name)) || 'unnamed';
    parts.push({ kind: 'tool', position, hash: hash('tool\n' + text), name, ...toolOrigin(name), size: text.length });
  });
  return { kind: 'shape', hash: shapeHash, observedAt: time(row.timestamp), clientVersion: metadataText(row.version),
    systemBlocks: system.length, parts };
}

function setup(row: Row, attachment: Row, sessionId: string): SentSetup | null {
  const items: SetupItem[] = [];
  let skills: SentSetup['skills'] = null;
  const lengths = (value: unknown) => texts(value).reduce((sum, text) => sum + text.length, 0);
  switch (attachment.type) {
    case 'instructions':
      for (const file of Array.isArray(attachment.files) ? attachment.files.filter(isObject) : []) {
        const path = metadataText(file.path);
        if (!path || typeof file.content !== 'string') continue;
        items.push({ kind: 'instruction file', name: path, hash: hash(file.content), size: file.content.length, count: null, detail: metadataText(file.type) });
      }
      break;
    case 'skill_listing': {
      if (typeof attachment.content !== 'string') break;
      const names = texts(attachment.names), digests = texts(attachment.digests);
      const listing = hash(attachment.content);
      items.push({ kind: 'skills', name: attachment.isInitial === false ? 'added later' : 'listed at the start', hash: listing,
        size: attachment.content.length, count: count(attachment.skillCount) ?? names.length, detail: null });
      skills = { listing, entries: names.map((name, index) => [name, digests.length === names.length ? digests[index]! : '']) };
      break;
    }
    case 'mcp_instructions_delta': {
      const names = texts(attachment.addedNames), blocks = texts(attachment.addedBlocks);
      names.forEach((name, index) => {
        const block = blocks.length === names.length ? blocks[index]! : '';
        items.push({ kind: 'mcp server', name, hash: hash(block), size: block.length, count: null, detail: null });
      });
      for (const name of texts(attachment.removedNames)) items.push({ kind: 'mcp server removed', name, hash: '', size: 0, count: null, detail: null });
      break;
    }
    case 'deferred_tools_delta': {
      const added = texts(attachment.addedNames);
      if (added.length) {
        items.push({ kind: 'deferred tools', name: 'added', hash: hash(JSON.stringify([...added].sort())), size: lengths(attachment.addedLines),
          count: added.length, detail: null });
      }
      for (const server of Array.isArray(attachment.failedMcpServers) ? attachment.failedMcpServers.filter(isObject) : []) {
        const name = metadataText(server.name);
        if (name) items.push({ kind: 'mcp server failed', name, hash: '', size: 0, count: null, detail: metadataText(server.errorCode) });
      }
      for (const name of texts(attachment.needsAuthMcpServers)) items.push({ kind: 'mcp server needs sign-in', name, hash: '', size: 0, count: null, detail: null });
      break;
    }
    case 'agent_listing_delta': {
      const added = texts(attachment.addedTypes);
      if (added.length) {
        items.push({ kind: 'agent types', name: 'added', hash: hash(JSON.stringify([...added].sort())), size: lengths(attachment.addedLines),
          count: added.length, detail: null });
      }
      break;
    }
    default:
      return null;
  }
  return items.length ? { kind: 'setup', sessionId, agentId: metadataText(row.agentId), observedAt: time(row.timestamp), items, skills } : null;
}

// The records without a message. Anything else, and anything malformed, is left to the rest of the parser.
export function parseSentRecord(row: Row): SentRecord | null {
  const sessionId = metadataText(row.sessionId);
  if (!sessionId) return null;
  if (row.type === 'api-request') return request(row, sessionId);
  if (row.type === 'api-request-shape') return shape(row);
  if (row.type === 'attachment') return isObject(row.attachment) ? setup(row, row.attachment, sessionId) : null;
  if (row.type === 'system' && row.subtype === 'compact_boundary') {
    const recordId = metadataText(row.uuid);
    const meta = isObject(row.compactMetadata) ? row.compactMetadata : {};
    return recordId ? {
      kind: 'compaction', recordId, sessionId, agentId: metadataText(row.agentId), observedAt: time(row.timestamp),
      trigger: metadataText(meta.trigger), preTokens: count(meta.preTokens), postTokens: count(meta.postTokens), durationMs: count(meta.durationMs),
    } : null;
  }
  if (row.type === 'cost-state' && typeof row.totalCostUSD === 'number' && Number.isFinite(row.totalCostUSD) && row.totalCostUSD >= 0) {
    return {
      kind: 'cost', sessionId, costUsd: row.totalCostUSD, apiMs: count(row.totalAPIDuration), toolMs: count(row.totalToolDuration),
      wallMs: count(row.totalDuration), linesAdded: count(row.totalLinesAdded), linesRemoved: count(row.totalLinesRemoved), startedAt: count(row.startTime),
    };
  }
  if (row.type === 'atis-latch' && typeof row.atis === 'string' && row.atis.length <= 64) return { kind: 'experiment', sessionId, marker: row.atis };
  return null;
}

// Every write can be repeated: a log is read again after a parser upgrade, and the same request can stand in two logs.
export function sentWriter(db: DatabaseSync) {
  const betaSet = db.prepare('INSERT INTO sent_beta_sets (flags) VALUES (?) ON CONFLICT (flags) DO UPDATE SET flags = excluded.flags RETURNING id');
  const betaSets = new Map<string, number>();
  const putRequest = db.prepare(`
    INSERT INTO sent_requests (request_id, session_id, agent_id, observed_at, client_version, query_source, shape_hash, model, effort,
      max_tokens, thinking, context_management, beta_set, cache, thread, kept_messages, other_settings, source_path)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (request_id) DO NOTHING
  `);
  // The earliest record of a shape is the one kept, so that "first seen" does not depend on the order the logs were read in.
  const putShape = db.prepare(`
    INSERT INTO sent_shapes (hash, observed_at, client_version, system_blocks, system_size, tool_count, tools_size, source_path)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (hash) DO UPDATE SET observed_at = excluded.observed_at, client_version = excluded.client_version, source_path = excluded.source_path
    WHERE excluded.observed_at < sent_shapes.observed_at OR sent_shapes.observed_at IS NULL
  `);
  const knownShape = db.prepare('SELECT 1 FROM sent_shape_parts WHERE shape_hash = ? LIMIT 1');
  const putPart = db.prepare('INSERT INTO sent_parts (hash, kind, name, origin, server, size) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (hash) DO NOTHING');
  const putShapePart = db.prepare('INSERT INTO sent_shape_parts (shape_hash, kind, position, part_hash) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING');
  const putItem = db.prepare(`
    INSERT INTO setup_items (session_id, agent_id, kind, name, hash, size, item_count, detail, observed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (session_id, agent_id, kind, name, hash) DO UPDATE SET observed_at = excluded.observed_at
    WHERE excluded.observed_at < setup_items.observed_at OR setup_items.observed_at IS NULL
  `);
  const knownListing = db.prepare('SELECT 1 FROM listed_skills WHERE listing_hash = ? LIMIT 1');
  const putSkill = db.prepare('INSERT INTO listed_skills (listing_hash, name, digest) VALUES (?, ?, ?) ON CONFLICT DO NOTHING');
  const putCompaction = db.prepare(`
    INSERT INTO compactions (record_id, session_id, agent_id, observed_at, trigger, pre_tokens, post_tokens, duration_ms)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (record_id) DO NOTHING
  `);
  const putCost = db.prepare(`
    INSERT INTO session_costs (session_id, cost_usd, api_ms, tool_ms, wall_ms, lines_added, lines_removed, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (session_id) DO UPDATE SET cost_usd = excluded.cost_usd, api_ms = excluded.api_ms, tool_ms = excluded.tool_ms,
      wall_ms = excluded.wall_ms, lines_added = excluded.lines_added, lines_removed = excluded.lines_removed, started_at = excluded.started_at
    WHERE excluded.cost_usd >= session_costs.cost_usd
  `);
  // A session writes its marker many times over. One that was ever given stands.
  const putExperiment = db.prepare(`
    INSERT INTO session_experiments (session_id, marker) VALUES (?, ?)
    ON CONFLICT (session_id) DO UPDATE SET marker = excluded.marker WHERE session_experiments.marker = '' AND excluded.marker <> ''
  `);
  const putDetails = db.prepare(`
    INSERT INTO response_details (message_id, request_id, speed, service_tier, cache_write_1h, cache_write_5m, cache_requested)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (message_id) DO UPDATE SET request_id = COALESCE(response_details.request_id, excluded.request_id),
      speed = COALESCE(response_details.speed, excluded.speed), service_tier = COALESCE(response_details.service_tier, excluded.service_tier),
      cache_write_1h = COALESCE(response_details.cache_write_1h, excluded.cache_write_1h),
      cache_write_5m = COALESCE(response_details.cache_write_5m, excluded.cache_write_5m),
      cache_requested = COALESCE(response_details.cache_requested, excluded.cache_requested)
  `);

  function record(sent: SentRecord, path: string) {
    switch (sent.kind) {
      case 'request': {
        let set = betaSets.get(sent.betas);
        if (set === undefined) {
          set = Number(betaSet.get(sent.betas)!.id);
          betaSets.set(sent.betas, set);
        }
        putRequest.run(sent.requestId, sent.sessionId, sent.agentId, sent.observedAt, sent.clientVersion, sent.querySource, sent.shapeHash,
          sent.model, sent.effort, sent.maxTokens, sent.thinking, sent.contextManagement, set, sent.cache, sent.thread, sent.keptMessages,
          sent.otherSettings, path);
        return;
      }
      case 'shape': {
        const of = (kind: SentPart['kind']) => sent.parts.filter(part => part.kind === kind);
        const size = (parts: SentPart[]) => parts.reduce((sum, part) => sum + part.size, 0);
        const parts = !knownShape.get(sent.hash);
        putShape.run(sent.hash, sent.observedAt, sent.clientVersion, sent.systemBlocks, size(of('system')), of('tool').length, size(of('tool')), path);
        if (!parts) return;
        for (const part of sent.parts) {
          putPart.run(part.hash, part.kind, part.name, part.origin, part.server, part.size);
          putShapePart.run(sent.hash, part.kind, part.position, part.hash);
        }
        return;
      }
      case 'setup':
        for (const item of sent.items) {
          putItem.run(sent.sessionId, sent.agentId ?? '', item.kind, item.name, item.hash, item.size, item.count, item.detail, sent.observedAt);
        }
        if (sent.skills && !knownListing.get(sent.skills.listing)) {
          for (const [name, digest] of sent.skills.entries) putSkill.run(sent.skills.listing, name, digest);
        }
        return;
      case 'compaction':
        putCompaction.run(sent.recordId, sent.sessionId, sent.agentId, sent.observedAt, sent.trigger, sent.preTokens, sent.postTokens, sent.durationMs);
        return;
      case 'cost':
        putCost.run(sent.sessionId, sent.costUsd, sent.apiMs, sent.toolMs, sent.wallMs, sent.linesAdded, sent.linesRemoved, sent.startedAt);
        return;
      case 'experiment':
        putExperiment.run(sent.sessionId, sent.marker);
    }
  }
  function details(messageId: string, value: ResponseDetails) {
    putDetails.run(messageId, value.requestId, value.speed, value.serviceTier, value.cacheWrite1h, value.cacheWrite5m, value.cacheRequested);
  }
  return { record, details };
}
