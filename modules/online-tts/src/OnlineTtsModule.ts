import { requireNativeModule } from 'expo-modules-core';

export type OnlineTtsBoundary = {
  startMs: number;
  endMs: number;
  charStart: number;
  charEnd: number;
};

export type OnlineTtsResult = {
  /** Absolute path of the cached MP3 for the paragraph. */
  path: string;
  boundaries: OnlineTtsBoundary[];
};

type OnlineTtsNativeModule = {
  /** Raw JSON array of the service's voice list. */
  fetchVoices(): Promise<string>;
  /**
   * Synthesises one paragraph (or returns the disk-cached copy) and
   * resolves with the MP3 path plus word boundaries for the spoken text.
   */
  synthesize(
    text: string,
    voiceShortName: string,
    locale: string,
    ratePercent: number,
    pitchHz: number,
  ): Promise<OnlineTtsResult>;
};

export default requireNativeModule<OnlineTtsNativeModule>('OnlineTts');
