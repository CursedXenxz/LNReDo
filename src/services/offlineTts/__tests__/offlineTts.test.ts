import {
  clampSpeaker,
  isOfflineTtsEngine,
  OFFLINE_SPEAKERS,
  rateToSpeed,
} from '../index';

describe('offlineTts helpers', () => {
  it('routes only the offline engine name', () => {
    expect(isOfflineTtsEngine('offline-bengali')).toBe(true);
    expect(isOfflineTtsEngine('online-tts')).toBe(false);
    expect(isOfflineTtsEngine(undefined)).toBe(false);
  });

  it('exposes sixteen speakers named Speaker 1 to Speaker 16', () => {
    expect(OFFLINE_SPEAKERS).toHaveLength(16);
    expect(OFFLINE_SPEAKERS[0]).toEqual({
      identifier: '0',
      name: 'Speaker 1',
      language: 'bn-BD',
    });
    expect(OFFLINE_SPEAKERS[15]).toEqual({
      identifier: '15',
      name: 'Speaker 16',
      language: 'bn-BD',
    });
  });

  it('clamps speaker values into the valid range', () => {
    expect(clampSpeaker(0)).toBe(0);
    expect(clampSpeaker(15)).toBe(15);
    expect(clampSpeaker(16)).toBe(15);
    expect(clampSpeaker(-3)).toBe(0);
    expect(clampSpeaker(2.9)).toBe(2);
    expect(clampSpeaker('7')).toBe(7);
    expect(clampSpeaker('loud')).toBe(0);
    expect(clampSpeaker(undefined)).toBe(0);
    expect(clampSpeaker(null)).toBe(0);
  });

  it('maps reader rate to a bounded synthesis speed', () => {
    expect(rateToSpeed(1)).toBe(1);
    expect(rateToSpeed(0.5)).toBe(0.5);
    expect(rateToSpeed(2)).toBe(2);
    expect(rateToSpeed(5)).toBe(3);
    expect(rateToSpeed(0.1)).toBe(0.25);
  });
});
