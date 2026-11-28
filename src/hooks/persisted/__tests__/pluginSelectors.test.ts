import { PluginItem } from '@plugins/types';

import {
  filterAvailablePlugins,
  filterInstalledPlugins,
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
