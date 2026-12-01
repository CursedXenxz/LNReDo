import {
  createAudioPlayer,
  setAudioModeAsync,
  type AudioPlayer,
} from 'expo-audio';

import OnlineTts, { type OnlineTtsResult } from '@modules/online-tts';
import type {
  TtsLoadOptions,
  TtsMetadata,
  TtsParagraph,
  TtsPlaybackState,
  TtsProgress,
  TtsSettings,
  TtsSleepTimerConfig,
  TtsSleepTimerState,
} from '@modules/nitro-tts';

import {
  DEFAULT_ONLINE_VOICE,
  localeFromShortName,
  pitchToHz,
  rateToPercent,
} from './index';

type Listener<T> = (value: T) => void;

const subscription = <T>(
  listeners: Set<Listener<T>>,
  listener: Listener<T>,
) => {
  listeners.add(listener);
  return {
    remove: () => {
      listeners.delete(listener);
    },
  };
};

/**
 * A TtsSession backed by online synthesis instead of a device engine:
 * each paragraph is synthesised to an MP3 by the online-tts native module
 * (disk-cached there) and played with expo-audio. It mirrors the native
 * session's contract — same states, progress, and sleep-timer shape — so
 * the reader hook can drive either backend interchangeably.
 *
 * Synthesis failures are reported through the error listener (never by
 * rejecting), exactly like the native session; the hook turns the first
 * failure into a fallback to the device engine.
 */
export class OnlineTtsSession {
  private paragraphs: TtsParagraph[] = [];
  private index = 0;
  private metadata: TtsMetadata | null = null;
  private settings: TtsSettings | null = null;
  private state: TtsPlaybackState = 'idle';
  private wantPlay = false;
  private generation = 0;
  private player: AudioPlayer | null = null;
  private playerIndex = -1;
  private statusSubscription: { remove(): void } | null = null;
  private ready = new Map<number, Promise<OnlineTtsResult>>();
  private audioModeReady = false;

  private stateListeners = new Set<Listener<TtsPlaybackState>>();
  private progressListeners = new Set<Listener<TtsProgress>>();
  private errorListeners = new Set<Listener<string>>();
  private sleepListeners = new Set<Listener<TtsSleepTimerState>>();

  private sleepState: TtsSleepTimerState = { active: false, expired: false };
  private sleepInterval: ReturnType<typeof setInterval> | null = null;
  private sleepDeadline = 0;

  addOnStateChangedListener(listener: Listener<TtsPlaybackState>) {
    return subscription(this.stateListeners, listener);
  }

  addOnProgressChangedListener(listener: Listener<TtsProgress>) {
    return subscription(this.progressListeners, listener);
  }

  addOnErrorListener(listener: Listener<string>) {
    return subscription(this.errorListeners, listener);
  }

  addOnSleepTimerChangedListener(listener: Listener<TtsSleepTimerState>) {
    return subscription(this.sleepListeners, listener);
  }

  private setState(state: TtsPlaybackState) {
    if (this.state === state) {
      return;
    }
    this.state = state;
    this.stateListeners.forEach(listener => listener(state));
  }

  private emitProgress() {
    const progress: TtsProgress = {
      index: this.index,
      total: this.paragraphs.length,
      paragraphId: this.paragraphs[this.index]?.id ?? '',
    };
    this.progressListeners.forEach(listener => listener(progress));
  }

  private emitError(cause: unknown) {
    const message =
      cause instanceof Error ? cause.message : 'Online TTS failed.';
    this.errorListeners.forEach(listener => listener(message));
  }

  private setSleepState(state: TtsSleepTimerState) {
    this.sleepState = state;
    this.sleepListeners.forEach(listener => listener(state));
  }

  private ensureReady(index: number): Promise<OnlineTtsResult> | undefined {
    if (index < 0 || index >= this.paragraphs.length || !this.settings) {
      return undefined;
    }
    let pending = this.ready.get(index);
    if (!pending) {
      const { voiceIdentifier, rate, pitch } = this.settings;
      const shortName = voiceIdentifier ?? DEFAULT_ONLINE_VOICE.shortName;
      pending = OnlineTts.synthesize(
        this.paragraphs[index].text,
        shortName,
        localeFromShortName(shortName),
        rateToPercent(rate),
        pitchToHz(pitch),
      );
      // Prefetches may never be consumed; never leak an unhandled rejection.
      pending.catch(() => undefined);
      this.ready.set(index, pending);
    }
    return pending;
  }

  private disposePlayer() {
    this.statusSubscription?.remove();
    this.statusSubscription = null;
    if (this.player) {
      try {
        this.player.pause();
        this.player.setActiveForLockScreen(false);
        this.player.remove();
      } catch {
        // The player may already be released; nothing to clean up.
      }
      this.player = null;
      this.playerIndex = -1;
    }
  }

  private async ensureAudioMode() {
    if (this.audioModeReady) {
      return;
    }
    this.audioModeReady = true;
    await setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: 'doNotMix',
    });
  }

  private async startParagraph(index: number, generation: number) {
    this.setState('loading');
    let result: OnlineTtsResult | undefined;
    try {
      result = await this.ensureReady(index);
    } catch (cause) {
      if (generation === this.generation) {
        this.wantPlay = false;
        this.setState('error');
        this.emitError(cause);
      }
      return;
    }
    if (generation !== this.generation || index !== this.index || !result) {
      return;
    }
    try {
      await this.ensureAudioMode();
    } catch {
      // Playback still works without the background mode applied.
    }
    if (generation !== this.generation || index !== this.index) {
      return;
    }
    this.disposePlayer();
    const player = createAudioPlayer({ uri: `file://${result.path}` });
    this.player = player;
    this.playerIndex = index;
    this.statusSubscription = player.addListener(
      'playbackStatusUpdate',
      status => {
        if (this.player !== player) {
          return;
        }
        if (status.didJustFinish) {
          void this.onParagraphFinished(generation);
        }
      },
    );
    if (this.metadata) {
      player.setActiveForLockScreen(true, {
        title: this.metadata.chapterName,
        artist: this.metadata.novelName,
        artworkUrl: this.metadata.coverUri,
      });
    }
    if (this.wantPlay) {
      player.play();
      this.setState('playing');
    } else {
      this.setState('paused');
    }
    void this.ensureReady(index + 1);
  }

  private async onParagraphFinished(generation: number) {
    if (generation !== this.generation) {
      return;
    }
    if (this.index + 1 < this.paragraphs.length) {
      this.index += 1;
      this.emitProgress();
      await this.startParagraph(this.index, generation);
      return;
    }
    this.wantPlay = false;
    this.setState('completed');
    if (this.sleepState.active && this.sleepState.mode === 'chapters') {
      const remaining = this.sleepState.remainingChapters ?? 1;
      if (remaining <= 1) {
        this.setSleepState({
          active: false,
          expired: true,
          mode: 'chapters',
          remainingChapters: 0,
        });
      } else {
        this.setSleepState({
          active: true,
          expired: false,
          mode: 'chapters',
          remainingChapters: remaining - 1,
        });
      }
    }
  }

  async load(
    paragraphs: TtsParagraph[],
    initialIndex: number,
    metadata: TtsMetadata,
    settings: TtsSettings,
    _options: TtsLoadOptions,
  ): Promise<void> {
    this.generation += 1;
    this.wantPlay = false;
    this.disposePlayer();
    this.paragraphs = paragraphs;
    this.index = Math.max(
      0,
      Math.min(initialIndex, Math.max(0, paragraphs.length - 1)),
    );
    this.metadata = metadata;
    this.settings = settings;
    this.ready.clear();
    this.setState('idle');
    this.emitProgress();
    void this.ensureReady(this.index);
    void this.ensureReady(this.index + 1);
  }

  async play(): Promise<void> {
    if (this.paragraphs.length === 0) {
      return;
    }
    if (
      this.state === 'paused' &&
      this.player &&
      this.playerIndex === this.index
    ) {
      this.wantPlay = true;
      this.player.play();
      this.setState('playing');
      return;
    }
    this.wantPlay = true;
    await this.startParagraph(this.index, this.generation);
  }

  async pause(): Promise<void> {
    this.wantPlay = false;
    this.player?.pause();
    if (this.state === 'playing' || this.state === 'loading') {
      this.setState('paused');
    }
  }

  async stop(): Promise<void> {
    this.generation += 1;
    this.wantPlay = false;
    this.disposePlayer();
    this.paragraphs = [];
    this.index = 0;
    this.ready.clear();
    this.clearSleepTimer();
    this.setSleepState({ active: false, expired: false });
    this.setState('idle');
    this.emitProgress();
  }

  private async moveTo(index: number) {
    if (this.paragraphs.length === 0) {
      return;
    }
    const target = Math.max(0, Math.min(index, this.paragraphs.length - 1));
    this.generation += 1;
    this.index = target;
    this.emitProgress();
    this.disposePlayer();
    if (this.state === 'idle') {
      void this.ensureReady(target);
      return;
    }
    await this.startParagraph(target, this.generation);
  }

  async skipPrevious(): Promise<void> {
    await this.moveTo(this.index - 1);
  }

  async skipNext(): Promise<void> {
    await this.moveTo(this.index + 1);
  }

  async seekTo(index: number): Promise<void> {
    await this.moveTo(index);
  }

  async replayCurrent(): Promise<void> {
    if (this.paragraphs.length === 0) {
      return;
    }
    this.wantPlay = true;
    this.generation += 1;
    this.disposePlayer();
    await this.startParagraph(this.index, this.generation);
  }

  async updateSettings(settings: TtsSettings): Promise<void> {
    const previous = this.settings;
    this.settings = settings;
    const changed =
      previous?.voiceIdentifier !== settings.voiceIdentifier ||
      previous?.rate !== settings.rate ||
      previous?.pitch !== settings.pitch;
    if (!changed || this.paragraphs.length === 0) {
      return;
    }
    // Cached audio was synthesised with the old voice/rate/pitch.
    this.ready.clear();
    if (
      this.state === 'playing' ||
      this.state === 'loading' ||
      this.state === 'paused'
    ) {
      this.generation += 1;
      this.disposePlayer();
      await this.startParagraph(this.index, this.generation);
    } else {
      void this.ensureReady(this.index);
    }
  }

  private clearSleepTimer() {
    if (this.sleepInterval) {
      clearInterval(this.sleepInterval);
      this.sleepInterval = null;
    }
    this.sleepDeadline = 0;
  }

  async setSleepTimer(config: TtsSleepTimerConfig): Promise<void> {
    this.clearSleepTimer();
    if (config.mode === 'chapters') {
      this.setSleepState({
        active: true,
        expired: false,
        mode: 'chapters',
        remainingChapters: Math.max(1, config.chapterCount ?? 1),
      });
      return;
    }
    const seconds = Math.max(0, Math.floor(config.durationSeconds ?? 0));
    if (seconds === 0) {
      this.setSleepState({ active: false, expired: false });
      return;
    }
    this.sleepDeadline = Date.now() + seconds * 1000;
    this.setSleepState({
      active: true,
      expired: false,
      mode: 'duration',
      remainingSeconds: seconds,
    });
    this.sleepInterval = setInterval(() => {
      const remaining = Math.ceil((this.sleepDeadline - Date.now()) / 1000);
      if (remaining <= 0) {
        this.clearSleepTimer();
        this.setSleepState({
          active: false,
          expired: true,
          mode: 'duration',
          remainingSeconds: 0,
        });
        void this.pause();
        return;
      }
      this.setSleepState({
        active: true,
        expired: false,
        mode: 'duration',
        remainingSeconds: remaining,
      });
    }, 1000);
  }

  async cancelSleepTimer(): Promise<void> {
    this.clearSleepTimer();
    this.setSleepState({ active: false, expired: false });
  }
}
