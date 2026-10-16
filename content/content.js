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

  // ---------- Voice settings ----------

  // Reading speeds offered in the panel.
  const SPEEDS = [0.75, 1, 1.25, 1.5];

  // Said once instead of reading out code blocks.
  const CODE_SPOKEN_TEXT = 'The full code is shown below.';

  // Read new answers aloud as soon as they appear (the panel's checkbox).
  let autoPlayVoice = true;
  let speechRate = 1;

  // What the voice reads for the answer on screen: [{ text, element }].
  let speechItems = [];

  // Level of the answer on screen (used by the Regenerate button).
  let activeLevel = null;

  // Voice picked in the panel dropdown ('' = automatic), synced across
  // the user's Chrome browsers with chrome.storage.sync.
  const VOICE_STORAGE_KEY = 'cwVoiceURI';
  let savedVoiceURI = '';

  // Explanation language of the answer on screen; the voice is chosen for it.
  let answerLang = EXPLANATION_LANGUAGES[0].id;

  // Whether the voice list also shows installed voices in other languages.
  let showAllVoices = false;

  // One-time tip shown when no Indian voice is installed. Its dismissal is
  // remembered in chrome.storage.local. Starts true so it never flashes
  // before the saved value has loaded.
  const TIP_STORAGE_KEY = 'cwIndianVoiceTipDismissed';
  let tipDismissed = true;
  let voicesLoaded = false;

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

  // Finds an element inside our panel.
  function part(selector) {
    return document.querySelector(`#${PANEL_ID} ${selector}`);
  }

  function createButton() {
    const button = el('button', '', 'Explain');
    button.id = BUTTON_ID;
    button.type = 'button';
    button.addEventListener('click', togglePanel);
    return button;
  }

  function smallButton(className, text, title, onClick) {
    const button = el('button', className, text);
    button.type = 'button';
    if (title) button.title = title;
    button.addEventListener('click', onClick);
    return button;
  }

  function createPanel() {
    const panel = el('div');
    panel.id = PANEL_ID;

    // Header: title + auto-play toggle + explanation language + close button
    const header = el('div', 'cw-header');
    header.appendChild(el('span', 'cw-title', 'CodeWhisper'));

    const autoPlay = el('label', 'cw-autoplay');
    autoPlay.title = 'Read new answers aloud automatically';
    const autoPlayBox = el('input');
    autoPlayBox.type = 'checkbox';
    autoPlayBox.checked = autoPlayVoice;
    autoPlayBox.addEventListener('change', () => {
      autoPlayVoice = autoPlayBox.checked;
    });
    autoPlay.append(autoPlayBox, document.createTextNode(' Auto-play voice'));
    header.appendChild(autoPlay);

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
    header.appendChild(smallButton('cw-close', '×', 'Close', togglePanel));

    // Level buttons: Hint / Approach / Full walkthrough
    const levels = el('div', 'cw-levels');
    for (const level of LEVELS) {
      const button = smallButton('cw-level', level.label, '', () => onLevelClick(level));
      button.dataset.level = level.id;
      levels.appendChild(button);
    }

    // Output area where the explanation text will go
    const output = el('div', '', DEFAULT_OUTPUT);
    output.id = OUTPUT_ID;

    panel.append(header, levels, output, createFooter());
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

    const voice = el('div', 'cw-voice');
    voice.append(
      smallButton('cw-play', '▶ Play', 'Play / pause', onPlayPauseClick),
      smallButton('cw-stop', '■ Stop', 'Stop', stopSpeaking),
      smallButton('cw-replay', '↺ Replay', 'Read again from the start', startSpeaking)
    );
    const speeds = el('div', 'cw-speeds');
    for (const speed of SPEEDS) {
      const button = smallButton('cw-speed', `${speed}x`, `Speed ${speed}x`, () => setSpeed(speed));
      button.dataset.speed = String(speed);
      speeds.appendChild(button);
    }
    voice.appendChild(speeds);

    // Voice picker (filled in by fillVoiceSelect once voices have loaded)
    const voicePicker = el('div', 'cw-voice-picker');
    const voiceSelect = el('select', 'cw-voice-select');
    voiceSelect.title = 'Voice used to read answers';
    voiceSelect.addEventListener('change', () => onVoiceSelected(voiceSelect.value));
    const showAll = el('label', 'cw-show-all');
    showAll.title = 'Also list installed voices in other languages';
    const showAllBox = el('input');
    showAllBox.type = 'checkbox';
    showAllBox.checked = showAllVoices;
    showAllBox.addEventListener('change', () => {
      showAllVoices = showAllBox.checked;
      fillVoiceSelect();
    });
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
      smallButton('cw-tip-dismiss', 'Dismiss', 'Do not show this tip again', dismissVoiceTip)
    );

    footer.append(cacheRow, voice, voiceHint, voicePicker, tip, el('div', 'cw-voice-note'));
    return footer;
  }

  // Lists the browser's voices in the dropdown: "Automatic" first, then
  // Indian voices (installed first, online ones marked "(online)"), other
  // installed English voices, the remaining online voices, and (only with
  // "Show all voices") installed voices in other languages.
  function fillVoiceSelect() {
    const select = part('.cw-voice-select');
    if (!select) return;
    select.textContent = '';
    const automatic = el('option', '', 'Automatic (best installed voice)');
    automatic.value = '';
    select.appendChild(automatic);

    const voices = cwSpeech.listVoices();
    // A saved voice in another language stays visible even with "Show all" off.
    if (voices.some((voice) => voice.isOther && voice.voiceURI === savedVoiceURI)) showAllVoices = true;
    const showAllBox = part('.cw-show-all input');
    if (showAllBox) showAllBox.checked = showAllVoices;

    const groups = {};
    for (const voice of voices) {
      if (voice.isOther && !showAllVoices) continue;
      if (!groups[voice.group]) {
        groups[voice.group] = el('optgroup');
        groups[voice.group].label = voice.group;
        select.appendChild(groups[voice.group]);
      }
      const option = el('option', '', voice.label);
      option.value = voice.voiceURI;
      groups[voice.group].appendChild(option);
    }

    // Show the saved voice if this computer has it, otherwise "Automatic".
    select.value = savedVoiceURI;
    if (select.value !== savedVoiceURI) select.value = '';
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
    chrome.storage.local.set({ [TIP_STORAGE_KEY]: true }).catch((error) => {
      warn(`Could not save the tip dismissal: ${error.message}`);
    });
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

  function onVoiceSelected(voiceURI) {
    savedVoiceURI = voiceURI;
    cwSpeech.setPreferredVoice(voiceURI);
    updateVoiceHint();
    chrome.storage.sync.set({ [VOICE_STORAGE_KEY]: voiceURI }).catch((error) => {
      warn(`Could not save the voice choice: ${error.message}`);
    });
  }

  // Loads the saved voice choice and keeps the dropdown in sync with the
  // browser's voice list (which can change after the page loads).
  async function setUpVoices() {
    if (!cwSpeech.isSupported()) return;
    try {
      const stored = await chrome.storage.sync.get(VOICE_STORAGE_KEY);
      savedVoiceURI = stored[VOICE_STORAGE_KEY] || '';
      cwSpeech.setPreferredVoice(savedVoiceURI);
    } catch (error) {
      warn(`Could not load the saved voice choice: ${error.message}`);
    }
    try {
      const stored = await chrome.storage.local.get(TIP_STORAGE_KEY);
      tipDismissed = Boolean(stored[TIP_STORAGE_KEY]);
    } catch (error) {
      warn(`Could not load the tip setting: ${error.message}`);
    }
    await cwSpeech.whenVoicesReady();
    voicesLoaded = true;
    fillVoiceSelect();
    cwSpeech.onVoicesChanged(fillVoiceSelect);
  }

  function togglePanel() {
    const panel = document.getElementById(PANEL_ID);
    if (!panel) return;
    const open = panel.classList.toggle('cw-open');
    if (!open) stopSpeaking();
  }

  // Shows text in the output area. state is '' (normal), 'loading' or 'error'.
  // Used for status and error messages, which are never read aloud.
  function setOutput(text, state = '') {
    const output = document.getElementById(OUTPUT_ID);
    if (!output) return;
    output.textContent = text;
    output.classList.remove('cw-answer');
    output.classList.toggle('cw-loading', state === 'loading');
    output.classList.toggle('cw-error', state === 'error');
    speechItems = [];
    part('.cw-footer')?.classList.remove('cw-visible');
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
    setVoiceNote('');
    updateVoiceControls(cwSpeech.getState());

    if (autoPlayVoice) startSpeaking();
  }

  // ---------- Voice ----------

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

  function setSpeed(speed) {
    speechRate = speed;
    cwSpeech.setRate(speed); // applies from the next sentence
    for (const button of document.querySelectorAll(`#${PANEL_ID} .cw-speed`)) {
      button.classList.toggle('cw-active', Number(button.dataset.speed) === speed);
    }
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
    play.textContent = state === 'playing' ? '❚❚ Pause' : state === 'paused' ? '▶ Resume' : '▶ Play';
    part('.cw-stop').disabled = state === 'idle';
  }

  function setVoiceNote(text) {
    const note = part('.cw-voice-note');
    if (note) note.textContent = text;
  }

  // ---------- Getting an explanation ----------

  // Greys out the level buttons while an explanation is on its way.
  function setBusy(busy) {
    for (const button of document.querySelectorAll(`#${PANEL_ID} .cw-level, #${PANEL_ID} .cw-regenerate`)) {
      button.disabled = busy;
    }
  }

  // Asks the background script (background.js) to call the backend.
  // Resolves to the explanation text; throws an Error with a message that
  // can be shown to the user.
  async function requestExplanation(context, level, lang) {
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
          lang,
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

  // Shows the answer for a level: from the cache if we have one, otherwise
  // from the backend. With { regenerate: true } the cache is skipped and the
  // fresh answer replaces it.
  async function onLevelClick(level, { regenerate = false } = {}) {
    stopSpeaking();
    activeLevel = level;
    const lang = selectedLang; // the dropdown could change while we wait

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

      const cacheKey = cwCacheKey({
        slug: context.slug,
        level: level.id,
        lang,
        language: context.language,
      });

      if (!regenerate) {
        const cachedText = await cwCacheGet(cacheKey);
        if (isStale(context.slug)) return;
        if (cachedText) {
          console.log(`${LOG_PREFIX} Showing cached answer (${cacheKey}).`);
          answerLang = lang;
          showAnswer(cachedText, { cached: true });
          return;
        }
      }

      setOutput(`Thinking about your ${level.label.toLowerCase()}...`, 'loading');
      const text = await requestExplanation(context, level, lang);
      if (isStale(context.slug)) return;
      await cwCacheSet(cacheKey, text);
      if (isStale(context.slug)) return;
      answerLang = lang;
      showAnswer(text, { cached: false });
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
    stopSpeaking();
    activeLevel = null;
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
    if (!document.getElementById(PANEL_ID)) {
      document.body.appendChild(createPanel());
      setSpeed(speechRate);
      updateVoiceControls(cwSpeech.getState());
      fillVoiceSelect();
    }
  }

  function removeUI() {
    stopSpeaking();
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

  // Stop talking when the user switches to another tab or minimises.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopSpeaking();
  });

  syncWithPage();
  setInterval(syncWithPage, URL_CHECK_INTERVAL);
  setUpVoices();
})();
