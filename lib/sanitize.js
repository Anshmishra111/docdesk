'use strict';

// Tags whose entire contents (not just the wrapper tag) must be discarded.
const DROP_WITH_CONTENT_RE = /<(script|style|iframe|object|embed|svg|math|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>|<(script|style|iframe|object|embed|svg|math|noscript|template)\b[^>]*$/gi;
const COMMENT_RE = /<!--[\s\S]*?-->/g;
const ALLOWED_TAG_RE = /^<\s*(\/?)\s*(b|strong|i|em|u|s|strike|del|h1|h2|h3|p|div|br|hr|ul|ol|li|blockquote|code|pre)\b[^<>]*?(\/?)\s*>$/i;
const VOID_TAGS = new Set(['br', 'hr']);
const TAG_NORMALIZE = {
  strike: 's',
  del: 's',
};

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Strict allowlist HTML sanitizer.
 * Keeps semantic rich-text formatting tags, strips ALL attributes (onclick, style, href, etc.),
 * removes active/embedded tags along with their bodies, and escapes stray angle brackets in text.
 */
function sanitizeHtml(input) {
  const raw = String(input ?? '')
    .replace(COMMENT_RE, '')
    .replace(DROP_WITH_CONTENT_RE, '');

  const parts = raw.split(/(<[^<>]*>)/);
  const out = [];

  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (!part) continue;

    if (i % 2 === 1) {
      const match = part.match(ALLOWED_TAG_RE);
      if (!match) continue;
      const isClosing = Boolean(match[1]);
      let tag = match[2].toLowerCase();
      if (TAG_NORMALIZE[tag]) tag = TAG_NORMALIZE[tag];

      if (VOID_TAGS.has(tag)) {
        if (!isClosing) out.push(`<${tag}>`);
      } else {
        out.push(`<${isClosing ? '/' : ''}${tag}>`);
      }
    } else {
      out.push(part.replace(/</g, '&lt;').replace(/>/g, '&gt;'));
    }
  }

  return out.join('');
}

function stripTagsToText(html) {
  return String(html ?? '')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/blockquote)\s*>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function plainTextToHtml(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  if (lines.length === 1 && lines[0] === '') return '<p><br></p>';
  return lines
    .map(line => (line.trim() === '' ? '<p><br></p>' : `<p>${escapeHtml(line)}</p>`))
    .join('');
}

function formatInlineMarkdown(escapedLine) {
  // Runs on already HTML-escaped text so inline HTML cannot be injected.
  const codeSpans = [];
  let text = escapedLine.replace(/`([^`]+)`/g, (_, code) => {
    const idx = codeSpans.push(`<code>${code}</code>`) - 1;
    return `\u0000CODE${idx}\u0000`;
  });

  text = text
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<strong>$1</strong>')
    .replace(/~~([^~]+)~~/g, '<s>$1</s>')
    .replace(/(^|[^\*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/(^|[^_])_([^_]+)_(?!_)/g, '$1<em>$2</em>');

  return text.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeSpans[Number(idx)] || '');
}

/**
 * Converts a practical subset of Markdown to safe semantic HTML for editable documents.
 * Supports headings (h1-h3), bold, italic, strikethrough, inline code, fenced code blocks,
 * blockquotes, horizontal rules, bullet lists, and numbered lists.
 */
function markdownToHtml(markdown) {
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n');
  const html = [];
  let listType = null;
  let inCodeBlock = false;
  let codeLines = [];
  let paragraphLines = [];

  const flushParagraph = () => {
    if (!paragraphLines.length) return;
    html.push(`<p>${paragraphLines.map(l => formatInlineMarkdown(escapeHtml(l))).join('<br>')}</p>`);
    paragraphLines = [];
  };

  const closeList = () => {
    if (!listType) return;
    html.push(`</${listType}>`);
    listType = null;
  };

  const flushCodeBlock = () => {
    if (!inCodeBlock) return;
    html.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
    inCodeBlock = false;
    codeLines = [];
  };

  for (const line of lines) {
    if (/^```/.test(line.trim())) {
      if (inCodeBlock) {
        flushCodeBlock();
      } else {
        flushParagraph();
        closeList();
        inCodeBlock = true;
      }
      continue;
    }

    if (inCodeBlock) {
      codeLines.push(line);
      continue;
    }

    if (line.trim() === '') {
      flushParagraph();
      closeList();
      continue;
    }

    if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
      flushParagraph();
      closeList();
      html.push('<hr>');
      continue;
    }

    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      flushParagraph();
      closeList();
      const level = headingMatch[1].length;
      html.push(`<h${level}>${formatInlineMarkdown(escapeHtml(headingMatch[2].trim()))}</h${level}>`);
      continue;
    }

    const quoteMatch = line.match(/^>\s?(.*)$/);
    if (quoteMatch) {
      flushParagraph();
      closeList();
      html.push(`<blockquote>${formatInlineMarkdown(escapeHtml(quoteMatch[1]))}</blockquote>`);
      continue;
    }

    const ulMatch = line.match(/^\s*[-*+]\s+(.+)$/);
    if (ulMatch) {
      flushParagraph();
      if (listType !== 'ul') {
        closeList();
        listType = 'ul';
        html.push('<ul>');
      }
      html.push(`<li>${formatInlineMarkdown(escapeHtml(ulMatch[1]))}</li>`);
      continue;
    }

    const olMatch = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (olMatch) {
      flushParagraph();
      if (listType !== 'ol') {
        closeList();
        listType = 'ol';
        html.push('<ol>');
      }
      html.push(`<li>${formatInlineMarkdown(escapeHtml(olMatch[1]))}</li>`);
      continue;
    }

    closeList();
    paragraphLines.push(line);
  }

  flushCodeBlock();
  flushParagraph();
  closeList();

  return sanitizeHtml(html.join('') || '<p><br></p>');
}

module.exports = {
  escapeHtml,
  sanitizeHtml,
  stripTagsToText,
  plainTextToHtml,
  markdownToHtml,
};
