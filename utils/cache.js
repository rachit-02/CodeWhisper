// CodeWhisper answer cache.
// Saves each AI answer in chrome.storage.local so clicking the same level
// again shows it instantly instead of using up Gemini quota.

const CW_CACHE_PREFIX = 'cwAnswer:';
const CW_CACHE_LIMIT = 200; // keep only this many answers; the oldest go first

// Builds the storage key for one answer, e.g. "cwAnswer:two-sum|full|english|Java".
// Hint and Approach are the same whatever code language is selected, so only
// Full walkthrough answers (which end with code) include it.
function cwCacheKey({ slug, level, lang, language }) {
  const parts = [slug, level, lang];
  if (level === 'full') parts.push(language || 'unknown');
  return CW_CACHE_PREFIX + parts.join('|');
}

// Returns the saved answer text, or null if there is none.
async function cwCacheGet(key) {
  try {
    const stored = await chrome.storage.local.get(key);
    return stored[key]?.text || null;
  } catch (error) {
    console.warn('[CodeWhisper] Could not read the answer cache:', error.message);
    return null;
  }
}

// Saves (or replaces) an answer, then trims the cache to CW_CACHE_LIMIT.
async function cwCacheSet(key, text) {
  try {
    await chrome.storage.local.set({ [key]: { text, savedAt: Date.now() } });
    await cwCachePrune();
  } catch (error) {
    console.warn('[CodeWhisper] Could not save the answer to the cache:', error.message);
  }
}

// Removes the oldest answers once there are more than CW_CACHE_LIMIT.
async function cwCachePrune() {
  const everything = await chrome.storage.local.get(null);
  const keys = Object.keys(everything).filter((key) => key.startsWith(CW_CACHE_PREFIX));
  if (keys.length <= CW_CACHE_LIMIT) return;

  keys.sort((a, b) => (everything[a].savedAt || 0) - (everything[b].savedAt || 0));
  await chrome.storage.local.remove(keys.slice(0, keys.length - CW_CACHE_LIMIT));
}
