import { useCallback } from 'react';
import { useMMKVObject, useMMKVString } from 'react-native-mmkv';

import {
  AiTranslationSettings,
  defaultAiTranslationSettings,
} from '@services/translation/aiTranslation';

export const AI_TRANSLATION_SETTINGS = 'AI_TRANSLATION_SETTINGS';
export const AI_TRANSLATION_CACHE = 'AI_TRANSLATION_CACHE';
export const AI_TRANSLATION_ACTIVE_CHAPTER = 'AI_TRANSLATION_ACTIVE_CHAPTER';

export interface CachedTranslation {
  html: string;
  targetLanguage: string;
  model: string;
}

type TranslationCache = Record<number, CachedTranslation>;

/** Keep only the most recent chapters so translations cannot grow forever. */
const MAX_CACHED_CHAPTERS = 15;

export const useAiTranslation = () => {
  const [storedSettings, setStoredSettings] =
    useMMKVObject<AiTranslationSettings>(AI_TRANSLATION_SETTINGS);
  const [cache = {}, setCache] =
    useMMKVObject<TranslationCache>(AI_TRANSLATION_CACHE);
  const [activeChapterIdRaw, setActiveChapterIdRaw] = useMMKVString(
    AI_TRANSLATION_ACTIVE_CHAPTER,
  );

  const settings: AiTranslationSettings = {
    ...defaultAiTranslationSettings,
    ...storedSettings,
  };

  const setSettings = useCallback(
    (values: Partial<AiTranslationSettings>) => {
      setStoredSettings(current => ({
        ...defaultAiTranslationSettings,
        ...current,
        ...values,
      }));
    },
    [setStoredSettings],
  );

  const activeChapterId = activeChapterIdRaw
    ? Number(activeChapterIdRaw)
    : undefined;

  const setActiveChapterId = useCallback(
    (chapterId: number | undefined) => {
      setActiveChapterIdRaw(
        chapterId === undefined ? undefined : String(chapterId),
      );
    },
    [setActiveChapterIdRaw],
  );

  const getCachedTranslation = useCallback(
    (chapterId: number) => cache[chapterId],
    [cache],
  );

  const saveTranslation = useCallback(
    (chapterId: number, entry: CachedTranslation) => {
      setCache(current => {
        const next: TranslationCache = { ...current, [chapterId]: entry };
        const ids = Object.keys(next)
          .map(Number)
          .sort((a, b) => b - a);
        ids.slice(MAX_CACHED_CHAPTERS).forEach(id => {
          delete next[id];
        });
        return next;
      });
    },
    [setCache],
  );

  const removeTranslation = useCallback(
    (chapterId: number) => {
      setCache(current => {
        const next = { ...current };
        delete next[chapterId];
        return next;
      });
    },
    [setCache],
  );

  return {
    settings,
    setSettings,
    activeChapterId,
    setActiveChapterId,
    getCachedTranslation,
    saveTranslation,
    removeTranslation,
  };
};
