// CodeWhisper content script.
// Runs on every leetcode.com page, but only shows the "Explain" button
// and panel while the URL is a problem page (/problems/<slug>/...).

(() => {
  const BUTTON_ID = 'cw-explain-btn';
  const PANEL_ID = 'cw-panel';
  const OUTPUT_ID = 'cw-output';
  const LOG_PREFIX = '[CodeWhisper]';

  // Every LeetCode-specific selector lives here. When LeetCode changes its
  // layout, this is the only place that needs fixing. Where a value is a
  // list, the selectors are tried in order and the first match wins.
  const SELECTORS = {
    // Problem heading, e.g. "1. Two Sum"
    title: [
      'div.text-title-large a[href^="/problems/"]',
      'div.text-title-large',
      '[data-cy="question-title"]',
    ],
    // Container holding the problem statement
    description: [
      '[data-track-load="description_content"]',
      '[data-key="description-content"]',
      '.elfjS',
    ],
    // Buttons that might be the language dropdown. We only accept one whose
    // text is a known language name, so these can be fairly broad.
    languageButton: [
      '#editor button[aria-haspopup="dialog"]',
      '#editor button',
      '[data-track-load="code_editor"] button',
    ],
    // Area containing the main code editor (sent to injected.js so it can
    // tell the main editor apart from any other Monaco editors).
    editorContainer: ['#editor', '[data-track-load="code_editor"]'],
    // JSON blob Next.js embeds in the page; used as a fallback data source.
    nextData: '#__NEXT_DATA__',
  };

  // Language names exactly as LeetCode shows them in the dropdown.
  const KNOWN_LANGUAGES = new Set([
    'C++', 'Java', 'Python', 'Python3', 'C', 'C#', 'JavaScript', 'TypeScript',
    'PHP', 'Swift', 'Kotlin', 'Dart', 'Go', 'Ruby', 'Scala', 'Rust', 'Racket',
    'Erlang', 'Elixir', 'Bash', 'Pandas',
    'MySQL', 'MS SQL Server', 'Oracle', 'PostgreSQL',
  ]);

  // Languages that mean "this is a database problem". The plain "SQL" entry
  // only comes from the Monaco fallback below, when the exact dialect is unknown.
  const SQL_DIALECTS = new Set(['MySQL', 'MS SQL Server', 'Oracle', 'PostgreSQL', 'SQL']);

  // Fallback: turns an editor language id (Monaco's or LeetCode's) into a
  // display name, for when the dropdown button cannot be found.
  const LANGUAGE_ID_NAMES = {
    cpp: 'C++', java: 'Java', python: 'Python', python3: 'Python3', c: 'C',
    csharp: 'C#', javascript: 'JavaScript', typescript: 'TypeScript', php: 'PHP',
    swift: 'Swift', kotlin: 'Kotlin', dart: 'Dart', go: 'Go', golang: 'Go',
    ruby: 'Ruby', scala: 'Scala', rust: 'Rust', racket: 'Racket', scheme: 'Racket',
    erlang: 'Erlang', elixir: 'Elixir', shell: 'Bash', bash: 'Bash',
    pythondata: 'Pandas',
    mysql: 'MySQL', mssql: 'MS SQL Server', oraclesql: 'Oracle',
    pgsql: 'PostgreSQL', postgresql: 'PostgreSQL', sql: 'SQL',
  };

  // The three explanation levels shown as buttons in the panel.
  const LEVELS = [
    { id: 'hint', label: 'Hint' },
    { id: 'approach', label: 'Approach' },
    { id: 'full', label: 'Full walkthrough' },
  ];

  // Languages the explanation can be written in (value is sent to the backend).
  const EXPLANATION_LANGUAGES = [
    { id: 'english', label: 'English' },
    { id: 'hinglish', label: 'Hinglish' },
  ];

  const DEFAULT_OUTPUT = 'Pick a level above to get an explanation.';

  // Message types shared with content/injected.js.
  const CODE_REQUEST_TYPE = 'CW_GET_CODE';
  const CODE_RESPONSE_TYPE = 'CW_CODE';
  const CODE_TIMEOUT = 2000;

  // How often (ms) we check whether the URL changed. LeetCode is a
  // single-page app, so moving between problems does not reload the page
  // and this script is not run again - we have to notice it ourselves.
  const URL_CHECK_INTERVAL = 500;

  // Slug of the problem the panel is currently showing, e.g. "two-sum".
  let currentSlug = null;

  // Goes up by one on every level click, so a slow read that finishes after
  // a newer click (or after moving to another problem) can be ignored.
  let latestRequest = 0;

  // Explanation language chosen in the panel ("english" or "hinglish").
  let selectedLang = EXPLANATION_LANGUAGES[0].id;

  function warn(message) {
    console.warn(`${LOG_PREFIX} ${message}`);
  }

  // Returns the problem slug from the URL, or null if this is not a problem page.
  // "/problems/two-sum/description/" -> "two-sum"
  function getProblemSlug() {
    const match = location.pathname.match(/^\/problems\/([^/]+)/);
    return match ? match[1] : null;
  }

  // ---------- Reading the page ----------

  // Returns the first element matching any of the selectors, or null.
  function queryFirst(selectors) {
    for (const selector of selectors) {
      const node = document.querySelector(selector);
      if (node) return node;
    }
    return null;
  }

  // Tags that start a new line when HTML is turned into plain text.
  const BLOCK_TAGS = new Set([
    'P', 'PRE', 'DIV', 'UL', 'OL', 'LI', 'TABLE', 'TR', 'BLOCKQUOTE',
    'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  ]);
  const SKIPPED_TAGS = new Set(['IMG', 'SVG', 'STYLE', 'SCRIPT', 'BUTTON']);

  // Turns a DOM node into plain text. Unlike innerText this also works on
  // HTML that is not on screen, and it writes 10<sup>4</sup> as 10^4.
  function nodeToText(node, insidePre = false) {
    if (node.nodeType === Node.TEXT_NODE) {
      // Outside <pre>, line breaks in the HTML source are just spaces.
      return insidePre ? node.textContent : node.textContent.replace(/\s+/g, ' ');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const tag = node.tagName.toUpperCase();
    if (SKIPPED_TAGS.has(tag)) return '';
    if (tag === 'BR') return '\n';

    let text = '';
    for (const child of node.childNodes) {
      text += nodeToText(child, insidePre || tag === 'PRE');
    }

    if (tag === 'SUP') return `^${text}`;
    if (tag === 'SUB') return `_${text}`;
    if (tag === 'LI') return `\n- ${text.trim()}\n`;
    if (tag === 'TD' || tag === 'TH') return `${text} `;
    if (BLOCK_TAGS.has(tag)) return `\n${text}\n`;
    return text;
  }

  // Tidies whitespace: no trailing spaces, at most one blank line in a row.
  function cleanText(text) {
    return text
      .replace(/ /g, ' ')
      .split('\n')
      .map((line) => line.trimEnd())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  // Fallback data source: the JSON that Next.js embeds in the page. It
  // describes the problem the page was first loaded on, so after moving to
  // another problem without a reload it is stale - we only use entries
  // that belong to the current slug. Returns {} when nothing usable is found.
  function readNextDataQuestion(slug) {
    const question = {};
    try {
      const node = document.querySelector(SELECTORS.nextData);
      if (!node) return question;
      const data = JSON.parse(node.textContent);
      const queries = data?.props?.pageProps?.dehydratedState?.queries || [];
      for (const query of queries) {
        const found = query?.state?.data?.question;
        const forSlug = query?.queryKey?.[1]?.titleSlug || found?.titleSlug;
        if (found && forSlug === slug) Object.assign(question, found);
      }
    } catch (error) {
      warn(`Could not read __NEXT_DATA__: ${error.message}`);
    }
    return question;
  }

  // Title: the page heading, then __NEXT_DATA__, then the browser tab title.
  function readTitle(question) {
    const heading = queryFirst(SELECTORS.title);
    // "1. Two Sum" -> "Two Sum"
    const fromPage = heading?.textContent.trim().replace(/^\d+\.\s*/, '');
    if (fromPage) return fromPage;

    if (question.title) {
      warn('Title selector failed, used __NEXT_DATA__ instead.');
      return question.title;
    }

    // "Two Sum - LeetCode" -> "Two Sum"
    const fromTab = document.title.replace(/\s*[-|]\s*LeetCode.*$/i, '').trim();
    if (fromTab && !/^leetcode/i.test(fromTab)) {
      warn('Title selector failed, used the tab title instead.');
      return fromTab;
    }

    warn('Could not find the problem title. SELECTORS.title needs updating.');
    return '';
  }

  // Full problem statement as plain text: the page, then __NEXT_DATA__.
  function readStatement(question) {
    const container = queryFirst(SELECTORS.description);
    const fromPage = container ? cleanText(nodeToText(container)) : '';
    if (fromPage) return fromPage;

    if (question.content) {
      warn('Description selector failed, used __NEXT_DATA__ instead.');
      const doc = new DOMParser().parseFromString(question.content, 'text/html');
      return cleanText(nodeToText(doc.body));
    }

    warn(
      'Could not find the problem description. Open the Description tab and ' +
      'try again; if it still fails, SELECTORS.description needs updating.'
    );
    return '';
  }

  // Selected language: the dropdown button, then the editor's language id.
  function readLanguage(editorLanguageId) {
    for (const selector of SELECTORS.languageButton) {
      for (const button of document.querySelectorAll(selector)) {
        const text = button.textContent.trim();
        if (KNOWN_LANGUAGES.has(text)) return text;
      }
    }

    const fromEditor = LANGUAGE_ID_NAMES[editorLanguageId];
    if (fromEditor) {
      warn(
        `Language button not found, guessed "${fromEditor}" from the editor ` +
        `("${editorLanguageId}"). This cannot tell Python from Python3 or ` +
        'MS SQL Server from Oracle. SELECTORS.languageButton needs updating.'
      );
      return fromEditor;
    }

    warn('Could not detect the selected language. SELECTORS.languageButton needs updating.');
    return '';
  }

  // ---------- SQL problems ----------

  // Splits a database problem's statement into the task (plain words) and
  // the schema (table definitions + example tables). Statements look like:
  //
  //   Table: Person
  //   +-------------+---------+
  //   | Column Name | Type    |
  //   +-------------+---------+
  //   | personId    | int     |
  //   +-------------+---------+
  //   personId is the primary key for this table.
  //
  //   Write a solution to ...
  //
  //   Example 1:
  //   Input: ...
  function splitSqlStatement(statement) {
    const lines = statement.split('\n');
    const exampleStart = lines.findIndex((line) => /^Example\b/i.test(line.trim()));
    const head = exampleStart === -1 ? lines : lines.slice(0, exampleStart);
    const examples = exampleStart === -1 ? '' : cleanText(lines.slice(exampleStart).join('\n'));

    const tables = [];
    const taskLines = [];
    let table = null;      // table whose definition we are currently inside
    let pastGrid = false;  // true once we have seen that table's +---+ grid

    for (const rawLine of head) {
      const line = rawLine.trim();
      const isGridLine = line.startsWith('+') || line.startsWith('|');

      const nameMatch = line.match(/^Table:\s*`?([\w.]+)`?/i);
      if (nameMatch) {
        table = { name: nameMatch[1], columns: [], notes: [] };
        tables.push(table);
        pastGrid = false;
      } else if (table && isGridLine) {
        pastGrid = true;
        // "| personId | int |" -> ["personId", "int"]
        const cells = line.split('|').map((cell) => cell.trim()).filter(Boolean);
        const isHeader = /^column name$/i.test(cells[0] || '');
        if (line.startsWith('|') && !isHeader && cells.length >= 2) {
          table.columns.push({ name: cells[0], type: cells[1] });
        }
      } else if (table && pastGrid && line) {
        // Lines right under the grid describe keys and what a row means.
        table.notes.push(line);
      } else if (table && pastGrid) {
        table = null; // a blank line ends the table definition
      } else if (!isGridLine) {
        taskLines.push(rawLine);
      }
    }

    // Build the plain-text version that will be sent to the AI.
    const parts = tables.map((t) => [
      `Table ${t.name}`,
      ...t.columns.map((column) => `  ${column.name}: ${column.type}`),
      ...t.notes.map((note) => `  Note: ${note}`),
    ].join('\n'));
    if (examples) parts.push(examples);

    return {
      description: cleanText(taskLines.join('\n')),
      schema: { tables, examples, text: parts.join('\n\n') },
    };
  }

  // ---------- Editor code (via content/injected.js) ----------

  // Content scripts cannot see the page's JavaScript variables such as
  // window.monaco, so we add a <script> tag that runs inside the page and
  // talk to it with window.postMessage. Resolves to true once it has loaded.
  let pageScriptReady = null;
  function injectPageScript() {
    if (!pageScriptReady) {
      pageScriptReady = new Promise((resolve) => {
        const script = document.createElement('script');
        script.src = chrome.runtime.getURL('content/injected.js');
        script.onload = () => {
          script.remove();
          resolve(true);
        };
        script.onerror = () => resolve(false);
        (document.head || document.documentElement).appendChild(script);
      });
    }
    return pageScriptReady;
  }

  // Asks injected.js for the editor contents. Always resolves (never throws)
  // to { code, languageId }; both are '' if the editor could not be read.
  async function requestEditorCode() {
    const empty = { code: '', languageId: '' };

    let loaded = false;
    try {
      loaded = await injectPageScript();
    } catch (error) {
      // Happens when the extension was reloaded but the tab was not.
      warn(`Could not load injected.js (${error.message}). Refresh the page.`);
      return empty;
    }
    if (!loaded) {
      warn('Could not load injected.js. Check web_accessible_resources in manifest.json.');
      return empty;
    }

    return new Promise((resolve) => {
      const requestId = `${Date.now()}-${Math.random()}`;

      const timer = setTimeout(() => {
        window.removeEventListener('message', onMessage);
        warn('Timed out waiting for the editor code (2s).');
        resolve(empty);
      }, CODE_TIMEOUT);

      function onMessage(event) {
        // Only accept answers from this page, for this request.
        if (event.source !== window) return;
        const data = event.data;
        if (!data || data.type !== CODE_RESPONSE_TYPE || data.requestId !== requestId) return;

        clearTimeout(timer);
        window.removeEventListener('message', onMessage);
        if (!data.ok) {
          warn(`Could not read the editor code: ${data.error}`);
          resolve(empty);
          return;
        }
        resolve({ code: data.code, languageId: data.languageId });
      }

      window.addEventListener('message', onMessage);
      window.postMessage(
        { type: CODE_REQUEST_TYPE, requestId, editorSelectors: SELECTORS.editorContainer },
        location.origin
      );
    });
  }

  // ---------- Everything together ----------

  // Reads everything we know about the current problem, fresh from the page
  // each time (nothing is cached, so it is always for the problem on screen).
  // Missing pieces come back as '' with a console warning; it never throws.
  //
  // Returns { slug, title, description, language, code, problemType, schema }
  //   problemType: "dsa" or "sql"
  //   schema: null for "dsa"; { tables, examples, text } for "sql"
  async function getProblemContext() {
    const slug = getProblemSlug();
    const question = readNextDataQuestion(slug);
    const editor = await requestEditorCode();

    const title = readTitle(question);
    const statement = readStatement(question);
    const language = readLanguage(editor.languageId);

    const isSql = SQL_DIALECTS.has(language) || question.categoryTitle === 'Database';
    let description = statement;
    let schema = null;
    if (isSql) {
      ({ description, schema } = splitSqlStatement(statement));
      if (statement && schema.tables.length === 0) {
        warn('This looks like a SQL problem but no "Table: ..." definitions were found.');
      }
    }

    return {
      slug,
      title,
      description,
      language,
      code: editor.code,
      problemType: isSql ? 'sql' : 'dsa',
      schema,
    };
  }

  // ---------- Panel ----------

  // Small helper to create an element with a class and optional text.
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function createButton() {
    const button = el('button', '', 'Explain');
    button.id = BUTTON_ID;
    button.type = 'button';
    button.addEventListener('click', togglePanel);
    return button;
  }

  function createPanel() {
    const panel = el('div');
    panel.id = PANEL_ID;

    // Header: title + explanation language + close button
    const header = el('div', 'cw-header');
    header.appendChild(el('span', 'cw-title', 'CodeWhisper'));
    const langSelect = el('select', 'cw-lang');
    langSelect.title = 'Explanation language';
    for (const lang of EXPLANATION_LANGUAGES) {
      const option = el('option', '', lang.label);
      option.value = lang.id;
      langSelect.appendChild(option);
    }
    langSelect.value = selectedLang;
    langSelect.addEventListener('change', () => {
      selectedLang = langSelect.value;
    });
    header.appendChild(langSelect);
    const close = el('button', 'cw-close', '×');
    close.type = 'button';
    close.title = 'Close';
    close.addEventListener('click', togglePanel);
    header.appendChild(close);

    // Level buttons: Hint / Approach / Full walkthrough
    const levels = el('div', 'cw-levels');
    for (const level of LEVELS) {
      const button = el('button', 'cw-level', level.label);
      button.type = 'button';
      button.dataset.level = level.id;
      button.addEventListener('click', () => onLevelClick(level));
      levels.appendChild(button);
    }

    // Output area where the explanation text will go
    const output = el('div', '', DEFAULT_OUTPUT);
    output.id = OUTPUT_ID;

    panel.append(header, levels, output);
    return panel;
  }

  function togglePanel() {
    const panel = document.getElementById(PANEL_ID);
    if (panel) panel.classList.toggle('cw-open');
  }

  // Shows text in the output area. state is '' (normal), 'loading' or 'error'.
  function setOutput(text, state = '') {
    const output = document.getElementById(OUTPUT_ID);
    if (!output) return;
    output.textContent = text;
    output.classList.remove('cw-answer');
    output.classList.toggle('cw-loading', state === 'loading');
    output.classList.toggle('cw-error', state === 'error');
  }

  // Shows the AI's answer with formatting (bold, lists, code boxes).
  // cwRenderAnswer lives in content/render.js and never inserts raw HTML.
  function showAnswer(text) {
    const output = document.getElementById(OUTPUT_ID);
    if (!output) return;
    setOutput('');
    output.classList.add('cw-answer');
    cwRenderAnswer(output, text);
    output.scrollTop = 0;
  }

  // Greys out the level buttons while an explanation is on its way.
  function setBusy(busy) {
    for (const button of document.querySelectorAll(`#${PANEL_ID} .cw-level`)) {
      button.disabled = busy;
    }
  }

  // Asks the background script (background.js) to call the backend.
  // Resolves to the explanation text; throws an Error with a message that
  // can be shown to the user.
  async function requestExplanation(context, level) {
    let response;
    try {
      response = await chrome.runtime.sendMessage({
        type: 'CW_EXPLAIN',
        payload: {
          title: context.title,
          description: context.description,
          code: context.code,
          language: context.language,
          problemType: context.problemType,
          schema: context.schema ? context.schema.text : '',
          level: level.id,
          lang: selectedLang,
        },
      });
    } catch (error) {
      // Happens when the extension was reloaded but this tab was not.
      throw new Error('CodeWhisper was updated or reloaded. Refresh this page and try again.');
    }
    if (!response) throw new Error('No answer from the extension. Reload it in chrome://extensions.');
    if (!response.ok) throw new Error(response.error);
    return response.text;
  }

  async function onLevelClick(level) {
    // Highlight the clicked level button
    for (const button of document.querySelectorAll(`#${PANEL_ID} .cw-level`)) {
      button.classList.toggle('cw-active', button.dataset.level === level.id);
    }

    const request = ++latestRequest;
    // True if a newer click happened, or the user moved to another problem,
    // while we were waiting - the result is then no longer wanted.
    const isStale = (slug) => request !== latestRequest || slug !== getProblemSlug();

    setBusy(true);
    setOutput('Reading the page...', 'loading');

    try {
      const context = await getProblemContext();
      if (isStale(context.slug)) return;
      console.log(`${LOG_PREFIX} ${level.label} requested with context:`, context);

      if (!context.title && !context.description) {
        throw new Error(
          'Could not read the problem from this page. Open the Description tab and try again.'
        );
      }

      setOutput(`Thinking about your ${level.label.toLowerCase()}...`, 'loading');
      const text = await requestExplanation(context, level);
      if (isStale(context.slug)) return;
      showAnswer(text);
    } catch (error) {
      if (request !== latestRequest) return;
      warn(error.message);
      setOutput(error.message, 'error');
    } finally {
      // Only the newest request may switch the buttons back on.
      if (request === latestRequest) setBusy(false);
    }
  }

  // Clears the output and the selected level (used when the problem changes).
  function resetPanel() {
    latestRequest++; // drop any request still in progress for the old problem
    setBusy(false);
    setOutput(DEFAULT_OUTPUT);
    for (const button of document.querySelectorAll(`#${PANEL_ID} .cw-level`)) {
      button.classList.remove('cw-active');
    }
  }

  // Adds the button and panel if they are missing. Safe to call repeatedly:
  // LeetCode sometimes re-renders the page and could remove our elements.
  function ensureUI() {
    if (!document.getElementById(BUTTON_ID)) document.body.appendChild(createButton());
    if (!document.getElementById(PANEL_ID)) document.body.appendChild(createPanel());
  }

  function removeUI() {
    document.getElementById(BUTTON_ID)?.remove();
    document.getElementById(PANEL_ID)?.remove();
  }

  // Makes the UI match the current URL: show it on problem pages,
  // hide it everywhere else, and reset it when the problem changes.
  function syncWithPage() {
    const slug = getProblemSlug();
    if (!slug) {
      removeUI();
      currentSlug = null;
      return;
    }
    ensureUI();
    if (slug !== currentSlug) {
      currentSlug = slug;
      resetPanel();
    }
  }

  syncWithPage();
  setInterval(syncWithPage, URL_CHECK_INTERVAL);
})();
