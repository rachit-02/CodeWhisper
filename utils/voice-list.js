// CodeWhisper voice list: fills a <select> with the browser's voices, grouped
// the same way in the panel and the popup (see cwSpeech.listVoices):
//   Automatic, Indian voices, English, Online voices, and - only with
//   "Show all voices" - Other languages.

// `selected` is the saved voiceURI ('' = Automatic). A saved voice from the
// hidden "Other languages" group is still shown, so the dropdown never
// pretends a different voice is in use. Returns { showAll }: whether
// other-language voices ended up listed (to tick the checkbox).
function cwFillVoiceSelect(select, { selected, showAll }) {
  const voices = cwSpeech.listVoices();
  const show = showAll || voices.some((voice) => voice.isOther && voice.voiceURI === selected);

  select.textContent = '';
  const automatic = document.createElement('option');
  automatic.value = '';
  automatic.textContent = 'Automatic (best installed voice)';
  select.appendChild(automatic);

  const groups = {};
  for (const voice of voices) {
    if (voice.isOther && !show) continue;
    if (!groups[voice.group]) {
      groups[voice.group] = document.createElement('optgroup');
      groups[voice.group].label = voice.group;
      select.appendChild(groups[voice.group]);
    }
    const option = document.createElement('option');
    option.value = voice.voiceURI;
    option.textContent = voice.label;
    groups[voice.group].appendChild(option);
  }

  // Show the saved voice if this computer has it, otherwise "Automatic".
  select.value = selected;
  if (select.value !== selected) select.value = '';
  return { showAll: show };
}
