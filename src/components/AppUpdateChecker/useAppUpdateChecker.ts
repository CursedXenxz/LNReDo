import { useCallback, useEffect, useState } from 'react';
import DeviceInfo from 'react-native-device-info';

import { LNREDO_VERSION } from '@utils/constants/lnredoVersion';
import { MMKVStorage } from '@utils/mmkv/mmkv';

interface AppUpdate {
  isNewVersion: boolean;
  latestRelease?: AppRelease;
  ignoreVersion: (versionTag: string) => void;
}

interface GithubReleaseAsset {
  name?: string;
  browser_download_url?: string;
}

interface GithubRelease {
  tag_name?: string;
  body?: string;
  draft?: boolean;
  assets?: GithubReleaseAsset[];
}

export interface AppRelease {
  tag_name: string;
  body: string;
  downloadUrl?: string;
}

interface ParsedVersion {
  base: [number, number, number];
  lnredoBuild?: number;
}

// Use the releases list rather than /releases/latest so legacy
// prerelease builds are considered alongside current releases.
const RELEASES_URL =
  'https://api.github.com/repos/CursedXenxz/LNReDo/releases?per_page=20';
const LAST_UPDATE_CHECK_KEY = 'LAST_UPDATE_CHECK';
const IGNORED_UPDATE_VERSION_KEY = 'IGNORED_UPDATE_VERSION';
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const VERSION_PATTERN = /^v?(\d+)\.(\d+)\.(\d+)(?:-lnredo\.(\d+))?$/;

const parseVersion = (version: string): ParsedVersion | undefined => {
  const match = VERSION_PATTERN.exec(version.trim());
  if (!match) {
    return undefined;
  }

  return {
    base: [Number(match[1]), Number(match[2]), Number(match[3])],
    lnredoBuild: match[4] === undefined ? undefined : Number(match[4]),
  };
};

const compareVersions = (a: ParsedVersion, b: ParsedVersion): number => {
  // LNReDo 1.0.0 started its own version line. Legacy builds carried an
  // -lnredo.N suffix on the original app's version (e.g. 2.1.5-lnredo.10);
  // every plain version on the new line is newer than any legacy build,
  // even though 1.0.0 is numerically below 2.1.5.
  const epochA = a.lnredoBuild === undefined ? 1 : 0;
  const epochB = b.lnredoBuild === undefined ? 1 : 0;
  if (epochA !== epochB) {
    return epochA - epochB;
  }

  for (let i = 0; i < a.base.length; i++) {
    if (a.base[i] !== b.base[i]) {
      return a.base[i] - b.base[i];
    }
  }

  if (a.lnredoBuild === undefined && b.lnredoBuild === undefined) {
    return 0;
  }
  // A stable release is newer than an lnredo prerelease of the same base.
  if (a.lnredoBuild === undefined) {
    return 1;
  }
  if (b.lnredoBuild === undefined) {
    return -1;
  }
  return a.lnredoBuild - b.lnredoBuild;
};

const currentVersion = parseVersion(LNREDO_VERSION);

const isNewerVersion = (versionTag: string): boolean => {
  const releaseVersion = parseVersion(versionTag);
  return (
    releaseVersion !== undefined &&
    currentVersion !== undefined &&
    compareVersions(releaseVersion, currentVersion) > 0
  );
};

const hasApkAsset = (release: GithubRelease): boolean =>
  release.assets?.some(
    asset => asset.name?.endsWith('.apk') && asset.browser_download_url,
  ) ?? false;

const getReleaseCandidates = (
  releases: GithubRelease[],
): (GithubRelease & { tag_name: string })[] =>
  releases
    .filter(
      (release): release is GithubRelease & { tag_name: string } =>
        !release.draft &&
        typeof release.tag_name === 'string' &&
        parseVersion(release.tag_name) !== undefined &&
        hasApkAsset(release),
    )
    .sort((a, b) => {
      const versionA = parseVersion(a.tag_name);
      const versionB = parseVersion(b.tag_name);
      if (!versionA || !versionB) {
        return 0;
      }
      return compareVersions(versionB, versionA);
    });

const ABI_SUFFIXES = ['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64'];

const isAbiSpecificAsset = (asset: GithubReleaseAsset): boolean =>
  ABI_SUFFIXES.some(abi => asset.name?.endsWith(`-${abi}.apk`));

const getReleaseDownloadUrl = async (
  assets: GithubReleaseAsset[] = [],
): Promise<string | undefined> => {
  const apkAssets = assets.filter(asset => {
    return asset.name?.endsWith('.apk') && asset.browser_download_url;
  });
  const universalAsset = apkAssets.find(asset =>
    asset.name?.endsWith('-universal.apk'),
  );

  try {
    const supportedAbis = await DeviceInfo.supportedAbis();

    for (const abi of supportedAbis) {
      const matchingAsset = apkAssets.find(asset =>
        asset.name?.endsWith(`-${abi}.apk`),
      );

      if (matchingAsset?.browser_download_url) {
        return matchingAsset.browser_download_url;
      }
    }
  } catch {
    // Fall back to the universal APK when ABI detection is unavailable.
  }

  if (universalAsset?.browser_download_url) {
    return universalAsset.browser_download_url;
  }

  // Older LNReDo releases shipped one unsuffixed APK. Never fall back to a
  // split APK for another ABI: it would fail to install on this device.
  return apkAssets.length === 1 && !isAbiSpecificAsset(apkAssets[0])
    ? apkAssets[0].browser_download_url
    : undefined;
};

const shouldCheckForUpdate = (): boolean => {
  const lastCheckTime = MMKVStorage.getNumber(LAST_UPDATE_CHECK_KEY);
  if (!lastCheckTime) {
    return true;
  }

  return Date.now() - lastCheckTime >= ONE_DAY_MS;
};

export const useAppUpdateChecker = (): AppUpdate => {
  const [checking, setChecking] = useState(true);
  const [latestRelease, setLatestRelease] = useState<AppRelease>();
  const [ignoredVersion, setIgnoredVersion] = useState(() =>
    MMKVStorage.getString(IGNORED_UPDATE_VERSION_KEY),
  );

  const ignoreVersion = useCallback((versionTag: string) => {
    MMKVStorage.set(IGNORED_UPDATE_VERSION_KEY, versionTag);
    setIgnoredVersion(versionTag);
  }, []);

  const checkForRelease = useCallback(async () => {
    if (!shouldCheckForUpdate()) {
      setChecking(false);
      return;
    }

    try {
      const response = await fetch(RELEASES_URL);

      if (!response.ok) {
        setChecking(false);
        return;
      }

      const data = (await response.json()) as unknown;
      if (!Array.isArray(data)) {
        setChecking(false);
        return;
      }

      MMKVStorage.set(LAST_UPDATE_CHECK_KEY, Date.now());

      // Skip an incomplete newest release if it has no APK this device can
      // install, rather than prompting for an update with no download.
      for (const release of getReleaseCandidates(data as GithubRelease[])) {
        const downloadUrl = await getReleaseDownloadUrl(release.assets);
        if (!downloadUrl) {
          continue;
        }

        setLatestRelease({
          tag_name: release.tag_name,
          body: release.body ?? '',
          downloadUrl,
        });
        break;
      }
      setChecking(false);
    } catch {
      // Silently fail in offline mode or on network errors.
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    void checkForRelease();
  }, [checkForRelease]);

  const isNewVersion =
    !checking &&
    latestRelease !== undefined &&
    latestRelease.tag_name !== ignoredVersion &&
    isNewerVersion(latestRelease.tag_name);

  return {
    latestRelease,
    isNewVersion,
    ignoreVersion,
  };
};
