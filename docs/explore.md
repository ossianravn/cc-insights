# Explore measurement rules

A model request is one recorded finalized response step. A single instruction may produce many requests. Interrupted, unfinished and unobserved work can leave gaps. Zero is measured. Missing values are excluded from measurement denominators. The inventory can include undated requests that cannot enter a calendar interval.

Explore keeps an exact model ID, recorded thinking focus, project paths, origin, source, evidence choices and excluded dates. Each window owns its current selection. A recorded level can come from an effective receipt or an observed setting. Conflicting, inferred and unknown evidence stay identifiable. A setting alone cannot establish how much reasoning occurred.

Dates include the displayed last calendar day. The stored end instant is exclusive. Local midnight follows the named time zone, including daylight saving. Changing zones resolves excluded dates again. Daily and Monday-based weekly averages pool measured requests. Percentiles interpolate at (n - 1) times the requested fraction. Relative change is undefined from zero. Differences in rates use percentage points.

Processed tokens add uncached input, cache creation, cache reads and output. Repeated context counts each time. Reported reasoning is part of compatible output. Other output subtracts reasoning on each valid pair. The component table requires every component. Independent totals can cover more requests.

Tool frequency divides distinct requested invocations by requests with complete proposal evidence and multiplies by 100. Named tools use the same denominator. The importer revisits available old files once to recover completeness. Missing or malformed lists stay uncertain. A linked native execution failure refines a reported error. Denials, conflicting results and unresolved calls stay outside the failure denominator. Older native call errors may lack execution-stage evidence.

No source counts tokens for a single tool call, so both token measures divide a request's known total between its calls. Tokens returned starts from the growth of the context: the same agent's next request, less this request's context and output. It includes reminders that Claude Code sends with a result. Tokens written starts from the request's output without reported reasoning. Each total is divided by the characters every call held, with a small allowance for the wrapping around it, and text beside the calls takes its own part of what was written. An image and a loaded tool definition count as a fixed number of characters. The text of a skill belongs to the call that loaded it. Tokens returned stays unknown when the context shrank, the model changed, a step is missing, no request followed, or the context grew far beyond what the results hold, as when instructions are sent again. Both stay unknown when the transcript was removed before lengths were recorded. The importer reads available old files once more to record them. The table by Claude Code version shows when a measure moved. The work differs between versions too, so it cannot show why.

Request timing needs two linked boundaries. Turn measures use completion time and include matching steps from before the interval. Tool-free native steps without a safe transcript link can support a turn independently. They never add another historical request. Incomplete linkage can limit historical timing. Tool duration covers the observed execution stage when available.

A project is a recorded path. The fixed mix weights each shared path by its share of recent measured requests and uses those weights on both sides. Filtering the displayed list leaves the calculation intact until you explicitly use those paths. Task difficulty within paths can still differ.

Unusual daily average v1 compares a daily mean against up to 28 preceding calendar days under the same filters. It requires seven measured closed days. The absolute difference from their median must exceed both 25% of its magnitude and 3 times 1.4826 times the median absolute deviation. Current days and changing imports are provisional.

Version observations show first appearances within selected records. Assignment markers come from the local Claude cache. A matching model, organisation and entry point with a sufficiently recent cache timestamp can support an inference. Different slots, stale cache entries and missing markers cannot establish an active assignment.

## Collection and future evidence

The collector runs while a supported host is open. Background discovery checks metadata roughly a minute after a completed pass. Large migrations can take several passes. Use Settings for source issues and backup. SQLite retains imported history after logs disappear. A replaceable compressed cache and bounded page cache accelerate repeat reads. Saved investigations keep independent evidence. JSON exports can be large and contain private local identifiers.

Unique files and bytes inspected would require explicit file access measurements and deduplication. Prices and subscription consumption need billing or allowance data. Answer quality needs independent task outcomes or evaluations. Auxiliary work needs request-level attribution. Aggregate fork receipts alone cannot establish individual requests.
