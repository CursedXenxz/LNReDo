import OfflineTts from '@modules/offline-tts';
import type { TtsEngine, TtsVoice } from '@modules/nitro-tts';

/**
 * "Offline Bengali" — a synthetic TTS engine backed by the offline-tts
 * native module (a Bengali voice pack that runs fully on the device
 * after a one-time download). It is not a device engine: the reader's
 * session hook routes engines with this name to a JS session that
 * synthesises paragraphs to WAV and plays them with expo-audio.
 */
export const OFFLINE_TTS_ENGINE_NAME = 'offline-bengali';

export const OFFLINE_TTS_ENGINE: TtsEngine = {
  name: OFFLINE_TTS_ENGINE_NAME,
  label: 'Offline Bengali',
};

export const isOfflineTtsEngine = (engineName?: string) =>
  engineName === OFFLINE_TTS_ENGINE_NAME;

export const OFFLINE_SPEAKER_COUNT = 16;
export const DEFAULT_OFFLINE_SPEAKER = 0;

/** The voice pack's speakers, as selectable voices. */
export const OFFLINE_SPEAKERS: TtsVoice[] = Array.from(
  { length: OFFLINE_SPEAKER_COUNT },
  (_, index) => ({
    identifier: String(index),
    name: `Speaker ${index + 1}`,
    language: 'bn-BD',
  }),
);

export const offlineSpeakerAsTtsVoice = (speaker: number): TtsVoice =>
  OFFLINE_SPEAKERS[clampSpeaker(speaker)];

/**
 * Stored speaker values and voice identifiers are user data, so anything
 * unexpected (missing, fractional, out of range) falls back to a valid
 * speaker instead of reaching the native synthesiser.
 */
export const clampSpeaker = (speaker: unknown): number => {
  const value =
    typeof speaker === 'string' ? Number(speaker) : (speaker as number);
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_OFFLINE_SPEAKER;
  }
  return Math.max(0, Math.min(OFFLINE_SPEAKER_COUNT - 1, Math.floor(value)));
};

/** Reader rate multiplier -> synthesis speed for the offline voice. */
export const rateToSpeed = (rate: number) => Math.max(0.25, Math.min(3, rate));

export const isOfflineTtsSupported = () =>
  OfflineTts.isSupported().catch(() => false);

export const isVoiceDownloaded = () => OfflineTts.isVoiceDownloaded();

export const getVoiceDownloadSize = () => OfflineTts.voiceDownloadSize();

export const downloadVoice = () => OfflineTts.downloadVoice();

export const deleteVoice = () => OfflineTts.deleteVoice();
