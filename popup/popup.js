// CodeWhisper settings popup (opens from the toolbar icon).
// Every change is saved to chrome.storage.sync right away; open LeetCode
// panels update live, and changes made in a panel update this popup too.

(async () => {
  const byId = (id) => document.getElementById(id);

  // Escape closes the popup.
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') window.close();
  });

  let settings = await cwLoadSettings();

  // ---------- Building the controls ----------

  // A row of radio "pills", e.g. English | Hinglish.
  function buildPills(containerId, name, options, onPick) {
    const container = byId(containerId);
    for (const option of options) {
      const label = document.createElement('label');
      label.className = 'cw-pill';
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = name;
      input.value = String(option.value);
      input.addEventListener('change', () => onPick(option.value));
      const text = document.createElement('span');
      text.textContent = option.label;
      label.append(input, text);
      container.appendChild(label);
    }
  }

  function checkPill(name, value) {
    for (const input of document.querySelectorAll(`input[name="${name}"]`)) {
      input.checked = input.value === String(value);
    }
  }

  // Saves a setting and shows it here at once.
  function change(name, value) {
    applySettings({ [name]: value });
    cwSaveSetting(name, value);
  }

  buildPills('cw-lang', 'cw-lang', CW_EXPLANATION_LANGUAGES.map((l) => ({ value: l.id, label: l.label })), (v) => change('lang', v));
  buildPills('cw-speed', 'cw-speed', CW_SPEEDS.map((s) => ({ value: s, label: `${s}x` })), (v) => change('speed', v));
  buildPills('cw-theme', 'cw-theme', CW_THEMES.map((t) => ({ value: t.id, label: t.label })), (v) => change('theme', v));

  byId('cw-autoplay').addEventListener('change', (event) => change('autoPlay', event.target.checked));
  byId('cw-voice').addEventListener('change', (event) => change('voiceURI', event.target.value));
  byId('cw-show-all').addEventListener('change', (event) => change('showAllVoices', event.target.checked));

  // ---------- Showing the settings ----------

  // The popup has no LeetCode page to match, so "Match LeetCode" follows the
  // system's light/dark preference here.
  function applyPopupTheme() {
    const prefersLight = window.matchMedia('(prefers-color-scheme: light)').matches;
    const light = settings.theme === 'light' || (settings.theme === 'leetcode' && prefersLight);
    document.documentElement.classList.toggle('cw-theme-light', light);
  }

  function fillVoices() {
    cwSpeech.setPreferredVoice(settings.voiceURI);
    const { showAll } = cwFillVoiceSelect(byId('cw-voice'), {
      selected: settings.voiceURI,
      showAll: settings.showAllVoices,
    });
    byId('cw-show-all').checked = showAll;
    byId('cw-voice-hint').hidden = !cwSpeech.isPickedVoiceOnline();
  }

  function applySettings(changed) {
    Object.assign(settings, changed);
    checkPill('cw-lang', settings.lang);
    checkPill('cw-speed', settings.speed);
    checkPill('cw-theme', settings.theme);
    byId('cw-autoplay').checked = settings.autoPlay;
    if ('voiceURI' in changed || 'showAllVoices' in changed) fillVoices();
    applyPopupTheme();
  }

  applySettings(settings);
  cwOnSettingsChanged(applySettings); // changed in a panel or another popup

  // Voices load asynchronously (and the list can change later). Not awaited,
  // so the rest of the popup works straight away.
  if (cwSpeech.isSupported()) {
    cwSpeech.whenVoicesReady().then(() => {
      fillVoices();
      cwSpeech.onVoicesChanged(fillVoices);
    });
  } else {
    byId('cw-voice').disabled = true;
  }

  // ---------- Cached answers ----------

  async function updateCacheButton() {
    const count = await cwCacheCount();
    const button = byId('cw-clear-cache');
    button.textContent = `Clear cached answers (${count})`;
    button.disabled = count === 0;
  }

  byId('cw-clear-cache').addEventListener('click', async () => {
    const removed = await cwCacheClear();
    byId('cw-cache-status').textContent = `Cleared ${removed} cached answer${removed === 1 ? '' : 's'}.`;
    updateCacheButton();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && Object.keys(changes).some((key) => key.startsWith(CW_CACHE_PREFIX))) {
      updateCacheButton();
    }
  });
  updateCacheButton();

  // ---------- Own Gemini key (chrome.storage.local, this device only) ----------

  const keyInput = byId('cw-own-key');
  const keyStatus = (text) => {
    byId('cw-key-status').textContent = text;
  };
  keyInput.value = await cwGetOwnKey();
  byId('cw-remove-key').disabled = !keyInput.value;

  // Saved as soon as the field changes (on leaving it or pressing Enter).
  async function saveKey() {
    const key = keyInput.value.trim();
    keyInput.value = key;
    if (key) {
      await chrome.storage.local.set({ [CW_OWN_KEY_KEY]: key });
      keyStatus('Saved on this device. Press "Test key" to check it.');
    } else {
      await chrome.storage.local.remove(CW_OWN_KEY_KEY);
      keyStatus("Removed. CodeWhisper's shared key is used again (30 answers a day).");
    }
    byId('cw-remove-key').disabled = !key;
  }
  keyInput.addEventListener('change', saveKey);

  byId('cw-show-key').addEventListener('click', (event) => {
    const show = keyInput.type === 'password';
    keyInput.type = show ? 'text' : 'password';
    event.target.textContent = show ? 'Hide' : 'Show';
    event.target.setAttribute('aria-pressed', String(show));
    event.target.setAttribute('aria-label', show ? 'Hide the key' : 'Show the key');
  });

  byId('cw-remove-key').addEventListener('click', () => {
    keyInput.value = '';
    saveKey();
  });

  byId('cw-test-key').addEventListener('click', async () => {
    const key = keyInput.value.trim();
    if (!key) {
      keyStatus('Paste a key first.');
      return;
    }
    keyStatus('Testing…');
    try {
      const result = await cwCheckOwnKey(key);
      keyStatus(result.ok ? `✅ This key works.${result.note ? ` ${result.note}` : ''}` : `❌ ${result.error}`);
    } catch (error) {
      keyStatus(`❌ ${error.message}`);
    }
  });

  // ---------- Keyboard shortcuts ----------

  const commands = await chrome.commands.getAll();
  const list = byId('cw-shortcuts');
  for (const command of commands) {
    if (!command.description) continue; // skip the built-in "open popup" entry
    const item = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = command.description;
    const keys = document.createElement('kbd');
    keys.textContent = command.shortcut || 'not set';
    item.append(name, keys);
    list.appendChild(item);
  }
  byId('cw-change-shortcuts').addEventListener('click', () => {
    chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
  });

  // ---------- Footer ----------

  byId('cw-version').textContent = `Version ${chrome.runtime.getManifest().version}`;
})();
