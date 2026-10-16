// CodeWhisper answer renderer.
// Turns the AI's answer (lightly formatted text) into page elements:
// paragraphs, **bold**, `inline code`, bullet and numbered lists, and
// ``` fenced code blocks shown as a code box with a Copy button.
// Every sentence is wrapped in <span class="cw-sentence"> so the one being
// read aloud can be highlighted.
//
// Safety: the answer is never inserted as HTML. Every piece of text is added
// with textContent, so anything like <script> or <img onerror=...> in the
// answer shows up as harmless visible text.

// How long the Copy button says "Copied!" (ms).
const CW_COPIED_DURATION = 2000;

// Adds text to `parent`, turning **bold** and `code` into elements.
function cwAppendInline(parent, text) {
  // Split into plain text, **bold** pieces and `code` pieces.
  const pieces = text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g);
  for (const piece of pieces) {
    if (!piece) continue;
    if (piece.length > 2 && piece.startsWith('`') && piece.endsWith('`')) {
      const code = document.createElement('code');
      code.className = 'cw-inline-code';
      code.textContent = piece.slice(1, -1);
      parent.appendChild(code);
    } else if (piece.length > 4 && piece.startsWith('**') && piece.endsWith('**')) {
      const strong = document.createElement('strong');
      strong.textContent = piece.slice(2, -2);
      parent.appendChild(strong);
    } else {
      parent.appendChild(document.createTextNode(piece));
    }
  }
}

// Splits text into sentences and the separators between them (spaces or
// line breaks). A sentence ends at . ! or ? followed by a space, or at a
// line break - but never inside `code` or **bold**, so those stay whole.
// Returns [{ text, isSentence }].
function cwSplitSentences(text) {
  const pieces = [];
  let start = 0;
  let inCode = false;
  let inBold = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];

    // Track whether we are inside `code` or **bold**.
    if (char === '`') {
      inCode = !inCode;
    } else if (!inCode && char === '*' && text[i + 1] === '*') {
      inBold = !inBold;
      i++; // skip the second *
    }
    if (inCode || inBold) continue;

    // Where does a sentence end? Either at a line break, or after . ! ?
    // (possibly followed by a closing ` or **) when a space comes next.
    let end = -1;
    if (char === '\n') {
      end = i;
    } else if (i + 1 >= text.length || /\s/.test(text[i + 1])) {
      const before = text.slice(start, i + 1).replace(/(\*\*|`)$/, '');
      if (/[.!?]$/.test(before)) end = i + 1;
    }
    if (end === -1) continue;

    // Cut the sentence, then the whitespace after it.
    let next = end;
    while (next < text.length && /\s/.test(text[next])) next++;
    pieces.push({ text: text.slice(start, end), isSentence: true });
    if (next > end) pieces.push({ text: text.slice(end, next), isSentence: false });
    start = next;
    i = next - 1;
  }
  if (start < text.length) pieces.push({ text: text.slice(start), isSentence: true });
  return pieces.filter((piece) => piece.text);
}

// Adds text to `parent`, with each sentence in its own span.
function cwAppendSentences(parent, text) {
  for (const piece of cwSplitSentences(text)) {
    if (!piece.isSentence || !piece.text.trim()) {
      parent.appendChild(document.createTextNode(piece.text));
      continue;
    }
    const span = document.createElement('span');
    span.className = 'cw-sentence';
    cwAppendInline(span, piece.text);
    parent.appendChild(span);
  }
}

// Copies text to the clipboard. Resolves to true if it worked.
async function cwCopyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    // Older fallback, for when the clipboard API is blocked on the page.
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch (fallbackError) {
      copied = false;
    }
    area.remove();
    return copied;
  }
}

// Builds a code box: a small bar (language + Copy button) above the code.
function cwCreateCodeBox(code, language) {
  const box = document.createElement('div');
  box.className = 'cw-code';

  const bar = document.createElement('div');
  bar.className = 'cw-code-bar';
  const label = document.createElement('span');
  label.textContent = language || 'code';
  const copyButton = document.createElement('button');
  copyButton.type = 'button';
  copyButton.className = 'cw-copy';
  copyButton.textContent = 'Copy';
  copyButton.setAttribute('aria-label', `Copy ${language || ''} code`.replace(/\s+/g, ' '));

  let resetTimer = null;
  copyButton.addEventListener('click', async () => {
    const copied = await cwCopyText(code);
    copyButton.textContent = copied ? 'Copied!' : 'Copy failed';
    clearTimeout(resetTimer);
    resetTimer = setTimeout(() => {
      copyButton.textContent = 'Copy';
    }, CW_COPIED_DURATION);
  });
  bar.append(label, copyButton);

  const pre = document.createElement('pre');
  const codeElement = document.createElement('code');
  codeElement.textContent = code;
  pre.appendChild(codeElement);

  box.append(bar, pre);
  return box;
}

// Replaces the contents of `container` with the formatted answer.
function cwRenderAnswer(container, text) {
  container.textContent = '';
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');

  const FENCE = /^\s*```\s*([\w+#.-]*)\s*$/;   // ```java  or  ```
  const BULLET = /^\s*[-*•]\s+(.*)$/;          // - item
  const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;      // 1. item
  const HEADING = /^\s*#{1,6}\s+(.*)$/;        // ## title
  const startsBlock = (line) =>
    FENCE.test(line) || BULLET.test(line) || NUMBERED.test(line) || HEADING.test(line);

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Blank lines only separate blocks.
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block: everything up to the closing ``` (or the end of the
    // answer, if the AI was cut off before closing it).
    const fence = line.match(FENCE);
    if (fence) {
      const codeLines = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip the closing ```
      container.appendChild(cwCreateCodeBox(codeLines.join('\n'), fence[1]));
      continue;
    }

    // Bullet or numbered list: all the items that follow each other.
    const itemPattern = BULLET.test(line) ? BULLET : NUMBERED.test(line) ? NUMBERED : null;
    if (itemPattern) {
      const list = document.createElement(itemPattern === BULLET ? 'ul' : 'ol');
      while (i < lines.length && itemPattern.test(lines[i])) {
        const item = document.createElement('li');
        cwAppendSentences(item, lines[i].match(itemPattern)[1]);
        list.appendChild(item);
        i++;
      }
      container.appendChild(list);
      continue;
    }

    // Heading: shown as a bold line (the AI is asked not to use them).
    const heading = line.match(HEADING);
    if (heading) {
      const paragraph = document.createElement('p');
      paragraph.className = 'cw-heading';
      cwAppendSentences(paragraph, heading[1].replace(/\*\*/g, ''));
      container.appendChild(paragraph);
      i++;
      continue;
    }

    // Paragraph: lines up to the next blank line or the next block.
    const paragraphLines = [];
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i])) {
      paragraphLines.push(lines[i].trim());
      i++;
    }
    const paragraph = document.createElement('p');
    cwAppendSentences(paragraph, paragraphLines.join('\n'));
    container.appendChild(paragraph);
  }
}
