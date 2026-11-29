import { load, type CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';

/**
 * AI chapter translation using the reader's own API key.
 *
 * Providers are OpenAI-compatible chat-completions APIs (Gemini, OpenAI,
 * OpenRouter, or any custom endpoint), so the user brings their own key
 * and pays their own provider directly.
 */
export type AiProviderId =
  | 'gemini'
  | 'openai'
  | 'openrouter'
  | 'custom'
  | 'none';

export interface AiProviderPreset {
  id: AiProviderId;
  name: string;
  baseUrl: string;
  defaultModel: string;
}

export const AI_PROVIDERS: AiProviderPreset[] = [
  {
    id: 'gemini',
    name: 'Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    defaultModel: 'gemini-3.5-flash-lite',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
  },
  { id: 'custom', name: 'Custom', baseUrl: '', defaultModel: '' },
  { id: 'none', name: 'None (Disabled)', baseUrl: '', defaultModel: '' },
];

export const getProviderPreset = (id: AiProviderId): AiProviderPreset =>
  AI_PROVIDERS.find(provider => provider.id === id) ?? AI_PROVIDERS[0];

export interface AiTranslationSettings {
  provider: AiProviderId;
  /** Last non-disabled provider, so an Off/AI toggle can restore it. */
  lastProvider?: AiProviderId;
  apiKey: string;
  baseUrl: string;
  model: string;
  targetLanguage: string;
  /** Extra instructions appended to the built-in translation prompt. */
  customPrompt: string;
  /** Translate every chapter automatically when it is opened. */
  autoTranslate: boolean;
}

export const defaultAiTranslationSettings: AiTranslationSettings = {
  provider: 'gemini',
  apiKey: '',
  baseUrl: getProviderPreset('gemini').baseUrl,
  model: getProviderPreset('gemini').defaultModel,
  targetLanguage: 'Bangla',
  customPrompt: '',
  autoTranslate: false,
};

const BLOCK_SELECTOR = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, td, th';
const MAX_BATCH_CHARS = 3500;

type FetchFn = typeof fetch;

const apiBase = (settings: AiTranslationSettings) =>
  settings.baseUrl.trim().replace(/\/+$/, '');

const assertConfigured = (settings: AiTranslationSettings) => {
  if (settings.provider === 'none') {
    throw new Error(
      'AI translation is disabled. Choose a provider in Settings → AI Integration.',
    );
  }
  if (!settings.apiKey.trim()) {
    throw new Error('Add your AI API key in Settings → AI Integration first');
  }
  if (!apiBase(settings)) {
    throw new Error('Set the API base URL in Settings → AI Integration first');
  }
  if (!settings.model.trim()) {
    throw new Error('Choose an AI model in Settings → AI Integration first');
  }
};

/** Lists the models the provider offers for this API key. */
export const fetchAvailableModels = async (
  settings: AiTranslationSettings,
  fetchFn: FetchFn = fetch,
): Promise<string[]> => {
  if (settings.provider === 'none') {
    throw new Error('AI is disabled. Choose a provider first.');
  }
  if (!settings.apiKey.trim()) {
    throw new Error('Add your AI API key first');
  }
  if (!apiBase(settings)) {
    throw new Error('Set the API base URL first');
  }
  const response = await fetchFn(`${apiBase(settings)}/models`, {
    headers: { 'Authorization': `Bearer ${settings.apiKey.trim()}` },
  });
  if (!response.ok) {
    throw new Error(
      `Could not load models (${response.status}): ${await response.text()}`,
    );
  }
  const data = (await response.json()) as {
    data?: { id?: string }[];
    models?: ({ id?: string } | string)[];
  };
  const fromData = (data.data ?? [])
    .map(entry => entry.id)
    .filter((id): id is string => typeof id === 'string');
  const fromModels = (data.models ?? []).map(entry =>
    typeof entry === 'string' ? entry : entry.id,
  );
  const ids = [...fromData, ...fromModels].filter(
    (id): id is string => typeof id === 'string' && id.length > 0,
  );
  return [...new Set(ids)].sort();
};

/** Sends one tiny request to prove the key, URL and model work. */
export const testAiApi = async (
  settings: AiTranslationSettings,
  fetchFn: FetchFn = fetch,
): Promise<void> => {
  assertConfigured(settings);
  const response = await fetchFn(`${apiBase(settings)}/chat/completions`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${settings.apiKey.trim()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: settings.model.trim(),
      messages: [{ role: 'user', content: 'Reply with the single word: OK' }],
    }),
  });
  if (!response.ok) {
    throw new Error(
      `API test failed (${response.status}): ${await response.text()}`,
    );
  }
  const data = (await response.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  if (!data.choices?.[0]?.message?.content) {
    throw new Error('API test failed: the response was empty');
  }
};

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

const buildSystemPrompt = (settings: AiTranslationSettings) => {
  const base =
    `You are a professional literary translator. Translate the text ` +
    `of each HTML fragment into ${settings.targetLanguage}. Keep every ` +
    `HTML tag and attribute exactly as it is and translate only the ` +
    `text. Reply with a JSON array of strings only, in the same ` +
    `order and with the same number of items as the input.`;
  const extra = settings.customPrompt.trim();
  return extra ? `${base}\n\nAdditional instructions: ${extra}` : base;
};

const translateBatch = async (
  batch: string[],
  settings: AiTranslationSettings,
  fetchFn: FetchFn,
): Promise<string[]> => {
  const response = await fetchFn(`${apiBase(settings)}/chat/completions`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${settings.apiKey.trim()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: settings.model.trim(),
      temperature: 0.3,
      messages: [
        { role: 'system', content: buildSystemPrompt(settings) },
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
  assertConfigured(settings);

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
