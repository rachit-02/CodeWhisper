// CodeWhisper page script.
// content.js adds this file to the page with a <script src> tag, so it runs
// in the page's own JavaScript world and can see window.monaco (the code
// editor) and LeetCode's own network requests. It does two jobs:
// - content.js asks for the code with a "CW_GET_CODE" message and this file
//   answers with a "CW_CODE" message.
// - It watches the results of Run / Submit and reports each finished one
//   with a "CW_RESULT" message (see the bottom of this file).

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

  // ---------- Run / Submit results ----------
  //
  // When you click Run or Submit, LeetCode sends your code, then keeps asking
  // ("polling") a check URL until the judge has finished:
  //   /submissions/detail/<number>/check/           after Submit
  //   /submissions/detail/runcode_<id>/check/       after Run
  // We watch copies of those responses (and of the code that was sent) and
  // pass the final result to content.js as a "CW_RESULT" message. LeetCode's
  // own requests and responses are never changed: we only read clones.

  const RESULT_TYPE = 'CW_RESULT';
  const CHECK_URL = /\/submissions\/detail\/([^/?#]+)\/check\/?/;
  const SEND_URL = /\/problems\/[^/]+\/(submit|interpret_solution)\/?/;
  const MAX_FIELD = 4000; // keep messages small: long outputs/errors are cut
  // The failing input is passed on whole (up to this size) so content.js can
  // tell its real size, e.g. "array of 100000 numbers". content.js shortens
  // it before anything is sent to the AI.
  const MAX_INPUT = 1000000;

  // The last code sent with Run and with Submit: { code, lang, dataInput }.
  const sent = { run: null, submit: null };
  // Check ids already reported (LeetCode polls the same id several times).
  const reported = new Set();

  const text = (value, max = MAX_FIELD) => {
    if (value === undefined || value === null) return '';
    const string = Array.isArray(value) ? value.join('\n') : String(value);
    return string.slice(0, max);
  };
  const count = (value) => (Number.isInteger(value) ? value : null);

  // Remembers the code (and custom test input) sent with Run or Submit.
  function rememberSent(url, body) {
    const match = SEND_URL.exec(url);
    if (!match || typeof body !== 'string') return;
    const data = JSON.parse(body);
    sent[match[1] === 'submit' ? 'submit' : 'run'] = {
      code: text(data.typed_code),
      lang: text(data.lang),
      dataInput: typeof data.data_input === 'string' ? data.data_input : '',
    };
  }

  // A Run sends all test cases as one text, each case taking the same number
  // of lines. Returns the lines of case number `index`.
  function testCaseInput(dataInput, total, index) {
    if (!dataInput) return '';
    const lines = dataInput.split('\n');
    if (!total || lines.length % total !== 0) return text(dataInput, MAX_INPUT);
    const perCase = lines.length / total;
    return text(lines.slice(index * perCase, (index + 1) * perCase).join('\n'), MAX_INPUT);
  }

  // Turns LeetCode's check response into the result content.js expects.
  function toResult(id, data) {
    const isRun = id.startsWith('runcode') || Array.isArray(data.code_answer);
    const code = (isRun ? sent.run : sent.submit) || {};
    const result = {
      kind: isRun ? 'run' : 'submit',
      status: text(data.status_msg),
      passed: count(data.total_correct),
      total: count(data.total_testcases),
      input: text(data.last_testcase || data.input_formatted || data.input, MAX_INPUT),
      expected: text(data.expected_output),
      output: text(data.code_output),
      stdout: text(data.std_output),
      error: text(data.full_compile_error || data.compile_error || data.full_runtime_error || data.runtime_error),
      code: code.code || '',
      lang: code.lang || text(data.lang),
    };

    if (isRun) {
      // For Run, "Accepted" only means the code ran; correct_answer tells
      // whether its outputs matched the expected ones.
      const outputs = data.code_answer || [];
      const expected = data.expected_code_answer || [];
      if (result.status === 'Accepted' && data.correct_answer === false) result.status = 'Wrong Answer';
      if (result.status === 'Wrong Answer') {
        // compare_result is like "101": one digit per test case, 0 = failed.
        let failing = String(data.compare_result || '').indexOf('0');
        if (failing === -1) failing = outputs.findIndex((output, i) => output !== expected[i]);
        if (failing === -1) failing = 0;
        result.input = testCaseInput(code.dataInput, result.total, failing);
        result.expected = text(expected[failing]);
        result.output = text(outputs[failing]);
        result.stdout = text((data.std_output_list || [])[failing]);
      } else if (!result.input) {
        result.input = text(code.dataInput, MAX_INPUT);
      }
    }
    return result;
  }

  // Called with every check response; reports each finished result once.
  function handleCheck(url, data) {
    const match = CHECK_URL.exec(url);
    if (!match || !data || data.state !== 'SUCCESS') return; // still judging
    const id = match[1];
    if (reported.has(id)) return;
    reported.add(id);
    window.postMessage({ type: RESULT_TYPE, result: toResult(id, data) }, location.origin);
  }

  const urlOf = (input) => (typeof input === 'string' ? input : input?.url || String(input || ''));

  // Wrap fetch: call the real one, return its promise unchanged, and read a
  // clone of the response on the side.
  const originalFetch = window.fetch;
  if (typeof originalFetch === 'function') {
    window.fetch = function (...args) {
      const promise = originalFetch.apply(this, args);
      try {
        const url = urlOf(args[0]);
        if (SEND_URL.test(url)) {
          const body = args[1]?.body;
          if (typeof body === 'string') rememberSent(url, body);
          else if (args[0] instanceof Request) args[0].clone().text().then((t) => rememberSent(url, t)).catch(() => {});
        }
        if (CHECK_URL.test(url)) {
          promise
            .then((response) => response.clone().json())
            .then((data) => handleCheck(url, data))
            .catch(() => {});
        }
      } catch (error) {
        // Watching must never break LeetCode's own request.
      }
      return promise;
    };
  }

  // Wrap XMLHttpRequest the same way (remember the URL in open, listen for
  // the response in send).
  const xhrUrls = new WeakMap();
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    try {
      xhrUrls.set(this, String(url));
    } catch (error) {
      // ignore
    }
    return originalOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (body) {
    try {
      const url = xhrUrls.get(this) || '';
      if (SEND_URL.test(url)) rememberSent(url, body);
      if (CHECK_URL.test(url)) {
        this.addEventListener('load', () => {
          try {
            const data = this.responseType === 'json' ? this.response : JSON.parse(this.responseText);
            handleCheck(url, data);
          } catch (error) {
            // not JSON; ignore
          }
        });
      }
    } catch (error) {
      // Watching must never break LeetCode's own request.
    }
    return originalSend.apply(this, arguments);
  };
})();
