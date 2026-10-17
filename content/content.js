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
    // Class LeetCode puts on <html> while its dark mode is on (for the
    // "Match LeetCode" theme).
    darkModeClass: 'dark',

    // ----- Run / Submit results (only for the fallback: normally results
    // are read from LeetCode's network responses by injected.js) -----
    // The Run and Submit buttons; a click on one starts watching the page.
    runButton: ['[data-e2e-locator="console-run-button"]'],
    submitButton: ['[data-e2e-locator="console-submit-button"]'],
    // The result heading, e.g. "Wrong Answer" (after Submit, then after Run).
    resultStatus: ['[data-e2e-locator="submission-result"]', '[data-e2e-locator="console-result"]'],
    // Labels shown above the failing case's values in the result panel.
    resultLabels: { input: ['Input', 'Last Executed Input'], output: ['Output'], expected: ['Expected'] },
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

  // The three explanation levels shown as buttons in the panel. `command`
  // is the keyboard shortcut's name in manifest.json.
  const LEVELS = [
    { id: 'hint', label: 'Hint', command: 'cw-hint' },
    { id: 'approach', label: 'Approach', command: 'cw-approach' },
    { id: 'full', label: 'Full walkthrough', command: 'cw-full' },
  ];
  const STOP_COMMAND = 'cw-stop';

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

  // User settings (language, voice, speed, auto-play, theme...), see
  // utils/settings.js. Loaded from chrome.storage.sync at start and kept up
  // to date when they change in the popup, the panel or another tab.
  let settings = cwDefaultSettings();

  // ---------- Voice ----------

  // Said once instead of reading out code blocks.
  const CODE_SPOKEN_TEXT = 'The full code is shown below.';

  // What the voice reads for the answer on screen: [{ text, element }].
  let speechItems = [];

  // Level of the answer on screen (used by the Regenerate button).
  let activeLevel = null;

  // Explanation language of the answer on screen; the voice is chosen for it.
  let answerLang = 'english';

  // One-time tip shown when no Indian voice is installed. Its dismissal is
  // remembered in chrome.storage.local. Starts true so it never flashes
  // before the saved value has loaded.
  const TIP_STORAGE_KEY = 'cwIndianVoiceTipDismissed';
  let tipDismissed = true;
  let voicesLoaded = false;

  // ---------- Layout (remembered in chrome.storage.local) ----------

  const PANEL_RECT_KEY = 'cwPanelRect'; // { left, top, width, height } once moved/resized
  const BUTTON_POS_KEY = 'cwButtonPos'; // { left, top } once the Explain button is moved
  let panelRect = null; // null = default position (bottom-right corner)
  let buttonPos = null;

  const EDGE_GAP = 8; // keep at least this many pixels between our UI and the window edge
  const MIN_PANEL_WIDTH = 320;
  const MIN_PANEL_HEIGHT = 220;
  const DRAG_THRESHOLD = 4; // a press that moves less than this is a click, not a drag

  // Keyboard shortcuts as the user has them, e.g. { 'cw-hint': 'Alt+Shift+H' }.
  let shortcuts = {};

  // ---------- "Why did it fail?" ----------

  // Results that count as a failure, named exactly as LeetCode shows them.
  const FAILURE_STATUSES = [
    'Wrong Answer',
    'Time Limit Exceeded',
    'Memory Limit Exceeded',
    'Runtime Error',
    'Compile Error',
    'Output Limit Exceeded',
  ];

  // The two extra modes. They work like the levels, but need a failed result.
  const MISTAKE_LEVEL = { id: 'mistake', label: 'Why did it fail?', loading: 'Looking at why it failed' };
  const FIX_LEVEL = { id: 'mistake_fix', label: 'Fixed code', loading: 'Fixing your code' };

  const RESULT_MESSAGE_TYPE = 'CW_RESULT'; // sent by content/injected.js
  const SUCCESS_TOAST_DURATION = 6000; // the "Accepted!" toast hides itself after this (ms)
  const DOM_RESULT_TIMEOUT = 30000; // stop watching the page this long after Run/Submit (ms)
  const NETWORK_GRACE = 2500; // wait this long for the network result before reading the page (ms)
  const TOAST_ID = 'cw-toast';

  // The latest failed Run/Submit on this problem, or null. Cleared when you
  // move to another problem or a later run is accepted.
  let lastFailure = null;
  // The page watch started by the latest Run/Submit click (DOM fallback).
  let domWatch = null;
  let toastTimer = null;
  // True while an answer is being fetched (buttons are greyed out).
  let isBusy = false;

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

  // ---------- Small helpers ----------

  // Creates an element with a class and optional text.
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  // Finds an element inside our panel.
  function part(selector) {
    return document.querySelector(`#${PANEL_ID} ${selector}`);
  }

  function getPanel() {
    return document.getElementById(PANEL_ID);
  }

  // A button with visible text and a label for screen readers.
  function smallButton(className, text, ariaLabel, onClick) {
    const button = el('button', className, text);
    button.type = 'button';
    button.setAttribute('aria-label', ariaLabel || text);
    button.title = ariaLabel || text;
    button.addEventListener('click', onClick);
    return button;
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), Math.max(min, max));
  }

  // ---------- Explain button ----------

  function createButton() {
    const button = el('button', '', 'Explain');
    button.id = BUTTON_ID;
    button.type = 'button';
    button.title = 'Open CodeWhisper (drag to move)';
    button.setAttribute('aria-label', 'Open CodeWhisper');
    button.setAttribute('aria-controls', PANEL_ID);
    button.setAttribute('aria-expanded', 'false');

    // After a drag, the browser still fires a click: ignore that one.
    let justDragged = false;
    button.addEventListener('click', () => {
      if (justDragged) {
        justDragged = false;
        return;
      }
      togglePanel({ focus: true });
    });

    makeDraggable(button, button, {
      onEnd: () => {
        justDragged = true;
        setTimeout(() => (justDragged = false), 0);
        const rect = button.getBoundingClientRect();
        buttonPos = { left: Math.round(rect.left), top: Math.round(rect.top) };
        saveLocal(BUTTON_POS_KEY, buttonPos);
        positionToast(); // a toast follows the button
      },
    });
    return button;
  }

  // Puts the Explain button where the user left it (kept inside the window).
  function applyButtonPos() {
    const button = document.getElementById(BUTTON_ID);
    if (!button) return;
    if (!buttonPos) {
      Object.assign(button.style, { left: '', top: '', right: '', bottom: '' });
      return;
    }
    const left = clamp(buttonPos.left, EDGE_GAP, window.innerWidth - button.offsetWidth - EDGE_GAP);
    const top = clamp(buttonPos.top, EDGE_GAP, window.innerHeight - button.offsetHeight - EDGE_GAP);
    Object.assign(button.style, { left: `${left}px`, top: `${top}px`, right: 'auto', bottom: 'auto' });
  }

  // ---------- Dragging and resizing ----------

  // Lets the user drag `target` around by pressing on `handle`. A press that
  // barely moves stays a normal click. `ignore(element)` can exclude parts
  // of the handle (e.g. buttons in the panel header).
  function makeDraggable(handle, target, { onStart, onEnd, ignore } = {}) {
    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || (ignore && ignore(event.target))) return;
      const start = target.getBoundingClientRect();
      const startX = event.clientX;
      const startY = event.clientY;
      let dragging = false;

      const onMove = (moveEvent) => {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;
        if (!dragging) {
          if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
          dragging = true;
          target.classList.add('cw-dragging');
          onStart?.();
        }
        moveEvent.preventDefault(); // no text selection while dragging
        const left = clamp(start.left + dx, EDGE_GAP, window.innerWidth - start.width - EDGE_GAP);
        const top = clamp(start.top + dy, EDGE_GAP, window.innerHeight - start.height - EDGE_GAP);
        Object.assign(target.style, { left: `${left}px`, top: `${top}px`, right: 'auto', bottom: 'auto' });
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        if (!dragging) return;
        target.classList.remove('cw-dragging');
        onEnd?.();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
  }

  // Switches the panel from its default corner position to explicit
  // left/top/width/height, so it can be moved and resized freely.
  function pinPanelRect() {
    const panel = getPanel();
    if (!panel || panelRect) return;
    const rect = panel.getBoundingClientRect();
    const minimized = panel.classList.contains('cw-minimized');
    panelRect = {
      left: Math.round(rect.left),
      top: Math.round(rect.top),
      width: Math.round(rect.width),
      // A minimized panel is only a header tall; remember a useful height instead.
      height: Math.round(minimized ? Math.min(520, window.innerHeight * 0.7) : rect.height),
    };
    applyPanelRect();
  }

  // Keeps a remembered rect inside the current window (without changing what
  // is saved, so the original place comes back when the window grows again).
  function fitPanelRect(rect) {
    const maxWidth = window.innerWidth - 2 * EDGE_GAP;
    const maxHeight = window.innerHeight - 2 * EDGE_GAP;
    const width = clamp(rect.width, Math.min(MIN_PANEL_WIDTH, maxWidth), maxWidth);
    const height = clamp(rect.height, Math.min(MIN_PANEL_HEIGHT, maxHeight), maxHeight);
    return {
      width,
      height,
      left: clamp(rect.left, EDGE_GAP, window.innerWidth - width - EDGE_GAP),
      top: clamp(rect.top, EDGE_GAP, window.innerHeight - height - EDGE_GAP),
    };
  }

  function applyPanelRect() {
    const panel = getPanel();
    if (!panel) return;
    if (!panelRect) {
      panel.classList.remove('cw-custom-rect');
      Object.assign(panel.style, { left: '', top: '', right: '', bottom: '', width: '', height: '' });
      return;
    }
    const rect = fitPanelRect(panelRect);
    panel.classList.add('cw-custom-rect');
    Object.assign(panel.style, {
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      right: 'auto',
      bottom: 'auto',
    });
  }

  // Remembers where the panel is now (after a drag or resize).
  function savePanelRect() {
    const panel = getPanel();
    if (!panel || !panelRect) return;
    const rect = panel.getBoundingClientRect();
    panelRect.left = Math.round(rect.left);
    panelRect.top = Math.round(rect.top);
    if (!panel.classList.contains('cw-minimized')) {
      panelRect.width = Math.round(rect.width);
      panelRect.height = Math.round(rect.height);
    }
    saveLocal(PANEL_RECT_KEY, panelRect);
  }

  // Double-click on the header: back to the default corner and size.
  function resetPanelRect() {
    panelRect = null;
    applyPanelRect();
    removeLocal(PANEL_RECT_KEY);
  }

  // Drag the bottom-right corner to resize the panel.
  function makeResizable(handle) {
    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      pinPanelRect();
      const panel = getPanel();
      const start = panel.getBoundingClientRect();
      const startX = event.clientX;
      const startY = event.clientY;

      const onMove = (moveEvent) => {
        moveEvent.preventDefault();
        const maxWidth = window.innerWidth - start.left - EDGE_GAP;
        const maxHeight = window.innerHeight - start.top - EDGE_GAP;
        const width = clamp(start.width + moveEvent.clientX - startX, MIN_PANEL_WIDTH, maxWidth);
        const height = clamp(start.height + moveEvent.clientY - startY, MIN_PANEL_HEIGHT, maxHeight);
        panel.style.width = `${width}px`;
        panel.style.height = `${height}px`;
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        savePanelRect();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
  }

  // chrome.storage.local helpers that never throw (e.g. after the extension
  // was reloaded and this page was not).
  function saveLocal(key, value) {
    try {
      chrome.storage.local.set({ [key]: value }).catch(() => {});
    } catch (error) {
      // extension context gone; nothing to save to
    }
  }

  function removeLocal(key) {
    try {
      chrome.storage.local.remove(key).catch(() => {});
    } catch (error) {
      // extension context gone
    }
  }

  // ---------- Panel ----------

  function createPanel() {
    const panel = el('div');
    panel.id = PANEL_ID;
    panel.setAttribute('role', 'region');
    panel.setAttribute('aria-label', 'CodeWhisper');
    panel.addEventListener('keydown', onPanelKeyDown);

    // Header: title + auto-play + explanation language + minimize + close.
    // Drag it to move the panel; double-click it to reset the position.
    const header = el('div', 'cw-header');
    header.title = 'Drag to move, double-click to reset position';
    header.appendChild(el('span', 'cw-title', 'CodeWhisper'));

    const autoPlay = el('label', 'cw-autoplay');
    autoPlay.title = 'Read new answers aloud automatically';
    const autoPlayBox = el('input');
    autoPlayBox.type = 'checkbox';
    autoPlayBox.addEventListener('change', () => changeSetting('autoPlay', autoPlayBox.checked));
    autoPlay.append(autoPlayBox, document.createTextNode(' Auto-play voice'));
    header.appendChild(autoPlay);

    const langSelect = el('select', 'cw-lang');
    langSelect.title = 'Explanation language';
    langSelect.setAttribute('aria-label', 'Explanation language');
    for (const lang of CW_EXPLANATION_LANGUAGES) {
      const option = el('option', '', lang.label);
      option.value = lang.id;
      langSelect.appendChild(option);
    }
    langSelect.addEventListener('change', () => changeSetting('lang', langSelect.value));
    header.appendChild(langSelect);

    const windowButtons = el('div', 'cw-window-buttons');
    const minimize = smallButton('cw-minimize', '–', 'Minimize panel', toggleMinimized);
    minimize.setAttribute('aria-expanded', 'true');
    windowButtons.append(minimize, smallButton('cw-close', '×', 'Close panel', () => closePanel({ focusButton: true })));
    header.appendChild(windowButtons);

    const isControl = (node) => Boolean(node.closest('button, select, input, label, option'));
    makeDraggable(header, panel, { ignore: isControl, onStart: pinPanelRect, onEnd: savePanelRect });
    header.addEventListener('dblclick', (event) => {
      if (!isControl(event.target)) resetPanelRect();
    });

    // Level buttons: Hint / Approach / Full walkthrough
    const levels = el('div', 'cw-levels');
    levels.setAttribute('role', 'group');
    levels.setAttribute('aria-label', 'Explanation level');
    for (const level of LEVELS) {
      const button = smallButton('cw-level', level.label, level.label, () => onLevelClick(level));
      button.dataset.level = level.id;
      levels.appendChild(button);
    }

    // "Why did it fail?": enabled once a Run/Submit on this problem fails.
    const mistakeRow = el('div', 'cw-mistake-row');
    const mistake = smallButton('cw-mistake', '❌ Why did it fail?', 'Why did it fail?', () => onLevelClick(MISTAKE_LEVEL));
    mistake.disabled = true;
    mistakeRow.appendChild(mistake);

    // Output area where the explanation text will go. Screen readers announce
    // changes to it (aria-live).
    const output = el('div', '', DEFAULT_OUTPUT);
    output.id = OUTPUT_ID;
    output.setAttribute('aria-live', 'polite');
    output.tabIndex = 0; // so keyboard users can scroll long answers

    const resize = el('div', 'cw-resize');
    resize.setAttribute('aria-hidden', 'true');
    resize.title = 'Drag to resize';
    makeResizable(resize);

    panel.append(header, levels, mistakeRow, output, createFooter(), resize);
    return panel;
  }

  // Footer under the answer: "cached" row and the voice controls.
  // Hidden until an answer is shown.
  function createFooter() {
    const footer = el('div', 'cw-footer');

    const cacheRow = el('div', 'cw-cache-row');
    cacheRow.append(
      el('span', 'cw-cached-label', 'cached'),
      smallButton('cw-regenerate', '↻ Regenerate', 'Ask the AI for a fresh answer', () => {
        if (activeLevel) onLevelClick(activeLevel, { regenerate: true });
      })
    );

    // Under a "Why did it fail?" answer: ask for the code with the bug fixed.
    const fixRow = el('div', 'cw-fix-row');
    fixRow.appendChild(
      smallButton('cw-fix', '🛠 Show fixed code', 'Show my code with this bug fixed', () => onLevelClick(FIX_LEVEL))
    );

    const voice = el('div', 'cw-voice');
    voice.setAttribute('role', 'group');
    voice.setAttribute('aria-label', 'Voice controls');
    voice.append(
      smallButton('cw-play', '▶ Play', 'Play voice', onPlayPauseClick),
      smallButton('cw-stop', '■ Stop', 'Stop voice', stopSpeaking),
      smallButton('cw-replay', '↺ Replay', 'Read again from the start', startSpeaking)
    );
    const speeds = el('div', 'cw-speeds');
    speeds.setAttribute('role', 'group');
    speeds.setAttribute('aria-label', 'Reading speed');
    for (const speed of CW_SPEEDS) {
      const button = smallButton('cw-speed', `${speed}x`, `Speed ${speed}x`, () => changeSetting('speed', speed));
      button.dataset.speed = String(speed);
      speeds.appendChild(button);
    }
    voice.appendChild(speeds);

    // Voice picker (filled in by fillVoiceSelect once voices have loaded)
    const voicePicker = el('div', 'cw-voice-picker');
    const voiceSelect = el('select', 'cw-voice-select');
    voiceSelect.title = 'Voice used to read answers';
    voiceSelect.setAttribute('aria-label', 'Voice');
    voiceSelect.addEventListener('change', () => changeSetting('voiceURI', voiceSelect.value));
    const showAll = el('label', 'cw-show-all');
    showAll.title = 'Also list installed voices in other languages';
    const showAllBox = el('input');
    showAllBox.type = 'checkbox';
    showAllBox.addEventListener('change', () => changeSetting('showAllVoices', showAllBox.checked));
    showAll.append(showAllBox, document.createTextNode(' Show all voices'));
    voicePicker.append(el('span', '', 'Voice'), voiceSelect, showAll);

    // Shown when the picked voice is an online one, which is silent on some computers.
    const voiceHint = smallButton('cw-voice-hint', 'No sound? Try a different voice', '', openVoiceSelect);

    // One-time tip when no Indian voice is installed.
    const tip = el('div', 'cw-voice-tip');
    tip.append(
      el(
        'span',
        '',
        'Install English (India) or Hindi voices in Windows Settings → Time & language → ' +
          'Speech for a more natural Indian accent.'
      ),
      smallButton('cw-tip-dismiss', 'Dismiss', 'Dismiss this tip', dismissVoiceTip)
    );

    footer.append(cacheRow, fixRow, voice, voiceHint, voicePicker, tip, el('div', 'cw-voice-note'));
    return footer;
  }

  function isPanelOpen() {
    return Boolean(getPanel()?.classList.contains('cw-open'));
  }

  // Opens the panel (and expands it if minimized). With focus: true, the
  // keyboard focus moves into the panel (used when opened by click/Enter,
  // not by shortcuts, so typing in the editor is not interrupted).
  function openPanel({ focus = false } = {}) {
    const panel = getPanel();
    if (!panel) return;
    panel.classList.add('cw-open');
    setMinimized(false);
    document.getElementById(BUTTON_ID)?.setAttribute('aria-expanded', 'true');
    if (focus) (part('.cw-level.cw-active') || part('.cw-level'))?.focus();
  }

  function closePanel({ focusButton = false } = {}) {
    const panel = getPanel();
    if (!panel) return;
    panel.classList.remove('cw-open');
    stopSpeaking();
    const button = document.getElementById(BUTTON_ID);
    button?.setAttribute('aria-expanded', 'false');
    if (focusButton) button?.focus();
  }

  function togglePanel({ focus = false } = {}) {
    if (isPanelOpen()) closePanel();
    else openPanel({ focus });
  }

  function setMinimized(minimized) {
    const panel = getPanel();
    if (!panel) return;
    panel.classList.toggle('cw-minimized', minimized);
    const button = part('.cw-minimize');
    if (button) {
      button.textContent = minimized ? '□' : '–';
      const label = minimized ? 'Expand panel' : 'Minimize panel';
      button.setAttribute('aria-label', label);
      button.title = label;
      button.setAttribute('aria-expanded', String(!minimized));
    }
  }

  function toggleMinimized() {
    setMinimized(!getPanel()?.classList.contains('cw-minimized'));
  }

  // Escape closes the panel (only when focus is inside it, so LeetCode's own
  // use of Escape in the editor is not affected).
  function onPanelKeyDown(event) {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    closePanel({ focusButton: true });
  }

  // Shows a status or error message (never read aloud). state is '' (normal),
  // 'loading' (adds the animated "thinking" dots) or 'error'.
  function setOutput(text, state = '') {
    const output = document.getElementById(OUTPUT_ID);
    if (!output) return;
    output.textContent = text;
    output.classList.remove('cw-answer');
    output.classList.toggle('cw-loading', state === 'loading');
    output.classList.toggle('cw-error', state === 'error');
    output.setAttribute('aria-busy', String(state === 'loading'));
    if (state === 'loading') {
      const dots = el('span', 'cw-thinking');
      dots.setAttribute('aria-hidden', 'true');
      dots.append(el('span', 'cw-dot'), el('span', 'cw-dot'), el('span', 'cw-dot'));
      output.appendChild(dots);
    }
    speechItems = [];
    part('.cw-footer')?.classList.remove('cw-visible');
  }

  // Error message plus a "Refresh page" button, for when the extension was
  // reloaded or updated and this tab still runs the old copy.
  function showRefreshNeeded(message) {
    setOutput(message, 'error');
    const button = smallButton('cw-refresh', 'Refresh page', 'Refresh this page', () => location.reload());
    document.getElementById(OUTPUT_ID)?.appendChild(button);
  }

  // Something worth trying again: the AI took too long (no message given),
  // or `message` explains it (offline, server down). Shows a Retry button.
  function showRetry(level, options, message = '') {
    if (message) {
      setOutput(message, 'error');
    } else {
      setOutput('Taking longer than usual… The AI did not answer in time. This can happen when it is busy.', 'loading');
      // No animated dots: nothing is loading any more.
      document.querySelector(`#${OUTPUT_ID} .cw-thinking`)?.remove();
      document.getElementById(OUTPUT_ID)?.setAttribute('aria-busy', 'false');
    }
    const button = smallButton('cw-refresh', '↻ Retry', 'Try again', () => onLevelClick(level, options));
    document.getElementById(OUTPUT_ID)?.appendChild(button);
  }

  // The daily limit on the shared key was reached: say where to add an own key.
  function showDailyLimit(message) {
    setOutput(message, 'error');
    const where = el('p', 'cw-help', 'Settings: click the CodeWhisper icon in the Chrome toolbar, then "Use my own Gemini API key".');
    document.getElementById(OUTPUT_ID)?.appendChild(where);
  }

  // Shows the AI's answer with formatting (bold, lists, code boxes), then
  // reads it aloud if auto-play is on. cwRenderAnswer lives in
  // content/render.js and never inserts raw HTML.
  function showAnswer(text, { cached }) {
    const output = document.getElementById(OUTPUT_ID);
    if (!output) return;
    setOutput('');
    output.classList.add('cw-answer');
    cwRenderAnswer(output, text);
    output.scrollTop = 0;

    speechItems = buildSpeechItems(output);
    part('.cw-footer')?.classList.add('cw-visible');
    part('.cw-cache-row')?.classList.toggle('cw-visible', cached);
    part('.cw-fix-row')?.classList.toggle('cw-visible', activeLevel === MISTAKE_LEVEL);
    setVoiceNote('');
    updateVoiceControls(cwSpeech.getState());

    if (settings.autoPlay) startSpeaking();
  }

  // ---------- Settings ----------

  // A setting was changed in the panel: use it now and save it (the popup
  // and other tabs then update through chrome.storage.onChanged).
  function changeSetting(name, value) {
    applySettings({ [name]: value });
    cwSaveSetting(name, value);
  }

  // Makes the panel and voice match the given (changed) settings.
  function applySettings(changed) {
    Object.assign(settings, changed);
    if ('voiceURI' in changed) cwSpeech.setPreferredVoice(settings.voiceURI);
    if ('speed' in changed) cwSpeech.setRate(settings.speed); // applies from the next sentence
    if ('theme' in changed) applyTheme();
    if ('voiceURI' in changed || 'showAllVoices' in changed) fillVoiceSelect();
    updateSettingControls();
  }

  // Puts the current settings into the panel's controls.
  function updateSettingControls() {
    const lang = part('.cw-lang');
    if (lang) lang.value = settings.lang;
    const autoPlay = part('.cw-autoplay input');
    if (autoPlay) autoPlay.checked = settings.autoPlay;
    for (const button of document.querySelectorAll(`#${PANEL_ID} .cw-speed`)) {
      const active = Number(button.dataset.speed) === settings.speed;
      button.classList.toggle('cw-active', active);
      button.setAttribute('aria-pressed', String(active));
    }
  }

  // Light or dark panel. "Match LeetCode" follows the class LeetCode puts on
  // <html> in dark mode (watched live by watchLeetCodeTheme).
  function applyTheme() {
    let theme = settings.theme;
    if (theme === 'leetcode') {
      theme = document.documentElement.classList.contains(SELECTORS.darkModeClass) ? 'dark' : 'light';
    }
    getPanel()?.classList.toggle('cw-theme-light', theme === 'light');
  }

  function watchLeetCodeTheme() {
    new MutationObserver(() => {
      if (settings.theme === 'leetcode') applyTheme();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  }

  // ---------- Keyboard shortcuts ----------

  // Asks the background script which keys the shortcuts use (the user can
  // change them at chrome://extensions/shortcuts) and shows them as tooltips.
  async function loadShortcuts() {
    try {
      const response = await chrome.runtime.sendMessage({ type: 'CW_GET_SHORTCUTS' });
      shortcuts = response?.shortcuts || {};
    } catch (error) {
      shortcuts = {};
    }
    updateShortcutHints();
  }

  function updateShortcutHints() {
    for (const level of LEVELS) {
      const button = part(`.cw-level[data-level="${level.id}"]`);
      if (!button) continue;
      const keys = shortcuts[level.command];
      button.title = keys ? `${level.label} (${keys})` : level.label;
      if (keys) button.setAttribute('aria-keyshortcuts', keys.replace(/\s/g, ''));
      else button.removeAttribute('aria-keyshortcuts');
    }
    const stop = part('.cw-stop');
    if (stop) stop.title = shortcuts[STOP_COMMAND] ? `Stop voice (${shortcuts[STOP_COMMAND]})` : 'Stop voice';
  }

  // A shortcut was pressed (forwarded by background.js).
  function handleCommand(command) {
    if (!getProblemSlug() || !getPanel()) return;
    if (command === STOP_COMMAND) {
      stopSpeaking();
      return;
    }
    const level = LEVELS.find((item) => item.command === command);
    if (!level) return;
    openPanel();
    onLevelClick(level);
  }

  // ---------- Voice ----------

  // Lists the browser's voices in the dropdown (see utils/voice-list.js).
  function fillVoiceSelect() {
    const select = part('.cw-voice-select');
    if (!select) return;
    const { showAll } = cwFillVoiceSelect(select, {
      selected: settings.voiceURI,
      showAll: settings.showAllVoices,
    });
    const showAllBox = part('.cw-show-all input');
    if (showAllBox) showAllBox.checked = showAll;
    updateVoiceHint();
    updateVoiceTip();
  }

  // Shows the "install Indian voices" tip until it is dismissed.
  function updateVoiceTip() {
    const show = voicesLoaded && !tipDismissed && !cwSpeech.hasIndianVoice();
    part('.cw-voice-tip')?.classList.toggle('cw-visible', show);
  }

  function dismissVoiceTip() {
    tipDismissed = true;
    updateVoiceTip();
    saveLocal(TIP_STORAGE_KEY, true);
  }

  // Shows "No sound? Try a different voice" while an online voice is picked.
  function updateVoiceHint() {
    part('.cw-voice-hint')?.classList.toggle('cw-visible', cwSpeech.isPickedVoiceOnline());
  }

  // Opens the voice dropdown (falls back to focusing it in older Chrome).
  function openVoiceSelect() {
    const select = part('.cw-voice-select');
    if (!select) return;
    select.focus();
    try {
      select.showPicker();
    } catch (error) {
      // showPicker is not available; the focused dropdown is the next best thing.
    }
  }

  // Keeps the voice dropdown in sync with the browser's voice list (which
  // can change after the page loads).
  async function setUpVoices() {
    if (!cwSpeech.isSupported()) return;
    await cwSpeech.whenVoicesReady();
    voicesLoaded = true;
    fillVoiceSelect();
    cwSpeech.onVoicesChanged(fillVoiceSelect);
  }

  // Lists what to read aloud, in order: every sentence of the answer, and
  // instead of the code (never read out) a single "The full code is shown
  // below." Each item remembers its element so it can be highlighted.
  function buildSpeechItems(output) {
    const items = [];
    let codeMentioned = false;
    for (const node of output.querySelectorAll('.cw-sentence, .cw-code')) {
      if (node.classList.contains('cw-code')) {
        if (!codeMentioned) items.push({ text: CODE_SPOKEN_TEXT, element: node });
        codeMentioned = true;
        continue;
      }
      const text = cwSpeech.cleanForSpeech(node.textContent);
      if (/[\p{L}\p{N}]/u.test(text)) items.push({ text, element: node });
    }
    return items;
  }

  async function startSpeaking() {
    if (!speechItems.length) return;
    if (!cwSpeech.isSupported()) {
      setVoiceNote('Voice is not supported in this browser. The text above still works.');
      return;
    }
    const items = speechItems;
    const started = await cwSpeech.play(
      items.map((item) => item.text),
      {
        onSentence: (index) => highlightSentence(items, index),
        onStateChange: updateVoiceControls,
      },
      { lang: answerLang }
    );
    if (!started && items === speechItems) {
      setVoiceNote(
        'No voice is installed on this computer, so answers are text-only. You can pick an ' +
          'online voice in the Voice list, or add one in your system speech settings.'
      );
    }
    // The answer changed while the voice list was loading: do not read the old one.
    if (started && items !== speechItems) cwSpeech.stop();
  }

  function stopSpeaking() {
    cwSpeech.stop();
  }

  function onPlayPauseClick() {
    const state = cwSpeech.getState();
    if (state === 'playing') cwSpeech.pause();
    else if (state === 'paused') cwSpeech.resume();
    else startSpeaking();
  }

  // Marks the sentence being read (index -1 clears it) and scrolls the
  // answer so that sentence is visible.
  function highlightSentence(items, index) {
    for (const node of document.querySelectorAll(`#${PANEL_ID} .cw-speaking`)) {
      node.classList.remove('cw-speaking');
    }
    const node = items[index]?.element;
    const output = document.getElementById(OUTPUT_ID);
    if (!node || !output || !output.contains(node)) return;
    node.classList.add('cw-speaking');

    const box = output.getBoundingClientRect();
    const rect = node.getBoundingClientRect();
    if (rect.top < box.top || rect.bottom > box.bottom) {
      output.scrollTop += rect.top - box.top - box.height / 3;
    }
  }

  function updateVoiceControls(state) {
    const play = part('.cw-play');
    if (!play) return;
    const [text, label] =
      state === 'playing' ? ['❚❚ Pause', 'Pause voice'] : state === 'paused' ? ['▶ Resume', 'Resume voice'] : ['▶ Play', 'Play voice'];
    play.textContent = text;
    play.setAttribute('aria-label', label);
    play.title = label;
    part('.cw-stop').disabled = state === 'idle';
  }

  function setVoiceNote(text) {
    const note = part('.cw-voice-note');
    if (note) note.textContent = text;
  }

  // ---------- Getting an explanation ----------

  // An error meaning this tab runs an old copy of the extension (it was
  // reloaded or updated); only refreshing the page fixes it.
  function refreshNeededError() {
    const error = new Error('CodeWhisper was updated or reloaded. Refresh this page to keep using it.');
    error.needsRefresh = true;
    return error;
  }

  // Greys out the level buttons while an explanation is on its way.
  function setBusy(busy) {
    isBusy = busy;
    for (const button of document.querySelectorAll(
      `#${PANEL_ID} .cw-level, #${PANEL_ID} .cw-regenerate, #${PANEL_ID} .cw-fix`
    )) {
      button.disabled = busy;
    }
    updateMistakeButton();
  }

  // Asks the background script (background.js) to call the backend.
  // Resolves to the explanation text; throws an Error with a message that
  // can be shown to the user.
  // For "Why did it fail?", `failure` is the failed result: its code (the
  // code that was actually run) is sent instead of the editor's current code.
  async function requestExplanation(context, level, lang, failure = null) {
    const payload = {
      title: context.title,
      description: context.description,
      code: failure?.code || context.code,
      language: context.language,
      problemType: context.problemType,
      schema: context.schema ? context.schema.text : '',
      level: level.id,
      lang,
    };
    if (failure) payload.failure = failureForAi(failure, context);
    let response;
    try {
      response = await chrome.runtime.sendMessage({ type: 'CW_EXPLAIN', payload });
    } catch (error) {
      // Happens when the extension was reloaded but this tab was not.
      throw refreshNeededError();
    }
    if (!response) throw new Error('No answer from the extension. Reload it in chrome://extensions.');
    if (!response.ok) {
      const error = new Error(response.error);
      error.timedOut = Boolean(response.timedOut); // the panel then offers Retry
      error.retryable = Boolean(response.retryable); // offline, server down...
      error.code = response.code || ''; // e.g. "daily_limit"
      throw error;
    }
    return response.text;
  }

  // ---------- Keeping failure details small ----------
  //
  // A failing test case can be huge (e.g. an array of 100000 numbers).
  // Sending it all only slows the AI down, so each field is cut to about
  // FAILURE_FIELD_LIMIT characters, with a size summary where values were left out.

  const FAILURE_FIELD_LIMIT = 500; // characters per failure field sent to the AI
  const PREVIEW_LENGTH = 120; // a long line keeps this much of its start as a preview
  const SHORT_VALUE = 20; // for time/memory limits, values up to this length are kept

  // The failure as sent to the backend. For Time/Memory Limit Exceeded only
  // the input's size is sent, plus the problem's constraints: the cause is
  // the complexity, not a particular value.
  function failureForAi(failure, context) {
    const sizeOnly = failure.status === 'Time Limit Exceeded' || failure.status === 'Memory Limit Exceeded';
    return {
      status: failure.status,
      input: sizeOnly ? describeInputSize(failure.input) : shortenForAi(failure.input),
      expected: shortenForAi(failure.expected),
      output: shortenForAi(failure.output),
      stdout: shortenForAi(failure.stdout),
      error: shortenForAi(failure.error),
      passed: failure.passed,
      total: failure.total,
      constraints: sizeOnly ? readConstraints(context.description) : '',
    };
  }

  // Short text is kept. A long line becomes its start plus a summary, e.g.
  // "[3,1,4,1,5,9,2,6,…] [array of 100000 numbers, truncated]".
  function shortenForAi(text) {
    if (!text || text.length <= FAILURE_FIELD_LIMIT) return text || '';
    const lines = text.split('\n').map((line) =>
      line.length <= PREVIEW_LENGTH ? line : `${line.slice(0, PREVIEW_LENGTH)}… [${describeSize(line)}, truncated]`
    );
    const shortened = lines.join('\n');
    if (shortened.length <= FAILURE_FIELD_LIMIT) return shortened;
    return `${shortened.slice(0, FAILURE_FIELD_LIMIT)}… [${text.length} characters in total, truncated]`;
  }

  // Only the size of each input line: arrays become "[array of N numbers]",
  // short values (like a target number) are kept, long ones become their length.
  function describeInputSize(text) {
    if (!text) return '';
    return text
      .split('\n')
      .map((line) => {
        const trimmed = line.trim();
        if (trimmed.startsWith('[') || trimmed.length > SHORT_VALUE) return `[${describeSize(trimmed)}]`;
        return trimmed;
      })
      .join('\n')
      .slice(0, FAILURE_FIELD_LIMIT);
  }

  // "array of 100000 numbers", "array of 3 arrays", or "text of 5000 characters".
  function describeSize(line) {
    const trimmed = line.trim();
    if (trimmed.startsWith('[')) {
      const { count, kind, complete } = countArrayItems(trimmed);
      // An array that was already cut off somewhere is at least this long.
      return `array of ${complete ? '' : 'at least '}${count} ${kind}`;
    }
    return `text of ${trimmed.length} characters`;
  }

  // Counts the top-level items of an array written like JSON ("[1,2,[3,4]]"
  // has 3), says what the first one is (numbers, strings, arrays...) and
  // whether the array is complete (its closing bracket was found).
  function countArrayItems(text) {
    let depth = 0;
    let commas = 0;
    let inString = false;
    let first = ''; // first character of the first item
    let complete = false;
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (inString) {
        if (char === '\\') i++; // skip the escaped character
        else if (char === '"') inString = false;
        continue;
      }
      if (depth === 1 && !first && !/[\s,\]]/.test(char)) first = char;
      if (char === '"') inString = true;
      else if (char === '[' || char === '{') depth++;
      else if (char === ']' || char === '}') {
        depth--;
        if (depth === 0) {
          complete = true;
          break;
        }
      } else if (char === ',' && depth === 1) commas++;
    }
    const count = first ? commas + 1 : 0;
    const kind =
      first === '[' ? 'arrays' : first === '"' ? 'strings' : first === '{' ? 'objects' : /[-\d.]/.test(first) ? 'numbers' : 'items';
    return { count, kind, complete };
  }

  // The "Constraints:" part of the problem statement (input sizes), or ''.
  function readConstraints(description) {
    const match = /(?:^|\n)\s*Constraints:?\s*\n([\s\S]*?)(?:\n\s*(?:Follow[- ]?up|Note)\b|$)/i.exec(description || '');
    return match ? match[1].replace(/\n\s*\n/g, '\n').trim().slice(0, 800) : '';
  }

  // Shows the answer for a level (or for "Why did it fail?" / "Show fixed
  // code"): from the cache if we have one, otherwise from the backend. With
  // { regenerate: true } the cache is skipped and the fresh answer replaces it.
  async function onLevelClick(level, { regenerate = false } = {}) {
    stopSpeaking();
    hideToast();
    const isMistake = level === MISTAKE_LEVEL || level === FIX_LEVEL;
    // The failure being explained; kept even if a newer result arrives meanwhile.
    const failure = isMistake ? lastFailure : null;
    activeLevel = level;
    const lang = settings.lang; // the setting could change while we wait

    // Highlight the clicked button ("Show fixed code" keeps "Why did it fail?" lit)
    for (const button of document.querySelectorAll(`#${PANEL_ID} .cw-level`)) {
      const active = button.dataset.level === level.id;
      button.classList.toggle('cw-active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    const mistakeButton = part('.cw-mistake');
    mistakeButton?.classList.toggle('cw-active', isMistake);
    mistakeButton?.setAttribute('aria-pressed', String(isMistake));

    const request = ++latestRequest;
    // True if a newer click happened, or the user moved to another problem,
    // while we were waiting - the result is then no longer wanted.
    const isStale = (slug) => request !== latestRequest || slug !== getProblemSlug();

    setBusy(true);
    setOutput('Reading the page', 'loading');

    try {
      // chrome.runtime.id disappears when the extension is reloaded under us.
      if (!chrome.runtime?.id) throw refreshNeededError();

      const context = await getProblemContext();
      if (isStale(context.slug)) return;
      cwDebug(`${level.label} requested with context:`, context);

      if (!context.title && !context.description) {
        throw new Error(
          'Could not read the problem from this page. Wait for it to finish loading, open the ' +
            'Description tab and try again. (Premium problems are hidden unless you are logged in ' +
            'with a Premium account.)'
        );
      }
      if (isMistake && (!failure || failure.slug !== context.slug)) {
        throw new Error('Run or submit your code first. When it fails, I can explain why.');
      }

      // Mistake answers are keyed by the failed code, status and input, so the
      // same failure never calls the backend twice.
      const cacheKey = isMistake
        ? cwMistakeCacheKey({
            slug: context.slug,
            level: level.id,
            lang,
            status: failure.status,
            code: failure.code || context.code,
            input: failure.input,
          })
        : cwCacheKey({ slug: context.slug, level: level.id, lang, language: context.language });

      if (!regenerate) {
        const cachedText = await cwCacheGet(cacheKey);
        if (isStale(context.slug)) return;
        if (cachedText) {
          cwDebug(`Showing cached answer (${cacheKey}).`);
          answerLang = lang;
          showAnswer(cachedText, { cached: true });
          return;
        }
      }

      setOutput(level.loading || `Thinking about your ${level.label.toLowerCase()}`, 'loading');
      const text = await requestExplanation(context, level, lang, failure);
      if (isStale(context.slug)) return;
      await cwCacheSet(cacheKey, text);
      if (isStale(context.slug)) return;
      answerLang = lang;
      showAnswer(text, { cached: false });
    } catch (error) {
      if (request !== latestRequest) return;
      warn(error.message);
      if (error.needsRefresh) showRefreshNeeded(error.message);
      else if (error.timedOut) showRetry(level, { regenerate });
      else if (error.retryable) showRetry(level, { regenerate }, error.message);
      else if (error.code === 'daily_limit') showDailyLimit(error.message);
      else setOutput(error.message, 'error');
    } finally {
      // Only the newest request may switch the buttons back on.
      if (request === latestRequest) setBusy(false);
    }
  }

  // Clears the output and the selected level (used when the problem changes).
  function resetPanel() {
    latestRequest++; // drop any request still in progress for the old problem
    stopSpeaking();
    activeLevel = null;
    // A failed result belongs to the problem it came from.
    lastFailure = null;
    domWatch = null;
    hideToast();
    setBusy(false);
    setOutput(DEFAULT_OUTPUT);
    for (const button of document.querySelectorAll(`#${PANEL_ID} .cw-level, #${PANEL_ID} .cw-mistake`)) {
      button.classList.remove('cw-active');
      button.setAttribute('aria-pressed', 'false');
    }
  }

  // ---------- Run / Submit results ----------

  function hasFailure() {
    return Boolean(lastFailure && lastFailure.slug === getProblemSlug());
  }

  // "Why did it fail?" is enabled only when this problem has a failed result.
  function updateMistakeButton() {
    const button = part('.cw-mistake');
    if (!button) return;
    const failed = hasFailure();
    button.disabled = isBusy || !failed;
    button.textContent = failed ? `❌ Why did it fail? (${lastFailure.status})` : '❌ Why did it fail?';
    const label = failed
      ? `Why did it fail? Last result: ${lastFailure.status}`
      : 'Why did it fail? Run or submit your code first';
    button.setAttribute('aria-label', label);
    button.title = label;
  }

  // A Run/Submit finished: from injected.js (network) or read from the page.
  function onResult(result) {
    const slug = getProblemSlug();
    if (!slug || !result || !result.status) return;
    if (domWatch) domWatch.done = true; // no need to read the page any more
    cwDebug(`${result.kind === 'run' ? 'Run' : 'Submit'} result: ${result.status}`, result);

    if (FAILURE_STATUSES.includes(result.status)) {
      lastFailure = { ...result, slug };
      updateMistakeButton();
      showToast({
        type: 'failure',
        text: `❌ ${result.status} — Why did this fail?`,
        onClick: () => {
          openPanel({ focus: true });
          onLevelClick(MISTAKE_LEVEL);
        },
      });
    } else if (result.status === 'Accepted') {
      lastFailure = null;
      updateMistakeButton();
      // A Run only checks the sample cases, so only celebrate a Submit.
      if (result.kind !== 'submit') return;
      showToast({
        type: 'success',
        text: '✅ Accepted! Want the optimal approach?',
        autoHide: SUCCESS_TOAST_DURATION,
        onClick: () => {
          openPanel({ focus: true });
          onLevelClick(LEVELS.find((level) => level.id === 'full'));
        },
      });
    }
  }

  // ---------- Toast (small message next to the Explain button) ----------

  function showToast({ type, text, onClick, autoHide = 0 }) {
    hideToast();
    const toast = el('div', `cw-toast-${type}`);
    toast.id = TOAST_ID;
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    toast.append(
      smallButton('cw-toast-main', text, text, () => {
        hideToast();
        onClick();
      }),
      smallButton('cw-toast-close', '×', 'Dismiss', hideToast)
    );
    document.body.appendChild(toast);
    positionToast();
    if (autoHide) toastTimer = setTimeout(hideToast, autoHide);
  }

  function hideToast() {
    clearTimeout(toastTimer);
    document.getElementById(TOAST_ID)?.remove();
  }

  // Places the toast just above the Explain button (or below it when the
  // button is near the top of the window), kept inside the window.
  function positionToast() {
    const toast = document.getElementById(TOAST_ID);
    const button = document.getElementById(BUTTON_ID);
    if (!toast || !button) return;
    const b = button.getBoundingClientRect();
    const t = toast.getBoundingClientRect();
    let top = b.top - t.height - 8;
    if (top < EDGE_GAP) top = b.bottom + 8;
    const left = clamp(b.right - t.width, EDGE_GAP, window.innerWidth - t.width - EDGE_GAP);
    Object.assign(toast.style, { left: `${left}px`, top: `${top}px` });
  }

  // ---------- Fallback: read the result from the page ----------
  //
  // Normally injected.js reports results from LeetCode's network responses.
  // If that ever stops working (LeetCode changes how it fetches results),
  // a Run/Submit click starts watching the page for a new result heading,
  // waits a little for the network result, and otherwise reads the page.

  function onPageClick(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target || !getProblemSlug()) return;
    const isSubmit = SELECTORS.submitButton.some((selector) => target.closest(selector));
    const isRun = !isSubmit && SELECTORS.runButton.some((selector) => target.closest(selector));
    if (isSubmit || isRun) watchPageForResult(isSubmit ? 'submit' : 'run');
  }

  // The result heading on the page, e.g. { element, text, status: 'Wrong Answer' }.
  function readPageStatus() {
    const known = [...FAILURE_STATUSES, 'Accepted'];
    for (const selector of SELECTORS.resultStatus) {
      for (const element of document.querySelectorAll(selector)) {
        const text = element.textContent.trim();
        const status = known.find((name) => text.startsWith(name));
        if (status) return { element, text, status };
      }
    }
    return null;
  }

  function watchPageForResult(kind) {
    const slug = getProblemSlug();
    const startedAt = Date.now();
    const before = readPageStatus(); // the old result, if one is already shown
    const watch = { done: false, seenAt: 0 };
    domWatch = watch;

    const timer = setInterval(() => {
      const finished =
        watch.done || domWatch !== watch || getProblemSlug() !== slug || Date.now() - startedAt > DOM_RESULT_TIMEOUT;
      if (finished) {
        clearInterval(timer);
        return;
      }
      const now = readPageStatus();
      if (!now || (before && now.element === before.element && now.text === before.text)) return;
      // A new result is on the page. Give the network result a moment first.
      if (!watch.seenAt) watch.seenAt = Date.now();
      if (Date.now() - watch.seenAt < NETWORK_GRACE) return;
      clearInterval(timer);
      watch.done = true;
      warn('Did not see the result in the network traffic; read it from the page instead.');
      onResult(readPageResult(now, kind));
    }, 500);
  }

  // Reads the failing case from the result panel around the status heading.
  function readPageResult(status, kind) {
    // Climb to the nearest ancestor that also holds the "Input" label.
    let container = status.element;
    for (let i = 0; i < 8 && container.parentElement; i++) {
      container = container.parentElement;
      if (findLabelled(container, SELECTORS.resultLabels.input) !== null) break;
    }
    const tests = container.textContent.match(/(\d+)\s*\/\s*(\d+)\s*test\s*cases?\s*passed/i);
    const isError = status.status === 'Runtime Error' || status.status === 'Compile Error';
    return {
      kind,
      status: status.status,
      passed: tests ? Number(tests[1]) : null,
      total: tests ? Number(tests[2]) : null,
      input: findLabelled(container, SELECTORS.resultLabels.input) || '',
      output: findLabelled(container, SELECTORS.resultLabels.output) || '',
      expected: findLabelled(container, SELECTORS.resultLabels.expected) || '',
      stdout: '',
      // The error text is usually the first preformatted block in the panel.
      error: isError ? container.querySelector('pre')?.textContent.trim().slice(0, 4000) || '' : '',
      code: '', // the editor's current code is used instead
      lang: '',
    };
  }

  // Finds an element whose whole text is one of `labels` (e.g. "Input") and
  // returns the text right after it, or null.
  function findLabelled(container, labels) {
    for (const node of container.querySelectorAll('div, span, p, h3, h4, label')) {
      if (!labels.includes(node.textContent.trim().replace(/:$/, ''))) continue;
      const value = node.nextElementSibling || node.parentElement?.nextElementSibling;
      if (value) return value.textContent.trim().slice(0, 4000);
    }
    return null;
  }

  // ---------- Page lifecycle ----------

  // Adds the button and panel if they are missing. Safe to call repeatedly:
  // LeetCode sometimes re-renders the page and could remove our elements.
  function ensureUI() {
    if (!document.getElementById(BUTTON_ID)) {
      document.body.appendChild(createButton());
      applyButtonPos();
    }
    if (!getPanel()) {
      document.body.appendChild(createPanel());
      applyPanelRect();
      applyTheme();
      updateSettingControls();
      updateVoiceControls(cwSpeech.getState());
      updateShortcutHints();
      updateMistakeButton();
      fillVoiceSelect();
    }
  }

  function removeUI() {
    stopSpeaking();
    hideToast();
    document.getElementById(BUTTON_ID)?.remove();
    getPanel()?.remove();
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

  // Loads what we remember in chrome.storage.local: panel/button position
  // and whether the voice tip was dismissed.
  async function loadLocalState() {
    try {
      const stored = await chrome.storage.local.get([PANEL_RECT_KEY, BUTTON_POS_KEY, TIP_STORAGE_KEY]);
      panelRect = stored[PANEL_RECT_KEY] || null;
      buttonPos = stored[BUTTON_POS_KEY] || null;
      tipDismissed = Boolean(stored[TIP_STORAGE_KEY]);
    } catch (error) {
      warn(`Could not load the saved layout: ${error.message}`);
    }
  }

  async function start() {
    // Load injected.js right away (not only when the code is needed), so it
    // is already watching when you click Run or Submit.
    try {
      injectPageScript();
    } catch (error) {
      warn(`Could not load injected.js (${error.message}). Refresh the page.`);
    }
    // Results of Run / Submit, reported by injected.js.
    window.addEventListener('message', (event) => {
      if (event.source !== window || event.data?.type !== RESULT_MESSAGE_TYPE) return;
      onResult(event.data.result);
    });
    // Run / Submit clicks start the page-reading fallback.
    document.addEventListener('click', onPageClick, true);

    [settings] = await Promise.all([cwLoadSettings(), loadLocalState()]);
    cwSpeech.setRate(settings.speed);
    cwSpeech.setPreferredVoice(settings.voiceURI);

    syncWithPage();
    setInterval(syncWithPage, URL_CHECK_INTERVAL);

    // Settings changed in the popup or another tab: update live.
    cwOnSettingsChanged(applySettings);

    // Keyboard shortcuts arrive from background.js.
    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type === 'CW_COMMAND') handleCommand(message.command);
    });

    // Keep the panel and button inside the window when it is resized.
    window.addEventListener('resize', () => {
      applyPanelRect();
      applyButtonPos();
      positionToast();
    });

    // Stop talking when the user switches to another tab or minimises.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stopSpeaking();
    });

    watchLeetCodeTheme();
    loadShortcuts();
    setUpVoices();
  }

  start();
})();
