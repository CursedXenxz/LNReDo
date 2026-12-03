import { createAudioPlayer, type AudioPlayer } from 'expo-audio';

import OfflineTts from '@modules/offline-tts';
import type {
  TtsPlaybackState,
  TtsProgress,
  TtsSleepTimerState,
} from '@modules/nitro-tts';
import { OfflineTtsSession } from '../session';

type StatusListener = (status: { didJustFinish: boolean }) => void;

interface FakePlayer {
  play: jest.Mock;
  pause: jest.Mock;
  remove: jest.Mock;
  setActiveForLockScreen: jest.Mock;
  addListener: jest.Mock;
  fireFinish: () => void;
}

const fakePlayers: FakePlayer[] = [];

const makeFakePlayer = (): FakePlayer => {
  const listeners: StatusListener[] = [];
  const player: FakePlayer = {
    play: jest.fn(),
    pause: jest.fn(),
    remove: jest.fn(),
    setActiveForLockScreen: jest.fn(),
    addListener: jest.fn((_event: string, listener: StatusListener) => {
      listeners.push(listener);
      return { remove: jest.fn() };
    }),
    fireFinish: () => {
      listeners.forEach(listener => listener({ didJustFinish: true }));
    },
  };
  fakePlayers.push(player);
  return player;
};

const synthesizeMock = jest.mocked(OfflineTts.synthesize);
const createPlayerMock = jest.mocked(createAudioPlayer);

const metadata = { novelName: 'Novel', chapterName: 'Chapter 1' };
const settings = {
  voiceIdentifier: '3',
  rate: 1.5,
  pitch: 1,
};

const loadSession = async (session: OfflineTtsSession, count = 2) => {
  await session.load(
    Array.from({ length: count }, (_, i) => ({
      id: String(i),
      text: `Paragraph ${i}`,
    })),
    0,
    metadata,
    settings,
    { expectContinuation: false },
  );
};

describe('OfflineTtsSession', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    fakePlayers.length = 0;
    synthesizeMock.mockImplementation(async (text: string) => ({
      path: `/cache/${text.replaceAll(' ', '_')}.wav`,
    }));
    createPlayerMock.mockImplementation(
      () => makeFakePlayer() as unknown as AudioPlayer,
    );
  });

  it('synthesises with the clamped speaker and mapped speed, then plays', async () => {
    const session = new OfflineTtsSession();
    const states: TtsPlaybackState[] = [];
    session.addOnStateChangedListener(state => states.push(state));
    await loadSession(session);
    await session.play();

    expect(synthesizeMock).toHaveBeenCalledWith('Paragraph 0', 3, 1.5);
    expect(createPlayerMock).toHaveBeenCalledWith({
      uri: 'file:///cache/Paragraph_0.wav',
    });
    expect(fakePlayers[0].play).toHaveBeenCalledTimes(1);
    expect(states).toContain('playing');
  });

  it('advances through the queue as each paragraph finishes', async () => {
    const session = new OfflineTtsSession();
    const progresses: TtsProgress[] = [];
    session.addOnProgressChangedListener(progress => progresses.push(progress));
    await loadSession(session);
    await session.play();

    fakePlayers[0].fireFinish();
    await Promise.resolve();
    await Promise.resolve();

    expect(progresses.at(-1)).toEqual({
      index: 1,
      total: 2,
      paragraphId: '1',
    });
    expect(fakePlayers[1].play).toHaveBeenCalledTimes(1);
  });

  it('completes at the end of the queue', async () => {
    const session = new OfflineTtsSession();
    const states: TtsPlaybackState[] = [];
    session.addOnStateChangedListener(state => states.push(state));
    await loadSession(session, 1);
    await session.play();

    fakePlayers[0].fireFinish();
    await Promise.resolve();

    expect(states.at(-1)).toBe('completed');
  });

  it('reports a missing voice download through the error listener', async () => {
    synthesizeMock.mockRejectedValue(
      new Error('The Offline Bengali voice needs to be downloaded first.'),
    );
    const session = new OfflineTtsSession();
    const errors: string[] = [];
    const states: TtsPlaybackState[] = [];
    session.addOnErrorListener(message => errors.push(message));
    session.addOnStateChangedListener(state => states.push(state));
    await loadSession(session);
    await session.play();

    expect(errors).toEqual([
      'The Offline Bengali voice needs to be downloaded first.',
    ]);
    expect(states.at(-1)).toBe('error');
  });

  it('expires a one-chapter sleep timer when the queue completes', async () => {
    const session = new OfflineTtsSession();
    const sleepStates: TtsSleepTimerState[] = [];
    session.addOnSleepTimerChangedListener(state => sleepStates.push(state));
    await loadSession(session, 1);
    await session.setSleepTimer({ mode: 'chapters', chapterCount: 1 });
    await session.play();

    fakePlayers[0].fireFinish();
    await Promise.resolve();

    expect(sleepStates.at(-1)).toEqual({
      active: false,
      expired: true,
      mode: 'chapters',
      remainingChapters: 0,
    });
  });

  it('re-synthesises the current paragraph when the speaker changes', async () => {
    const session = new OfflineTtsSession();
    await loadSession(session);
    await session.play();
    synthesizeMock.mockClear();

    await session.updateSettings({ ...settings, voiceIdentifier: '9' });

    expect(synthesizeMock).toHaveBeenCalledWith('Paragraph 0', 9, 1.5);
  });
});
