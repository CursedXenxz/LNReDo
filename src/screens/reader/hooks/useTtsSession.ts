import { useCallback, useEffect, useRef, useState } from 'react';

import {
  Tts,
  TtsMetadata,
  TtsPlaybackState,
  TtsProgress,
  TtsSession,
  TtsSettings,
  TtsSleepTimerConfig,
  TtsSleepTimerState,
} from '@modules/nitro-tts';
import { isOnlineTtsEngine } from '@services/onlineTts';
import { OnlineTtsSession } from '@services/onlineTts/session';
import { isOfflineTtsEngine } from '@services/offlineTts';
import { OfflineTtsSession } from '@services/offlineTts/session';

type TtsCommand = 'next' | 'pause' | 'play' | 'previous' | 'replay' | 'stop';

type TtsBackend = 'native' | 'online' | 'offline';

const backendForEngine = (engineName?: string): TtsBackend =>
  isOnlineTtsEngine(engineName)
    ? 'online'
    : isOfflineTtsEngine(engineName)
      ? 'offline'
      : 'native';

const initialProgress: TtsProgress = {
  index: 0,
  total: 0,
  paragraphId: '',
};

const initialSleepTimer: TtsSleepTimerState = {
  active: false,
  expired: false,
};

/**
 * The hook that loaded the current speech. All sessions drive one native
 * player, so a reader that a linked novel covers would otherwise follow and
 * stop the speech of the reader in front. Speech that no hook owns is open to
 * all of them, as with one reader.
 */
let speechOwner: object | null = null;
const speechOwnerListeners = new Set<() => void>();

const ownsSpeech = (owner: object) =>
  speechOwner === null || speechOwner === owner;

const takeSpeech = (owner: object) => {
  if (speechOwner !== owner) {
    speechOwner = owner;
    speechOwnerListeners.forEach(listener => listener());
  }
};

interface LastLoad {
  queue: string[];
  metadata: TtsMetadata;
  options: {
    expectContinuation: boolean;
  };
  /** Device-engine settings to reload with if online synthesis fails. */
  fallbackSettings?: TtsSettings;
}

export const useTtsSession = () => {
  const sessionRef = useRef<TtsSession | null>(null);
  const sessionPromiseRef = useRef<Promise<TtsSession> | null>(null);
  const onlineSessionRef = useRef<OnlineTtsSession | null>(null);
  const offlineSessionRef = useRef<OfflineTtsSession | null>(null);
  const subscriptionsRef = useRef<{ remove(): void }[]>([]);
  const mountedRef = useRef(true);
  const ownerRef = useRef({});
  const loadGenerationRef = useRef(0);
  const activeBackendRef = useRef<TtsBackend>('native');
  const lastLoadRef = useRef<LastLoad | null>(null);
  const fallenBackRef = useRef(false);
  const stateRef = useRef<TtsPlaybackState>('idle');
  const progressRef = useRef<TtsProgress>(initialProgress);
  const [state, setState] = useState<TtsPlaybackState>('idle');
  const [progress, setProgress] = useState<TtsProgress>(initialProgress);
  const [error, setError] = useState<string | null>(null);
  const [sleepTimer, setSleepTimerState] =
    useState<TtsSleepTimerState>(initialSleepTimer);

  const ensureSession = useCallback(async (): Promise<TtsSession> => {
    if (sessionRef.current) {
      return sessionRef.current;
    }
    if (!sessionPromiseRef.current) {
      sessionPromiseRef.current = Tts.createSession()
        .then(session => {
          if (!mountedRef.current) {
            void session.stop();
            return session;
          }
          sessionRef.current = session;
          const owner = ownerRef.current;
          const ifOwner =
            <T>(update: (value: T) => void) =>
            (value: T) => {
              if (ownsSpeech(owner) && activeBackendRef.current === 'native') {
                update(value);
              }
            };
          subscriptionsRef.current = [
            ...subscriptionsRef.current,
            session.addOnStateChangedListener(
              ifOwner((value: TtsPlaybackState) => {
                stateRef.current = value;
                setState(value);
              }),
            ),
            session.addOnProgressChangedListener(
              ifOwner((value: TtsProgress) => {
                progressRef.current = value;
                setProgress(value);
              }),
            ),
            session.addOnErrorListener(ifOwner(setError)),
            session.addOnSleepTimerChangedListener(ifOwner(setSleepTimerState)),
          ];
          return session;
        })
        .catch(cause => {
          sessionPromiseRef.current = null;
          throw cause;
        });
    }
    return sessionPromiseRef.current;
  }, []);

  const tryFallbackRef = useRef<((message: string) => Promise<void>) | null>(
    null,
  );

  const ensureOnlineSession = useCallback((): OnlineTtsSession => {
    if (!onlineSessionRef.current) {
      const session = new OnlineTtsSession();
      onlineSessionRef.current = session;
      const owner = ownerRef.current;
      const ifOwner =
        <T>(update: (value: T) => void) =>
        (value: T) => {
          if (ownsSpeech(owner) && activeBackendRef.current === 'online') {
            update(value);
          }
        };
      subscriptionsRef.current = [
        ...subscriptionsRef.current,
        session.addOnStateChangedListener(
          ifOwner((value: TtsPlaybackState) => {
            stateRef.current = value;
            setState(value);
          }),
        ),
        session.addOnProgressChangedListener(
          ifOwner((value: TtsProgress) => {
            progressRef.current = value;
            setProgress(value);
          }),
        ),
        session.addOnErrorListener(message => {
          if (!ownsSpeech(owner) || activeBackendRef.current !== 'online') {
            return;
          }
          void tryFallbackRef.current?.(message);
        }),
        session.addOnSleepTimerChangedListener(ifOwner(setSleepTimerState)),
      ];
    }
    return onlineSessionRef.current;
  }, []);

  const ensureOfflineSession = useCallback((): OfflineTtsSession => {
    if (!offlineSessionRef.current) {
      const session = new OfflineTtsSession();
      offlineSessionRef.current = session;
      const owner = ownerRef.current;
      const ifOwner =
        <T>(update: (value: T) => void) =>
        (value: T) => {
          if (ownsSpeech(owner) && activeBackendRef.current === 'offline') {
            update(value);
          }
        };
      subscriptionsRef.current = [
        ...subscriptionsRef.current,
        session.addOnStateChangedListener(
          ifOwner((value: TtsPlaybackState) => {
            stateRef.current = value;
            setState(value);
          }),
        ),
        session.addOnProgressChangedListener(
          ifOwner((value: TtsProgress) => {
            progressRef.current = value;
            setProgress(value);
          }),
        ),
        session.addOnErrorListener(message => {
          if (!ownsSpeech(owner) || activeBackendRef.current !== 'offline') {
            return;
          }
          void tryFallbackRef.current?.(message);
        }),
        session.addOnSleepTimerChangedListener(ifOwner(setSleepTimerState)),
      ];
    }
    return offlineSessionRef.current;
  }, []);

  /** Silences one backend without touching the others. */
  const stopBackend = useCallback(async (backend: TtsBackend) => {
    if (backend === 'online') {
      await onlineSessionRef.current?.stop();
    } else if (backend === 'offline') {
      await offlineSessionRef.current?.stop();
    } else if (sessionRef.current) {
      await sessionRef.current.stop();
    }
  }, []);

  const run = useCallback(
    async (
      operation: (session: TtsSession) => Promise<void>,
      backend: TtsBackend = activeBackendRef.current,
    ) => {
      if (!ownsSpeech(ownerRef.current)) {
        return false;
      }
      try {
        setError(null);
        if (backend === 'online') {
          await operation(ensureOnlineSession() as unknown as TtsSession);
        } else if (backend === 'offline') {
          await operation(ensureOfflineSession() as unknown as TtsSession);
        } else {
          await operation(await ensureSession());
        }
        return true;
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
        return false;
      }
    },
    [ensureSession, ensureOnlineSession, ensureOfflineSession],
  );

  /**
   * A synthetic engine (online or offline) failed: reload the same queue
   * on the device engine at the current paragraph and keep reading. Runs
   * at most once per load.
   */
  const tryFallback = useCallback(
    async (message: string) => {
      const lastLoad = lastLoadRef.current;
      const failedBackend = activeBackendRef.current;
      if (!lastLoad || fallenBackRef.current || failedBackend === 'native') {
        setError(message);
        return;
      }
      fallenBackRef.current = true;
      // 'error' counts too: the failure interrupted an active attempt.
      const wasPlaying =
        stateRef.current === 'playing' ||
        stateRef.current === 'loading' ||
        stateRef.current === 'error';
      const startIndex = Math.min(
        progressRef.current.index,
        Math.max(0, lastLoad.queue.length - 1),
      );
      const fallbackSettings: TtsSettings = lastLoad.fallbackSettings ?? {
        rate: 1,
        pitch: 1,
      };
      activeBackendRef.current = 'native';
      await stopBackend(failedBackend);
      const succeeded = await run(async session => {
        await session.load(
          lastLoad.queue.map((text, index) => ({
            id: String(index),
            text,
          })),
          startIndex,
          lastLoad.metadata,
          fallbackSettings,
          { expectContinuation: lastLoad.options.expectContinuation },
        );
        if (wasPlaying) {
          await session.play();
        }
      }, 'native');
      if (succeeded) {
        setError(
          failedBackend === 'offline'
            ? message.includes('downloaded first')
              ? 'The Offline Bengali voice needs to be downloaded first, so the device voice is being used instead.'
              : 'Offline Bengali voice is unavailable, so the device voice is being used instead.'
            : 'Online TTS is unavailable, so the device voice is being used instead.',
        );
      } else {
        setError(message);
      }
    },
    [run, stopBackend],
  );
  useEffect(() => {
    tryFallbackRef.current = tryFallback;
  }, [tryFallback]);

  const loadQueue = useCallback(
    async (
      queue: string[],
      startIndex: number,
      metadata: TtsMetadata,
      settings: TtsSettings,
      options: {
        autoplay: boolean;
        expectContinuation: boolean;
        canContinue?: () => boolean;
        fallbackSettings?: TtsSettings;
      },
    ) => {
      if (queue.length === 0) {
        setError('No readable paragraphs were found in this chapter.');
        return false;
      }
      const backend: TtsBackend = backendForEngine(settings.engineName);
      const loadGeneration = ++loadGenerationRef.current;
      takeSpeech(ownerRef.current);
      lastLoadRef.current = {
        queue,
        metadata,
        options: { expectContinuation: options.expectContinuation },
        // Synthetic-engine loads fall back to the system default device
        // voice unless the caller named a specific one.
        fallbackSettings:
          options.fallbackSettings ??
          (backend !== 'native'
            ? { rate: settings.rate, pitch: settings.pitch }
            : undefined),
      };
      fallenBackRef.current = false;
      if (backend !== activeBackendRef.current) {
        // Silence the other backend before this one takes over.
        await stopBackend(activeBackendRef.current);
        activeBackendRef.current = backend;
      }
      let completed = false;
      const succeeded = await run(async session => {
        await session.load(
          queue.map((text, index) => ({ id: String(index), text })),
          startIndex,
          metadata,
          settings,
          { expectContinuation: options.expectContinuation },
        );
        if (loadGeneration !== loadGenerationRef.current) {
          return;
        }
        if (options.canContinue?.() === false) {
          await session.stop();
          return;
        }
        if (options.autoplay) {
          await session.play();
        }
        completed = true;
      }, backend);
      return succeeded && completed;
    },
    [run, stopBackend],
  );

  const loadAndPlay = useCallback(
    (
      queue: string[],
      startIndex: number,
      metadata: TtsMetadata,
      settings: TtsSettings,
      expectContinuation = false,
    ) =>
      loadQueue(queue, startIndex, metadata, settings, {
        autoplay: true,
        expectContinuation,
      }),
    [loadQueue],
  );

  const command = useCallback(
    (nextCommand: TtsCommand) => {
      if (nextCommand === 'stop' && speechOwner === ownerRef.current) {
        // Stopped speech has no owner, so another reader can control it.
        speechOwner = null;
      }
      void run(session => {
        switch (nextCommand) {
          case 'next':
            return session.skipNext();
          case 'pause':
            return session.pause();
          case 'play':
            return session.play();
          case 'previous':
            return session.skipPrevious();
          case 'replay':
            return session.replayCurrent();
          case 'stop':
            return session.stop();
        }
      });
    },
    [run],
  );

  const seekTo = useCallback(
    (index: number) => {
      void run(session => session.seekTo(index));
    },
    [run],
  );

  const updateSettings = useCallback(
    (settings: TtsSettings) => {
      const backend: TtsBackend = backendForEngine(settings.engineName);
      if (backend === activeBackendRef.current) {
        void run(session => session.updateSettings(settings), backend);
        return;
      }
      // The engine itself changed: move the loaded queue to the other
      // backend at the current paragraph.
      const lastLoad = lastLoadRef.current;
      void (async () => {
        const wasPlaying =
          stateRef.current === 'playing' ||
          stateRef.current === 'loading' ||
          stateRef.current === 'error';
        const startIndex = lastLoad
          ? Math.min(
              progressRef.current.index,
              Math.max(0, lastLoad.queue.length - 1),
            )
          : 0;
        await stopBackend(activeBackendRef.current);
        activeBackendRef.current = backend;
        fallenBackRef.current = false;
        if (!lastLoad) {
          return;
        }
        lastLoadRef.current = {
          ...lastLoad,
          fallbackSettings:
            backend !== 'native'
              ? { rate: settings.rate, pitch: settings.pitch }
              : undefined,
        };
        await run(async session => {
          await session.load(
            lastLoad.queue.map((text, index) => ({
              id: String(index),
              text,
            })),
            startIndex,
            lastLoad.metadata,
            settings,
            { expectContinuation: lastLoad.options.expectContinuation },
          );
          if (wasPlaying) {
            await session.play();
          }
        }, backend);
      })();
    },
    [run, stopBackend],
  );

  const setSleepTimer = useCallback(
    (config: TtsSleepTimerConfig) => {
      void run(session => session.setSleepTimer(config));
    },
    [run],
  );

  const cancelSleepTimer = useCallback(() => {
    void run(session => session.cancelSleepTimer());
  }, [run]);

  useEffect(() => {
    const owner = ownerRef.current;
    const onSpeechOwnerChange = () => {
      if (speechOwner !== owner) {
        // Another hook loaded speech, so this one shows none.
        loadGenerationRef.current += 1;
        setState('idle');
        setProgress(initialProgress);
        setSleepTimerState(initialSleepTimer);
      }
    };
    speechOwnerListeners.add(onSpeechOwnerChange);
    void ensureSession().catch(cause => {
      if (mountedRef.current) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    });
    return () => {
      mountedRef.current = false;
      speechOwnerListeners.delete(onSpeechOwnerChange);
      subscriptionsRef.current.forEach(subscription => subscription.remove());
      subscriptionsRef.current = [];
      if (ownsSpeech(owner)) {
        if (sessionRef.current) {
          void sessionRef.current.stop();
        }
        if (onlineSessionRef.current) {
          void onlineSessionRef.current.stop();
        }
        if (offlineSessionRef.current) {
          void offlineSessionRef.current.stop();
        }
      }
      if (speechOwner === owner) {
        speechOwner = null;
      }
      sessionRef.current = null;
      onlineSessionRef.current = null;
      offlineSessionRef.current = null;
    };
  }, [ensureSession]);

  return {
    command,
    error,
    cancelSleepTimer,
    loadQueue,
    loadAndPlay,
    progress,
    seekTo,
    state,
    setSleepTimer,
    sleepTimer,
    updateSettings,
  };
};
