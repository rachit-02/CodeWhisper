# CodeWhisper

A Chrome extension (Manifest V3) that explains LeetCode problems like a friendly senior would.

On any LeetCode problem page, a floating **Explain** button opens a panel with three levels:

- **Hint** - one small nudge, no code
- **Approach** - the idea and the data structure
- **Full walkthrough** - step by step, with complexity

The extension reads the problem and your code from the page and sends them to a small backend (a Cloudflare Worker), which asks the Gemini API for a casual explanation in English or Hinglish. The text is shown in the panel and read aloud with the browser's Web Speech API. When a Run or Submit fails (Wrong Answer, TLE, Runtime Error, Compile Error...), it explains why and can show the fixed code.

## Phases

- [x] **Phase 1 - Skeleton:** manifest, floating button, dark panel with 3 level buttons, URL change handling
- [x] **Phase 2 - Read the page:** problem title, description, language, editor code; SQL problems also get their table schema
- [x] **Phase 3 - Backend + AI:** Cloudflare Worker calling Gemini, one prompt per level
- [x] **Phase 4 - Voice + caching:** answers cached locally; spoken sentence by sentence with play/pause/stop/replay, speed, auto-play and highlighting
- [x] **Phase 5 - Polish:** settings popup, light/dark/LeetCode theme, draggable and resizable panel, keyboard shortcuts, icons, accessibility
- [x] **Phase 6 - Explain my mistake:** detects Run/Submit results, "Why did this fail?" explanations and fixed code, Accepted toast
- [ ] **Phase 7 - Publish prep:** error handling, privacy policy, screenshots (icons were added in Phase 5)

## Run it locally

1. Clone this repo.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the repo folder (the one containing `manifest.json`).
5. Open any problem, e.g. <https://leetcode.com/problems/two-sum/>.

After changing the code, click the reload icon on the CodeWhisper card in `chrome://extensions`, then refresh the LeetCode tab.

## Project layout

```
manifest.json          Extension manifest (MV3)
background.js          Service worker: forwards explanation requests to the backend, keyboard shortcuts
content/content.js     Injects the button and panel, reads the problem, watches URL changes
content/injected.js    Runs inside the page: reads the editor code, watches Run/Submit results
content/render.js      Shows the AI answer as formatted text and code boxes (never as raw HTML)
content/panel.css      Styles, all prefixed with "cw-"
utils/api.js           Calls the backend (the Worker URL is set here)
utils/cache.js         Saves answers in chrome.storage.local (latest 200)
utils/speech.js        Reads answers aloud, one sentence at a time (Web Speech API)
utils/settings.js      Settings shared by the panel and the popup (chrome.storage.sync)
utils/voice-list.js    Builds the grouped voice dropdown (panel and popup)
popup/                 Settings popup (toolbar icon): popup.html, popup.js, popup.css
icons/                 Extension icons (16, 48, 128 px)
tools/make-icons.js    Redraws the icons (node tools/make-icons.js); not part of the extension
backend/src/index.js   Cloudflare Worker: prompts, Gemini call, CORS, rate limit
backend/wrangler.toml  Worker settings (name, rate limit)
```

## Backend setup (Cloudflare Worker)

The extension never sees the Gemini API key. It talks to a small Cloudflare Worker, and the Worker holds the key as a secret.

You need Node.js, a Cloudflare account and a Gemini API key (from <https://aistudio.google.com/apikey>). Run these in the `backend` folder:

1. `npm install`
2. `npx wrangler login` - opens the browser; click **Allow**.
3. `npx wrangler deploy` - prints your Worker URL, e.g. `https://codewhisper.your-name.workers.dev`.
4. `npx wrangler secret put GEMINI_API_KEY` - paste the key when asked (it is not shown as you type).
5. Open the Worker URL in a browser. You should see `{"ok":true,"model":"..."}`.
6. Put the Worker URL in `CW_BACKEND_URL` at the top of `utils/api.js`, then reload the extension.

Never put the key in a file that gets committed. For local runs (`npm run dev`), copy `.dev.vars.example` to `.dev.vars`, which is ignored by git.

Things you can change at the top of `backend/src/index.js`: `GEMINI_MODEL` (which model answers) and `THINKING_LEVEL`. The rate limit (10 requests per minute per IP address) is in `backend/wrangler.toml`. Run `npx wrangler deploy` again after any change. `npm run logs` shows live Worker logs when something fails.

### API

`POST /explain` with JSON `{ title, description, code, language, level, lang, problemType, schema }` returns `{ text }`, or `{ error }` with an error status.

- `level`: `hint`, `approach`, `full`, `mistake` (why a run/submission failed) or `mistake_fix` (the code with that bug fixed)
- `lang`: `english` or `hinglish`
- `problemType`: `dsa` or `sql`; `schema` is the plain-text table schema for SQL problems
- `failure` (only for `mistake` and `mistake_fix`): `{ status, input, expected, output, stdout, error, passed, total }`, where `status` is one of Wrong Answer, Time Limit Exceeded, Memory Limit Exceeded, Runtime Error, Compile Error, Output Limit Exceeded

Only requests from a Chrome extension origin are accepted.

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

## Caching and voice

**Caching.** Every answer is saved in `chrome.storage.local` (the extension's `storage` permission). The key is problem + level + explanation language, plus the code language for Full walkthrough answers, since only those contain code. Clicking a level that already has an answer shows it instantly with a "cached" label, and **Regenerate** fetches a fresh one and replaces it. Only the latest 200 answers are kept.

**Voice.** Answers are read with the browser's built-in speech (no extra service). Only voices installed on the computer (offline voices) are chosen automatically, Indian voices first:

- **Hinglish answers:** a Hindi (hi-IN) voice such as Microsoft Kalpana or Hemant, then an Indian English (en-IN) voice such as Microsoft Heera or Ravi, then any English voice.
- **English answers:** an Indian English (en-IN) voice, then a Hindi (hi-IN) voice, then any English voice (the default one first, e.g. Microsoft Zira or David).

Online voices such as Google's are never chosen automatically. On some computers they play no sound at all while still reporting that they spoke, so the extension cannot detect the problem. The voice in use is logged to the console.

The **Voice** dropdown under an answer overrides the automatic choice. It lists, in order:

1. **Automatic (best installed voice)**
2. **Indian voices:** installed en-IN voices (e.g. Heera, Ravi), installed hi-IN voices (e.g. Kalpana, Hemant), then online Indian and Hindi voices, labelled "(online)", e.g. `Google हिन्दी (hi-IN) (online)`
3. **English:** other installed English voices
4. **Online voices (may not work on all computers):** the remaining online voices
5. **Other languages:** installed voices in other languages, only shown when **Show all voices** is ticked

The pick is saved in `chrome.storage.sync`, so it follows you to other Chrome browsers you are signed in to. If the picked voice is missing on a computer, the automatic choice is used. When an online voice is picked, a **No sound? Try a different voice** link appears under the controls and opens the dropdown. If a picked online voice reports an error, or never finishes a sentence, the extension switches to an installed voice and repeats that sentence.

If no Indian voice is installed, the panel shows a one-time tip to install English (India) or Hindi voices (Windows Settings → Time & language → Speech). Dismissing it is remembered in `chrome.storage.local`. If no English or Indian voice is installed at all, answers stay text-only with a note.

Speech stops when the panel is closed, another level or Regenerate is clicked, you move to another problem, or the tab is hidden. Error messages are never read aloud.

## Settings, shortcuts and the panel

**Settings popup.** Click the CodeWhisper icon in the Chrome toolbar (pin it from the puzzle-piece menu) to set:

- the explanation language
- the voice, using the same grouped list as the panel
- the speed
- auto-play
- the theme: Dark, Light, or Match LeetCode

The popup also clears cached answers and shows the keyboard shortcuts. Settings are saved in `chrome.storage.sync`, one key per setting. The panel and popup update each other live through `chrome.storage.onChanged`, and settings survive page reloads.

**Themes.** Match LeetCode follows LeetCode's own dark mode: it watches for the `dark` class on `<html>` (`SELECTORS.darkModeClass`). In the popup, which has no LeetCode page to match, it follows the system's light/dark setting.

**Panel.**
- **Move and resize:** drag the header to move the panel and the bottom-right corner to resize it. Double-click the header to put it back in the default corner. Position and size are remembered in `chrome.storage.local`, and the panel is kept inside the window when the window gets smaller.
- **Explain button:** it can be dragged too, and its position is remembered.
- **Minimize:** **–** collapses the panel to its header, and clicking it again expands it.
- **Extension reloaded:** a **Refresh page** button appears if the extension was reloaded while the tab was open.

**Keyboard shortcuts.** These can be changed at `chrome://extensions/shortcuts`:

| Keys | Action |
| --- | --- |
| Alt+Shift+H | Hint |
| Alt+Shift+A | Approach |
| Alt+Shift+F | Full walkthrough |
| Alt+Shift+S | Stop the voice |

A shortcut opens the panel if it is closed. The level buttons show their shortcut in a tooltip.

**Accessibility.**
- Every button has an `aria-label`, the answer area is a live region, and focus outlines are visible.
- The panel and popup work with Tab, Enter and Escape. Escape closes the panel when focus is inside it, and closes the popup.
- The thinking animation stops when the system asks for reduced motion.

## Explain my mistake

**Detecting results.** `content/injected.js` runs inside the LeetCode page and wraps `window.fetch` and `XMLHttpRequest`. When you click Run or Submit, LeetCode keeps polling a check URL (`/submissions/detail/<id>/check/`) until the judge is done. The extension reads a copy of each response; LeetCode's own requests and responses are passed through unchanged. Only finished results (`state: "SUCCESS"`) count, and each one is reported once. It also keeps the code that was sent with the Run/Submit, so the explanation is about the code that actually failed. For a Run, the failing case is picked from your test input.

If no network result is seen, the extension falls back to reading the result panel on the page. It does this when a new result heading appears within 30 seconds of a Run/Submit click, after waiting 2.5 seconds for the network result first. Its selectors are in `SELECTORS` (`runButton`, `submitButton`, `resultStatus`, `resultLabels`).

**What you see.**

- **On a failure** (Wrong Answer, Time Limit Exceeded, Memory Limit Exceeded, Runtime Error, Compile Error, Output Limit Exceeded), an orange toast appears next to the Explain button: "❌ Wrong Answer — Why did this fail?". Clicking it opens the panel and explains the failure. The panel's **Why did it fail?** button does the same, and is enabled only while this problem has a failed result.
- **Under the explanation**, **Show fixed code** returns your code with just that bug fixed, in a code box with Copy.
- **On an Accepted submission**, a green toast offers the optimal approach (Full walkthrough). It hides itself after 6 seconds.
- **Moving to another problem** clears the stored result.

**Keeping requests small and fast.** A failing test case can be huge (e.g. 100000 numbers).
- **Wrong Answer and the other statuses:** before anything is sent, the input, expected output, your output and stdout are cut to about 500 characters each. A long line keeps a short preview plus a summary, e.g. `[array of 100000 numbers, truncated]`.
- **Time Limit Exceeded and Memory Limit Exceeded:** no values are sent at all, only the input's size (e.g. `[array of 100000 numbers]`) plus the problem's constraints, because the cause is the complexity, not a value.
- **Worker caps:** the Worker also caps these fields (`MAX_LENGTHS`) as a second safety net.
- **Timeouts:** the two mistake modes get a 40 second Gemini timeout instead of 25 seconds. If the AI still does not answer in time, the panel shows "Taking longer than usual…" with a **Retry** button.

**Caching and voice.** Mistake answers are cached by problem + language + status + a hash of the failed code + a hash of the failing input, so the same failure never calls the backend twice. Fixed-code answers are cached the same way. The voice reads them like other answers and skips code blocks.

## Prompts

Each level has its own prompt, and SQL problems have their own set. All of them use a friendly "senior explaining to a junior" tone, in English or Hinglish. They live in `LEVEL_RULES` in `backend/src/index.js`.

| Level | DSA problems | SQL problems |
| --- | --- | --- |
| Hint | One nudge (a guiding question or an observation) in 2-3 sentences, about 40 words. No code, no strategy, no data structure or algorithm name, no greeting | Same shape, pointing at the one concept to think about (JOIN type, GROUP BY + HAVING, subquery, window function). No query |
| Approach | The idea and the data structure, no code, under 150 words | The logic step by step in plain words, which tables to combine and how, no query, under 150 words |
| Full | Idea, step-by-step explanation, time and space complexity, then the complete solution in the selected language with the editor's class/function signature | Idea, clause-by-clause explanation, common mistakes (NULL handling, duplicates, LEFT vs INNER JOIN), then the complete query in the selected dialect |

"Why did it fail?" answers stay under 200 words, never give the full corrected solution (only the changed lines), and depend on the result:

| Result | What the explanation covers |
| --- | --- |
| Wrong Answer | Walks through the failing input on your code, points to the line or logic that goes wrong, and how to fix it |
| SQL Wrong Answer | Why the result rows differ: JOIN type, missing GROUP BY, NULL handling, duplicates or a wrong condition |
| Time / Memory Limit Exceeded | Your current complexity, why it is too slow (or too big) for the constraints, and the better idea to aim for |
| Runtime Error | The error in plain words (index out of bounds, null pointer, division by zero, stack overflow...) and which line/case triggers it |
| Compile Error | The compiler message in simple words and the fix |
| Output Limit Exceeded | What makes the code produce too much output |

**Show fixed code** (`mistake_fix`) returns one sentence about the change plus your full code with only that bug fixed.

A full walkthrough always ends with the complete code in one code block (under 300 words before it). Pandas gets a full Python function; Shell, Concurrency and JavaScript problems get a full solution in the selected language. If the language could not be detected, the code is Python (or MySQL for SQL problems) and the answer says so.

The panel shows answers as paragraphs, bold text, lists and code boxes with a Copy button.
