export function htmlToPlainText(html: string): string {
  if (!html) return '';

  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const output: string[] = [];

    const visit = (node: Node): void => {
      if (node.nodeType === 3) {
        output.push(node.nodeValue || '');
        return;
      }
      if (node.nodeType !== 1) return;

      const element = node as Element;
      const tag = element.tagName.toLowerCase();
      if (['script', 'style', 'template', 'iframe', 'object', 'embed'].includes(tag)) return;

      if (tag === 'br') {
        output.push('\n');
        return;
      }
      if (['p', 'div', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote'].includes(tag)) {
        output.push(tag === 'li' ? '• ' : '\n');
      }
      for (const child of Array.from(element.childNodes)) visit(child);
      if (['p', 'div', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote'].includes(tag)) {
        output.push('\n');
      }
    };

    visit(doc.body);
    return output.join('').replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  // DOM-free fallback for SSR/test environments. This is a character parser,
  // intentionally not a regular-expression HTML filter.
  let text = '';
  let inTag = false;
  let tagName = '';
  for (let i = 0; i < html.length; i += 1) {
    const char = html[i];
    if (char === '<') {
      inTag = true;
      tagName = '';
      continue;
    }
    if (inTag) {
      if (char === '>') {
        inTag = false;
        const normalized = tagName.trim().split(/\s+/)[0].toLowerCase();
        if (normalized === 'br') text += '\n';
        if (['p', 'div', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote'].includes(normalized)) text += '\n';
      } else if (!tagName && char === '/') {
        tagName = '/';
      } else {
        tagName += char;
      }
      continue;
    }
    text += char;
  }
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
