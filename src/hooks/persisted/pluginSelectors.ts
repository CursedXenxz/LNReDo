import type { PluginItem } from '@plugins/types';
import { newer } from '@utils/compareVersion';
import { normalizePluginLanguage } from '@utils/constants/languages';

export const getLastUsedPluginId = (storedValue: unknown) => {
  if (typeof storedValue === 'string') return storedValue;
  if (
    storedValue &&
    typeof storedValue === 'object' &&
    'id' in storedValue &&
    typeof storedValue.id === 'string'
  ) {
    return storedValue.id;
  }

  return undefined;
};

/**
 * A plugin counts as NSFW only when its repository entry explicitly
 * sets `nsfw: true`. Unmarked plugins are never treated as NSFW.
 */
export const isNsfwPlugin = (plugin: PluginItem): boolean =>
  plugin.nsfw === true;

export const filterInstalledPlugins = (
  installedPlugins: readonly PluginItem[],
  languagesFilter: readonly string[],
  showNsfwPlugins = false,
) => {
  const enabledLanguages = new Set(
    languagesFilter.map(normalizePluginLanguage),
  );

  return installedPlugins.filter(
    plugin =>
      enabledLanguages.has(normalizePluginLanguage(plugin.lang)) &&
      (showNsfwPlugins || !isNsfwPlugin(plugin)),
  );
};

export const filterAvailablePlugins = (
  availablePlugins: readonly PluginItem[],
  installedPlugins: readonly PluginItem[],
  languagesFilter: readonly string[],
  showNsfwPlugins = false,
) => {
  const enabledLanguages = new Set(
    languagesFilter.map(normalizePluginLanguage),
  );
  const installedPluginIds = new Set(installedPlugins.map(plugin => plugin.id));

  return availablePlugins.filter(
    plugin =>
      enabledLanguages.has(normalizePluginLanguage(plugin.lang)) &&
      (showNsfwPlugins || !isNsfwPlugin(plugin)) &&
      !installedPluginIds.has(plugin.id),
  );
};

export const reconcileInstalledPluginUpdates = (
  installedPlugins: readonly PluginItem[],
  availablePlugins: readonly PluginItem[],
  clearUnavailableUpdates = false,
) => {
  const availablePluginsById = new Map(
    availablePlugins.map(plugin => [plugin.id, plugin]),
  );

  return installedPlugins.map(installedPlugin => {
    const availablePlugin = availablePluginsById.get(installedPlugin.id);

    if (
      !availablePlugin ||
      !newer(availablePlugin.version, installedPlugin.version)
    ) {
      return clearUnavailableUpdates && installedPlugin.hasUpdate
        ? { ...installedPlugin, hasUpdate: false }
        : installedPlugin;
    }

    return {
      ...installedPlugin,
      hasUpdate: true,
      iconUrl: availablePlugin.iconUrl,
      url: availablePlugin.url,
    };
  });
};
