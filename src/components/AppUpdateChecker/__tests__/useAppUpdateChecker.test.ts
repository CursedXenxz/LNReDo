import { act, renderHook, waitFor } from '@testing-library/react-native';

import DeviceInfo from 'react-native-device-info';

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
    jest.mocked(DeviceInfo.supportedAbis).mockResolvedValue(['arm64-v8a']);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('checks the LNReDo repository and reports a newer LNReDo release', async () => {
    const release = makeRelease('v1.0.1');
    const fetchSpy = mockFetchReleases([release]);

    const { result } = renderHook(useAppUpdateChecker);

    await waitFor(() => expect(result.current.isNewVersion).toBe(true));
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://api.github.com/repos/CursedXenxz/LNReDo/releases?per_page=20',
    );
    expect(result.current.latestRelease).toEqual({
      tag_name: release.tag_name,
      body: release.body,
      downloadUrl: release.assets[0].browser_download_url,
    });
  });

  it('selects the highest installable non-draft LNReDo release', async () => {
    mockFetchReleases([
      makeRelease('v0.9.0'),
      makeRelease('v1.0.2', { draft: true }),
      makeRelease('v1.0.3', { assets: [] }),
      makeRelease('not-a-version'),
      makeRelease('v1.0.1'),
    ]);

    const { result } = renderHook(useAppUpdateChecker);

    await waitFor(() =>
      expect(result.current.latestRelease?.tag_name).toBe('v1.0.1'),
    );
    expect(result.current.isNewVersion).toBe(true);
  });

  it('does not report the installed LNReDo version as an update', async () => {
    mockFetchReleases([makeRelease('v1.0.0')]);

    const { result } = renderHook(useAppUpdateChecker);

    await waitFor(() => expect(result.current.latestRelease).toBeDefined());
    expect(result.current.isNewVersion).toBe(false);
  });

  it('does not report an older LNReDo version as an update', async () => {
    mockFetchReleases([makeRelease('v0.9.0')]);

    const { result } = renderHook(useAppUpdateChecker);

    await waitFor(() => expect(result.current.latestRelease).toBeDefined());
    expect(result.current.isNewVersion).toBe(false);
  });

  it('does not report a legacy lnredo-suffixed build as an update', async () => {
    // Legacy builds used the original app's version with an -lnredo.N
    // suffix; 1.0.0 started LNReDo's own version line above all of them.
    mockFetchReleases([makeRelease('v2.1.5-lnredo.99')]);

    const { result } = renderHook(useAppUpdateChecker);

    await waitFor(() => expect(result.current.latestRelease).toBeDefined());
    expect(result.current.isNewVersion).toBe(false);
  });

  it('persists and immediately suppresses the ignored release', async () => {
    const release = makeRelease('v1.0.1');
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
    const release = makeRelease('v1.0.1');
    jest.mocked(MMKVStorage.getString).mockReturnValue(release.tag_name);
    mockFetchReleases([release]);

    const { result } = renderHook(useAppUpdateChecker);

    await waitFor(() => expect(result.current.latestRelease).toBeDefined());
    expect(result.current.isNewVersion).toBe(false);
  });

  it('reports a newer release after an older version was ignored', async () => {
    jest.mocked(MMKVStorage.getString).mockReturnValue('v1.0.0');
    mockFetchReleases([makeRelease('v1.0.1')]);

    const { result } = renderHook(useAppUpdateChecker);

    await waitFor(() => expect(result.current.isNewVersion).toBe(true));
  });

  it('selects the split APK matching the device ABI', async () => {
    const release = makeRelease('v1.0.1', {
      assets: ['armeabi-v7a', 'x86', 'x86_64', 'universal', 'arm64-v8a'].map(
        abi => ({
          name: `LNReDo-v1.0.1-${abi}.apk`,
          browser_download_url: `https://example.com/${abi}.apk`,
        }),
      ),
    });
    mockFetchReleases([release]);

    const { result } = renderHook(useAppUpdateChecker);

    await waitFor(() => expect(result.current.isNewVersion).toBe(true));
    expect(result.current.latestRelease?.downloadUrl).toBe(
      'https://example.com/arm64-v8a.apk',
    );
  });

  it('prefers x86_64 over x86 when both are supported', async () => {
    jest.mocked(DeviceInfo.supportedAbis).mockResolvedValue(['x86_64', 'x86']);
    const release = makeRelease('v1.0.1', {
      assets: ['x86', 'x86_64', 'universal'].map(abi => ({
        name: `LNReDo-v1.0.1-${abi}.apk`,
        browser_download_url: `https://example.com/${abi}.apk`,
      })),
    });
    mockFetchReleases([release]);

    const { result } = renderHook(useAppUpdateChecker);

    await waitFor(() => expect(result.current.isNewVersion).toBe(true));
    expect(result.current.latestRelease?.downloadUrl).toBe(
      'https://example.com/x86_64.apk',
    );
  });

  it('falls back to the universal APK when no split matches', async () => {
    jest.mocked(DeviceInfo.supportedAbis).mockResolvedValue(['arm64-v8a']);
    const release = makeRelease('v1.0.1', {
      assets: ['x86_64', 'universal'].map(abi => ({
        name: `LNReDo-v1.0.1-${abi}.apk`,
        browser_download_url: `https://example.com/${abi}.apk`,
      })),
    });
    mockFetchReleases([release]);

    const { result } = renderHook(useAppUpdateChecker);

    await waitFor(() => expect(result.current.isNewVersion).toBe(true));
    expect(result.current.latestRelease?.downloadUrl).toBe(
      'https://example.com/universal.apk',
    );
  });

  it('skips a newer release with no installable APK for this device', async () => {
    const incomplete = makeRelease('v1.0.2', {
      assets: [
        {
          name: 'LNReDo-v1.0.2-x86_64.apk',
          browser_download_url: 'https://example.com/x86_64.apk',
        },
      ],
    });
    const installable = makeRelease('v1.0.1', {
      assets: [
        {
          name: 'LNReDo-v1.0.1-arm64-v8a.apk',
          browser_download_url: 'https://example.com/arm64-v8a.apk',
        },
      ],
    });
    mockFetchReleases([incomplete, installable]);

    const { result } = renderHook(useAppUpdateChecker);

    await waitFor(() =>
      expect(result.current.latestRelease?.tag_name).toBe('v1.0.1'),
    );
    expect(result.current.latestRelease?.downloadUrl).toBe(
      'https://example.com/arm64-v8a.apk',
    );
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
