import { load, type CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';

/**
 * AI chapter translation using the reader's own API key.
 *
 * The endpoint is any OpenAI-compatible chat-completions API (OpenAI,
 * OpenRouter, DeepSeek, Groq, Gemini's OpenAI endpoint, a local server, ...),
 * so the user brings their own key and pays their own provider directly.
 */
export interface AiTranslationSettings {
  apiKey: string;
  baseUrl: string;
  model: string;
  targetLanguage: string;
}

export const defaultAiTranslationSettings: AiTranslationSettings = {
  apiKey: '',
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4o-mini',
  targetLanguage: 'Bangla',
};

const BLOCK_SELECTOR = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, td, th';
const MAX_BATCH_CHARS = 3500;

const isElement = (node: AnyNode): node is Element => node.type === 'tag';

const hasBlockChild = ($: CheerioAPI, element: Element) =>
  element.childNodes.some(
    child => isElement(child) && $(child).is(BLOCK_SELECTOR),
  );

/** Leaf block elements whose inner HTML gets translated in place. */
const collectSegments = ($: CheerioAPI) => {
  const segments: { element: Element; html: string }[] = [];
  $(BLOCK_SELECTOR).each((_, element) => {
    if (hasBlockChild($, element)) return;
    const html = $(element).html()?.trim();
    if (html) segments.push({ element, html });
  });
  return segments;
};

const chunkSegments = (segments: string[]) => {
  const batches: string[][] = [];
  let batch: string[] = [];
  let size = 0;
  for (const segment of segments) {
    if (batch.length && size + segment.length > MAX_BATCH_CHARS) {
      batches.push(batch);
      batch = [];
      size = 0;
    }
    batch.push(segment);
    size += segment.length;
  }
  if (batch.length) batches.push(batch);
  return batches;
};

const parseJsonArray = (content: string): string[] => {
  const cleaned = content
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  if (start === -1 || end === -1) {
    throw new Error('The AI response was not a JSON array');
  }
  const parsed: unknown = JSON.parse(cleaned.slice(start, end + 1));
  if (!Array.isArray(parsed) || parsed.some(item => typeof item !== 'string')) {
    throw new Error('The AI response was not a JSON array of strings');
  }
  return parsed;
};

type FetchFn = typeof fetch;

const translateBatch = async (
  batch: string[],
  settings: AiTranslationSettings,
  fetchFn: FetchFn,
): Promise<string[]> => {
  const baseUrl = settings.baseUrl.trim().replace(/\/+$/, '');
  const response = await fetchFn(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${settings.apiKey.trim()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: settings.model.trim(),
      temperature: 0.3,
      messages: [
        {
          role: 'system',
          content:
            `You are a professional literary translator. Translate the text ` +
            `of each HTML fragment into ${settings.targetLanguage}. Keep every ` +
            `HTML tag and attribute exactly as it is and translate only the ` +
            `text. Reply with a JSON array of strings only, in the same ` +
            `order and with the same number of items as the input.`,
        },
        { role: 'user', content: JSON.stringify(batch) },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(
      `Translation API error (${response.status}): ${await response.text()}`,
    );
  }

  const data = (await response.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error('The translation API returned an empty response');
  }
  const translated = parseJsonArray(content);
  if (translated.length !== batch.length) {
    throw new Error(
      `The AI returned ${translated.length} fragments for ${batch.length} sent`,
    );
  }
  return translated;
};

export interface TranslateProgress {
  doneBatches: number;
  totalBatches: number;
}

/**
 * Translates the readable text of a chapter's HTML, preserving its markup.
 * Returns the full translated HTML.
 */
export const translateChapterHtml = async (
  html: string,
  settings: AiTranslationSettings,
  onProgress?: (progress: TranslateProgress) => void,
  fetchFn: FetchFn = fetch,
): Promise<string> => {
  if (!settings.apiKey.trim()) {
    throw new Error('Add your AI API key first');
  }
  if (!settings.model.trim()) {
    throw new Error('Set the AI model name first');
  }

  const $ = load(`<div id="lnredo-translate-root">${html}</div>`, null, false);
  const segments = collectSegments($);
  if (!segments.length) {
    throw new Error('No readable text found in this chapter');
  }

  const batches = chunkSegments(segments.map(segment => segment.html));
  const translated: string[] = [];
  for (let index = 0; index < batches.length; index += 1) {
    translated.push(
      ...(await translateBatch(batches[index], settings, fetchFn)),
    );
    onProgress?.({ doneBatches: index + 1, totalBatches: batches.length });
  }

  segments.forEach((segment, index) => {
    $(segment.element).html(translated[index]);
  });
  return $('#lnredo-translate-root').html() ?? html;
};
