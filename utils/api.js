// CodeWhisper API helper: talks to the backend (the Cloudflare Worker).
// Loaded by background.js. The Gemini API key is NOT here - it lives in the
// Worker, so nothing secret ships inside the extension.

// Address of your deployed Worker, without a slash at the end.
// "npx wrangler deploy" prints it, e.g. https://codewhisper.your-name.workers.dev
const CW_BACKEND_URL = 'https://codewhisper.rachit-dev.workers.dev';

// Give up if the backend has not answered after this long (ms). "Why did it
// fail?" answers may take the backend up to 40 s, so they get longer.
const CW_REQUEST_TIMEOUT = 30000;
const CW_MISTAKE_REQUEST_TIMEOUT = 50000;

// An error for the user. timedOut marks "took too long" (the panel then
// offers Retry instead of only showing the error).
function cwApiError(message, timedOut = false) {
  const error = new Error(message);
  error.timedOut = timedOut;
  return error;
}

// Sends the problem to the backend and returns the explanation text.
// payload: { title, description, code, language, level, lang, problemType, schema, failure? }
// Throws an Error whose message can be shown to the user (see cwApiError).
async function cwRequestExplanation(payload) {
  if (!CW_BACKEND_URL.startsWith('https://')) {
    throw cwApiError('Backend URL is not set. Put your Worker URL in utils/api.js and reload the extension.');
  }

  const isMistake = payload.level === 'mistake' || payload.level === 'mistake_fix';
  let response;
  try {
    response = await fetch(`${CW_BACKEND_URL}/explain`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(isMistake ? CW_MISTAKE_REQUEST_TIMEOUT : CW_REQUEST_TIMEOUT),
    });
  } catch (error) {
    if (error.name === 'TimeoutError') {
      throw cwApiError('The backend took too long to answer.', true);
    }
    throw cwApiError('Could not reach the backend. Check your internet connection.');
  }

  // The backend always answers with JSON: { text } or { error }.
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    // 504 = the AI did not answer in time (the backend's own timeout).
    throw cwApiError(data?.error || `The backend returned an error (${response.status}).`, response.status === 504);
  }
  if (!data?.text) {
    throw cwApiError('The backend returned an empty answer. Please try again.');
  }
  return data.text;
}
