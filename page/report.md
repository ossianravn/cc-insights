# Write a report

A report is the saved answer to one question: a page with your words and, beside each claim, the figures from the query you name. You write the words; `cc-insights report` runs the queries and draws the page.

1. Write the findings to a JSON file in the form below, in the session's scratchpad or another temporary folder. Done when every claim in the answer has a finding under it.
2. Run `cc-insights report <file.json> --open --text`. Done when it prints where the report is and names no number that lacks a figure.
3. Give the user the path, and the answer in your own message too.

```json
{
  "question": "Are responses slower since the last update?",
  "answer": "One to four sentences that answer it: what changed, when, and whose change it was.",
  "findings": [
    {
      "claim": "Responses take longer because they are longer, not because they are written more slowly",
      "basis": "inferred",
      "text": "Optional: what a reader must know to read the figures right.",
      "compare": {
        "earlier": "2026-03-02..2026-03-08", "recent": "2026-03-10..2026-03-16",
        "scope": "main",
        "measures": ["response seconds", "output tokens", "output tokens per second"],
        "chart": "response seconds"
      }
    },
    {
      "claim": "A new client version came on 9 March, with a new request setting",
      "basis": "recorded",
      "changes": { "since": "2026-03-09", "until": "2026-03-09", "kinds": ["client version", "request setting"] }
    },
    {
      "claim": "Every model in use writes longer answers",
      "basis": "recorded",
      "sql": "SELECT model AS \"Model\", round(avg(CASE WHEN day < '2026-03-09' THEN output_tokens END)) AS \"Before\", round(avg(CASE WHEN day > '2026-03-09' THEN output_tokens END)) AS \"After\" FROM requests WHERE day BETWEEN '2026-03-02' AND '2026-03-16' GROUP BY model"
    }
  ],
  "notShown": ["Whether the answers got better or worse."]
}
```

- **`claim`** is the heading: a full sentence that says what was found, in the user's language. The strongest finding comes first; three or four are plenty, eight the most. A claim reaches as far as its query: one that says "since 10 March" needs a query that runs to today.
- **`basis`** is `recorded` or `inferred`, as the investigate skill tells them apart.
- Each finding rests on one query:
  - **`compare`** takes `earlier` and `recent`, or `around` and `days`; the filters `model`, `effort`, `project`, `scope` and `experiment`; and `measures`, named as `cc-insights compare` prints them. `chart` draws one measure day by day with the updates marked: use it for the finding that carries the answer.
  - **`changes`** takes `since`, and `until`, `kinds` and `only` (a list of words, one of which the name must hold) to keep it to the rows the claim is about.
  - **`sql`** is one SELECT over the views, with at most 20 rows and 6 columns. Name the columns as a reader would: `AS "Largest context"`.
- **`notShown`** lists what the logs cannot say about this question.
- Every number in your words must come from a figure on the page. The command names those that do not: correct the number, or add the finding it comes from. Round as you would in speech.

The report and a `.json` beside it stay in the data folder. That `.json` holds the figures as they were: edit its words and run `report` on it to redraw the same report; run your own findings file again to count anew.

## A version to share

For a bug report or a colleague, add `--share`. It also writes a page and Markdown that leave out the names of projects, folders, plugins and MCP servers, and it writes neither while your own words, or a table, still hold such a name, a path, an address or an identifier. It lists what it found:

- Reword it: "one project", "a plugin".
- `"private": true` on a finding keeps it in your report and out of the shared one.
- A listed word that is no name here, such as a folder called by an everyday word, goes through with `--allow <word>`. For a real name, ask the user first.

Then show the user the shared files and let them read them. Sending or posting them is the user's decision.
