import { createAudioPlayer, type AudioPlayer } from 'expo-audio';

import OnlineTts from '@modules/online-tts';
import type {
  TtsPlaybackState,
  TtsProgress,
  TtsSleepTimerState,
} from '@modules/nitro-tts';
import { OnlineTtsSession } from '../session';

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

const synthesizeMock = jest.mocked(OnlineTts.synthesize);
const createPlayerMock = jest.mocked(createAudioPlayer);

const metadata = { novelName: 'Novel', chapterName: 'Chapter 1' };
const settings = {
  voiceIdentifier: 'en-US-AvaNeural',
  rate: 1.5,
  pitch: 1,
};

const loadSession = async (session: OnlineTtsSession, count = 2) => {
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

describe('OnlineTtsSession', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    fakePlayers.length = 0;
    synthesizeMock.mockImplementation(async (text: string) => ({
      path: `/cache/${text.replaceAll(' ', '_')}.mp3`,
      boundaries: [],
    }));
    createPlayerMock.mockImplementation(
      () => makeFakePlayer() as unknown as AudioPlayer,
    );
  });

  it('synthesises with the mapped voice and prosody, then plays', async () => {
    const session = new OnlineTtsSession();
    const states: TtsPlaybackState[] = [];
    session.addOnStateChangedListener(state => states.push(state));
    await loadSession(session);
    await session.play();

    expect(synthesizeMock).toHaveBeenCalledWith(
      'Paragraph 0',
      'en-US-AvaNeural',
      'en-US',
      50,
      0,
    );
    expect(createPlayerMock).toHaveBeenCalledWith({
      uri: 'file:///cache/Paragraph_0.mp3',
    });
    expect(fakePlayers[0].play).toHaveBeenCalledTimes(1);
    expect(states).toContain('playing');
  });

  it('advances through the queue as each paragraph finishes', async () => {
    const session = new OnlineTtsSession();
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
    const session = new OnlineTtsSession();
    const states: TtsPlaybackState[] = [];
    session.addOnStateChangedListener(state => states.push(state));
    await loadSession(session, 1);
    await session.play();

    fakePlayers[0].fireFinish();
    await Promise.resolve();

    expect(states.at(-1)).toBe('completed');
  });

  it('pauses and resumes on the same player', async () => {
    const session = new OnlineTtsSession();
    await loadSession(session);
    await session.play();
    await session.pause();

    expect(fakePlayers[0].pause).toHaveBeenCalledTimes(1);
    await session.play();
    expect(createPlayerMock).toHaveBeenCalledTimes(1);
    expect(fakePlayers[0].play).toHaveBeenCalledTimes(2);
  });

  it('reports synthesis failures through the error listener', async () => {
    synthesizeMock.mockRejectedValue(new Error('network down'));
    const session = new OnlineTtsSession();
    const errors: string[] = [];
    const states: TtsPlaybackState[] = [];
    session.addOnErrorListener(message => errors.push(message));
    session.addOnStateChangedListener(state => states.push(state));
    await loadSession(session);
    await session.play();

    expect(errors).toEqual(['network down']);
    expect(states.at(-1)).toBe('error');
  });

  it('expires a one-chapter sleep timer when the queue completes', async () => {
    const session = new OnlineTtsSession();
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

  it('re-synthesises the current paragraph when the voice changes', async () => {
    const session = new OnlineTtsSession();
    await loadSession(session);
    await session.play();
    synthesizeMock.mockClear();

    await session.updateSettings({
      ...settings,
      voiceIdentifier: 'bn-BD-NabanitaNeural',
    });

    expect(synthesizeMock).toHaveBeenCalledWith(
      'Paragraph 0',
      'bn-BD-NabanitaNeural',
      'bn-BD',
      50,
      0,
    );
  });
});
