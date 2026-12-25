import { sanitizeNoteHTML } from '@/lib/sanitizeHtml';

export interface MarkdownDetectionResult {
  isMarkdown: boolean;
  score: number;
  signals: string[];
}

export interface ConvertMarkdownOptions {
  forEditor?: boolean;
  /** Optional heading shift: 1 keeps #->h1, ##->h2, ###+->h3; 2 maps #->h2, ##+->h3. */
  headingBase?: 1 | 2;
}

const ALLOWED_LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

const STRONG_SIGNALS = new Set(['heading', 'fenced_code', 'table', 'checklist']);

export function escapeHtmlText(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function normalizeNewlines(input: string): string {
  if (!input.includes('\r')) return input;
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === '\r') {
      out += '\n';
      if (i + 1 < input.length && input[i + 1] === '\n') i += 1;
    } else {
      out += ch;
    }
  }
  return out;
}

function countLeadingIndent(rawLine: string): number {
  let indent = 0;
  for (let i = 0; i < rawLine.length; i += 1) {
    const ch = rawLine[i];
    if (ch === ' ') indent += 1;
    else if (ch === '\t') indent += 2;
    else break;
  }
  return indent;
}

function getFenceMarker(trimmed: string): { char: '`' | '~'; length: number } | null {
  if (trimmed.length < 3) return null;
  const first = trimmed[0];
  if (first !== '`' && first !== '~') return null;
  let len = 0;
  while (len < trimmed.length && trimmed[len] === first) len += 1;
  return len >= 3 ? { char: first, length: len } : null;
}

function isClosingFence(trimmed: string, char: '`' | '~', minLen: number): boolean {
  let len = 0;
  while (len < trimmed.length && trimmed[len] === char) len += 1;
  if (len < minLen) return false;
  for (let i = len; i < trimmed.length; i += 1) {
    if (trimmed[i] !== ' ' && trimmed[i] !== '\t') return false;
  }
  return true;
}

function parseHeading(trimmed: string): { level: number; text: string } | null {
  let level = 0;
  while (level < trimmed.length && trimmed[level] === '#') level += 1;
  if (level < 1 || level > 6) return null;
  if (level >= trimmed.length) return null;
  const sep = trimmed[level];
  if (sep !== ' ' && sep !== '\t') return null;
  const text = trimmed.slice(level).trim();
  if (!text) return null;
  return { level, text };
}

function isHorizontalRule(trimmed: string): boolean {
  if (trimmed.length < 3) return false;
  let marker = '';
  let count = 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === ' ' || ch === '\t') continue;
    if (ch !== '-' && ch !== '*' && ch !== '_') return false;
    if (!marker) marker = ch;
    else if (ch !== marker) return false;
    count += 1;
  }
  return count >= 3;
}

function parseBlockquote(trimmed: string): string | null {
  if (!trimmed.startsWith('>')) return null;
  const rest = trimmed.slice(1);
  if (rest.length === 0) return '';
  if (rest[0] === ' ' || rest[0] === '\t') return rest.slice(1);
  return rest;
}

function parseChecklist(trimmed: string): { checked: boolean; text: string } | null {
  let rest = trimmed;
  if (
    rest.length >= 2 &&
    (rest[0] === '-' || rest[0] === '*' || rest[0] === '+' || rest[0] === '•') &&
    (rest[1] === ' ' || rest[1] === '\t')
  ) {
    rest = rest.slice(2).trimStart();
  }
  if (rest.length < 4) return null;
  if (rest[0] !== '[' || rest[2] !== ']') return null;
  const mark = rest[1];
  if (mark !== ' ' && mark !== 'x' && mark !== 'X') return null;
  if (rest[3] !== ' ' && rest[3] !== '\t') return null;
  const text = rest.slice(4).trim();
  if (!text) return null;
  return { checked: mark === 'x' || mark === 'X', text };
}

function parseUnorderedItem(trimmed: string): string | null {
  if (trimmed.length < 3) return null;
  const first = trimmed[0];
  if (first !== '-' && first !== '*' && first !== '+' && first !== '•') return null;
  if (trimmed[1] !== ' ' && trimmed[1] !== '\t') return null;
  const text = trimmed.slice(2).trim();
  return text.length > 0 ? text : null;
}

function parseOrderedItem(trimmed: string): { start: number; text: string } | null {
  let i = 0;
  while (i < trimmed.length && trimmed[i] >= '0' && trimmed[i] <= '9') i += 1;
  if (i === 0 || i > 9) return null;
  if (i + 1 >= trimmed.length) return null;
  const delim = trimmed[i];
  if (delim !== '.' && delim !== ')') return null;
  if (trimmed[i + 1] !== ' ' && trimmed[i + 1] !== '\t') return null;
  const text = trimmed.slice(i + 2).trim();
  if (!text) return null;
  const start = Number.parseInt(trimmed.slice(0, i), 10);
  if (!Number.isFinite(start) || start < 0) return null;
  return { start, text };
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim();
  let start = 0;
  let end = trimmed.length;
  if (trimmed.startsWith('|')) start = 1;
  if (end > start && trimmed.endsWith('|') && trimmed[end - 2] !== '\\') end -= 1;

  const cells: string[] = [];
  let current = '';
  for (let i = start; i < end; i += 1) {
    const ch = trimmed[i];
    if (ch === '\\' && i + 1 < end && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
    } else if (ch === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

type TableAlign = 'left' | 'center' | 'right' | null;

function parseTableSeparatorRow(line: string): TableAlign[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes('|') && !trimmed.includes('-')) return null;
  const cells = splitTableRow(trimmed);
  if (cells.length === 0) return null;
  const aligns: TableAlign[] = [];
  for (const cell of cells) {
    if (cell.length < 3) return null;
    const leftColon = cell.startsWith(':');
    const rightColon = cell.endsWith(':');
    const coreStart = leftColon ? 1 : 0;
    const coreEnd = rightColon ? cell.length - 1 : cell.length;
    if (coreEnd - coreStart < 3) return null;
    for (let i = coreStart; i < coreEnd; i += 1) {
      if (cell[i] !== '-') return null;
    }
    if (leftColon && rightColon) aligns.push('center');
    else if (rightColon) aligns.push('right');
    else if (leftColon) aligns.push('left');
    else aligns.push(null);
  }
  return aligns;
}

function isLikelyTableHeader(headerLine: string, separatorLine: string): TableAlign[] | null {
  const trimmedHeader = headerLine.trim();
  if (!trimmedHeader.includes('|')) return null;
  const aligns = parseTableSeparatorRow(separatorLine);
  if (!aligns) return null;
  const headerCells = splitTableRow(trimmedHeader);
  if (headerCells.length < 2 || aligns.length !== headerCells.length) return null;
  return aligns;
}

function isSafeLinkUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  // Reject control chars or whitespace inside scheme
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (!ALLOWED_LINK_PROTOCOLS.has(parsed.protocol)) return null;
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.hostname) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

function isWordChar(ch: string): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95
  );
}

/**
 * Pure O(n) single-pass inline Markdown formatter.
 * Input MUST be raw unescaped text; every literal segment is HTML-escaped before wrapping in tags.
 */
export function formatInlineMarkdownLinear(rawText: string): string {
  const len = rawText.length;
  let out = '';
  let plainStart = 0;
  let i = 0;

  const flushPlain = (end: number) => {
    if (end > plainStart) {
      out += escapeHtmlText(rawText.slice(plainStart, end));
    }
  };

  while (i < len) {
    const ch = rawText[i];

    // Inline code: `...`
    if (ch === '`') {
      const close = rawText.indexOf('`', i + 1);
      if (close > i + 1) {
        flushPlain(i);
        out += `<code>${escapeHtmlText(rawText.slice(i + 1, close))}</code>`;
        i = close + 1;
        plainStart = i;
        continue;
      }
    }

    // Markdown link: [label](url)
    if (ch === '[') {
      const closeBracket = rawText.indexOf(']', i + 1);
      if (closeBracket > i + 1 && closeBracket + 1 < len && rawText[closeBracket + 1] === '(') {
        const closeParen = rawText.indexOf(')', closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          flushPlain(i);
          const label = rawText.slice(i + 1, closeBracket);
          const urlCandidate = rawText.slice(closeBracket + 2, closeParen).trim();
          const safeHref = isSafeLinkUrl(urlCandidate);
          if (safeHref) {
            out += `<a href="${escapeHtmlText(safeHref)}" target="_blank" rel="noopener noreferrer">${formatInlineMarkdownLinear(label)}</a>`;
          } else {
            // Block unsafe schemes by rendering plain escaped label text
            out += escapeHtmlText(label);
          }
          i = closeParen + 1;
          plainStart = i;
          continue;
        }
      }
    }

    // Strikethrough: ~~...~~
    if (ch === '~' && i + 1 < len && rawText[i + 1] === '~') {
      const close = rawText.indexOf('~~', i + 2);
      if (close > i + 2) {
        flushPlain(i);
        out += `<del>${formatInlineMarkdownLinear(rawText.slice(i + 2, close))}</del>`;
        i = close + 2;
        plainStart = i;
        continue;
      }
    }

    // Bold: **...**
    if (ch === '*' && i + 1 < len && rawText[i + 1] === '*') {
      const close = rawText.indexOf('**', i + 2);
      if (close > i + 2) {
        flushPlain(i);
        out += `<strong>${formatInlineMarkdownLinear(rawText.slice(i + 2, close))}</strong>`;
        i = close + 2;
        plainStart = i;
        continue;
      }
    }

    // Bold: __...__
    if (ch === '_' && i + 1 < len && rawText[i + 1] === '_') {
      const prev = i > 0 ? rawText[i - 1] : '';
      const close = rawText.indexOf('__', i + 2);
      if (!isWordChar(prev) && close > i + 2 && !isWordChar(rawText[close + 2] || '')) {
        flushPlain(i);
        out += `<strong>${formatInlineMarkdownLinear(rawText.slice(i + 2, close))}</strong>`;
        i = close + 2;
        plainStart = i;
        continue;
      }
    }

    // Italic: *...*
    if (ch === '*' && i + 1 < len && rawText[i + 1] !== ' ' && rawText[i + 1] !== '*') {
      const close = rawText.indexOf('*', i + 1);
      if (close > i + 1 && rawText[close - 1] !== ' ') {
        flushPlain(i);
        out += `<em>${formatInlineMarkdownLinear(rawText.slice(i + 1, close))}</em>`;
        i = close + 1;
        plainStart = i;
        continue;
      }
    }

    // Italic: _..._ (avoid matching snake_case identifiers)
    if (ch === '_' && i + 1 < len && rawText[i + 1] !== ' ' && rawText[i + 1] !== '_') {
      const prev = i > 0 ? rawText[i - 1] : '';
      const close = rawText.indexOf('_', i + 1);
      if (
        !isWordChar(prev) &&
        close > i + 1 &&
        rawText[close - 1] !== ' ' &&
        !isWordChar(rawText[close + 1] || '')
      ) {
        flushPlain(i);
        out += `<em>${formatInlineMarkdownLinear(rawText.slice(i + 1, close))}</em>`;
        i = close + 1;
        plainStart = i;
        continue;
      }
    }

    i += 1;
  }

  flushPlain(len);
  return out;
}

function scanInlineSignals(line: string, signalSet: Set<string>): void {
  const len = line.length;
  for (let i = 0; i < len; i += 1) {
    const ch = line[i];
    if (ch === '`') {
      const close = line.indexOf('`', i + 1);
      if (close > i + 1) {
        signalSet.add('inline_code');
        i = close;
        continue;
      }
    }
    if (ch === '*' && i + 1 < len && line[i + 1] === '*') {
      const close = line.indexOf('**', i + 2);
      if (close > i + 2) {
        signalSet.add('bold');
        i = close + 1;
        continue;
      }
    }
    if (ch === '~' && i + 1 < len && line[i + 1] === '~') {
      const close = line.indexOf('~~', i + 2);
      if (close > i + 2) {
        signalSet.add('strike');
        i = close + 1;
        continue;
      }
    }
    if (ch === '[') {
      const closeBracket = line.indexOf(']', i + 1);
      if (closeBracket > i + 1 && closeBracket + 1 < len && line[closeBracket + 1] === '(') {
        const closeParen = line.indexOf(')', closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const url = line.slice(closeBracket + 2, closeParen).trim();
          if (isSafeLinkUrl(url)) {
            signalSet.add('link');
            i = closeParen;
          }
        }
      }
    }
  }
}

/**
 * Strictly linear O(n) Markdown detector.
 * Ignores content inside fenced code blocks when scoring other signals.
 * Avoids false positives on plain prose, dates, phone numbers, and bare URLs.
 */
export function detectMarkdown(text: string): MarkdownDetectionResult {
  if (!text || !text.trim()) {
    return { isMarkdown: false, score: 0, signals: [] };
  }

  const lines = normalizeNewlines(text).split('\n');
  const signalSet = new Set<string>();
  let orderedCount = 0;
  let unorderedCount = 0;
  let checklistCount = 0;
  let inFence: { char: '`' | '~'; length: number } | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();

    if (inFence) {
      if (isClosingFence(trimmed, inFence.char, inFence.length)) {
        inFence = null;
      }
      continue;
    }

    if (!trimmed) continue;

    const fence = getFenceMarker(trimmed);
    if (fence) {
      inFence = fence;
      signalSet.add('fenced_code');
      continue;
    }

    if (i + 1 < lines.length && isLikelyTableHeader(lines[i], lines[i + 1])) {
      signalSet.add('table');
      i += 1;
      continue;
    }

    if (parseHeading(trimmed)) {
      signalSet.add('heading');
      scanInlineSignals(trimmed, signalSet);
      continue;
    }

    if (isHorizontalRule(trimmed)) {
      signalSet.add('hr');
      continue;
    }

    if (parseChecklist(trimmed)) {
      checklistCount += 1;
      signalSet.add('checklist');
      scanInlineSignals(trimmed, signalSet);
      continue;
    }

    if (parseUnorderedItem(trimmed)) {
      unorderedCount += 1;
      signalSet.add('unordered_list');
      scanInlineSignals(trimmed, signalSet);
      continue;
    }

    if (parseOrderedItem(trimmed)) {
      orderedCount += 1;
      signalSet.add('ordered_list');
      scanInlineSignals(trimmed, signalSet);
      continue;
    }

    if (parseBlockquote(trimmed) !== null) {
      signalSet.add('blockquote');
      scanInlineSignals(trimmed, signalSet);
      continue;
    }

    scanInlineSignals(trimmed, signalSet);
  }

  const signals = Array.from(signalSet);
  let score = 0;
  for (const sig of signals) {
    if (STRONG_SIGNALS.has(sig)) score += 3;
    else if (sig === 'ordered_list' || sig === 'unordered_list') score += 1;
    else score += 1;
  }
  if (orderedCount >= 2) score += 2;
  if (unorderedCount >= 2) score += 2;
  if (checklistCount >= 1) score += 1;

  const hasStrongSignal = signals.some((s) => STRONG_SIGNALS.has(s));
  const hasMultiList = orderedCount >= 2 || unorderedCount >= 2;
  const isMarkdown = hasStrongSignal || hasMultiList || signals.length >= 2;

  return { isMarkdown, score, signals };
}

interface ListFrame {
  type: 'ul' | 'ol';
  indent: number;
  liOpen: boolean;
}

/**
 * Strictly linear O(n) Markdown-to-HTML converter for Buyo Notes.
 * Escapes all raw text BEFORE emitting HTML tags and sanitizes final output via DOMPurify.
 */
export function convertMarkdownToNoteHtml(
  markdown: string,
  options?: ConvertMarkdownOptions
): string {
  if (!markdown || !markdown.trim()) return '';
  const forEditor = Boolean(options?.forEditor);
  const headingBase = options?.headingBase ?? 1;
  const lines = normalizeNewlines(markdown).split('\n');
  const html: string[] = [];

  const listStack: ListFrame[] = [];
  let inChecklistUl = false;
  let quoteLines: string[] = [];
  let paragraphLines: string[] = [];

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    const joined = paragraphLines.map((line) => formatInlineMarkdownLinear(line)).join('<br>');
    html.push(`<p>${joined}</p>`);
    paragraphLines = [];
  };

  const flushBlockquote = () => {
    if (quoteLines.length === 0) return;
    const joined = quoteLines
      .map((line) => (line.trim() ? formatInlineMarkdownLinear(line) : ''))
      .join('<br>');
    html.push(`<blockquote><p>${joined}</p></blockquote>`);
    quoteLines = [];
  };

  const closeChecklist = () => {
    if (inChecklistUl) {
      html.push('</ul>');
      inChecklistUl = false;
    }
  };

  const closeListsTo = (targetLength: number) => {
    while (listStack.length > targetLength) {
      const top = listStack.pop()!;
      if (top.liOpen) html.push('</li>');
      html.push(top.type === 'ol' ? '</ol>' : '</ul>');
    }
  };

  const flushAllBlocks = () => {
    flushParagraph();
    flushBlockquote();
    closeChecklist();
    closeListsTo(0);
  };

  const pushListItem = (type: 'ul' | 'ol', indent: number, text: string, orderedStart = 1) => {
    flushParagraph();
    flushBlockquote();
    closeChecklist();

    // Pop deeper levels
    while (listStack.length > 0 && listStack[listStack.length - 1].indent > indent) {
      const top = listStack.pop()!;
      if (top.liOpen) html.push('</li>');
      html.push(top.type === 'ol' ? '</ol>' : '</ul>');
    }

    const current = listStack[listStack.length - 1];
    if (!current || indent > current.indent) {
      const openTag = type === 'ol' && orderedStart > 1 ? `<ol start="${orderedStart}">` : `<${type}>`;
      html.push(openTag);
      listStack.push({ type, indent, liOpen: false });
    } else if (current.type !== type) {
      if (current.liOpen) html.push('</li>');
      html.push(current.type === 'ol' ? '</ol>' : '</ul>');
      listStack.pop();
      const openTag = type === 'ol' && orderedStart > 1 ? `<ol start="${orderedStart}">` : `<${type}>`;
      html.push(openTag);
      listStack.push({ type, indent, liOpen: false });
    } else if (current.liOpen) {
      html.push('</li>');
      current.liOpen = false;
    }

    html.push(`<li>${formatInlineMarkdownLinear(text)}`);
    listStack[listStack.length - 1].liOpen = true;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      flushAllBlocks();
      continue;
    }

    // Fenced code blocks
    const fence = getFenceMarker(trimmed);
    if (fence) {
      flushAllBlocks();
      const codeLines: string[] = [];
      let j = i + 1;
      while (j < lines.length) {
        if (isClosingFence(lines[j].trim(), fence.char, fence.length)) {
          break;
        }
        codeLines.push(lines[j]);
        j += 1;
      }
      html.push(`<pre><code>${escapeHtmlText(codeLines.join('\n'))}</code></pre>`);
      i = j;
      continue;
    }

    // GFM tables
    if (i + 1 < lines.length) {
      const aligns = isLikelyTableHeader(rawLine, lines[i + 1]);
      if (aligns) {
        flushAllBlocks();
        const headerCells = splitTableRow(rawLine);
        html.push('<table><thead><tr>');
        for (let c = 0; c < headerCells.length; c += 1) {
          const alignAttr = aligns[c] ? ` align="${aligns[c]}"` : '';
          html.push(`<th${alignAttr}>${formatInlineMarkdownLinear(headerCells[c])}</th>`);
        }
        html.push('</tr></thead><tbody>');

        let j = i + 2;
        while (j < lines.length) {
          const rowRaw = lines[j];
          const rowTrimmed = rowRaw.trim();
          if (!rowTrimmed || !rowTrimmed.includes('|')) break;
          const rowCells = splitTableRow(rowRaw);
          html.push('<tr>');
          for (let c = 0; c < headerCells.length; c += 1) {
            const alignAttr = aligns[c] ? ` align="${aligns[c]}"` : '';
            const cellText = rowCells[c] ?? '';
            html.push(`<td${alignAttr}>${formatInlineMarkdownLinear(cellText)}</td>`);
          }
          html.push('</tr>');
          j += 1;
        }
        html.push('</tbody></table>');
        i = j - 1;
        continue;
      }
    }

    // Headings
    const heading = parseHeading(trimmed);
    if (heading) {
      flushAllBlocks();
      const tag =
        headingBase === 2
          ? heading.level === 1
            ? 'h2'
            : 'h3'
          : heading.level === 1
          ? 'h1'
          : heading.level === 2
          ? 'h2'
          : 'h3';
      html.push(`<${tag}>${formatInlineMarkdownLinear(heading.text)}</${tag}>`);
      continue;
    }

    // Horizontal rule
    if (isHorizontalRule(trimmed)) {
      flushAllBlocks();
      html.push('<hr>');
      continue;
    }

    // Blockquote
    const quoteText = parseBlockquote(trimmed);
    if (quoteText !== null) {
      flushParagraph();
      closeChecklist();
      closeListsTo(0);
      quoteLines.push(quoteText);
      continue;
    }

    // Checklist
    const checkItem = parseChecklist(trimmed);
    if (checkItem) {
      flushParagraph();
      flushBlockquote();
      closeListsTo(0);
      const rendered = formatInlineMarkdownLinear(checkItem.text);
      if (forEditor) {
        closeChecklist();
        html.push(`<p>${checkItem.checked ? '☑' : '☐'} ${rendered}</p>`);
      } else {
        if (!inChecklistUl) {
          html.push('<ul class="apple-wt-checklist">');
          inChecklistUl = true;
        }
        html.push(
          `<li class="apple-wt-check-item" data-checked="${checkItem.checked ? 'true' : 'false'}"><span class="apple-wt-check-box" aria-hidden="true">${checkItem.checked ? '✓' : ''}</span><span class="apple-wt-check-text">${rendered}</span></li>`
        );
      }
      continue;
    }

    // Unordered list item
    const bulletText = parseUnorderedItem(trimmed);
    if (bulletText !== null) {
      pushListItem('ul', countLeadingIndent(rawLine), bulletText);
      continue;
    }

    // Ordered list item
    const orderedItem = parseOrderedItem(trimmed);
    if (orderedItem) {
      pushListItem('ol', countLeadingIndent(rawLine), orderedItem.text, orderedItem.start);
      continue;
    }

    // Regular paragraph line
    flushBlockquote();
    closeChecklist();
    closeListsTo(0);
    paragraphLines.push(trimmed);
  }

  flushAllBlocks();
  return sanitizeNoteHTML(html.join(''));
}
