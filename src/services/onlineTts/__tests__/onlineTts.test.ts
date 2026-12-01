import OnlineTts from '@modules/online-tts';

import {
  getOnlineVoices,
  localeFromShortName,
  onlineVoiceDisplayName,
  pitchToHz,
  rateToPercent,
} from '../index';

describe('onlineTts helpers', () => {
  it('derives locales and display names from short names', () => {
    expect(localeFromShortName('en-US-AvaNeural')).toBe('en-US');
    expect(localeFromShortName('zh-CN-XiaoxiaoNeural')).toBe('zh-CN');
    expect(onlineVoiceDisplayName('bn-BD-NabanitaNeural')).toBe(
      'Nabanita (bn-BD)',
    );
    expect(onlineVoiceDisplayName('en-US-AvaMultilingualNeural')).toBe(
      'AvaMultilingual (en-US)',
    );
  });

  it('maps rate and pitch multipliers to SSML prosody values', () => {
    expect(rateToPercent(1)).toBe(0);
    expect(rateToPercent(1.5)).toBe(50);
    expect(rateToPercent(0.5)).toBe(-50);
    expect(rateToPercent(5)).toBe(200);
    expect(pitchToHz(1)).toBe(0);
    expect(pitchToHz(2)).toBe(50);
    expect(pitchToHz(0.5)).toBe(-25);
  });
});

describe('getOnlineVoices', () => {
  it('parses the service voice list and skips malformed entries', async () => {
    jest.mocked(OnlineTts.fetchVoices).mockResolvedValue(
      JSON.stringify([
        {
          ShortName: 'en-US-AvaNeural',
          Locale: 'en-US',
          Gender: 'Female',
        },
        { ShortName: '', Locale: 'en-US' },
        { Locale: 'bn-BD' },
        {
          ShortName: 'bn-BD-NabanitaNeural',
          Locale: 'bn-BD',
          Gender: 'Female',
        },
      ]),
    );
    const voices = await getOnlineVoices();
    expect(voices).toEqual([
      { shortName: 'en-US-AvaNeural', locale: 'en-US', gender: 'Female' },
      {
        shortName: 'bn-BD-NabanitaNeural',
        locale: 'bn-BD',
        gender: 'Female',
      },
    ]);
    // Second call is served from the in-memory cache.
    await getOnlineVoices();
    expect(OnlineTts.fetchVoices).toHaveBeenCalledTimes(1);
  });
});
