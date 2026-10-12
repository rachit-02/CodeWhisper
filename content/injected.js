// CodeWhisper page script.
// content.js adds this file to the page with a <script src> tag, so it runs
// in the page's own JavaScript world and can see window.monaco (the code
// editor). content.js asks for the code with a "CW_GET_CODE" message and
// this file answers with a "CW_CODE" message.

(() => {
  // Do not set up twice if the script tag is ever added again.
  if (window.__cwInjected) return;
  window.__cwInjected = true;

  const REQUEST_TYPE = 'CW_GET_CODE';
  const RESPONSE_TYPE = 'CW_CODE';

  // The editor loads a little after the page does, so keep retrying for a
  // while. This must stay below the 2 second timeout in content.js.
  const WAIT_FOR_EDITOR = 1500;
  const RETRY_INTERVAL = 100;

  // On-screen size of an editor, used to prefer the big main editor.
  function areaOf(editor) {
    const rect = editor.getDomNode().getBoundingClientRect();
    return rect.width * rect.height;
  }

  // Finds the Monaco "model" (the text buffer) of the main code editor.
  // A page can have several models - other small editors, or leftovers
  // from a previous problem - so we cannot just take the first one.
  function findMainModel(editorSelectors) {
    const api = window.monaco && window.monaco.editor;
    if (!api) return null;

    // Preferred: look at the editors that are actually on the page.
    const editors = typeof api.getEditors === 'function' ? api.getEditors() : [];
    const usable = editors.filter((editor) => editor.getModel() && editor.getDomNode());

    // Keep only editors inside the main code area, if we can find it.
    let candidates = usable;
    for (const selector of editorSelectors) {
      const container = document.querySelector(selector);
      const inside = container
        ? usable.filter((editor) => container.contains(editor.getDomNode()))
        : [];
      if (inside.length) {
        candidates = inside;
        break;
      }
    }
    if (candidates.length) {
      // Of those, the biggest one on screen is the code editor.
      const biggest = candidates.reduce((a, b) => (areaOf(b) > areaOf(a) ? b : a));
      return biggest.getModel();
    }

    // Fallback (older Monaco without getEditors): choose from the raw models,
    // skipping plain-text ones and taking the most recently created.
    const models = api.getModels().filter((model) => !model.isDisposed());
    const codeModels = models.filter((model) => languageIdOf(model) !== 'plaintext');
    const pool = codeModels.length ? codeModels : models;
    return pool[pool.length - 1] || null;
  }

  // Monaco's id for the model's language, e.g. "java", "cpp", "mysql".
  function languageIdOf(model) {
    if (typeof model.getLanguageId === 'function') return model.getLanguageId();
    if (typeof model.getModeId === 'function') return model.getModeId(); // older Monaco
    return '';
  }

  function reply(requestId, payload) {
    window.postMessage({ type: RESPONSE_TYPE, requestId, ...payload }, location.origin);
  }

  function handleRequest(requestId, editorSelectors, startedAt) {
    let model = null;
    try {
      model = findMainModel(editorSelectors);
      if (model) {
        reply(requestId, { ok: true, code: model.getValue(), languageId: languageIdOf(model) });
        return;
      }
    } catch (error) {
      reply(requestId, { ok: false, error: error.message });
      return;
    }

    // No editor yet: try again shortly, or give up with a reason.
    if (Date.now() - startedAt < WAIT_FOR_EDITOR) {
      setTimeout(() => handleRequest(requestId, editorSelectors, startedAt), RETRY_INTERVAL);
    } else {
      const reason = window.monaco
        ? 'the Monaco editor has no code model yet'
        : 'window.monaco was not found on this page';
      reply(requestId, { ok: false, error: reason });
    }
  }

  window.addEventListener('message', (event) => {
    // Only accept requests that come from this same page.
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.type !== REQUEST_TYPE) return;

    const editorSelectors = Array.isArray(data.editorSelectors) ? data.editorSelectors : [];
    handleRequest(data.requestId, editorSelectors, Date.now());
  });
})();
