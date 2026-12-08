import { act, renderHook, waitFor } from '@testing-library/react-native';

import { MMKVStorage } from '@utils/mmkv/mmkv';

import { useAppUpdateChecker } from '../useAppUpdateChecker';

jest.mock('@utils/mmkv/mmkv', () => ({
  MMKVStorage: {
    getNumber: jest.fn(),
    getString: jest.fn(),
    set: jest.fn(),
  },
}));

jest.mock('react-native-device-info', () => ({
  __esModule: true,
  default: {
    supportedAbis: jest.fn().mockResolvedValue(['arm64-v8a']),
  },
}));

const makeRelease = (
  tagName: string,
  overrides: Record<string, unknown> = {},
) => ({
  tag_name: tagName,
  body: `Release notes for ${tagName}`,
  draft: false,
  prerelease: true,
  assets: [
    {
      name: `LNReDo-${tagName}.apk`,
      browser_download_url: `https://example.com/${tagName}.apk`,
    },
  ],
  ...overrides,
});

const mockFetchReleases = (releases: unknown) =>
  jest.spyOn(global, 'fetch').mockResolvedValue({
    ok: true,
    json: jest.fn().mockResolvedValue(releases),
  } as unknown as Response);

describe('useAppUpdateChecker', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(MMKVStorage.getNumber).mockReturnValue(undefined);
    jest.mocked(MMKVStorage.getString).mockReturnValue(undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('checks the LNReDo repository and reports a newer lnredo release', async () => {
    const release = makeRelease('v2.1.4-lnredo.11');
    const fetchSpy = mockFetchReleases([release]);

    const { result } = renderHook(useAppUpdateChecker);

    await waitFor(() => expect(result.current.isNewVersion).toBe(true));
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://api.github.com/repos/CursedXenxz/lnreader/releases?per_page=20',
    );
    expect(result.current.latestRelease).toEqual({
      tag_name: release.tag_name,
      body: release.body,
      downloadUrl: release.assets[0].browser_download_url,
    });
  });

  it('selects the highest installable non-draft LNReDo release', async () => {
    mockFetchReleases([
      makeRelease('v2.1.4-lnredo.9'),
      makeRelease('v2.1.4-lnredo.12', { draft: true }),
      makeRelease('v2.1.4-lnredo.13', { assets: [] }),
      makeRelease('not-a-version'),
      makeRelease('v2.1.4-lnredo.11'),
    ]);

    const { result } = renderHook(useAppUpdateChecker);

    await waitFor(() =>
      expect(result.current.latestRelease?.tag_name).toBe('v2.1.4-lnredo.11'),
    );
    expect(result.current.isNewVersion).toBe(true);
  });

  it('does not report the installed LNReDo version as an update', async () => {
    mockFetchReleases([makeRelease('v2.1.4-lnredo.10')]);

    const { result } = renderHook(useAppUpdateChecker);

    await waitFor(() => expect(result.current.latestRelease).toBeDefined());
    expect(result.current.isNewVersion).toBe(false);
  });

  it('does not report an older LNReDo version as an update', async () => {
    mockFetchReleases([makeRelease('v2.1.4-lnredo.9')]);

    const { result } = renderHook(useAppUpdateChecker);

    await waitFor(() => expect(result.current.latestRelease).toBeDefined());
    expect(result.current.isNewVersion).toBe(false);
  });

  it('persists and immediately suppresses the ignored release', async () => {
    const release = makeRelease('v2.1.4-lnredo.11');
    mockFetchReleases([release]);

    const { result } = renderHook(useAppUpdateChecker);
    await waitFor(() => expect(result.current.isNewVersion).toBe(true));

    act(() => result.current.ignoreVersion(release.tag_name));

    expect(MMKVStorage.set).toHaveBeenCalledWith(
      'IGNORED_UPDATE_VERSION',
      release.tag_name,
    );
    expect(result.current.isNewVersion).toBe(false);
  });

  it('does not report a release that was ignored previously', async () => {
    const release = makeRelease('v2.1.4-lnredo.11');
    jest.mocked(MMKVStorage.getString).mockReturnValue(release.tag_name);
    mockFetchReleases([release]);

    const { result } = renderHook(useAppUpdateChecker);

    await waitFor(() => expect(result.current.latestRelease).toBeDefined());
    expect(result.current.isNewVersion).toBe(false);
  });

  it('reports a newer release after an older version was ignored', async () => {
    jest.mocked(MMKVStorage.getString).mockReturnValue('v2.1.4-lnredo.10');
    mockFetchReleases([makeRelease('v2.1.4-lnredo.11')]);

    const { result } = renderHook(useAppUpdateChecker);

    await waitFor(() => expect(result.current.isNewVersion).toBe(true));
  });

  it('handles a malformed releases response without reporting an update', async () => {
    mockFetchReleases({ message: 'Not Found' });

    const { result } = renderHook(useAppUpdateChecker);

    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.latestRelease).toBeUndefined();
    expect(result.current.isNewVersion).toBe(false);
  });
});
