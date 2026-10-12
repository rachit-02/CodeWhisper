# CodeWhisper

A Chrome extension (Manifest V3) that explains LeetCode problems like a friendly senior would.

On any LeetCode problem page, a floating **Explain** button opens a panel with three levels:

- **Hint** - one small nudge, no code
- **Approach** - the idea and the data structure
- **Full walkthrough** - step by step, with complexity

The extension reads the problem and your code from the page and sends them to a small backend (a Cloudflare Worker), which asks the Gemini API for a casual explanation in English or Hinglish. The text is shown in the panel and read aloud with the browser's Web Speech API. Later it will also explain why a submission failed (Wrong Answer / TLE / Runtime Error).

## Phases

- [x] **Phase 1 - Skeleton:** manifest, floating button, dark panel with 3 level buttons, URL change handling
- [ ] **Phase 2 - Read the page:** problem title, description, language, editor code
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
content/content.js    Injects the button and panel, watches URL changes
content/panel.css     Styles, all prefixed with "cw-"
```

More files (`content/injected.js`, `utils/`, `popup/`, `backend/`) arrive in later phases.
