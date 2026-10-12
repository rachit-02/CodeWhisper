// CodeWhisper answer renderer.
// Turns the AI's answer (lightly formatted text) into page elements:
// paragraphs, **bold**, `inline code`, bullet and numbered lists, and
// ``` fenced code blocks shown as a code box with a Copy button.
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
        cwAppendInline(item, lines[i].match(itemPattern)[1]);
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
      cwAppendInline(paragraph, heading[1].replace(/\*\*/g, ''));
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
    cwAppendInline(paragraph, paragraphLines.join('\n'));
    container.appendChild(paragraph);
  }
}
