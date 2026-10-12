// CodeWhisper API helper: talks to the backend (the Cloudflare Worker).
// Loaded by background.js. The Gemini API key is NOT here - it lives in the
// Worker, so nothing secret ships inside the extension.

// Address of your deployed Worker, without a slash at the end.
// "npx wrangler deploy" prints it, e.g. https://codewhisper.your-name.workers.dev
const CW_BACKEND_URL = 'https://codewhisper.rachit-dev.workers.dev';

// Give up if the backend has not answered after this long (ms).
const CW_REQUEST_TIMEOUT = 30000;

// Sends the problem to the backend and returns the explanation text.
// payload: { title, description, code, language, level, lang, problemType, schema }
// Throws an Error whose message can be shown to the user.
async function cwRequestExplanation(payload) {
  if (!CW_BACKEND_URL.startsWith('https://')) {
    throw new Error('Backend URL is not set. Put your Worker URL in utils/api.js and reload the extension.');
  }

  let response;
  try {
    response = await fetch(`${CW_BACKEND_URL}/explain`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(CW_REQUEST_TIMEOUT),
    });
  } catch (error) {
    if (error.name === 'TimeoutError') {
      throw new Error('The backend took too long to answer. Please try again.');
    }
    throw new Error('Could not reach the backend. Check your internet connection.');
  }

  // The backend always answers with JSON: { text } or { error }.
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.error || `The backend returned an error (${response.status}).`);
  }
  if (!data?.text) {
    throw new Error('The backend returned an empty answer. Please try again.');
  }
  return data.text;
}
