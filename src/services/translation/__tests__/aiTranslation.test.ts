import { AiTranslationSettings, translateChapterHtml } from '../aiTranslation';

const settings: AiTranslationSettings = {
  apiKey: 'test-key',
  baseUrl: 'https://api.example.com/v1/',
  model: 'test-model',
  targetLanguage: 'Bangla',
};

describe('translateChapterHtml', () => {
  it('translates paragraph text in place and keeps the markup', async () => {
    const fetchFn = jest.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe('https://api.example.com/v1/chat/completions');
      const body = JSON.parse(String(init?.body));
      expect(body.model).toBe('test-model');
      const batch = JSON.parse(body.messages[1].content) as string[];
      return {
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify(batch.map(text => `BN:${text}`)),
              },
            },
          ],
        }),
        text: async () => '',
      } as Response;
    });

    const result = await translateChapterHtml(
      '<p>Hello <em>world</em></p><p>Second</p>',
      settings,
      undefined,
      fetchFn as unknown as typeof fetch,
    );

    expect(result).toContain('BN:Hello <em>world</em>');
    expect(result).toContain('BN:Second');
  });

  it('fails clearly when no API key is set', async () => {
    await expect(
      translateChapterHtml('<p>Hello</p>', { ...settings, apiKey: ' ' }),
    ).rejects.toThrow('API key');
  });

  it('fails when the API returns the wrong number of fragments', async () => {
    const fetchFn = jest.fn(async () => {
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: '["only one"]' } }],
        }),
        text: async () => '',
      } as Response;
    });

    await expect(
      translateChapterHtml(
        '<p>One</p><p>Two</p>',
        settings,
        undefined,
        fetchFn as unknown as typeof fetch,
      ),
    ).rejects.toThrow('returned 1 fragments for 2');
  });
});
