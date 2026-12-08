import {
  requireNativeModule,
  type EventEmitter,
  type EventSubscription,
} from 'expo-modules-core';

export type OfflineTtsResult = {
  /** Absolute path of the cached WAV for the paragraph. */
  path: string;
};

export type OfflineTtsDownloadProgress = {
  downloadedBytes: number;
  totalBytes: number;
};

type OfflineTtsEvents = {
  onVoiceDownloadProgress: (progress: OfflineTtsDownloadProgress) => void;
};

type OfflineTtsNativeModule = EventEmitter<OfflineTtsEvents> & {
  /** True when native libraries exist for this device architecture. */
  isSupported(): Promise<boolean>;
  /** True when the voice package is downloaded and ready to use. */
  isVoiceDownloaded(): Promise<boolean>;
  /** Total size in bytes of the one-time voice download. */
  voiceDownloadSize(): Promise<number>;
  /**
   * Downloads and prepares the voice package. Progress is reported
   * through the onVoiceDownloadProgress event; resolves when ready.
   */
  downloadVoice(): Promise<void>;
  /** Removes the downloaded voice package. */
  deleteVoice(): Promise<void>;
  /**
   * Synthesises one paragraph (or returns the disk-cached copy) and
   * resolves with the WAV path.
   */
  synthesize(
    text: string,
    speaker: number,
    speed: number,
  ): Promise<OfflineTtsResult>;
};

const nativeModule = requireNativeModule<OfflineTtsNativeModule>('OfflineTts');

export const addVoiceDownloadProgressListener = (
  listener: (progress: OfflineTtsDownloadProgress) => void,
): EventSubscription =>
  nativeModule.addListener('onVoiceDownloadProgress', listener);

export default nativeModule;
