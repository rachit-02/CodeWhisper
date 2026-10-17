// CodeWhisper API helper: talks to the backend (the Cloudflare Worker).
// Loaded by background.js (and by the popup, to test a Gemini key).
// The shared Gemini API key is NOT here - it lives in the Worker, so nothing
// secret ships inside the extension.

// Address of your deployed Worker, without a slash at the end.
// "npx wrangler deploy" prints it, e.g. https://codewhisper.your-name.workers.dev
const CW_BACKEND_URL = 'https://codewhisper.rachit-dev.workers.dev';

// Give up if the backend has not answered after this long (ms). "Why did it
// fail?" answers may take the backend up to 40 s, so they get longer.
const CW_REQUEST_TIMEOUT = 30000;
const CW_MISTAKE_REQUEST_TIMEOUT = 50000;
const CW_KEY_TEST_TIMEOUT = 15000;

// chrome.storage.local keys. Both stay on this device (never synced).
const CW_INSTALL_ID_KEY = 'cwInstallId'; // anonymous random ID, for the daily limit
const CW_OWN_KEY_KEY = 'cwGeminiKey'; // the user's own Gemini key (optional)

// An error for the user.
// - timedOut: the AI or backend took too long (the panel offers Retry)
// - retryable: worth trying again as it is (offline, server down)
// - code: the backend's error code, e.g. "daily_limit", "bad_key"
function cwApiError(message, { timedOut = false, retryable = false, code = '' } = {}) {
  const error = new Error(message);
  error.timedOut = timedOut;
  error.retryable = retryable || timedOut;
  error.code = code;
  return error;
}

// The anonymous ID of this install: a random UUID made once and kept in
// chrome.storage.local. It says nothing about the user; the backend only
// uses it to count requests per day.
async function cwGetInstallId() {
  const stored = await chrome.storage.local.get(CW_INSTALL_ID_KEY);
  if (stored[CW_INSTALL_ID_KEY]) return stored[CW_INSTALL_ID_KEY];
  const id = crypto.randomUUID();
  await chrome.storage.local.set({ [CW_INSTALL_ID_KEY]: id });
  return id;
}

// The user's own Gemini key, or ''.
async function cwGetOwnKey() {
  const stored = await chrome.storage.local.get(CW_OWN_KEY_KEY);
  return (stored[CW_OWN_KEY_KEY] || '').trim();
}

// POSTs JSON to the backend and returns the parsed answer.
// Throws cwApiError with a message that can be shown to the user.
async function cwPost(path, payload, headers, timeout) {
  if (!CW_BACKEND_URL.startsWith('https://')) {
    throw cwApiError('Backend URL is not set. Put your Worker URL in utils/api.js and reload the extension.');
  }
  if (!navigator.onLine) {
    throw cwApiError("You're offline. Connect to the internet and try again.", { retryable: true, code: 'offline' });
  }

  let response;
  try {
    response = await fetch(`${CW_BACKEND_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeout),
    });
  } catch (error) {
    if (error.name === 'TimeoutError') {
      throw cwApiError('The backend took too long to answer.', { timedOut: true });
    }
    throw cwApiError('Could not reach the CodeWhisper server. Check your internet connection and try again.', {
      retryable: true,
      code: 'unreachable',
    });
  }

  // The backend always answers with JSON: { text } / { ok } or { error, code }.
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw cwApiError(data?.error || `The CodeWhisper server had a problem (${response.status}). Try again in a moment.`, {
      timedOut: response.status === 504, // the AI did not answer in time
      retryable: response.status >= 500, // the server is down or overloaded
      code: data?.code || '',
    });
  }
  return data;
}

// Sends the problem to the backend and returns the explanation text.
// payload: { title, description, code, language, level, lang, problemType, schema, failure? }
async function cwRequestExplanation(payload) {
  const isMistake = payload.level === 'mistake' || payload.level === 'mistake_fix';
  const ownKey = await cwGetOwnKey();
  // With an own key the backend skips the daily limit, so no ID is needed.
  const headers = ownKey ? { 'X-Gemini-Key': ownKey } : { 'X-CodeWhisper-User': await cwGetInstallId() };
  const data = await cwPost('/explain', payload, headers, isMistake ? CW_MISTAKE_REQUEST_TIMEOUT : CW_REQUEST_TIMEOUT);
  if (!data?.text) throw cwApiError('The backend returned an empty answer. Please try again.', { retryable: true });
  return data.text;
}

// Checks a Gemini key with the backend (which asks Google; uses no quota).
// Resolves to { ok, error?, note? }.
async function cwCheckOwnKey(key) {
  return cwPost('/check-key', {}, { 'X-Gemini-Key': key.trim() }, CW_KEY_TEST_TIMEOUT);
}
