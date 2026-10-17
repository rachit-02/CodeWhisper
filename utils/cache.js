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

// Short fingerprint of a text (FNV-1a hash), so a cache key can depend on
// code or input without containing all of it.
function cwHash(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

// Key for "Why did it fail?" answers ("mistake" and "mistake_fix"): the same
// failure (same code, status and failing input) is never sent twice, e.g.
// "cwAnswer:two-sum|mistake|english|Wrong Answer|3f2a9c1d|77b0e412".
function cwMistakeCacheKey({ slug, level, lang, status, code, input }) {
  return CW_CACHE_PREFIX + [slug, level, lang, status, cwHash(code || ''), cwHash(input || '')].join('|');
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

// Number of cached answers (0 if storage cannot be read).
async function cwCacheCount() {
  try {
    const everything = await chrome.storage.local.get(null);
    return Object.keys(everything).filter((key) => key.startsWith(CW_CACHE_PREFIX)).length;
  } catch (error) {
    return 0;
  }
}

// Deletes every cached answer (other saved data is kept). Resolves to how many were removed.
async function cwCacheClear() {
  const everything = await chrome.storage.local.get(null);
  const keys = Object.keys(everything).filter((key) => key.startsWith(CW_CACHE_PREFIX));
  if (keys.length) await chrome.storage.local.remove(keys);
  return keys.length;
}

// Removes the oldest answers once there are more than CW_CACHE_LIMIT.
async function cwCachePrune() {
  const everything = await chrome.storage.local.get(null);
  const keys = Object.keys(everything).filter((key) => key.startsWith(CW_CACHE_PREFIX));
  if (keys.length <= CW_CACHE_LIMIT) return;

  keys.sort((a, b) => (everything[a].savedAt || 0) - (everything[b].savedAt || 0));
  await chrome.storage.local.remove(keys.slice(0, keys.length - CW_CACHE_LIMIT));
}
