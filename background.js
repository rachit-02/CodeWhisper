// CodeWhisper background service worker.
// The content script runs inside leetcode.com, where a request to our backend
// would count as coming from LeetCode's page. So the content script sends a
// message here instead, and this script makes the request for it.

importScripts('utils/api.js');

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'CW_EXPLAIN') return false;

  cwRequestExplanation(message.payload)
    .then((text) => sendResponse({ ok: true, text }))
    .catch((error) => sendResponse({ ok: false, error: error.message }));

  // Returning true tells Chrome the answer will arrive later (asynchronously).
  return true;
});
