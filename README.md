# CodeWhisper

A Chrome extension (Manifest V3) that explains LeetCode problems like a friendly senior would.

On any LeetCode problem page, a floating **Explain** button opens a panel with three levels:

- **Hint** - one small nudge, no code
- **Approach** - the idea and the data structure
- **Full walkthrough** - step by step, with complexity

The extension reads the problem and your code from the page and sends them to a small backend (a Cloudflare Worker), which asks the Gemini API for a casual explanation in English or Hinglish. The text is shown in the panel and read aloud with the browser's Web Speech API. Later it will also explain why a submission failed (Wrong Answer / TLE / Runtime Error).

## Phases

- [x] **Phase 1 - Skeleton:** manifest, floating button, dark panel with 3 level buttons, URL change handling
- [x] **Phase 2 - Read the page:** problem title, description, language, editor code; SQL problems also get their table schema
- [ ] **Phase 3 - Backend + AI:** Cloudflare Worker calling Gemini, one prompt per level
- [ ] **Phase 4 - Voice:** speak the explanation, play/pause/stop/speed
- [ ] **Phase 5 - Polish:** sentence highlighting, settings popup, light/dark theme
- [ ] **Phase 6 - Explain my mistake:** "Why did this fail?" after a failed submission
- [ ] **Phase 7 - Publish prep:** error handling, icons, privacy policy, screenshots

## Run it locally

1. Clone this repo.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the repo folder (the one containing `manifest.json`).
5. Open any problem, e.g. <https://leetcode.com/problems/two-sum/>.

After changing the code, click the reload icon on the CodeWhisper card in `chrome://extensions`, then refresh the LeetCode tab.

## Project layout

```
manifest.json         Extension manifest (MV3)
content/content.js    Injects the button and panel, reads the problem, watches URL changes
content/injected.js   Runs inside the page to read the code from the Monaco editor
content/panel.css     Styles, all prefixed with "cw-"
```

More files (`utils/`, `popup/`, `backend/`) arrive in later phases.

## What the extension reads from the page

`getProblemContext()` in `content/content.js` returns:

| Field | Meaning |
| --- | --- |
| `slug` | Problem id from the URL, e.g. `two-sum` |
| `title` | Problem title without its number |
| `description` | Problem statement as plain text (for SQL problems: only the task, without the tables) |
| `language` | Selected language exactly as LeetCode shows it, e.g. `Java`, `C++`, `MySQL`, `PostgreSQL` |
| `code` | Current contents of the code editor |
| `problemType` | `"dsa"` or `"sql"` |
| `schema` | `null` for `dsa`. For `sql`: `{ tables, examples, text }`, where `text` is the plain-text version to send to the AI |

A problem counts as `sql` when the selected language is MySQL, MS SQL Server, Oracle or PostgreSQL, or when LeetCode's category for it is Database.

If LeetCode changes its layout and something stops being read, fix the `SELECTORS` object at the top of `content/content.js`. The console warnings (prefixed `[CodeWhisper]`) say which selector failed.

## Notes for Phase 3: SQL problems need their own prompts

When `problemType` is `"sql"`, the backend must use a separate set of prompts, and must be sent `schema.text` and the dialect (`language`) along with the description:

- **Hint:** which concept to think about (JOIN type, GROUP BY + HAVING, subquery, window function). No query.
- **Approach:** the logic step by step in plain words, which tables to combine and how. No full query.
- **Full:** the complete query for the selected dialect, explained clause by clause, plus common mistakes (NULL handling, duplicates, LEFT vs INNER JOIN).
