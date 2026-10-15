// CodeWhisper speech: reads answers aloud with the browser's Web Speech API.
//
// Chrome cuts off long utterances and its pause/resume is unreliable, so the
// answer is spoken one sentence at a time. "Pause" stops the current sentence
// and "resume" starts that sentence again from its beginning.
//
// Google's online voices need internet and sometimes stop mid-way. If one
// fails (or goes silent), we switch to a voice installed on the computer and
// carry on from the same sentence.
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
  let readingLang = 'english';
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
  const isGoogleHindi = (v) => langOf(v) === 'hi-in' && /google/i.test(v.name);
  const isIndianEnglish = (v) => langOf(v) === 'en-in';
  const isGoogleUk = (v) => /google uk english/i.test(v.name);
  const isEnglish = (v) => langOf(v).startsWith('en');
  const isDefaultEnglish = (v) => isEnglish(v) && v.default;

  // Order of preference for each explanation language. Hinglish answers are
  // Hindi words in Roman letters, which Google's Hindi voice reads well.
  const PREFERENCES = {
    hinglish: [isGoogleHindi, isIndianEnglish, isDefaultEnglish, isEnglish],
    english: [isIndianEnglish, isGoogleHindi, isGoogleUk, isDefaultEnglish, isEnglish],
  };

  // Returns the first voice matching the earliest preference, or null.
  function pickFrom(list, lang) {
    for (const matches of PREFERENCES[lang] || PREFERENCES.english) {
      const found = list.find(matches);
      if (found) return found;
    }
    return null;
  }

  // A voice installed on this computer (works offline), or null.
  function pickLocal(lang) {
    return pickFrom(voices.filter((v) => v.localService), lang);
  }

  // The voice to use: the one picked in the dropdown if it exists here,
  // otherwise the automatic choice for the language.
  function chooseVoice(lang) {
    const picked = preferredURI && voices.find((v) => v.voiceURI === preferredURI);
    if (picked && !(onlineFailed && !picked.localService)) return picked;
    if (onlineFailed) return pickLocal(lang) || pickFrom(voices, lang);
    return pickFrom(voices, lang);
  }

  // Voices for the dropdown: Indian and Hindi first, then other English,
  // then everything else. Each item is { voiceURI, name, lang, group }.
  function listVoices() {
    const groupOf = (v) =>
      isIndianEnglish(v) || langOf(v) === 'hi-in' ? 'Indian & Hindi' : isEnglish(v) ? 'English' : 'Other languages';
    const order = ['Indian & Hindi', 'English', 'Other languages'];
    return voices
      .map((v) => ({ voiceURI: v.voiceURI, name: v.name, lang: v.lang, group: groupOf(v) }))
      .sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group) || a.name.localeCompare(b.name));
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
    const local = reason !== 'not-allowed' && voice && !voice.localService ? pickLocal(readingLang) : null;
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
  // nothing) if speech is unavailable or there is no suitable voice.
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
    cleanForSpeech,
    play,
    pause,
    resume,
    stop,
    setRate,
    getState: () => state,
  };
})();
