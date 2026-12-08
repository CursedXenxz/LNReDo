import { PluginItem } from '@plugins/types';

import {
  filterAvailablePlugins,
  filterInstalledPlugins,
  isNsfwPlugin,
} from '../pluginSelectors';

const plugin = (id: string, lang: string): PluginItem => ({
  iconUrl: `${id}.png`,
  id,
  lang,
  name: id,
  site: `https://${id}.example.com`,
  url: `https://example.com/${id}.js`,
  version: '1.0.0',
});

describe('plugin language filter', () => {
  it('matches Bangla plugins however they spell the language', () => {
    const installed = [
      plugin('by-code', 'bn'),
      plugin('by-name', 'Bangla'),
      plugin('by-english-name', 'Bengali'),
      plugin('by-native-name', 'বাংলা'),
      plugin('english', 'English'),
    ];

    expect(
      filterInstalledPlugins(installed, ['Bangla']).map(item => item.id),
    ).toEqual(['by-code', 'by-name', 'by-english-name', 'by-native-name']);
  });

  it('lists available Bangla plugins when Bangla is enabled', () => {
    const available = [
      plugin('new-bn', 'Bengali'),
      plugin('new-en', 'English'),
    ];

    expect(
      filterAvailablePlugins(available, [], ['Bangla']).map(item => item.id),
    ).toEqual(['new-bn']);
  });
});

describe('NSFW plugin filter', () => {
  const flagged = { ...plugin('flagged', 'English'), nsfw: true };
  const named = { ...plugin('named', 'English'), name: 'Spicy Reads 18+' };
  const clean = plugin('clean', 'English');

  it('only counts plugins explicitly flagged nsfw', () => {
    expect(isNsfwPlugin(flagged)).toBe(true);
    // A name that merely mentions 18+ is not enough.
    expect(isNsfwPlugin(named)).toBe(false);
    expect(isNsfwPlugin(clean)).toBe(false);
  });

  it('hides NSFW plugins by default and shows them when enabled', () => {
    const all = [flagged, named, clean];

    expect(
      filterInstalledPlugins(all, ['English']).map(item => item.id),
    ).toEqual(['named', 'clean']);
    expect(
      filterInstalledPlugins(all, ['English'], true).map(item => item.id),
    ).toEqual(['flagged', 'named', 'clean']);
    expect(
      filterAvailablePlugins(all, [], ['English']).map(item => item.id),
    ).toEqual(['named', 'clean']);
    expect(
      filterAvailablePlugins(all, [], ['English'], true).map(item => item.id),
    ).toEqual(['flagged', 'named', 'clean']);
  });
});
