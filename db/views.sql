-- The views that queries go through. They are the contract; the tables behind them can change freely.
-- They are made as temporary views on each connection that asks (helper/query.mts), so a change to one needs
-- no migration, and `requests` and `tool_calls` can carry their plain names beside the mod's tables of the
-- same names.
--
-- Times: `at` is UTC (2026-12-18T14:03:07Z), `day` is the date in this computer's time zone.
-- Sizes are characters, tokens are tokens. Nothing here holds prompt or response text.

-- One row per response from the model, with what was sent to get it. `seconds` and the settings (from
-- `request_id` on) rest on records Claude Code writes since October 2026 and are NULL before that.
-- `context_tokens` is everything the request carried in: uncached input, cache read and cache write.
-- `seconds` runs from the record of the request to the record of its finished response.
-- `experiment` is an identifier Claude Code gives a session: 'none' where it recorded that there was none, NULL
-- where it recorded nothing. No record says what an identifier stands for.
CREATE TEMP VIEW requests AS
SELECT log.message_id AS id,
       log.owner_session_id AS conversation,
       log.agent_id AS agent,
       log.scope,
       strftime('%Y-%m-%dT%H:%M:%SZ', log.observed_at / 1000, 'unixepoch') AS at,
       date(log.observed_at / 1000, 'unixepoch', 'localtime') AS day,
       log.project_path AS project,
       log.client_version,
       log.reported_model AS model,
       COALESCE(sent.effort, json_extract(log.effort, '$')) AS effort,
       json_extract(log.usage, '$.input') AS input_tokens,
       json_extract(log.usage, '$.cacheRead') AS cache_read_tokens,
       json_extract(log.usage, '$.cacheWrite') AS cache_write_tokens,
       json_extract(log.usage, '$.input') + json_extract(log.usage, '$.cacheRead') + json_extract(log.usage, '$.cacheWrite') AS context_tokens,
       json_extract(log.usage, '$.output') AS output_tokens,
       json_extract(log.usage, '$.reasoning') AS reasoning_tokens,
       detail.cache_write_1h AS cache_write_1h_tokens,
       detail.cache_write_5m AS cache_write_5m_tokens,
       log.stop_reason,
       (SELECT count(*) FROM main.transcript_tool_proposals AS call WHERE call.response_id = log.id) AS tool_calls,
       detail.speed,
       detail.service_tier,
       round((log.observed_at - sent.observed_at) / 1000.0, 2) AS seconds,
       sent.request_id,
       sent.query_source,
       sent.shape_hash AS shape,
       sent.max_tokens,
       sent.thinking,
       sent.context_management,
       betas.flags AS betas,
       sent.cache,
       sent.thread,
       sent.kept_messages,
       sent.other_settings,
       CASE experiment.marker WHEN '' THEN 'none' ELSE experiment.marker END AS experiment
FROM main.transcript_responses AS log
LEFT JOIN main.response_details AS detail ON detail.message_id = log.message_id
LEFT JOIN main.sent_requests AS sent ON sent.request_id = detail.request_id
LEFT JOIN main.sent_beta_sets AS betas ON betas.id = sent.beta_set
LEFT JOIN main.session_experiments AS experiment ON experiment.session_id = log.owner_session_id
WHERE log.stop_reason IS NOT NULL;

-- One row per tool call the model asked for. `outcome` is NULL while no result is recorded.
CREATE TEMP VIEW tool_calls AS
SELECT call.tool_use_id AS id,
       log.message_id AS request,
       log.owner_session_id AS conversation,
       log.agent_id AS agent,
       strftime('%Y-%m-%dT%H:%M:%SZ', log.observed_at / 1000, 'unixepoch') AS at,
       date(log.observed_at / 1000, 'unixepoch', 'localtime') AS day,
       COALESCE(call.name, 'Tool') AS name,
       CASE WHEN call.name LIKE 'mcp\_\_plugin\_%' ESCAPE '\' THEN 'plugin'
            WHEN call.name LIKE 'mcp\_\_%' ESCAPE '\' THEN 'mcp' ELSE 'built in' END AS origin,
       call.size AS input_size,
       result.size AS result_size,
       result.outcome
FROM main.transcript_tool_proposals AS call
JOIN main.transcript_responses AS log ON log.id = call.response_id
LEFT JOIN main.transcript_tool_results AS result ON result.tool_use_id = call.tool_use_id
     AND result.session_id = log.owner_session_id AND result.agent_key = COALESCE(log.agent_id, '');

-- One row per conversation. `cost_usd` is Claude Code's own latest figure for the session.
CREATE TEMP VIEW conversations AS
SELECT request.conversation AS id,
       min(request.at) AS first_at,
       max(request.at) AS last_at,
       min(request.day) AS day,
       max(request.project) AS project,
       count(*) AS requests,
       sum(request.scope = 'main') AS main_requests,
       sum(request.scope = 'subagent') AS subagent_requests,
       sum(request.input_tokens) AS input_tokens,
       sum(request.cache_read_tokens) AS cache_read_tokens,
       sum(request.cache_write_tokens) AS cache_write_tokens,
       sum(request.output_tokens) AS output_tokens,
       sum(request.tool_calls) AS tool_calls,
       group_concat(DISTINCT request.client_version ORDER BY request.client_version) AS client_versions,
       group_concat(DISTINCT request.model ORDER BY request.model) AS models,
       (SELECT count(*) FROM main.compactions AS compaction WHERE compaction.session_id = request.conversation) AS compactions,
       cost.cost_usd,
       max(request.experiment) AS experiment
FROM requests AS request
LEFT JOIN main.session_costs AS cost ON cost.session_id = request.conversation
GROUP BY request.conversation;

-- One row per compaction: Claude Code replacing the history of a conversation with a summary, because the
-- context was full ('auto') or because the user asked ('manual'). `context_before` and `context_after` are
-- Claude Code's own counts of tokens; `context_before` of an automatic compaction is where the limit lay.
-- `agent` is NULL for the main agent.
CREATE TEMP VIEW compactions AS
SELECT compaction.session_id AS conversation,
       NULLIF(compaction.agent_id, '') AS agent,
       strftime('%Y-%m-%dT%H:%M:%SZ', compaction.observed_at / 1000, 'unixepoch') AS at,
       date(compaction.observed_at / 1000, 'unixepoch', 'localtime') AS day,
       compaction.trigger,
       compaction.pre_tokens AS context_before,
       compaction.post_tokens AS context_after,
       round(compaction.duration_ms / 1000.0, 1) AS seconds
FROM main.compactions AS compaction
WHERE compaction.observed_at IS NOT NULL;

-- One row per day.
CREATE TEMP VIEW days AS
SELECT request.day,
       count(*) AS requests,
       count(DISTINCT request.conversation) AS conversations,
       sum(request.scope = 'main') AS main_requests,
       sum(request.scope = 'subagent') AS subagent_requests,
       sum(request.input_tokens) AS input_tokens,
       sum(request.cache_read_tokens) AS cache_read_tokens,
       sum(request.cache_write_tokens) AS cache_write_tokens,
       sum(request.output_tokens) AS output_tokens,
       sum(request.tool_calls) AS tool_calls,
       count(DISTINCT request.shape) AS shapes,
       group_concat(DISTINCT request.client_version ORDER BY request.client_version) AS client_versions
FROM requests AS request
GROUP BY request.day;

-- One row per request shape: a combination of system prompt and tool definitions, under Claude Code's own hash.
CREATE TEMP VIEW shapes AS
SELECT shape.hash,
       strftime('%Y-%m-%dT%H:%M:%SZ', shape.observed_at / 1000, 'unixepoch') AS at,
       date(shape.observed_at / 1000, 'unixepoch', 'localtime') AS day,
       shape.client_version,
       shape.system_blocks,
       shape.system_size,
       shape.tool_count,
       shape.tools_size,
       shape.system_size + shape.tools_size AS size,
       COALESCE(use.requests, 0) AS requests,
       strftime('%Y-%m-%dT%H:%M:%SZ', use.last_used / 1000, 'unixepoch') AS last_used,
       use.query_sources
FROM main.sent_shapes AS shape
LEFT JOIN (
    SELECT shape_hash, count(*) AS requests, max(observed_at) AS last_used, group_concat(DISTINCT query_source ORDER BY query_source) AS query_sources
    FROM main.sent_requests GROUP BY shape_hash
) AS use ON use.shape_hash = shape.hash;

-- The parts of a shape: the sections of its system prompt (`kind` 'system', named by block and heading) and
-- its tool definitions (`kind` 'tool', with where the tool comes from). `part` is a hash of the content.
CREATE TEMP VIEW shape_parts AS
SELECT link.shape_hash AS shape,
       link.kind,
       link.position,
       part.name,
       part.origin,
       part.server,
       part.size,
       part.hash AS part
FROM main.sent_shape_parts AS link
JOIN main.sent_parts AS part ON part.hash = link.part_hash;

-- What a conversation was set up with. `kind` is 'instruction file', 'skills', 'mcp server', 'deferred tools',
-- 'agent types' and the mcp server states 'removed', 'failed' and 'needs sign-in'.
CREATE TEMP VIEW setups AS
SELECT item.session_id AS conversation,
       NULLIF(item.agent_id, '') AS agent,
       strftime('%Y-%m-%dT%H:%M:%SZ', item.observed_at / 1000, 'unixepoch') AS at,
       date(item.observed_at / 1000, 'unixepoch', 'localtime') AS day,
       item.kind,
       item.name,
       item.size,
       item.item_count AS items,
       item.detail,
       item.hash
FROM main.setup_items AS item;

-- What changed, by when it was first recorded. Each row is the first time something was sent or seen:
--   client version, model      'first seen'
--   request setting            'first sent': a value of max_tokens, thinking, effort, cache marks and so on, per model
--   beta flag                  'first sent', and 'no longer sent'
--   system prompt              per kind of request (`query_source`: the main conversation is 'sdk' or
--                              'repl_main_thread', each kind of subagent has a system prompt of its own):
--                              'added' (a section this kind of request had not sent), 'changed' (new content under
--                              the same name; `before` is the content it first sent before that), 'no longer sent'
--   tool                       'added', 'changed' (across all kinds of request), and for built-in tools 'no longer sent'
--   instruction file, mcp server, skill   'added', 'changed'
-- 'no longer sent' is said only of what was sent as a rule (with at least half of the requests while it lasted,
-- in at least 10 conversations) and has since been absent from at least 100 requests in at least 10
-- conversations; `requests_since` and `conversations_since` say how many. A tool that one conversation loads
-- on demand comes and goes without it.
-- `shape` and `shape_before` are shapes to hand to shape-diff.
-- `variant`, on a 'changed' section or tool, is 1 when the new content did not replace the one before it, on
-- either of two grounds:
--   `also_sent` above 0: the same client version went on sending that many earlier contents of it after this
--   one appeared (`also_sent_smallest` and `also_sent_largest` are their sizes);
--   `before_client_version` is newer than `client_version`: two clients run side by side, each with its own
--   line of contents (the Desktop app brings its own Claude Code).
-- For a variant, `before` is only the content that happened to be first sent before it, so the two sizes are
-- not a growth. A part comes in variants because it follows the conversation or the setup (the last section
-- of a system prompt also carries what the app adds, a tool that lists agents follows the plugins), or
-- because Claude Code switched it without an update.
-- Everything in the ledger's first days is 'first seen' only because the records begin there.
--
-- In the queries below, a column beside one min() is taken from the row that holds the minimum; beside both a
-- min() and a max() it could come from either. So first sendings and spans are worked out apart.
CREATE TEMP VIEW changes AS
WITH
versions AS MATERIALIZED (
    SELECT client_version AS version, min(observed_at) AS first_at FROM (
        SELECT client_version, observed_at FROM main.transcript_responses
        UNION ALL SELECT client_version, observed_at FROM main.sent_requests
    ) WHERE client_version IS NOT NULL AND observed_at IS NOT NULL GROUP BY client_version
),
models AS MATERIALIZED (
    SELECT reported_model AS model, min(observed_at) AS first_at, client_version FROM main.transcript_responses
    WHERE observed_at IS NOT NULL AND reported_model NOT LIKE '<%' GROUP BY reported_model
),
settings AS MATERIALIZED (
    SELECT 'max_tokens' AS setting, model, CAST(max_tokens AS TEXT) AS value, min(observed_at) AS first_at, client_version
    FROM main.sent_requests WHERE max_tokens IS NOT NULL AND observed_at IS NOT NULL GROUP BY model, max_tokens
    UNION ALL
    SELECT 'thinking', model, thinking, min(observed_at), client_version
    FROM main.sent_requests WHERE thinking IS NOT NULL AND observed_at IS NOT NULL GROUP BY model, thinking
    UNION ALL
    SELECT 'context management', model, context_management, min(observed_at), client_version
    FROM main.sent_requests WHERE context_management IS NOT NULL AND observed_at IS NOT NULL GROUP BY model, context_management
    UNION ALL
    SELECT 'effort', model, effort, min(observed_at), client_version
    FROM main.sent_requests WHERE effort IS NOT NULL AND observed_at IS NOT NULL GROUP BY model, effort
    UNION ALL
    SELECT 'cache marks', model, cache, min(observed_at), client_version
    FROM main.sent_requests WHERE cache IS NOT NULL AND observed_at IS NOT NULL GROUP BY model, cache
    UNION ALL
    SELECT 'other settings', model, other_settings, min(observed_at), client_version
    FROM main.sent_requests WHERE other_settings IS NOT NULL AND observed_at IS NOT NULL GROUP BY model, other_settings
),
flag_set_first AS MATERIALIZED (
    SELECT beta_set, min(observed_at) AS first_at, client_version
    FROM main.sent_requests WHERE beta_set IS NOT NULL AND observed_at IS NOT NULL GROUP BY beta_set
),
flag_set_span AS MATERIALIZED (
    SELECT beta_set, min(observed_at) AS first_at, max(observed_at) AS last_at, count(*) AS requests
    FROM main.sent_requests WHERE beta_set IS NOT NULL AND observed_at IS NOT NULL GROUP BY beta_set
),
flag_first AS MATERIALIZED (
    SELECT flag.value AS flag, min(use.first_at) AS first_at, use.client_version
    FROM flag_set_first AS use JOIN main.sent_beta_sets AS sets ON sets.id = use.beta_set, json_each(sets.flags) AS flag
    GROUP BY flag.value
),
flag_span AS MATERIALIZED (
    SELECT flag.value AS flag, min(use.first_at) AS first_at, max(use.last_at) AS last_at, sum(use.requests) AS uses
    FROM flag_set_span AS use JOIN main.sent_beta_sets AS sets ON sets.id = use.beta_set, json_each(sets.flags) AS flag
    GROUP BY flag.value
),
-- 'No longer sent' is settled in steps, the cheap test first, so that the dear ones run for a few candidates
-- only. Each step is kept (MATERIALIZED) so that its count is worked out once.
source_sessions AS MATERIALIZED (
    SELECT query_source, session_id, max(observed_at) AS last_at
    FROM main.sent_requests WHERE observed_at IS NOT NULL GROUP BY query_source, session_id
),
flag_absent AS MATERIALIZED (
    SELECT *, (SELECT count(DISTINCT later.session_id) FROM source_sessions AS later WHERE later.last_at > span.last_at) AS conversations_since
    FROM flag_span AS span
),
flag_counted AS MATERIALIZED (
    SELECT *, (SELECT count(*) FROM main.sent_requests AS later WHERE later.observed_at > absent.last_at) AS requests_since,
           (SELECT count(*) FROM main.sent_requests AS during WHERE during.observed_at BETWEEN absent.first_at AND absent.last_at) AS lifetime
    FROM flag_absent AS absent WHERE conversations_since >= 10
),
flag_set_sessions AS MATERIALIZED (
    SELECT DISTINCT beta_set, session_id FROM main.sent_requests WHERE beta_set IS NOT NULL
),
flag_conversations AS MATERIALIZED (
    SELECT flag.value AS flag, count(DISTINCT use.session_id) AS conversations
    FROM flag_set_sessions AS use JOIN main.sent_beta_sets AS sets ON sets.id = use.beta_set, json_each(sets.flags) AS flag
    GROUP BY flag.value
),
flag_gone AS MATERIALIZED (
    SELECT counted.*, carried.conversations
    FROM flag_counted AS counted JOIN flag_conversations AS carried ON carried.flag = counted.flag
    WHERE counted.requests_since >= 100 AND counted.uses * 2 >= counted.lifetime
),
-- Each shape, per kind of request that used it: the first use with its client version, and the span.
shape_first AS MATERIALIZED (
    SELECT shape_hash, query_source, min(observed_at) AS first_used, client_version
    FROM main.sent_requests WHERE shape_hash IS NOT NULL AND observed_at IS NOT NULL GROUP BY shape_hash, query_source
),
shape_span AS MATERIALIZED (
    SELECT shape_hash, query_source, min(observed_at) AS first_used, max(observed_at) AS last_used, count(*) AS requests
    FROM main.sent_requests WHERE shape_hash IS NOT NULL AND observed_at IS NOT NULL GROUP BY shape_hash, query_source
),
-- The first time each kind of request sent each content of a system prompt section.
section_first AS MATERIALIZED (
    SELECT part.name, part.hash, part.size, COALESCE(use.query_source, '') AS scope,
           min(use.first_used) AS first_at, use.shape_hash AS shape, use.client_version
    FROM main.sent_shape_parts AS link
    JOIN main.sent_parts AS part ON part.hash = link.part_hash
    JOIN shape_first AS use ON use.shape_hash = link.shape_hash
    WHERE part.kind = 'system'
    GROUP BY part.hash, use.query_source
),
-- The first time each definition of a tool was sent at all.
tool_first AS MATERIALIZED (
    SELECT part.name, part.origin, part.server, part.hash, part.size,
           min(shape.observed_at) AS first_at, shape.hash AS shape, shape.client_version
    FROM main.sent_shape_parts AS link
    JOIN main.sent_parts AS part ON part.hash = link.part_hash
    JOIN main.sent_shapes AS shape ON shape.hash = link.shape_hash
    WHERE part.kind = 'tool' AND shape.observed_at IS NOT NULL
    GROUP BY part.hash
),
-- Each content of a section or a tool, per client version: when that version last sent it.
shape_version AS MATERIALIZED (
    SELECT shape_hash, query_source, client_version, max(observed_at) AS last_used
    FROM main.sent_requests WHERE shape_hash IS NOT NULL AND observed_at IS NOT NULL AND client_version IS NOT NULL
    GROUP BY shape_hash, query_source, client_version
),
part_version AS MATERIALIZED (
    SELECT part.hash, CASE part.kind WHEN 'system' THEN COALESCE(use.query_source, '') ELSE '' END AS scope,
           use.client_version, max(use.last_used) AS last_used
    FROM main.sent_shape_parts AS link
    JOIN main.sent_parts AS part ON part.hash = link.part_hash
    JOIN shape_version AS use ON use.shape_hash = link.shape_hash
    GROUP BY part.hash, 2, use.client_version
),
-- A new content is one of several when the client version that first sent it went on sending an earlier
-- content of the same name: it did not replace the content before it. Such a part varies with the
-- conversation or the setup (the last section of a system prompt carries what the app adds), or Claude
-- Code switched it without an update.
part_new AS MATERIALIZED (
    SELECT 'system prompt' AS kind, name, hash, size, scope, first_at, client_version FROM section_first
    UNION ALL
    SELECT 'tool', name, hash, size, '', first_at, client_version FROM tool_first
),
variants AS MATERIALIZED (
    SELECT new.kind AS of_kind, new.hash AS of_hash, new.scope AS of_scope,
           count(*) AS also_sent, min(other.size) AS smallest, max(other.size) AS largest
    FROM part_new AS new
    JOIN part_new AS other ON other.kind = new.kind AND other.name = new.name AND other.scope = new.scope
         AND other.hash <> new.hash AND other.first_at < new.first_at
    JOIN part_version AS still ON still.hash = other.hash AND still.scope = other.scope
         AND still.client_version = new.client_version AND still.last_used > new.first_at
    GROUP BY new.kind, new.hash, new.scope
),
-- The client version that first sent the content before each one. When that version is the newer of the
-- two, two clients run side by side (the Desktop app brings its own), and each has its own line of contents.
part_line AS MATERIALIZED (
    SELECT kind AS of_kind, hash AS of_hash, scope AS of_scope,
           lag(client_version) OVER (PARTITION BY kind, name, scope ORDER BY first_at, hash) AS version_before
    FROM part_new
),
-- For each section and built-in tool, the kinds of request that carried it. A section is followed per kind of
-- request (`scope`), a tool across all of them.
part_sources AS MATERIALIZED (
    SELECT part.kind, part.name, CASE part.kind WHEN 'system' THEN COALESCE(use.query_source, '') ELSE '' END AS scope, use.query_source,
           min(use.first_used) AS first_used, max(use.last_used) AS last_used, sum(use.requests) AS uses
    FROM main.sent_shape_parts AS link
    JOIN main.sent_parts AS part ON part.hash = link.part_hash
    JOIN shape_span AS use ON use.shape_hash = link.shape_hash
    WHERE part.kind = 'system' OR part.origin = 'built in'
    GROUP BY part.kind, part.name, use.query_source
),
part_span AS MATERIALIZED (
    SELECT kind, name, scope, min(first_used) AS first_at, max(last_used) AS last_at, sum(uses) AS uses
    FROM part_sources GROUP BY kind, name, scope
),
part_absent AS MATERIALIZED (
    SELECT *, (SELECT count(DISTINCT later.session_id) FROM source_sessions AS later
               WHERE later.last_at > span.last_at AND later.query_source IN (
                   SELECT source.query_source FROM part_sources AS source
                   WHERE source.kind = span.kind AND source.name = span.name AND source.scope = span.scope)) AS conversations_since
    FROM part_span AS span
),
part_counted AS MATERIALIZED (
    SELECT *, (SELECT count(*) FROM main.sent_requests AS later
               WHERE later.observed_at > absent.last_at AND later.query_source IN (
                   SELECT source.query_source FROM part_sources AS source
                   WHERE source.kind = absent.kind AND source.name = absent.name AND source.scope = absent.scope)) AS requests_since,
           (SELECT count(*) FROM main.sent_requests AS during
            WHERE during.observed_at BETWEEN absent.first_at AND absent.last_at AND during.query_source IN (
                SELECT source.query_source FROM part_sources AS source
                WHERE source.kind = absent.kind AND source.name = absent.name AND source.scope = absent.scope)) AS lifetime
    FROM part_absent AS absent WHERE conversations_since >= 10
),
part_gone AS MATERIALIZED (
    SELECT *, (SELECT count(DISTINCT carried.session_id) FROM main.sent_requests AS carried
               WHERE (counted.kind = 'tool' OR COALESCE(carried.query_source, '') = counted.scope) AND carried.shape_hash IN (
                   SELECT link.shape_hash FROM main.sent_shape_parts AS link JOIN main.sent_parts AS part ON part.hash = link.part_hash
                   WHERE part.kind = counted.kind AND part.name = counted.name)) AS conversations,
           CASE counted.kind
               WHEN 'tool' THEN (SELECT latest.size FROM tool_first AS latest WHERE latest.name = counted.name ORDER BY latest.first_at DESC LIMIT 1)
               ELSE (SELECT latest.size FROM section_first AS latest
                     WHERE latest.name = counted.name AND latest.scope = counted.scope ORDER BY latest.first_at DESC LIMIT 1) END AS size
    FROM part_counted AS counted WHERE requests_since >= 100 AND uses * 2 >= lifetime
),
files AS MATERIALIZED (
    SELECT name, hash, size, min(observed_at) AS first_at FROM main.setup_items
    WHERE kind = 'instruction file' AND observed_at IS NOT NULL GROUP BY name, hash
),
servers AS MATERIALIZED (
    SELECT name, hash, size, min(observed_at) AS first_at FROM main.setup_items
    WHERE kind = 'mcp server' AND observed_at IS NOT NULL GROUP BY name, hash
),
listings AS MATERIALIZED (
    SELECT hash, min(observed_at) AS first_at FROM main.setup_items
    WHERE kind = 'skills' AND observed_at IS NOT NULL GROUP BY hash
),
skills AS MATERIALIZED (
    SELECT skill.name, skill.digest, min(listing.first_at) AS first_at
    FROM main.listed_skills AS skill JOIN listings AS listing ON listing.hash = skill.listing_hash
    GROUP BY skill.name, skill.digest
),
events AS (
    SELECT first_at AS at, 'client version' AS kind, version AS subject, 'first seen' AS change,
           lag(version) OVER (ORDER BY first_at) AS before, version AS after, NULL AS size_before, NULL AS size_after,
           version AS client_version, NULL AS query_source, NULL AS origin, NULL AS server, NULL AS shape, NULL AS shape_before,
           NULL AS requests_since, NULL AS conversations_since
    FROM versions
    UNION ALL
    SELECT first_at, 'model', model, 'first seen', NULL, model, NULL, NULL, client_version, NULL, NULL, NULL, NULL, NULL, NULL, NULL FROM models
    UNION ALL
    SELECT first_at, 'request setting', setting || ' · ' || COALESCE(model, 'no model'), 'first sent', NULL, value, NULL, NULL,
           client_version, NULL, NULL, NULL, NULL, NULL, NULL, NULL
    FROM settings
    UNION ALL
    SELECT first_at, 'beta flag', flag, 'first sent', NULL, flag, NULL, NULL, client_version, NULL, NULL, NULL, NULL, NULL, NULL, NULL
    FROM flag_first
    UNION ALL
    SELECT last_at, 'beta flag', flag, 'no longer sent', flag, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
           requests_since, conversations_since
    FROM flag_gone WHERE conversations_since >= 10 AND conversations >= 10 AND uses * 2 >= lifetime
    UNION ALL
    SELECT first_at, 'system prompt', name, CASE WHEN lag(hash) OVER same IS NULL THEN 'added' ELSE 'changed' END,
           lag(hash) OVER same, hash, lag(size) OVER same, size, client_version, NULLIF(scope, ''), NULL, NULL, shape, lag(shape) OVER same, NULL, NULL
    FROM section_first WINDOW same AS (PARTITION BY name, scope ORDER BY first_at, hash)
    UNION ALL
    SELECT first_at, 'tool', name, CASE WHEN lag(hash) OVER same IS NULL THEN 'added' ELSE 'changed' END,
           lag(hash) OVER same, hash, lag(size) OVER same, size, client_version, NULL, origin, server, shape, lag(shape) OVER same, NULL, NULL
    FROM tool_first WINDOW same AS (PARTITION BY name ORDER BY first_at, hash)
    UNION ALL
    SELECT last_at, CASE kind WHEN 'system' THEN 'system prompt' ELSE 'tool' END, name, 'no longer sent', NULL, NULL, size, NULL,
           NULL, NULLIF(scope, ''), CASE kind WHEN 'tool' THEN 'built in' END, NULL, NULL, NULL, requests_since, conversations_since
    FROM part_gone WHERE conversations_since >= 10 AND conversations >= 10 AND uses * 2 >= lifetime
    UNION ALL
    SELECT first_at, 'instruction file', name, CASE WHEN lag(hash) OVER same IS NULL THEN 'added' ELSE 'changed' END,
           lag(hash) OVER same, hash, lag(size) OVER same, size, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
    FROM files WINDOW same AS (PARTITION BY name ORDER BY first_at, hash)
    UNION ALL
    SELECT first_at, 'mcp server', name, CASE WHEN lag(hash) OVER same IS NULL THEN 'added' ELSE 'changed' END,
           lag(hash) OVER same, hash, lag(size) OVER same, size, NULL, NULL, NULL, name, NULL, NULL, NULL, NULL
    FROM servers WINDOW same AS (PARTITION BY name ORDER BY first_at, hash)
    UNION ALL
    SELECT first_at, 'skill', name, change, before, digest, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
    FROM (SELECT first_at, name, digest, lag(digest) OVER same AS before,
                 CASE WHEN row_number() OVER same = 1 THEN 'added'
                      WHEN digest <> '' AND lag(digest) OVER same <> '' THEN 'changed' END AS change
          FROM skills WINDOW same AS (PARTITION BY name ORDER BY first_at, digest))
    WHERE change IS NOT NULL
)
SELECT strftime('%Y-%m-%dT%H:%M:%SZ', at / 1000, 'unixepoch') AS at,
       date(at / 1000, 'unixepoch', 'localtime') AS day,
       kind, subject, change, before, after, size_before, size_after, client_version, query_source, origin, server,
       shape, shape_before, requests_since, conversations_since,
       CASE WHEN events.kind IN ('system prompt', 'tool') AND change = 'changed'
            THEN COALESCE(variants.also_sent, 0) > 0 OR COALESCE(earlier.first_at > own.first_at, 0) END AS variant,
       CASE WHEN events.kind IN ('system prompt', 'tool') AND change = 'changed' THEN COALESCE(variants.also_sent, 0) END AS also_sent,
       variants.smallest AS also_sent_smallest, variants.largest AS also_sent_largest,
       line.version_before AS before_client_version
FROM events
LEFT JOIN variants ON events.change = 'changed' AND variants.of_kind = events.kind AND variants.of_hash = events.after
     AND variants.of_scope = COALESCE(events.query_source, '')
LEFT JOIN part_line AS line ON events.change = 'changed' AND line.of_kind = events.kind AND line.of_hash = events.after
     AND line.of_scope = COALESCE(events.query_source, '')
LEFT JOIN versions AS own ON own.version = events.client_version
LEFT JOIN versions AS earlier ON earlier.version = line.version_before;
