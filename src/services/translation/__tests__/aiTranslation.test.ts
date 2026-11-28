import {
  AiTranslationSettings,
  fetchAvailableModels,
  testAiApi,
  translateChapterHtml,
} from '../aiTranslation';

const settings: AiTranslationSettings = {
  provider: 'custom',
  apiKey: 'test-key',
  baseUrl: 'https://api.example.com/v1/',
  model: 'test-model',
  targetLanguage: 'Bangla',
  customPrompt: '',
  autoTranslate: false,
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

  it('appends the custom prompt to the system instructions', async () => {
    const fetchFn = jest.fn(async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.messages[0].content).toContain('Keep names unchanged');
      const batch = JSON.parse(body.messages[1].content) as string[];
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: JSON.stringify(batch) } }],
        }),
        text: async () => '',
      } as Response;
    });

    await translateChapterHtml(
      '<p>Hello</p>',
      { ...settings, customPrompt: 'Keep names unchanged' },
      undefined,
      fetchFn as unknown as typeof fetch,
    );
  });

  it('fails clearly when no API key is set', async () => {
    await expect(
      translateChapterHtml('<p>Hello</p>', { ...settings, apiKey: ' ' }),
    ).rejects.toThrow('API key');
  });

  it('fails clearly when the provider is disabled', async () => {
    await expect(
      translateChapterHtml('<p>Hello</p>', { ...settings, provider: 'none' }),
    ).rejects.toThrow('disabled');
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

describe('fetchAvailableModels', () => {
  it('lists model ids from the provider models endpoint', async () => {
    const fetchFn = jest.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe('https://api.example.com/v1/models');
      expect((init?.headers as Record<string, string>).Authorization).toBe(
        'Bearer test-key',
      );
      return {
        ok: true,
        json: async () => ({
          data: [{ id: 'model-b' }, { id: 'model-a' }, { id: 'model-a' }],
        }),
        text: async () => '',
      } as Response;
    });

    await expect(
      fetchAvailableModels(settings, fetchFn as unknown as typeof fetch),
    ).resolves.toEqual(['model-a', 'model-b']);
  });

  it('surfaces HTTP errors from the models endpoint', async () => {
    const fetchFn = jest.fn(async () => {
      return {
        ok: false,
        status: 401,
        json: async () => ({}),
        text: async () => 'bad key',
      } as Response;
    });

    await expect(
      fetchAvailableModels(settings, fetchFn as unknown as typeof fetch),
    ).rejects.toThrow('401');
  });
});

describe('testAiApi', () => {
  it('passes when the API answers a tiny request', async () => {
    const fetchFn = jest.fn(async (url: string) => {
      expect(url).toBe('https://api.example.com/v1/chat/completions');
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: 'OK' } }],
        }),
        text: async () => '',
      } as Response;
    });

    await expect(
      testAiApi(settings, fetchFn as unknown as typeof fetch),
    ).resolves.toBeUndefined();
  });

  it('fails when the API rejects the request', async () => {
    const fetchFn = jest.fn(async () => {
      return {
        ok: false,
        status: 404,
        json: async () => ({}),
        text: async () => 'model not found',
      } as Response;
    });

    await expect(
      testAiApi(settings, fetchFn as unknown as typeof fetch),
    ).rejects.toThrow('404');
  });
});
