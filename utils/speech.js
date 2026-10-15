// CodeWhisper speech: reads answers aloud with the browser's Web Speech API.
//
// Chrome cuts off long utterances and its pause/resume is unreliable, so the
// answer is spoken one sentence at a time. "Pause" stops the current sentence
// and "resume" starts that sentence again from its beginning.
//
// Usage (from content.js):
//   const started = await cwSpeech.play(['First sentence.', 'Second.'], {
//     onSentence(index) {},   // index of the sentence being spoken, -1 when done
//     onStateChange(state) {} // 'idle' | 'playing' | 'paused'
//   });

const cwSpeech = (() => {
  const synth = window.speechSynthesis;
  const VOICE_WAIT = 3000; // how long to wait for the voice list (ms)
  const RESTART_DELAY = 60; // Chrome can drop a speak() right after cancel()

  let voice = null; // chosen SpeechSynthesisVoice
  let voicePromise = null;
  let sentences = [];
  let index = 0;
  let state = 'idle';
  let rate = 1;
  let handlers = {};
  let current = null; // the utterance being spoken (kept so Chrome does not garbage-collect it)
  let run = 0; // goes up on every stop/pause so old utterance events are ignored

  function isSupported() {
    return Boolean(synth) && typeof SpeechSynthesisUtterance === 'function';
  }

  // Voices load asynchronously: the list is often empty at first and fills
  // in when "voiceschanged" fires.
  function loadVoices() {
    return new Promise((resolve) => {
      const voices = synth.getVoices();
      if (voices.length) {
        resolve(voices);
        return;
      }
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        synth.removeEventListener('voiceschanged', finish);
        resolve(synth.getVoices());
      };
      synth.addEventListener('voiceschanged', finish);
      setTimeout(finish, VOICE_WAIT);
    });
  }

  // Indian English suits both English and Hinglish (Hinglish answers are in
  // Roman letters), so prefer en-IN, then any English voice.
  function pickVoice(voices) {
    const langOf = (v) => (v.lang || '').replace('_', '-').toLowerCase();
    const english = voices.filter((v) => langOf(v).startsWith('en'));
    return (
      english.find((v) => langOf(v) === 'en-in') ||
      english.find((v) => v.default) ||
      english.find((v) => langOf(v) === 'en-us') ||
      english[0] ||
      null
    );
  }

  // Resolves to the chosen voice, or null if this browser has no English voice.
  function getVoice() {
    if (!isSupported()) return Promise.resolve(null);
    if (!voicePromise) {
      voicePromise = loadVoices().then((voices) => {
        voice = pickVoice(voices);
        if (!voice) voicePromise = null; // try again next time
        return voice;
      });
    }
    return voicePromise;
  }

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
    const utterance = new SpeechSynthesisUtterance(sentences[index]);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.rate = rate; // speed changes take effect from the next sentence

    utterance.onend = () => {
      if (myRun !== run) return; // stopped or paused meanwhile
      index++;
      speakCurrent();
    };
    utterance.onerror = (event) => {
      if (myRun !== run) return;
      // "interrupted"/"canceled" come from our own stop/pause.
      if (event.error === 'interrupted' || event.error === 'canceled') return;
      console.warn('[CodeWhisper] Speech stopped:', event.error);
      finish();
    };

    current = utterance;
    handlers.onSentence?.(index);
    try {
      synth.speak(utterance);
    } catch (error) {
      console.warn('[CodeWhisper] Speech failed:', error.message);
      finish();
    }
  }

  // Cancels whatever is being spoken and invalidates its events.
  function silence() {
    run++;
    current = null;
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
  // nothing) if speech is unavailable or there is no English voice.
  async function play(list, newHandlers = {}) {
    stop();
    const chosen = await getVoice();
    if (!chosen || !list.length) return false;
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
    getVoice,
    cleanForSpeech,
    play,
    pause,
    resume,
    stop,
    setRate,
    getState: () => state,
  };
})();
