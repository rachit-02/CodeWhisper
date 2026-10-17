// CodeWhisper background service worker.
// - The content script runs inside leetcode.com, where a request to our
//   backend would count as coming from LeetCode's page. So the content script
//   sends a message here instead, and this script makes the request for it.
// - Keyboard shortcuts (the "commands" in manifest.json) arrive here and are
//   passed on to the LeetCode tab.

importScripts('utils/api.js');

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'CW_EXPLAIN') {
    // Chrome may stop an idle service worker after about 30 seconds, and a
    // "Why did it fail?" answer can take longer. Calling any extension API
    // counts as activity, so do that every 20 seconds while we wait.
    const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), 20000);
    cwRequestExplanation(message.payload)
      .then((text) => sendResponse({ ok: true, text }))
      .catch((error) =>
        sendResponse({
          ok: false,
          error: error.message,
          timedOut: Boolean(error.timedOut),
          retryable: Boolean(error.retryable),
          code: error.code || '',
        })
      )
      .finally(() => clearInterval(keepAlive));
    return true; // the answer arrives later (asynchronously)
  }

  if (message?.type === 'CW_GET_SHORTCUTS') {
    // The keys the user actually has (they can change them at
    // chrome://extensions/shortcuts), e.g. { 'cw-hint': 'Alt+Shift+H' }.
    chrome.commands.getAll().then((commands) => {
      const shortcuts = {};
      for (const command of commands) shortcuts[command.name] = command.shortcut || '';
      sendResponse({ shortcuts });
    });
    return true;
  }

  return false;
});

// A keyboard shortcut was pressed: tell the CodeWhisper panel in that tab.
chrome.commands.onCommand.addListener(async (command, tab) => {
  let tabId = tab?.id;
  if (!tabId) {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    tabId = active?.id;
  }
  if (!tabId) return;
  // Fails quietly on tabs without CodeWhisper (anything that is not LeetCode).
  chrome.tabs.sendMessage(tabId, { type: 'CW_COMMAND', command }).catch(() => {});
});
