# CodeWhisper

**Friendly, spoken explanations for LeetCode problems.**

CodeWhisper is a Chrome extension that sits next to the LeetCode editor like a helpful senior engineer. It reads the problem and your code, then explains exactly as much as you ask for, as text and out loud, in English or Hinglish. When a Run or Submit fails, it tells you why.

<!--
Screenshots: save the five 1280x800 screenshots listed in STORE_LISTING.md as
docs/screenshots/1-hint.png ... 5-settings.png, then remove this comment's
markers so the table below shows.

| | |
| --- | --- |
| ![Hint being read aloud](docs/screenshots/1-hint.png) | ![Full walkthrough with code](docs/screenshots/2-full.png) |
| ![Why did it fail?](docs/screenshots/3-why-failed.png) | ![Settings popup](docs/screenshots/5-settings.png) |
-->
*Screenshots coming soon.*

## Features

- **Three levels of help**
  - **Hint:** one small nudge, no code.
  - **Approach:** the idea and the data structure.
  - **Full walkthrough:** step by step with complexity, ending with the complete solution in your language, ready to copy.
- **Why did it fail?** After a Wrong Answer, Time Limit Exceeded, Runtime Error or Compile Error, one click explains the bug on the failing test case. **Show fixed code** returns your code with just that bug fixed.
- **Read aloud:** sentence by sentence with highlighting, plus play/pause/stop/replay and four speeds. Code is never read out. Indian English and Hindi voices are preferred.
- **English or Hinglish** explanations.
- **SQL problems:** explanations written for MySQL, PostgreSQL, MS SQL Server or Oracle.
- **Comfortable to use:**
  - a panel you can drag, resize and minimise;
  - dark, light or "match LeetCode" themes;
  - keyboard shortcuts;
  - answers are cached, so asking again is instant.

## Install

### From the Chrome Web Store

**[Add CodeWhisper to Chrome](https://chromewebstore.google.com/detail/CODEWHISPER_ID)** *(link available after publishing)*

### Manually (Load unpacked)

1. Download this repository: **Code → Download ZIP**, then unzip it. Or clone it with git.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the folder that contains `manifest.json`.
5. Click the puzzle-piece icon in the toolbar and pin **CodeWhisper**.

## How to use

1. Open any problem on [leetcode.com](https://leetcode.com/problems/two-sum/).
2. Click the orange **Explain** button at the bottom right.
3. Pick **Hint**, **Approach** or **Full walkthrough**. The answer appears and is read aloud.
4. After a failed **Run** or **Submit**, click the orange toast, or **Why did it fail?** in the panel. Then **Show fixed code** if you want the corrected code.
5. Click the CodeWhisper icon in the toolbar for settings:
   - explanation language, voice, speed, auto-play and theme;
   - clear cached answers;
   - your own Gemini key.

**Keyboard shortcuts** (change them at `chrome://extensions/shortcuts`):

| Keys | Action |
| --- | --- |
| Alt+Shift+H | Hint |
| Alt+Shift+A | Approach |
| Alt+Shift+F | Full walkthrough |
| Alt+Shift+S | Stop the voice |

## Free daily limit and your own Gemini key

CodeWhisper includes **30 explanations a day** for free. For unlimited use, add your own Google Gemini API key. A free one takes a minute:

1. Go to [Google AI Studio → API keys](https://aistudio.google.com/apikey) and sign in with a Google account.
2. Click **Create API key** and copy it.
3. Click the CodeWhisper icon in the toolbar, paste the key under **Use my own Gemini API key**, and press **Test key**.

Your key is stored only on this device (never synced). It is sent with your requests to the CodeWhisper server, which passes it to Google and never stores or logs it. **Remove** switches back to the shared daily allowance.

## Voice tips

CodeWhisper uses the voices installed on your computer, and chooses an Indian voice first when one is installed. It picks a Hindi voice for Hinglish answers and an Indian English voice for English answers.

**Install Indian voices on Windows:**

1. Open **Settings → Time & language → Speech**.
2. Under **Manage voices**, click **Add voices**, then add **English (India)** and/or **Hindi (India)**.
3. **Restart Chrome completely.** Close every Chrome window; Chrome only reads the voice list when it starts.

**On macOS:** open **System Settings → Accessibility → Spoken Content → System voice → Manage Voices**, add an English (India) or Hindi voice, then restart Chrome.

More voice tips:

- **Choosing a voice:** pick any voice from the **Voice** list under an answer, or in the settings popup. **Show all voices** also lists other languages.
- **Online voices:** voices marked "(online)", such as Google's, need internet and are silent on some computers. If you hear nothing, choose an installed voice.

## Privacy

CodeWhisper has no accounts, no tracking and no ads.

- **What is sent:** the problem and your code, only when you ask for an explanation.
- **Where it goes:** to the CodeWhisper server and Google Gemini, which write the answer.
- **What is stored on the server:** only a daily request count per anonymous install ID, deleted every midnight.

Full policy: **[Privacy Policy](https://rachit-02.github.io/CodeWhisper/privacy/)** ([PRIVACY.md](PRIVACY.md)).

## Troubleshooting

- **No Explain button:** make sure the page address starts with `https://leetcode.com/problems/`, then refresh the page.
- **"CodeWhisper was updated or reloaded":** click **Refresh page** in the panel.
- **"Could not read the problem":** wait for the page to finish loading and open the **Description** tab. Premium problems are hidden unless you are logged in with Premium.
- **No sound:**
  - check that the Voice list shows an installed voice;
  - check that your system volume is up;
  - see [Voice tips](#voice-tips) to install a voice.
- **"Daily limit reached":** add your own free Gemini key (see above), or wait until tomorrow (UTC).

---

## For developers

### Project layout

```
manifest.json          Extension manifest (Manifest V3)
background.js          Service worker: calls the backend, keyboard shortcuts
content/content.js     The panel: reads the problem, explains, speaks, watches results
content/injected.js    Runs inside the page: reads the editor code, watches Run/Submit results
content/render.js      Shows answers as formatted text and code boxes (never as raw HTML)
content/panel.css      Panel styles (all classes prefixed "cw-")
utils/api.js           Backend calls (the Worker URL is set here), install ID, own key
utils/cache.js         Answer cache in chrome.storage.local (latest 200)
utils/debug.js         CW_DEBUG switch for console logging (off when shipped)
utils/settings.js      Settings shared by panel and popup (chrome.storage.sync)
utils/speech.js        Reads answers aloud, sentence by sentence (Web Speech API)
utils/voice-list.js    Grouped voice dropdown (panel and popup)
popup/                 Settings popup (toolbar icon)
icons/                 Extension icons (16, 48, 128 px)
backend/               Cloudflare Worker: prompts, Gemini, CORS, rate and daily limits
tools/build.js         Builds the Web Store zip
tools/make-icons.js    Redraws the icons
PRIVACY.md             Privacy policy (published with GitHub Pages)
STORE_LISTING.md       Chrome Web Store listing text and permission justifications
```

The extension is plain JavaScript with no build step. Load the repository folder unpacked, and after changes click reload on the CodeWhisper card in `chrome://extensions` and refresh the LeetCode tab.

Set `CW_DEBUG = true` in `utils/debug.js` to see in the console:
- what is read from the page;
- the chosen voice;
- Run/Submit results;
- cache hits.

Real problems are always logged with `console.warn`.

### Backend (Cloudflare Worker)

The extension never contains the shared Gemini key; it lives in the Worker as a secret. You need Node.js, a Cloudflare account and a Gemini API key. Run these in `backend/`:

1. `npm install`
2. `npx wrangler login` (opens the browser; click **Allow**).
3. `npx wrangler deploy` prints the Worker URL. This also creates the `DailyUsage` Durable Object that counts the daily limit; it's on the free plan and needs no extra setup.
4. `npx wrangler secret put GEMINI_API_KEY`, then paste the key.
5. Put the Worker URL in `CW_BACKEND_URL` in `utils/api.js`.
6. **Allowed extensions:** `npx wrangler secret put ALLOWED_EXTENSION_IDS`, then paste a comma-separated list of extension IDs. Use your unpacked ID from `chrome://extensions` plus the Web Store ID once published. While it is unset, any extension may call the Worker.

**Settings you can change:**
- **Model and timeouts:** `GEMINI_MODEL`, `THINKING_LEVEL`, `DAILY_LIMIT` (30) and the timeouts are at the top of `backend/src/index.js`.
- **Per-minute limit:** 10 requests per IP address, set in `backend/wrangler.toml`.

Run `npx wrangler deploy` again after a change; `npm run logs` shows live logs. Logs never contain problem text, code, user IDs or keys. For local runs (`npm run dev`), copy `.dev.vars.example` to `.dev.vars` (git-ignored).

### API

`POST /explain` with JSON `{ title, description, code, language, level, lang, problemType, schema, failure? }` returns `{ text }`, or `{ error, code? }`.

**Headers:**
- `X-CodeWhisper-User`: the anonymous install ID (a UUID). Required unless `X-Gemini-Key` is sent; 30 requests per ID per UTC day.
- `X-Gemini-Key`: the user's own key. Used for that request only, never stored or logged; skips the daily limit.

**Body fields:**
- `level`: `hint`, `approach`, `full`, `mistake` (why a run/submission failed) or `mistake_fix` (the code with that bug fixed)
- `lang`: `english` or `hinglish`
- `problemType`: `dsa` or `sql`; `schema` is the plain-text table schema for SQL problems
- `failure` (for `mistake` and `mistake_fix`): `{ status, input, expected, output, stdout, error, passed, total, constraints }`

**Error codes:** `daily_limit`, `rate_limit`, `quota`, `bad_key`, `timeout`.

`POST /check-key` with `X-Gemini-Key` tests a key without using its quota and returns `{ ok, error?, note? }`. Only requests from allowed extension origins are accepted.

### Build for the Chrome Web Store

```
node tools/build.js
```

This creates `dist/codewhisper-v<version>.zip` with only the extension files: manifest, scripts, styles, popup and icons. It refuses to build if a file the manifest uses is missing, or if `CW_DEBUG` is on. Upload the zip in the [developer dashboard](https://chrome.google.com/webstore/devconsole); the listing text is in [STORE_LISTING.md](STORE_LISTING.md).

**Privacy policy page:** in GitHub, open **Settings → Pages → Deploy from a branch → `main` / (root)**. [PRIVACY.md](PRIVACY.md) is then served at <https://rachit-02.github.io/CodeWhisper/privacy/> (see `_config.yml`).

### How it works

**Reading the page.** `getProblemContext()` in `content/content.js` returns `{ slug, title, description, language, code, problemType, schema }`.
- **Where it reads from:** title, statement and language come from the page, with `__NEXT_DATA__` and the tab title as fallbacks. The code is read from the Monaco editor through `injected.js`.
- **SQL problems:** a problem counts as SQL when the language is MySQL, MS SQL Server, Oracle or PostgreSQL, or its category is Database. Its tables are extracted separately from the task.
- **Selectors:** all LeetCode selectors live in the `SELECTORS` object at the top of `content/content.js`. If LeetCode changes its layout, fix them there; the console warnings say which one failed.

**Run/Submit results.** `injected.js` wraps `window.fetch` and `XMLHttpRequest` and reads copies of LeetCode's `/submissions/detail/<id>/check/` responses. The originals pass through untouched, and only finished results count.
- **The code:** the code that was sent with the Run/Submit is kept, so the explanation is about the code that actually failed.
- **Fallback:** if no network result is seen, the result panel on the page is read instead (`SELECTORS.resultStatus` and `SELECTORS.resultLabels`).
- **Size limits:** failure details are cut to about 500 characters per field. For TLE/MLE only the input's size and the problem's constraints are sent.

**Caching.** Answers are kept in `chrome.storage.local`, up to the latest 200.
- **Levels:** the key is problem + level + language, plus the code language for full walkthroughs.
- **Mistake answers:** also keyed by status + a hash of the failed code + a hash of the failing input.
- **Regenerate** asks again and replaces the cached answer.

**Voice.** Only installed voices are chosen automatically, never online ones.
- **Hinglish:** hi-IN → en-IN → any English.
- **English:** en-IN → hi-IN → any English.

The dropdown lists Automatic, Indian voices (online ones marked "(online)"), English, Online voices, and Other languages (behind **Show all voices**). If an online voice errors or goes silent, CodeWhisper switches to an installed voice.

**Prompts.** All prompts are in `backend/src/index.js`, in a friendly "senior explaining to a junior" tone.

| Level | DSA problems | SQL problems |
| --- | --- | --- |
| Hint | One nudge in 2-3 sentences, no code, no algorithm name | The one concept to think about (JOIN type, GROUP BY + HAVING, subquery, window function) |
| Approach | The idea and the data structure, no code, under 150 words | The logic step by step, which tables to combine, no query |
| Full | Steps, complexity, then the complete solution with the editor's signature | Clause by clause, common mistakes, then the complete query for the dialect |
| Why did it fail? | Per status, under 200 words, only the changed lines | Why the result rows differ (JOIN type, GROUP BY, NULLs, duplicates) |
| Show fixed code | One sentence plus your code with only that bug fixed | Same, as a query |

### Build history

- [x] Phase 1: skeleton (button, panel, single-page-app navigation)
- [x] Phase 2: reading the problem, language and editor code; SQL schemas
- [x] Phase 3: backend and AI explanations
- [x] Phase 4: voice and caching
- [x] Phase 5: settings popup, themes, draggable panel, shortcuts, icons, accessibility
- [x] Phase 6: explain my mistake
- [x] Phase 7: publish prep (daily limit, own key, privacy policy, store listing, build script), version 1.0.0
