// CodeWhisper settings, shared by the panel (content script) and the popup.
//
// Each setting is its own key in chrome.storage.sync, so a change made in
// the popup never overwrites one made in the panel (or the other way round),
// and both update live through chrome.storage.onChanged. sync storage also
// follows the user to other Chrome browsers they are signed in to.

const CW_EXPLANATION_LANGUAGES = [
  { id: 'english', label: 'English' },
  { id: 'hinglish', label: 'Hinglish' },
];

const CW_SPEEDS = [0.75, 1, 1.25, 1.5];

const CW_THEMES = [
  { id: 'dark', label: 'Dark' },
  { id: 'light', label: 'Light' },
  { id: 'leetcode', label: 'Match LeetCode' },
];

// name -> storage key, default value, and a check that a stored value is valid.
// cwVoiceURI keeps the key used before Phase 5, so a saved voice carries over.
const CW_SETTINGS = {
  lang: { key: 'cwLang', fallback: 'english', valid: (v) => CW_EXPLANATION_LANGUAGES.some((l) => l.id === v) },
  voiceURI: { key: 'cwVoiceURI', fallback: '', valid: (v) => typeof v === 'string' },
  speed: { key: 'cwSpeed', fallback: 1, valid: (v) => CW_SPEEDS.includes(v) },
  autoPlay: { key: 'cwAutoPlay', fallback: true, valid: (v) => typeof v === 'boolean' },
  theme: { key: 'cwTheme', fallback: 'dark', valid: (v) => CW_THEMES.some((t) => t.id === v) },
  showAllVoices: { key: 'cwShowAllVoices', fallback: false, valid: (v) => typeof v === 'boolean' },
};

function cwDefaultSettings() {
  const settings = {};
  for (const [name, setting] of Object.entries(CW_SETTINGS)) settings[name] = setting.fallback;
  return settings;
}

// A stored value, or the default if it is missing or invalid.
function cwCleanSetting(name, value) {
  const setting = CW_SETTINGS[name];
  return setting.valid(value) ? value : setting.fallback;
}

// Resolves to every setting (defaults for anything not saved yet).
async function cwLoadSettings() {
  const settings = cwDefaultSettings();
  try {
    const keys = Object.values(CW_SETTINGS).map((setting) => setting.key);
    const stored = await chrome.storage.sync.get(keys);
    for (const [name, setting] of Object.entries(CW_SETTINGS)) {
      if (setting.key in stored) settings[name] = cwCleanSetting(name, stored[setting.key]);
    }
  } catch (error) {
    console.warn('[CodeWhisper] Could not load settings, using defaults:', error.message);
  }
  return settings;
}

// Saves one setting. Never throws (e.g. after the extension was reloaded).
async function cwSaveSetting(name, value) {
  try {
    await chrome.storage.sync.set({ [CW_SETTINGS[name].key]: value });
  } catch (error) {
    console.warn(`[CodeWhisper] Could not save the "${name}" setting:`, error.message);
  }
}

// Calls `callback(changed)` whenever settings change anywhere (this page,
// the popup, another tab), with only the settings that changed.
function cwOnSettingsChanged(callback) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    const changed = {};
    for (const [name, setting] of Object.entries(CW_SETTINGS)) {
      if (setting.key in changes) changed[name] = cwCleanSetting(name, changes[setting.key].newValue);
    }
    if (Object.keys(changed).length) callback(changed);
  });
}
