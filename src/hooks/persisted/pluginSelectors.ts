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
 * A plugin counts as NSFW when its repository entry sets `nsfw: true`,
 * or — for repositories that have not adopted the flag yet — when its
 * name or id is marked 18+/NSFW.
 */
export const isNsfwPlugin = (plugin: PluginItem): boolean =>
  plugin.nsfw === true ||
  /\b18\+|\bnsfw\b/i.test(`${plugin.name} ${plugin.id}`);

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
