// CodeWhisper speech: reads answers aloud with the browser's Web Speech API.
//
// Chrome cuts off long utterances and its pause/resume is unreliable, so the
// answer is spoken one sentence at a time. "Pause" stops the current sentence
// and "resume" starts that sentence again from its beginning.
//
// Only voices installed on the computer are chosen automatically, Indian
// voices first. Online voices (like Google's) can still be picked in the
// panel; if one reports an error, or never finishes a sentence, we switch
// to a local voice and carry on from the same sentence.
//
// Usage (from content.js):
//   const started = await cwSpeech.play(['First sentence.', 'Second.'], {
//     onSentence(index) {},   // index of the sentence being spoken, -1 when done
//     onStateChange(state) {} // 'idle' | 'playing' | 'paused'
//   }, { lang: 'hinglish' });  // explanation language, used to pick the voice

const cwSpeech = (() => {
  const synth = window.speechSynthesis;
  const LOG_PREFIX = '[CodeWhisper]';
  const VOICE_WAIT = 3000; // how long to wait for the voice list (ms)
  const RESTART_DELAY = 60; // Chrome can drop a speak() right after cancel()

  // If a sentence has not finished after this long, the voice is assumed to
  // have gone silent (a known problem with Google's online voices).
  const STALL_BASE = 6000; // ms
  const STALL_PER_CHAR = 120; // ms per character at speed 1x

  let voices = []; // every voice the browser offers
  let voicesReady = null; // promise that resolves once the list has loaded
  const voiceListeners = [];
  let preferredURI = ''; // voice picked in the panel dropdown ('' = automatic)
  let onlineFailed = false; // an online voice failed: prefer local voices from now on

  let voice = null; // voice used for the current reading
  let readingLang = 'english'; // explanation language of the current reading
  let sentences = [];
  let index = 0;
  let state = 'idle';
  let rate = 1;
  let handlers = {};
  let current = null; // the utterance being spoken (kept so Chrome does not garbage-collect it)
  let stallTimer = null;
  let run = 0; // goes up on every stop/pause so old utterance events are ignored

  function isSupported() {
    return Boolean(synth) && typeof SpeechSynthesisUtterance === 'function';
  }

  // ---------- Voices ----------

  // Voices load asynchronously: the list is often empty at first and fills
  // in (sometimes more than once) when "voiceschanged" fires.
  function whenVoicesReady() {
    if (!isSupported()) return Promise.resolve([]);
    if (!voicesReady) {
      voicesReady = new Promise((resolve) => {
        voices = synth.getVoices();
        if (voices.length) {
          resolve(voices);
          return;
        }
        setTimeout(() => resolve(voices), VOICE_WAIT);
        synth.addEventListener('voiceschanged', () => {
          voices = synth.getVoices();
          resolve(voices);
        }, { once: true });
      });
      // Keep the list up to date for the rest of the session.
      synth.addEventListener('voiceschanged', () => {
        voices = synth.getVoices();
        for (const listener of voiceListeners) listener();
      });
    }
    return voicesReady;
  }

  // Calls `listener` whenever the browser's voice list changes.
  function onVoicesChanged(listener) {
    voiceListeners.push(listener);
  }

  const langOf = (v) => (v.lang || '').replace('_', '-').toLowerCase();
  const isIndianEnglish = (v) => langOf(v) === 'en-in';
  const isHindi = (v) => langOf(v) === 'hi-in';
  const isIndian = (v) => isIndianEnglish(v) || isHindi(v);
  const isEnglish = (v) => langOf(v).startsWith('en');
  const isDefaultEnglish = (v) => isEnglish(v) && v.default;

  // Online voices (like Google's) are never chosen automatically: on some
  // computers they play no sound at all while still reporting that they
  // spoke, so the failure cannot be detected. Voices installed on the
  // computer (localService) work offline and reliably.
  const isLocal = (v) => v.localService === true;

  // Order of preference among local voices, Indian voices first:
  //   Hinglish: Hindi (e.g. Microsoft Kalpana/Hemant), then Indian English
  //             (e.g. Microsoft Heera/Ravi), then any English voice.
  //   English:  Indian English, then Hindi, then any English voice
  //             (the default one first, e.g. Microsoft Zira/David).
  const PREFERENCES = {
    hinglish: [isHindi, isIndianEnglish, isDefaultEnglish, isEnglish],
    english: [isIndianEnglish, isHindi, isDefaultEnglish, isEnglish],
  };

  // The best local voice for the language, or null if there is none.
  function pickLocal(lang) {
    const local = voices.filter(isLocal);
    for (const matches of PREFERENCES[lang] || PREFERENCES.english) {
      const found = local.find(matches);
      if (found) return found;
    }
    return null;
  }

  // The voice picked in the dropdown, if this computer has it.
  function pickedVoice() {
    return (preferredURI && voices.find((v) => v.voiceURI === preferredURI)) || null;
  }

  // The voice to use: the one picked in the dropdown (unless it is an online
  // voice that already failed), otherwise the automatic local choice.
  function chooseVoice(lang) {
    const picked = pickedVoice();
    if (picked && !(onlineFailed && !isLocal(picked))) return picked;
    return pickLocal(lang);
  }

  // True if the voice picked in the dropdown is an online voice.
  function isPickedVoiceOnline() {
    const picked = pickedVoice();
    return Boolean(picked) && !isLocal(picked);
  }

  // True if an Indian English or Hindi voice is installed on this computer.
  function hasIndianVoice() {
    return voices.some((v) => isLocal(v) && isIndian(v));
  }

  // Dropdown groups, in the order they are shown.
  const GROUPS = {
    indian: 'Indian voices',
    english: 'English',
    online: 'Online voices (may not work on all computers)',
    other: 'Other languages',
  };
  const GROUP_ORDER = [GROUPS.indian, GROUPS.english, GROUPS.online, GROUPS.other];

  // Voices for the dropdown, in this order:
  //   Indian voices: installed en-IN, installed hi-IN, then online Indian
  //                  voices (e.g. Google हिन्दी), whose label ends in "(online)"
  //   English:       other installed English voices
  //   Online voices: the remaining online voices
  //   Other languages: installed voices in other languages
  // Each item is { voiceURI, label, group, isOther }.
  function listVoices() {
    const groupOf = (v) => {
      if (isIndian(v)) return GROUPS.indian; // installed or online
      if (!isLocal(v)) return GROUPS.online;
      return isEnglish(v) ? GROUPS.english : GROUPS.other;
    };
    return voices
      .map((v) => {
        const group = groupOf(v);
        const online = !isLocal(v);
        return {
          voiceURI: v.voiceURI,
          // The Online group's name already says "online"; elsewhere, say it in the label.
          label: `${v.name} (${v.lang})${online && group !== GROUPS.online ? ' (online)' : ''}`,
          group,
          isOther: group === GROUPS.other,
          online,
          isHindi: isHindi(v),
          name: v.name,
        };
      })
      .sort(
        (a, b) =>
          GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) ||
          Number(a.online) - Number(b.online) || // installed before online
          Number(a.isHindi) - Number(b.isHindi) || // Indian English before Hindi
          a.name.localeCompare(b.name)
      )
      .map(({ voiceURI, label, group, isOther }) => ({ voiceURI, label, group, isOther }));
  }

  // '' means "choose automatically". Takes effect from the next sentence.
  function setPreferredVoice(voiceURI) {
    preferredURI = voiceURI || '';
    onlineFailed = false; // give online voices another chance
    if (state !== 'idle') useVoice(chooseVoice(readingLang));
  }

  function useVoice(next) {
    if (!next || next === voice) return;
    voice = next;
    console.log(`${LOG_PREFIX} Voice: ${voice.name} (${voice.lang})${voice.localService ? '' : ', online'}`);
  }

  // ---------- Text ----------

  // Makes text sound right when read aloud: drops markdown symbols and reads
  // complexity naturally ("O(n log n)" -> "O of n log n").
  function cleanForSpeech(text) {
    return String(text)
      .replace(/```[\s\S]*?(```|$)/g, ' ') // code blocks are never read out
      .replace(/\b([OΘΩ])\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g, (match, letter, inside) => {
        const spoken = inside
          .replace(/sqrt\(([^)]*)\)/gi, 'square root of $1')
          .replace(/\^\s*2\b/g, ' squared')
          .replace(/\^\s*3\b/g, ' cubed')
          .replace(/\^\s*(\w+)/g, ' to the power $1')
          .replace(/\s*\+\s*/g, ' plus ')
          .replace(/\s*[*×·]\s*/g, ' times ')
          .replace(/\s*\/\s*/g, ' over ');
        return `${letter} of ${spoken.trim()}`;
      })
      .replace(/\*\*|__|`/g, '') // bold and code markers
      .replace(/^\s*#{1,6}\s+/gm, '') // headings
      .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '') // bullet dashes and list numbers
      .replace(/\s+/g, ' ')
      .trim();
  }

  // ---------- Speaking ----------

  function setState(next) {
    if (state === next) return;
    state = next;
    handlers.onStateChange?.(state);
  }

  // Speaks sentences[index], then moves on to the next one when it ends.
  function speakCurrent() {
    if (index >= sentences.length) {
      finish();
      return;
    }
    const myRun = run;
    const text = sentences[index];
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.rate = rate; // speed changes take effect from the next sentence

    utterance.onend = () => {
      if (myRun !== run) return; // stopped or paused meanwhile
      clearTimeout(stallTimer);
      index++;
      speakCurrent();
    };
    utterance.onerror = (event) => {
      if (myRun !== run) return;
      clearTimeout(stallTimer);
      // "interrupted"/"canceled" come from our own stop/pause.
      if (event.error === 'interrupted' || event.error === 'canceled') return;
      handleFailure(event.error);
    };

    current = utterance;
    handlers.onSentence?.(index);
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      if (myRun === run) handleFailure('no sound for too long');
    }, STALL_BASE + (text.length * STALL_PER_CHAR) / rate);

    try {
      synth.speak(utterance);
    } catch (error) {
      handleFailure(error.message);
    }
  }

  // A sentence failed. If it was an online voice, switch to a local one and
  // say the same sentence again; otherwise give up quietly.
  function handleFailure(reason) {
    console.warn(`${LOG_PREFIX} Speech failed (${reason}) with voice ${voice?.name}.`);
    const local = reason !== 'not-allowed' && voice && !isLocal(voice) ? pickLocal(readingLang) : null;
    if (local) {
      onlineFailed = true;
      silence();
      useVoice(local);
      console.log(`${LOG_PREFIX} Switched to a local voice and continuing.`);
      startSoon(); // repeats the sentence that failed
      return;
    }
    finish();
  }

  // Cancels whatever is being spoken and invalidates its events.
  function silence() {
    run++;
    current = null;
    clearTimeout(stallTimer);
    if (isSupported()) synth.cancel();
  }

  // Starts speaking after a short delay (see RESTART_DELAY).
  function startSoon() {
    const myRun = run;
    setTimeout(() => {
      if (myRun === run && state === 'playing') speakCurrent();
    }, RESTART_DELAY);
  }

  function finish() {
    silence();
    sentences = [];
    index = 0;
    handlers.onSentence?.(-1);
    setState('idle');
  }

  // Speaks the list of sentences from the start. Resolves to false (and says
  // nothing) if speech is unavailable or there is no usable voice.
  async function play(list, newHandlers = {}, { lang = 'english' } = {}) {
    stop();
    await whenVoicesReady();
    const chosen = chooseVoice(lang);
    if (!chosen || !list.length) return false;
    voice = null;
    useVoice(chosen); // logs the voice name
    readingLang = lang;
    handlers = newHandlers;
    sentences = list;
    index = 0;
    setState('playing');
    startSoon();
    return true;
  }

  function pause() {
    if (state !== 'playing') return;
    silence();
    setState('paused');
  }

  function resume() {
    if (state !== 'paused') return;
    setState('playing');
    startSoon(); // repeats the paused sentence from its start
  }

  function stop() {
    if (state === 'idle') {
      if (isSupported()) synth.cancel();
      return;
    }
    finish();
  }

  function setRate(newRate) {
    rate = newRate;
  }

  return {
    isSupported,
    whenVoicesReady,
    onVoicesChanged,
    listVoices,
    setPreferredVoice,
    isPickedVoiceOnline,
    hasIndianVoice,
    cleanForSpeech,
    play,
    pause,
    resume,
    stop,
    setRate,
    getState: () => state,
  };
})();
