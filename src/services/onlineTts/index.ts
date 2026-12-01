import OnlineTts from '@modules/online-tts';
import type { TtsEngine, TtsVoice } from '@modules/nitro-tts';

/**
 * "Online TTS" — a synthetic TTS engine backed by the online-tts native
 * module (Microsoft's free read-aloud voices). It is not a device engine:
 * the reader's session hook routes engines with this name to a JS session
 * that synthesises paragraphs to MP3 and plays them with expo-audio.
 */
export const ONLINE_TTS_ENGINE_NAME = 'online-tts';

export const ONLINE_TTS_ENGINE: TtsEngine = {
  name: ONLINE_TTS_ENGINE_NAME,
  label: 'Online TTS',
};

export const isOnlineTtsEngine = (engineName?: string) =>
  engineName === ONLINE_TTS_ENGINE_NAME;

export interface OnlineVoiceSelection {
  shortName: string;
  name: string;
  locale: string;
}

export const DEFAULT_ONLINE_VOICE: OnlineVoiceSelection = {
  shortName: 'en-US-AvaNeural',
  name: 'Ava (en-US)',
  locale: 'en-US',
};

export interface OnlineVoice {
  shortName: string;
  locale: string;
  gender: string;
}

/** "en-US-AvaNeural" -> "en-US"; locales are the first two segments. */
export const localeFromShortName = (shortName: string) =>
  shortName.split('-').slice(0, 2).join('-');

/** "en-US-AvaNeural" -> "Ava (en-US)" — compact label for long lists. */
export const onlineVoiceDisplayName = (shortName: string) => {
  const locale = localeFromShortName(shortName);
  const person = shortName.slice(locale.length + 1).replace(/Neural$/, '');
  return `${person} (${locale})`;
};

export const onlineVoiceAsTtsVoice = (voice: OnlineVoice): TtsVoice => ({
  identifier: voice.shortName,
  name: onlineVoiceDisplayName(voice.shortName),
  language: voice.locale,
});

export const onlineSelectionAsTtsVoice = (
  selection: OnlineVoiceSelection,
): TtsVoice => ({
  identifier: selection.shortName,
  name: selection.name,
  language: selection.locale,
});

let voicesCache: OnlineVoice[] | null = null;

/** The full online voice list, fetched once per app run. */
export const getOnlineVoices = async (): Promise<OnlineVoice[]> => {
  if (voicesCache) {
    return voicesCache;
  }
  const raw = await OnlineTts.fetchVoices();
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error('Online voice list was not recognised.');
  }
  const voices: OnlineVoice[] = [];
  for (const entry of parsed) {
    if (typeof entry !== 'object' || entry === null) {
      continue;
    }
    const { ShortName, Locale, Gender } = entry as Record<string, unknown>;
    if (typeof ShortName !== 'string' || !ShortName) {
      continue;
    }
    voices.push({
      shortName: ShortName,
      locale:
        typeof Locale === 'string' && Locale
          ? Locale
          : localeFromShortName(ShortName),
      gender: typeof Gender === 'string' ? Gender : '',
    });
  }
  if (voices.length === 0) {
    throw new Error('Online voice list was empty.');
  }
  voicesCache = voices;
  return voices;
};

/**
 * Reader rate multiplier -> SSML prosody percent. The service accepts
 * roughly -50%..+200%, so faster reader speeds top out at 3x here.
 */
export const rateToPercent = (rate: number) =>
  Math.max(-50, Math.min(200, Math.round((rate - 1) * 100)));

/**
 * Reader pitch multiplier -> SSML prosody pitch in Hz. The service only
 * accepts Hz here (the reference client rejects percent pitch), so the
 * multiplier becomes a frequency shift: 0.5x -> -25Hz, 2x -> +50Hz.
 */
export const pitchToHz = (pitch: number) =>
  Math.max(-100, Math.min(100, Math.round((pitch - 1) * 50)));
