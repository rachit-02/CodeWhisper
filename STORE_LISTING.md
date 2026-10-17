# Chrome Web Store listing: CodeWhisper 1.0.0

Everything the Chrome Web Store developer dashboard asks for, ready to paste. Upload `dist/codewhisper-v1.0.0.zip` (built with `node tools/build.js`).

## Store listing tab

**Name**

CodeWhisper

**Short description** (from manifest.json, 120 of 132 characters)

LeetCode hints, approaches and full walkthroughs, read aloud in English or Hinglish. Also explains why your code failed.

**Category:** Developer Tools

**Language:** English

**Detailed description**

```
Stuck on a LeetCode problem? CodeWhisper is a friendly senior engineer sitting next to you. It reads the problem and your code, then explains, out loud if you like, exactly as much as you ask for.

THREE LEVELS OF HELP
• Hint - one small nudge, no code, no spoilers
• Approach - the idea and the right data structure, still no code
• Full walkthrough - step by step, with time and space complexity, ending with the complete solution in your language (or SQL dialect), ready to copy

WHY DID IT FAIL?
Got Wrong Answer, Time Limit Exceeded, Runtime Error or Compile Error? CodeWhisper notices, and one click explains the bug on the failing test case, without giving away the whole solution. "Show fixed code" gives your own code back with just that bug fixed.

READ ALOUD
Every answer can be read aloud sentence by sentence, with the sentence being spoken highlighted. Play, pause, stop, replay, and four speeds. Code is never read out. Indian English and Hindi voices are preferred when installed.

ENGLISH OR HINGLISH
Explanations in clear English or natural Hinglish (Hindi-English mix in Roman letters).

SQL PROBLEMS TOO
Database problems get their own explanations: JOIN types, GROUP BY, NULL handling, window functions, written for MySQL, PostgreSQL, MS SQL Server or Oracle.

MADE FOR FOCUS
• Floating panel you can drag, resize, minimise and theme (dark, light, or match LeetCode)
• Keyboard shortcuts: Alt+Shift+H (hint), A (approach), F (full), S (stop voice)
• Answers are cached, so asking again is instant

HOW TO USE
1. Open any problem on leetcode.com.
2. Click the orange "Explain" button (bottom right).
3. Pick Hint, Approach or Full walkthrough.
4. After a failed Run or Submit, click "Why did it fail?".
5. Click the CodeWhisper icon in the toolbar for settings: language, voice, speed, theme, and your own Gemini key.

FREE TO USE
30 explanations a day are included. For unlimited use, add your own free Google Gemini API key in the settings (it stays on your device).

PRIVACY
No account, no tracking, no ads. The problem and your code are sent only when you ask for an explanation, and nothing is stored on the server. Full policy: https://rachit-02.github.io/CodeWhisper/privacy/

CodeWhisper is not affiliated with LeetCode.
```

## Graphics

**Icon:** `icons/icon128.png` (already in the package).

**Screenshots** (1280×800 PNG, up to 5). Use a clean Chrome window at 1280×800 (DevTools device toolbar, or resize the window), dark LeetCode theme, zoom 100%:

1. **Hint on a problem:** Two Sum open, panel showing a Hint answer with a sentence highlighted while it is read aloud. The voice controls and speed buttons are visible.
2. **Full walkthrough with code:** Full walkthrough in the panel, scrolled to the end so the code box with the **Copy** button shows. Use a Java or Python problem.
3. **Why did it fail?:** a Wrong Answer result in LeetCode's result panel, the orange toast "❌ Wrong Answer — Why did this fail?" next to the Explain button, and the panel showing the explanation.
4. **SQL problem in Hinglish:** Combine Two Tables (175) with MySQL selected and a Hinglish Approach answer, to show SQL support and Hinglish in one shot.
5. **Settings popup and light theme:** the toolbar popup open (language, voice, speed, theme, own key), with the panel in the Light theme behind it.

Add a short caption bar at the top of each screenshot (e.g. "Get a hint without spoilers") if you edit them.

**Small promo tile** (440×280, PNG or JPEG). Idea:
- **Background:** the orange #ffa116, with the white sound-wave icon on the left at about 120 px.
- **Text on the right:** "CodeWhisper" in bold white, and under it "Hints & walkthroughs for LeetCode — read aloud".
- **Detail:** a small dark rounded rectangle at the bottom right, hinting at the panel with three pill buttons: Hint · Approach · Full.

Keep text large; the tile is shown small.

## Privacy practices tab

**Single purpose**

> CodeWhisper explains LeetCode problems and failed LeetCode submissions to the user, as text and optional speech, at three levels of detail (hint, approach, full walkthrough).

**Permission justifications**

| Permission | Justification |
| --- | --- |
| `storage` | Saves the user's settings (language, voice, speed, theme), recent answers (cache, up to 200), the panel's position, an anonymous install ID for the daily limit, and the user's optional own Gemini API key. |
| Host access to `https://leetcode.com/*` (content script) | Shows the Explain button and panel on LeetCode problem pages. Reads the problem text, the user's code and the Run/Submit result there, but only to explain them. It needs all of leetcode.com (not just /problems/) because LeetCode is a single-page app: users reach problems from the problem list without a page reload. |
| `commands` (keyboard shortcuts, no permission needed) | Lets users ask for a hint/approach/walkthrough or stop the voice from the keyboard. |
| Web accessible resource `content/injected.js` | A script from the extension package that runs in the LeetCode page to read the code editor and LeetCode's Run/Submit results. It is not loaded by or exposed to other sites. |

**No other host permissions.** The extension calls its own backend (`https://codewhisper.rachit-dev.workers.dev`) from the background service worker. The backend allows the extension through CORS, so no host permission is needed for it.

**Remote code:** No, I am not using remote code. All JavaScript is in the package. The backend returns plain text, which the extension displays as text and never runs.

**Data usage** (tick these in the dashboard):

- **Website content:** yes. The problem text, the user's code and the Run/Submit result are sent to the backend and Google Gemini to write the explanation, only when the user asks for one.
- **Authentication information:** yes. If the user adds their own Gemini API key, it is sent with their requests to the backend, which passes it to Google and does not store or log it.
- **Everything else:** no. That covers personally identifiable info, health, financial, personal communications, location, web history and user activity. The anonymous install ID is a random number, not linked to any person.

**Certify all three:**
- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL:** https://rachit-02.github.io/CodeWhisper/privacy/

## Distribution tab

- **Visibility:** Public (or Unlisted for a soft launch).
- **Regions:** all.
- **Price:** free.

## Notes for the reviewer (Test instructions field)

```
No login is needed for the main features.
1. Open https://leetcode.com/problems/two-sum/
2. Click the orange "Explain" button at the bottom right, then "Hint".
   An explanation appears and is read aloud (if the computer has an English voice).
3. To see "Why did it fail?": log in to LeetCode, write `return new int[]{0,0};`
   in Java, click Submit, then click the orange toast that appears.
Settings: click the CodeWhisper toolbar icon.
```

## After publishing

1. Copy the extension ID from the Web Store dashboard (the URL of your item ends with it).
2. Allow it on the backend, together with your unpacked development ID (shown on `chrome://extensions`):

   ```
   cd backend
   npx wrangler secret put ALLOWED_EXTENSION_IDS
   ```

   Paste both IDs separated by a comma, for example `abcdefghijklmnopabcdefghijklmnop,ponmlkjihgfedcbaponmlkjihgfedcba`. This takes effect immediately; no deploy or code change is needed.
3. Put the Web Store link in README.md (the "Install" section).
