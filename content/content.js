// CodeWhisper content script.
// Runs on every leetcode.com page, but only shows the "Explain" button
// and panel while the URL is a problem page (/problems/<slug>/...).

(() => {
  const BUTTON_ID = 'cw-explain-btn';
  const PANEL_ID = 'cw-panel';
  const OUTPUT_ID = 'cw-output';

  // The three explanation levels shown as buttons in the panel.
  const LEVELS = [
    { id: 'hint', label: 'Hint' },
    { id: 'approach', label: 'Approach' },
    { id: 'full', label: 'Full walkthrough' },
  ];

  const DEFAULT_OUTPUT = 'Pick a level above to get an explanation.';

  // How often (ms) we check whether the URL changed. LeetCode is a
  // single-page app, so moving between problems does not reload the page
  // and this script is not run again - we have to notice it ourselves.
  const URL_CHECK_INTERVAL = 500;

  // Slug of the problem the panel is currently showing, e.g. "two-sum".
  let currentSlug = null;

  // Returns the problem slug from the URL, or null if this is not a problem page.
  // "/problems/two-sum/description/" -> "two-sum"
  function getProblemSlug() {
    const match = location.pathname.match(/^\/problems\/([^/]+)/);
    return match ? match[1] : null;
  }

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

    // Header: title + close button
    const header = el('div', 'cw-header');
    header.appendChild(el('span', 'cw-title', 'CodeWhisper'));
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

  function onLevelClick(level) {
    // Highlight the clicked level button
    for (const button of document.querySelectorAll(`#${PANEL_ID} .cw-level`)) {
      button.classList.toggle('cw-active', button.dataset.level === level.id);
    }
    // Placeholder until the backend exists (Phase 3)
    document.getElementById(OUTPUT_ID).textContent =
      `${level.label} for "${currentSlug}" will appear here.`;
  }

  // Clears the output and the selected level (used when the problem changes).
  function resetPanel() {
    const output = document.getElementById(OUTPUT_ID);
    if (output) output.textContent = DEFAULT_OUTPUT;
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
