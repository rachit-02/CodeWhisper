# CodeWhisper Privacy Policy

Last updated: 17 October 2026

CodeWhisper is a Chrome extension that explains LeetCode problems and failed submissions in plain words, as text and voice. This page explains, in plain English, what data it uses, where that data goes, and what is kept.

**Short version:** CodeWhisper sends the problem you are looking at and your code to its server only when you ask for an explanation. The server passes them to Google's Gemini AI to write the answer, and stores none of it. There are no accounts, no tracking, no ads, and your data is never sold.

## What is sent, and when

Nothing is sent while you just browse LeetCode. Data leaves your browser only when you ask for an explanation: you click Hint, Approach, Full walkthrough, "Why did it fail?" or "Show fixed code", or you use a keyboard shortcut for one of them.

Each request contains:

- **The problem:** its title and statement, and for database problems the table definitions and examples.
- **Your code:** the code in the LeetCode editor and its programming language. For "Why did it fail?", it is the code you ran or submitted.
- **Your choices:** the kind of explanation and the language you want it in (English or Hinglish).
- **For "Why did it fail?" only:** the test result from LeetCode. That is the status (for example "Wrong Answer"), the failing test input, the expected and actual output, any error message, and how many tests passed. Long inputs are shortened before they are sent.
- **An anonymous install ID:** a random number your browser creates once when you first use CodeWhisper. It is not linked to your name, email, Google account or LeetCode account. It is used only to count how many explanations you asked for today (the free daily limit).
- **Your own Gemini API key**, only if you chose to add one in the settings.

CodeWhisper does not read or send your LeetCode username, your email, your other submissions, or anything from other websites.

## Where it goes

1. **The CodeWhisper server.** This is a small program run by the developer on Cloudflare Workers. It checks the request, applies the rate limits, and forwards it to Google.
2. **Google Gemini API.** Google's AI writes the explanation and sends it back. Google handles this data under the [Gemini API Additional Terms of Service](https://ai.google.dev/gemini-api/terms).
   - **Shared free key:** when you use CodeWhisper's shared key, which is on Google's free tier, Google may use requests to improve its products, as those terms describe.
   - **Your own key:** if you add your own key, the terms of your key apply.

The answer is sent back to your browser and shown in the panel.

## What is stored on the server

Almost nothing:

- **A daily request count for each anonymous install ID.** It is stored under a scrambled (SHA-256 hashed) form of the ID, never the ID itself, together with the date. It is deleted automatically at midnight UTC every day.
- **No content.** Problem text, code, test results, answers and Gemini API keys are not stored. They are not written to logs either. Error logs only contain short technical codes, such as "Gemini error 503".

To deliver requests and apply the per-minute rate limit, Cloudflare (the hosting provider) processes your IP address. CodeWhisper does not store it.

## What is stored in your browser

- **Settings:** explanation language, voice, speed, auto-play, theme, and whether to show all voices. They are kept in Chrome's synced storage, so if you are signed in to Chrome they follow you to your other computers.
- **On this device only (never synced):**
  - recent answers, up to 200, so the same question does not have to be asked twice;
  - the panel's position and size;
  - the anonymous install ID;
  - your own Gemini API key, if you added one;
  - whether you dismissed the voice tip.

You can delete cached answers with "Clear cached answers" in the settings popup. Removing the extension deletes everything it stored in your browser.

## Voice

Answers are read aloud by your browser's built-in speech engine. Voices installed on your computer work entirely on your computer. If you choose an online voice, for example one of Google's, Chrome sends the text to that voice provider to turn it into speech.

## What CodeWhisper does not do

- No accounts or sign-in.
- No analytics, tracking, cookies or advertising.
- Your data is never sold or shared with anyone other than Google for the purpose above, and never used for anything unrelated to explaining your LeetCode problem.

The use of information received from Chrome APIs adheres to the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the Limited Use requirements.

## Changes

If this policy changes, the new version will be published at this address with a new "Last updated" date.

## Contact

Questions or requests: open an issue at <https://github.com/rachit-02/CodeWhisper/issues>, or contact the developer through GitHub at <https://github.com/rachit-02>.
