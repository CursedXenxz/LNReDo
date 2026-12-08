import { load, type CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';

const INLINE_NODE_NAMES = new Set([
  '#text',
  'B',
  'I',
  'SPAN',
  'EM',
  'BR',
  'STRONG',
  'A',
  'MARK',
]);

const nodeName = (node: AnyNode) =>
  node.type === 'text'
    ? '#text'
    : 'name' in node
      ? node.name.toUpperCase()
      : '';

const isElement = (node: AnyNode): node is Element => node.type === 'tag';

const isReadable = (element: Element) => {
  const name = element.name.toUpperCase();
  if (name !== 'SPAN' && INLINE_NODE_NAMES.has(name)) return false;
  if (element.childNodes.length === 0) return false;
  return element.childNodes.every(child =>
    INLINE_NODE_NAMES.has(nodeName(child)),
  );
};

export interface TtsTextOptions {
  /** Word -> spoken-as replacements, applied case-insensitively per word. */
  pronunciations?: Record<string, string>;
  /** Skip text inside bracket pairs instead of reading it aloud. */
  silenceBrackets?: boolean;
  /**
   * Extra bracket pairs to silence, written as opening+closing characters,
   * e.g. "«» ‹›". They apply while bracket silence is on.
   */
  silenceCustomPairs?: string;
}

const BRACKET_PAIRS: Record<string, string> = {
  '(': ')',
  '[': ']',
  '{': '}',
  '（': '）',
  '［': '］',
  '｛': '｝',
  '【': '】',
  '〔': '〕',
  '«': '»',
  '‹': '›',
  '《': '》',
  '〈': '〉',
  '⟨': '⟩',
  '⟪': '⟫',
  '⌈': '⌉',
  '⌊': '⌋',
  '〘': '〙',
  '〚': '〛',
};

/**
 * Parses a custom-pairs string like "«» ‹›" into an open -> close map.
 * Separators (spaces, commas, newlines) are ignored; the remaining
 * characters are read two at a time.
 */
export const parseCustomBracketPairs = (
  input?: string,
): Record<string, string> => {
  if (!input) return {};
  const chars = [...input.replace(/[\s,;]+/g, '')];
  const pairs: Record<string, string> = {};
  for (let index = 0; index + 1 < chars.length; index += 2) {
    pairs[chars[index]] = chars[index + 1];
  }
  return pairs;
};

/** Removes bracketed segments (including nested ones) from TTS text. */
export const removeBracketedText = (text: string, customPairs?: string) => {
  const pairs = { ...BRACKET_PAIRS, ...parseCustomBracketPairs(customPairs) };
  let result = '';
  const openStack: string[] = [];
  for (const char of text) {
    if (openStack.length === 0) {
      if (char in pairs) {
        openStack.push(pairs[char]);
      } else {
        result += char;
      }
    } else if (char in pairs) {
      openStack.push(pairs[char]);
    } else if (char === openStack[openStack.length - 1]) {
      openStack.pop();
    }
  }
  return result;
};

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Applies the user's pronunciation dictionary to TTS text. */
export const applyPronunciations = (
  text: string,
  pronunciations?: Record<string, string>,
) => {
  if (!pronunciations) return text;
  const entries = Object.entries(pronunciations)
    .filter(([word, spoken]) => word.trim() && spoken.trim())
    .sort(([first], [second]) => second.length - first.length);
  let result = text;
  for (const [word, spoken] of entries) {
    const pattern = new RegExp(
      `(?<![\\p{L}\\p{N}_])${escapeRegExp(word.trim())}(?![\\p{L}\\p{N}_])`,
      'giu',
    );
    result = result.replace(pattern, spoken.trim());
  }
  return result;
};

/** Applies the optional TTS text options (bracket silence, pronunciations). */
export const applyTtsTextOptions = (text: string, options?: TtsTextOptions) => {
  if (!options) return text;
  let result = text;
  if (options.silenceBrackets) {
    result = removeBracketedText(result, options.silenceCustomPairs);
  }
  result = applyPronunciations(result, options.pronunciations);
  return result.replace(/\s+/g, ' ').trim();
};

export const normalizeTtsText = (text: string, options?: TtsTextOptions) => {
  if (!text) return '';
  const normalized = applyTtsTextOptions(text, options)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
    .replace(/\s*([.,!?;:])\s*/g, '$1 ')
    .trim();

  const dashOnlyText = normalized.replace(/\s/g, '');
  if (
    dashOnlyText.length >= 3 &&
    /^[\-‐‑‒–—―−⁓⸺⸻﹘﹣－]+$/u.test(dashOnlyText)
  ) {
    return '';
  }
  return normalized;
};

const collectReadableText = (
  $: CheerioAPI,
  element: Element,
  queue: string[],
  options?: TtsTextOptions,
) => {
  if (isReadable(element)) {
    const readable = $(element).clone();
    readable.find('br').replaceWith(' ');
    const text = normalizeTtsText(readable.text(), options);
    if (text) queue.push(text);
    return;
  }
  element.childNodes.filter(isElement).forEach(child => {
    collectReadableText($, child, queue, options);
  });
};

/** Builds the same flat paragraph queue as the reader WebView without executing DOM scripts. */
export const buildTtsQueueFromHtml = (
  html: string,
  options?: TtsTextOptions,
): string[] => {
  const $ = load(`<div id="lnreader-tts-root">${html}</div>`, null, false);
  const root = $('#lnreader-tts-root').get(0);
  if (!root || !isElement(root)) return [];
  const queue: string[] = [];
  collectReadableText($, root, queue, options);
  return queue;
};
