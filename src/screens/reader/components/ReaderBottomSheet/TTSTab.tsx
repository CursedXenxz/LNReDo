import React, { Ref, useEffect, useState, useCallback, useMemo } from 'react';
import {
  Platform,
  Pressable,
  View,
  StyleSheet,
  Text,
  ScrollView,
  type ScrollViewInstance,
} from 'react-native';
import {
  Dialog,
  List,
  SegmentedControl,
  SegmentedControlOption,
  Slider,
  SwitchItem,
} from '@components';
import { getLocales } from 'expo-localization';
import { Tts, TtsEngine, TtsVoice } from '@modules/nitro-tts';
import {
  useTheme,
  useChapterGeneralSettings,
  useChapterReaderSettings,
} from '@hooks/persisted';
import { getString } from '@i18n/translations';
import { Chip, TextInput } from 'react-native-paper';
import MaterialCommunityIcons from '@react-native-vector-icons/material-design-icons';
import {
  DEFAULT_ONLINE_VOICE,
  getOnlineVoices,
  isOnlineTtsEngine,
  localeFromShortName,
  ONLINE_TTS_ENGINE,
  onlineSelectionAsTtsVoice,
  onlineVoiceAsTtsVoice,
} from '@services/onlineTts';
import {
  deleteVoice,
  downloadVoice,
  getVoiceDownloadSize,
  isOfflineTtsEngine,
  isOfflineTtsSupported,
  isVoiceDownloaded,
  OFFLINE_SPEAKERS,
  OFFLINE_TTS_ENGINE,
  offlineSpeakerAsTtsVoice,
} from '@services/offlineTts';
import { addVoiceDownloadProgressListener } from '@modules/offline-tts';
import { parseCustomBracketPairs } from '../../utils/ttsQueue';
import { useChapterContext } from '../../ChapterContext';

const languageDisplayName = (code: string): string => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
  } catch {
    return code.toUpperCase();
  }
};

interface VoicePickerModalProps {
  visible: boolean;
  onDismiss: () => void;
  voices: TtsVoice[];
  onSelect: (voice?: TtsVoice) => void;
  currentVoice?: TtsVoice;
  /** When set, the list is locked to this language and the chips hide. */
  languageFilter?: string;
}

const VoicePickerModal: React.FC<VoicePickerModalProps> = ({
  visible,
  onDismiss,
  voices,
  onSelect,
  currentVoice,
  languageFilter,
}) => {
  const theme = useTheme();
  const [selectedLanguages, setSelectedLanguages] = useState<string[]>([]);
  // Get system language safely using getLocales()
  const systemLocale = getLocales()[0]?.languageCode || 'en';

  // Get unique languages from voices
  const availableLanguages = useMemo(() => {
    const languages = new Set<string>();
    voices.forEach(voice => {
      if (voice.language) {
        const lang = voice.language.split('-')[0];
        languages.add(lang);
      }
    });
    return Array.from(languages).sort((a, b) => {
      // System language first
      if (a === systemLocale) return -1;
      if (b === systemLocale) return 1;
      return a.localeCompare(b);
    });
  }, [voices, systemLocale]);

  // Filter voices by selected languages
  const filteredVoices = useMemo(() => {
    if (languageFilter) {
      return voices.filter(
        voice => voice.language?.split('-')[0] === languageFilter,
      );
    }
    if (selectedLanguages.length === 0) {
      // Show system language voices by default
      return voices.filter(voice => {
        const lang = voice.language?.split('-')[0];
        return lang === systemLocale;
      });
    }

    return voices.filter(voice => {
      const lang = voice.language?.split('-')[0];
      return lang && selectedLanguages.includes(lang);
    });
  }, [voices, selectedLanguages, systemLocale, languageFilter]);

  const toggleLanguage = (lang: string) => {
    setSelectedLanguages(prev => {
      if (prev.includes(lang)) {
        return prev.filter(l => l !== lang);
      } else {
        return [...prev, lang];
      }
    });
  };

  const handleDismiss = () => {
    setSelectedLanguages([]);
    onDismiss();
  };

  return (
    <Dialog.Root
      visible={visible}
      onDismiss={handleDismiss}
      surfaceStyle={styles.modalContent}
    >
      <Dialog.Title>Select Voice</Dialog.Title>
      <Dialog.Content>
        {languageFilter ? null : (
          <View style={styles.languageFilterContainer}>
            <Text
              style={[styles.filterLabel, { color: theme.onSurfaceVariant }]}
            >
              Filter by language:
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.languageChipsScroll}
            >
              {availableLanguages.map(lang => {
                const isSelected = selectedLanguages.includes(lang);
                const isSystemLang = lang === systemLocale;
                const showingSystemOnly = selectedLanguages.length === 0;
                const isActive =
                  isSelected || (showingSystemOnly && isSystemLang);

                return (
                  <Chip
                    key={lang}
                    selected={isActive}
                    onPress={() => toggleLanguage(lang)}
                    style={[
                      styles.languageChip,
                      isActive && { backgroundColor: theme.primary },
                    ]}
                    textStyle={[
                      styles.languageChipText,
                      { color: isActive ? theme.onPrimary : theme.onSurface },
                    ]}
                  >
                    {lang.toUpperCase()}
                    {isSystemLang && ' (System)'}
                  </Chip>
                );
              })}
            </ScrollView>
          </View>
        )}
      </Dialog.Content>
      <Dialog.ScrollArea>
        <ScrollView style={styles.voiceList}>
          <Pressable
            style={[
              styles.voiceItem,
              !currentVoice && { backgroundColor: theme.surfaceVariant },
            ]}
            onPress={() => {
              onSelect(undefined);
              handleDismiss();
            }}
          >
            <View style={styles.voiceItemContent}>
              <Text style={[styles.voiceItemText, { color: theme.onSurface }]}>
                System default
              </Text>
            </View>
            {!currentVoice ? (
              <Text style={[styles.checkIcon, { color: theme.primary }]}>
                ✓
              </Text>
            ) : null}
          </Pressable>
          {filteredVoices.length === 0 ? (
            <Text
              style={[styles.noVoicesText, { color: theme.onSurfaceVariant }]}
            >
              No voices available for selected languages
            </Text>
          ) : (
            filteredVoices.map((voice: TtsVoice, index: number) => (
              <Pressable
                key={voice.identifier || index}
                style={[
                  styles.voiceItem,
                  currentVoice?.identifier === voice.identifier && {
                    backgroundColor: theme.surfaceVariant,
                  },
                ]}
                onPress={() => {
                  onSelect(voice);
                  handleDismiss();
                }}
              >
                <View style={styles.voiceItemContent}>
                  <Text
                    style={[styles.voiceItemText, { color: theme.onSurface }]}
                  >
                    {voice.name}
                  </Text>
                  {voice.language ? (
                    <Text
                      style={[
                        styles.voiceItemLanguage,
                        { color: theme.onSurfaceVariant },
                      ]}
                    >
                      {voice.language}
                    </Text>
                  ) : null}
                </View>
                {currentVoice?.identifier === voice.identifier ? (
                  <Text style={[styles.checkIcon, { color: theme.primary }]}>
                    ✓
                  </Text>
                ) : null}
              </Pressable>
            ))
          )}
        </ScrollView>
      </Dialog.ScrollArea>
      <Dialog.Actions>
        <Dialog.Action onPress={handleDismiss}>Cancel</Dialog.Action>
      </Dialog.Actions>
    </Dialog.Root>
  );
};

interface EnginePickerModalProps {
  visible: boolean;
  onDismiss: () => void;
  engines: TtsEngine[];
  onSelect: (engine?: TtsEngine) => void;
  currentEngine?: TtsEngine;
}

const EnginePickerModal: React.FC<EnginePickerModalProps> = ({
  visible,
  onDismiss,
  engines,
  onSelect,
  currentEngine,
}) => {
  const theme = useTheme();

  return (
    <Dialog.Root
      visible={visible}
      onDismiss={onDismiss}
      surfaceStyle={styles.modalContent}
    >
      <Dialog.Title>Select Engine</Dialog.Title>
      <Dialog.ScrollArea>
        <ScrollView style={styles.voiceList}>
          <Pressable
            style={[
              styles.voiceItem,
              !currentEngine && { backgroundColor: theme.surfaceVariant },
            ]}
            onPress={() => {
              onSelect(undefined);
              onDismiss();
            }}
          >
            <View style={styles.voiceItemContent}>
              <Text style={[styles.voiceItemText, { color: theme.onSurface }]}>
                System default
              </Text>
            </View>
            {!currentEngine ? (
              <Text style={[styles.checkIcon, { color: theme.primary }]}>
                ✓
              </Text>
            ) : null}
          </Pressable>
          {engines.map(engine => (
            <Pressable
              key={engine.name}
              style={[
                styles.voiceItem,
                currentEngine?.name === engine.name && {
                  backgroundColor: theme.surfaceVariant,
                },
              ]}
              onPress={() => {
                onSelect(engine);
                onDismiss();
              }}
            >
              <View style={styles.voiceItemContent}>
                <Text
                  style={[styles.voiceItemText, { color: theme.onSurface }]}
                >
                  {engine.label}
                </Text>
              </View>
              {currentEngine?.name === engine.name ? (
                <Text style={[styles.checkIcon, { color: theme.primary }]}>
                  ✓
                </Text>
              ) : null}
            </Pressable>
          ))}
        </ScrollView>
      </Dialog.ScrollArea>
      <Dialog.Actions>
        <Dialog.Action onPress={onDismiss}>Cancel</Dialog.Action>
      </Dialog.Actions>
    </Dialog.Root>
  );
};

interface LanguagePickerModalProps {
  visible: boolean;
  onDismiss: () => void;
  languages: string[];
  onSelect: (language?: string) => void;
  currentLanguage?: string;
}

const LanguagePickerModal: React.FC<LanguagePickerModalProps> = ({
  visible,
  onDismiss,
  languages,
  onSelect,
  currentLanguage,
}) => {
  const theme = useTheme();

  const renderRow = (
    key: string,
    label: string,
    language: string | undefined,
  ) => (
    <Pressable
      key={key}
      style={[
        styles.voiceItem,
        currentLanguage === language && {
          backgroundColor: theme.surfaceVariant,
        },
      ]}
      onPress={() => {
        onSelect(language);
        onDismiss();
      }}
    >
      <View style={styles.voiceItemContent}>
        <Text style={[styles.voiceItemText, { color: theme.onSurface }]}>
          {label}
        </Text>
      </View>
      {currentLanguage === language ? (
        <Text style={[styles.checkIcon, { color: theme.primary }]}>✓</Text>
      ) : null}
    </Pressable>
  );

  return (
    <Dialog.Root
      visible={visible}
      onDismiss={onDismiss}
      surfaceStyle={styles.modalContent}
    >
      <Dialog.Title>Select Language</Dialog.Title>
      <Dialog.ScrollArea>
        <ScrollView style={styles.voiceList}>
          {renderRow('all', 'All languages', undefined)}
          {languages.map(language =>
            renderRow(language, languageDisplayName(language), language),
          )}
        </ScrollView>
      </Dialog.ScrollArea>
      <Dialog.Actions>
        <Dialog.Action onPress={onDismiss}>Cancel</Dialog.Action>
      </Dialog.Actions>
    </Dialog.Root>
  );
};

const SPEED_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

interface SpeedPickerModalProps {
  visible: boolean;
  onDismiss: () => void;
  onSelect: (rate: number) => void;
  currentRate: number;
}

const SpeedPickerModal: React.FC<SpeedPickerModalProps> = ({
  visible,
  onDismiss,
  onSelect,
  currentRate,
}) => {
  const theme = useTheme();

  return (
    <Dialog.Root
      visible={visible}
      onDismiss={onDismiss}
      surfaceStyle={styles.modalContent}
    >
      <Dialog.Title>Select Speed</Dialog.Title>
      <Dialog.ScrollArea>
        <ScrollView style={styles.voiceList}>
          {SPEED_PRESETS.map(rate => (
            <Pressable
              key={rate}
              style={[
                styles.voiceItem,
                currentRate === rate && {
                  backgroundColor: theme.surfaceVariant,
                },
              ]}
              onPress={() => {
                onSelect(rate);
                onDismiss();
              }}
            >
              <View style={styles.voiceItemContent}>
                <Text
                  style={[styles.voiceItemText, { color: theme.onSurface }]}
                >
                  {rate}x
                </Text>
              </View>
              {currentRate === rate ? (
                <Text style={[styles.checkIcon, { color: theme.primary }]}>
                  ✓
                </Text>
              ) : null}
            </Pressable>
          ))}
        </ScrollView>
      </Dialog.ScrollArea>
      <Dialog.Actions>
        <Dialog.Action onPress={onDismiss}>Cancel</Dialog.Action>
      </Dialog.Actions>
    </Dialog.Root>
  );
};

interface PronunciationsModalProps {
  visible: boolean;
  onDismiss: () => void;
  pronunciations: Record<string, string>;
  onChange: (pronunciations: Record<string, string>) => void;
}

const PronunciationsModal: React.FC<PronunciationsModalProps> = ({
  visible,
  onDismiss,
  pronunciations,
  onChange,
}) => {
  const theme = useTheme();
  const [word, setWord] = useState('');
  const [spoken, setSpoken] = useState('');
  const entries = Object.entries(pronunciations).sort(([a], [b]) =>
    a.localeCompare(b),
  );

  const handleAdd = () => {
    const trimmedWord = word.trim();
    const trimmedSpoken = spoken.trim();
    if (!trimmedWord || !trimmedSpoken) return;
    onChange({ ...pronunciations, [trimmedWord]: trimmedSpoken });
    setWord('');
    setSpoken('');
  };

  const handleRemove = (key: string) => {
    const next = { ...pronunciations };
    delete next[key];
    onChange(next);
  };

  return (
    <Dialog.Root
      visible={visible}
      onDismiss={onDismiss}
      surfaceStyle={styles.modalContent}
    >
      <Dialog.Title>Pronunciations</Dialog.Title>
      <Dialog.Description>
        Words TTS should say differently, e.g. a character name written one way
        and spoken another.
      </Dialog.Description>
      <Dialog.Content>
        <TextInput
          label="Word in the text"
          value={word}
          onChangeText={setWord}
          mode="outlined"
          style={styles.pronunciationInput}
        />
        <TextInput
          label="Say it as"
          value={spoken}
          onChangeText={setSpoken}
          mode="outlined"
          style={styles.pronunciationInput}
        />
        <Dialog.Action onPress={handleAdd}>Add</Dialog.Action>
      </Dialog.Content>
      <Dialog.ScrollArea>
        <ScrollView style={styles.voiceList}>
          {entries.length === 0 ? (
            <Text
              style={[styles.noVoicesText, { color: theme.onSurfaceVariant }]}
            >
              No pronunciation edits yet
            </Text>
          ) : (
            entries.map(([key, value]) => (
              <Pressable
                key={key}
                style={styles.voiceItem}
                onPress={() => handleRemove(key)}
              >
                <View style={styles.voiceItemContent}>
                  <Text
                    style={[styles.voiceItemText, { color: theme.onSurface }]}
                  >
                    {key} → {value}
                  </Text>
                </View>
                <Text style={[styles.checkIcon, { color: theme.error }]}>
                  ✕
                </Text>
              </Pressable>
            ))
          )}
        </ScrollView>
      </Dialog.ScrollArea>
      <Dialog.Actions>
        <Dialog.Action onPress={onDismiss}>Done</Dialog.Action>
      </Dialog.Actions>
    </Dialog.Root>
  );
};

interface CustomBracketsModalProps {
  visible: boolean;
  onDismiss: () => void;
  value: string;
  onChange: (value: string) => void;
}

const CustomBracketsModal: React.FC<CustomBracketsModalProps> = ({
  visible,
  onDismiss,
  value,
  onChange,
}) => {
  const theme = useTheme();
  const [input, setInput] = useState(value);

  useEffect(() => {
    if (visible) setInput(value);
  }, [visible, value]);

  const parsed = Object.entries(parseCustomBracketPairs(input));

  return (
    <Dialog.Root
      visible={visible}
      onDismiss={onDismiss}
      surfaceStyle={styles.modalContent}
    >
      <Dialog.Title>Custom Silent Brackets</Dialog.Title>
      <Dialog.Description>
        Type bracket pairs as opening+closing characters, e.g. «» or ⸨⸩. Text
        inside them is skipped while Silence Bracketed Text is on, on top of the
        built-in pairs: ( ) [ ] {'{ }'} 【 】 〔 〕 « » 《 》 〈 〉 and more.
      </Dialog.Description>
      <Dialog.Content>
        <TextInput
          label="Bracket pairs"
          value={input}
          onChangeText={setInput}
          mode="outlined"
          autoCorrect={false}
          style={styles.pronunciationInput}
        />
        <Text style={[styles.noVoicesText, { color: theme.onSurfaceVariant }]}>
          {parsed.length
            ? `Will silence: ${parsed
                .map(([open, close]) => `${open} … ${close}`)
                .join('   ')}`
            : 'No pairs yet'}
        </Text>
      </Dialog.Content>
      <Dialog.Actions>
        <Dialog.Action onPress={onDismiss}>Cancel</Dialog.Action>
        <Dialog.Action
          onPress={() => {
            onChange(input.trim());
            onDismiss();
          }}
        >
          Save
        </Dialog.Action>
      </Dialog.Actions>
    </Dialog.Root>
  );
};

interface TTSTabProps {
  scrollRef?: Ref<ScrollViewInstance>;
}

const TTSTab = ({ scrollRef }: TTSTabProps) => {
  const theme = useTheme();
  const { TTSEnable = true, setChapterGeneralSettings } =
    useChapterGeneralSettings();

  const { tts, setChapterReaderSettings } = useChapterReaderSettings();
  const [engines, setEngines] = useState<TtsEngine[]>([]);
  const [voices, setVoices] = useState<TtsVoice[]>([]);
  const [engineModalVisible, setEngineModalVisible] = useState(false);
  const [voiceModalVisible, setVoiceModalVisible] = useState(false);
  const [languageModalVisible, setLanguageModalVisible] = useState(false);
  const [speedModalVisible, setSpeedModalVisible] = useState(false);
  const [pronunciationsModalVisible, setPronunciationsModalVisible] =
    useState(false);
  const [customBracketsModalVisible, setCustomBracketsModalVisible] =
    useState(false);
  const [dragPitch, setDragPitch] = useState<number>();
  // undefined = follow the selected voice, null = all languages.
  const [voiceLanguage, setVoiceLanguage] = useState<string | null>();
  const [playbackStatus, setPlaybackStatus] = useState<
    'Ready' | 'Playing' | 'Paused'
  >('Ready');
  const { webViewRef } = useChapterContext();

  // Android only; resolves empty on iOS, which hides the Engine row below.
  // Online TTS is a synthetic extra engine, appended on Android where its
  // native module exists.
  useEffect(() => {
    const offlineSupported =
      Platform.OS === 'android'
        ? isOfflineTtsSupported()
        : Promise.resolve(false);
    Promise.all([Tts.getEngines(), offlineSupported]).then(
      ([res, canUseOffline]) => {
        const deviceEngines = [...res].sort((a, b) =>
          a.label.localeCompare(b.label),
        );
        setEngines(
          Platform.OS === 'android'
            ? [
                ...deviceEngines,
                ONLINE_TTS_ENGINE,
                ...(canUseOffline ? [OFFLINE_TTS_ENGINE] : []),
              ]
            : deviceEngines,
        );
      },
    );
  }, []);

  // Voices belong to a specific engine, so refetch whenever it changes.
  const engineName = tts?.engine?.name;
  const onlineSelected = isOnlineTtsEngine(engineName);
  const offlineSelected = isOfflineTtsEngine(engineName);
  // Offline Bengali voice package state: null = still checking.
  const [offlineDownloaded, setOfflineDownloaded] = useState<boolean | null>(
    null,
  );
  const [offlineProgress, setOfflineProgress] = useState<number | null>(null);
  const [offlineSizeMb, setOfflineSizeMb] = useState<number | null>(null);

  useEffect(() => {
    if (!offlineSelected) {
      return;
    }
    isVoiceDownloaded()
      .then(setOfflineDownloaded)
      .catch(() => setOfflineDownloaded(false));
    getVoiceDownloadSize()
      .then(bytes => setOfflineSizeMb(Math.round(bytes / 1_000_000)))
      .catch(() => setOfflineSizeMb(null));
  }, [offlineSelected]);

  const handleOfflineDownload = useCallback(() => {
    setOfflineProgress(0);
    const subscription = addVoiceDownloadProgressListener(progress => {
      if (progress.totalBytes > 0) {
        setOfflineProgress(progress.downloadedBytes / progress.totalBytes);
      }
    });
    downloadVoice()
      .then(() => setOfflineDownloaded(true))
      .catch(() => setOfflineDownloaded(false))
      .finally(() => {
        subscription.remove();
        setOfflineProgress(null);
      });
  }, []);

  const handleOfflineDelete = useCallback(() => {
    deleteVoice()
      .then(() => setOfflineDownloaded(false))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (isOfflineTtsEngine(engineName)) {
      // The speaker list is fixed, but it is delivered the same async way
      // as the other engines' voice lists.
      void Promise.resolve(OFFLINE_SPEAKERS).then(setVoices);
      return;
    }
    if (isOnlineTtsEngine(engineName)) {
      getOnlineVoices()
        .then(res => {
          setVoices(
            res
              .map(onlineVoiceAsTtsVoice)
              .sort((a, b) => a.name.localeCompare(b.name)),
          );
        })
        .catch(() => setVoices([]));
      return;
    }
    Tts.getVoices(engineName).then(res => {
      setVoices([...res].sort((a, b) => a.name.localeCompare(b.name)));
    });
  }, [engineName]);

  const handleEngineSelect = useCallback(
    (engine?: TtsEngine) => {
      // Voice identifiers are engine-scoped, so switching engines clears the
      // previously selected voice rather than carrying over a stale one.
      setChapterReaderSettings({
        tts: { ...tts, engine, voice: undefined },
      });
    },
    [tts, setChapterReaderSettings],
  );

  const handleVoiceSelect = useCallback(
    (voice?: TtsVoice) => {
      if (offlineSelected) {
        // Offline speakers live in their own slot so the device and
        // online selections survive engine switches.
        setChapterReaderSettings({
          tts: {
            ...tts,
            offlineSpeaker: voice ? Number(voice.identifier) : 0,
          },
        });
        return;
      }
      if (onlineSelected) {
        // Online voices live in their own slot so the device voice
        // selection survives engine switches.
        setChapterReaderSettings({
          tts: {
            ...tts,
            onlineVoice: voice
              ? {
                  shortName: voice.identifier,
                  name: voice.name,
                  locale:
                    voice.language ?? localeFromShortName(voice.identifier),
                }
              : undefined,
          },
        });
        return;
      }
      setChapterReaderSettings({ tts: { ...tts, voice } });
    },
    [tts, setChapterReaderSettings, onlineSelected, offlineSelected],
  );

  const voiceLanguages = useMemo(() => {
    const languages = new Set<string>();
    voices.forEach(voice => {
      if (voice.language) {
        languages.add(voice.language.split('-')[0]);
      }
    });
    return Array.from(languages).sort();
  }, [voices]);

  const selectedLanguage =
    voiceLanguage === null
      ? undefined
      : (voiceLanguage ??
        (offlineSelected
          ? 'bn'
          : onlineSelected
            ? tts?.onlineVoice?.locale?.split('-')[0]
            : tts?.voice?.language?.split('-')[0]));

  // The playback buttons drive the reader page's own TTS controls, so the
  // floating panel and this tab always control the same session.
  const injectTts = useCallback(
    (script: string) => {
      webViewRef.current?.injectJavaScript(`${script}; true;`);
    },
    [webViewRef],
  );

  const handlePlayPause = useCallback(() => {
    if (playbackStatus === 'Playing') {
      injectTts('window.tts?.pause()');
      setPlaybackStatus('Paused');
    } else if (playbackStatus === 'Paused') {
      injectTts('window.tts?.resume()');
      setPlaybackStatus('Playing');
    } else {
      injectTts('window.tts?.start()');
      setPlaybackStatus('Playing');
    }
  }, [injectTts, playbackStatus]);

  const handleStopPlayback = useCallback(() => {
    injectTts('window.tts?.stop()');
    setPlaybackStatus('Ready');
  }, [injectTts]);

  return (
    <>
      <ScrollView
        ref={scrollRef}
        style={styles.container}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.contentContainer}
      >
        <View style={styles.section}>
          <List.SubHeader theme={theme}>Text to Speech</List.SubHeader>

          <SwitchItem
            label="Enable TTS"
            value={TTSEnable}
            onPress={() => setChapterGeneralSettings({ TTSEnable: !TTSEnable })}
            theme={theme}
          />

          {TTSEnable ? (
            <>
              {engines.length > 0 ? (
                <>
                  <List.SubHeader theme={theme}>TTS Engine</List.SubHeader>
                  {engines.length <= 3 ? (
                    <View style={styles.segmentedContainer}>
                      <SegmentedControl
                        theme={theme}
                        value={tts?.engine?.name ?? 'system'}
                        options={[
                          { label: 'System', value: 'system' },
                          ...engines.map((engine): SegmentedControlOption => ({
                            label: engine.label,
                            value: engine.name,
                          })),
                        ]}
                        onChange={value =>
                          handleEngineSelect(
                            value === 'system'
                              ? undefined
                              : engines.find(engine => engine.name === value),
                          )
                        }
                      />
                    </View>
                  ) : (
                    <List.Item
                      title="Engine"
                      description={tts?.engine?.label || 'System default'}
                      onPress={() => setEngineModalVisible(true)}
                      right="chevron-right"
                      theme={theme}
                    />
                  )}
                </>
              ) : null}

              {offlineSelected ? (
                <>
                  <List.SubHeader theme={theme}>
                    Offline Bengali Voice
                  </List.SubHeader>
                  {offlineDownloaded === true ? (
                    <List.Item
                      title="Delete voice"
                      description="Downloaded — works without internet. Deleting frees the space it uses."
                      onPress={handleOfflineDelete}
                      right="chevron-right"
                      theme={theme}
                    />
                  ) : (
                    <List.Item
                      title={
                        offlineProgress !== null
                          ? `Downloading… ${Math.round(offlineProgress * 100)}%`
                          : 'Download voice'
                      }
                      description={
                        offlineSizeMb
                          ? `One-time download of about ${offlineSizeMb} MB. After that it works without internet.`
                          : 'One-time download. After that it works without internet.'
                      }
                      onPress={
                        offlineProgress !== null
                          ? undefined
                          : handleOfflineDownload
                      }
                      right="chevron-right"
                      theme={theme}
                    />
                  )}
                </>
              ) : null}

              <List.SubHeader theme={theme}>Playback</List.SubHeader>
              <View style={styles.playbackRow}>
                <Pressable
                  style={[
                    styles.playbackButton,
                    { backgroundColor: theme.surfaceVariant },
                  ]}
                  onPress={handlePlayPause}
                  accessibilityLabel={
                    playbackStatus === 'Playing'
                      ? 'Pause text to speech'
                      : 'Play text to speech'
                  }
                >
                  <MaterialCommunityIcons
                    name={playbackStatus === 'Playing' ? 'pause' : 'play'}
                    size={22}
                    color={theme.onSurface}
                  />
                </Pressable>
                <Pressable
                  style={[
                    styles.playbackButton,
                    { backgroundColor: theme.surfaceVariant },
                  ]}
                  onPress={handleStopPlayback}
                  accessibilityLabel="Stop text to speech"
                >
                  <MaterialCommunityIcons
                    name="stop"
                    size={22}
                    color="#e5484d"
                  />
                </Pressable>
                <Text
                  style={[
                    styles.playbackStatus,
                    { color: theme.onSurfaceVariant },
                  ]}
                >
                  {playbackStatus}
                </Text>
              </View>

              <View style={styles.dropdownRow}>
                <View style={styles.dropdownColumn}>
                  <Text
                    style={[
                      styles.dropdownLabel,
                      { color: theme.onSurfaceVariant },
                    ]}
                  >
                    LANGUAGE
                  </Text>
                  <Pressable
                    style={[
                      styles.dropdownBox,
                      { backgroundColor: theme.surfaceVariant },
                    ]}
                    onPress={() => setLanguageModalVisible(true)}
                  >
                    <Text
                      numberOfLines={1}
                      style={[styles.dropdownValue, { color: theme.onSurface }]}
                    >
                      {selectedLanguage
                        ? languageDisplayName(selectedLanguage)
                        : 'All'}
                    </Text>
                    <MaterialCommunityIcons
                      name="chevron-down"
                      size={18}
                      color={theme.onSurfaceVariant}
                    />
                  </Pressable>
                </View>
                <View style={styles.dropdownColumn}>
                  <Text
                    style={[
                      styles.dropdownLabel,
                      { color: theme.onSurfaceVariant },
                    ]}
                  >
                    VOICE
                  </Text>
                  <Pressable
                    style={[
                      styles.dropdownBox,
                      { backgroundColor: theme.surfaceVariant },
                    ]}
                    onPress={() => setVoiceModalVisible(true)}
                  >
                    <Text
                      numberOfLines={1}
                      style={[styles.dropdownValue, { color: theme.onSurface }]}
                    >
                      {offlineSelected
                        ? offlineSpeakerAsTtsVoice(tts?.offlineSpeaker ?? 0)
                            .name
                        : onlineSelected
                          ? (tts?.onlineVoice?.name ??
                            DEFAULT_ONLINE_VOICE.name)
                          : tts?.voice?.name || 'System default'}
                    </Text>
                    <MaterialCommunityIcons
                      name="chevron-down"
                      size={18}
                      color={theme.onSurfaceVariant}
                    />
                  </Pressable>
                </View>
              </View>

              <List.SubHeader theme={theme}>Speed</List.SubHeader>
              <List.Item
                title="Speed"
                description={`${tts?.rate ?? 1}x`}
                onPress={() => setSpeedModalVisible(true)}
                right="chevron-right"
                theme={theme}
              />

              <View style={styles.sliderSection}>
                <Text style={[styles.sliderLabel, { color: theme.onSurface }]}>
                  Pitch: {(dragPitch ?? tts?.pitch ?? 1).toFixed(1)}
                </Text>
                <Slider
                  value={tts?.pitch || 1}
                  min={0.1}
                  max={5}
                  step={0.1}
                  accessibilityLabel="Text to speech pitch"
                  onValueChange={setDragPitch}
                  onSlidingComplete={value => {
                    setDragPitch(undefined);
                    setChapterReaderSettings({ tts: { ...tts, pitch: value } });
                  }}
                />
              </View>

              <SwitchItem
                description={getString(
                  'readerScreen.bottomSheet.ttsAutoPageAdvanceDescription',
                )}
                label="Auto Page Advance"
                value={tts?.autoPageAdvance === true}
                onPress={() =>
                  setChapterReaderSettings({
                    tts: {
                      ...tts,
                      autoPageAdvance: !(tts?.autoPageAdvance === true),
                    },
                  })
                }
                theme={theme}
              />

              <SwitchItem
                description={getString(
                  'readerScreen.bottomSheet.ttsScrollToTopDescription',
                )}
                label="Scroll to Top"
                value={tts?.scrollToTop !== false}
                onPress={() =>
                  setChapterReaderSettings({
                    tts: { ...tts, scrollToTop: !(tts?.scrollToTop !== false) },
                  })
                }
                theme={theme}
              />

              <SwitchItem
                description="Highlight each paragraph on the page while it is being read"
                label="Highlight Paragraphs While Reading"
                value={tts?.highlightParagraphs !== false}
                onPress={() =>
                  setChapterReaderSettings({
                    tts: {
                      ...tts,
                      highlightParagraphs: !(
                        tts?.highlightParagraphs !== false
                      ),
                    },
                  })
                }
                theme={theme}
              />

              <SwitchItem
                description="Don't read text inside brackets aloud — ( ), [ ], { }, 【 】, « », 《 》 and your custom pairs"
                label="Silence Bracketed Text"
                value={tts?.silenceBrackets === true}
                onPress={() =>
                  setChapterReaderSettings({
                    tts: {
                      ...tts,
                      silenceBrackets: !(tts?.silenceBrackets === true),
                    },
                  })
                }
                theme={theme}
              />

              <List.Item
                title="Pronunciations"
                description={
                  Object.keys(tts?.pronunciations ?? {}).length
                    ? `${
                        Object.keys(tts?.pronunciations ?? {}).length
                      } word(s) edited`
                    : 'No words edited'
                }
                onPress={() => setPronunciationsModalVisible(true)}
                right="chevron-right"
                theme={theme}
              />

              <List.Item
                title="Custom Silent Brackets"
                description={
                  Object.keys(parseCustomBracketPairs(tts?.silenceCustomPairs))
                    .length
                    ? `Pairs: ${tts?.silenceCustomPairs}`
                    : 'Add your own bracket pairs to silence'
                }
                onPress={() => setCustomBracketsModalVisible(true)}
                right="chevron-right"
                theme={theme}
              />
            </>
          ) : null}
        </View>

        <View style={styles.bottomSpacing} />
      </ScrollView>

      <EnginePickerModal
        visible={engineModalVisible}
        onDismiss={() => setEngineModalVisible(false)}
        engines={engines}
        onSelect={handleEngineSelect}
        currentEngine={tts?.engine}
      />
      <PronunciationsModal
        visible={pronunciationsModalVisible}
        onDismiss={() => setPronunciationsModalVisible(false)}
        pronunciations={tts?.pronunciations ?? {}}
        onChange={pronunciations =>
          setChapterReaderSettings({ tts: { ...tts, pronunciations } })
        }
      />
      <CustomBracketsModal
        visible={customBracketsModalVisible}
        onDismiss={() => setCustomBracketsModalVisible(false)}
        value={tts?.silenceCustomPairs ?? ''}
        onChange={silenceCustomPairs =>
          setChapterReaderSettings({ tts: { ...tts, silenceCustomPairs } })
        }
      />
      <VoicePickerModal
        visible={voiceModalVisible}
        onDismiss={() => setVoiceModalVisible(false)}
        voices={voices}
        onSelect={handleVoiceSelect}
        currentVoice={
          offlineSelected
            ? offlineSpeakerAsTtsVoice(tts?.offlineSpeaker ?? 0)
            : onlineSelected
              ? tts?.onlineVoice
                ? onlineSelectionAsTtsVoice(tts.onlineVoice)
                : undefined
              : tts?.voice
        }
        languageFilter={selectedLanguage}
      />
      <LanguagePickerModal
        visible={languageModalVisible}
        onDismiss={() => setLanguageModalVisible(false)}
        languages={voiceLanguages}
        onSelect={language => setVoiceLanguage(language ?? null)}
        currentLanguage={selectedLanguage}
      />
      <SpeedPickerModal
        visible={speedModalVisible}
        onDismiss={() => setSpeedModalVisible(false)}
        onSelect={rate => setChapterReaderSettings({ tts: { ...tts, rate } })}
        currentRate={tts?.rate ?? 1}
      />
    </>
  );
};

export default React.memo(TTSTab);

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  contentContainer: {
    paddingBottom: 24,
  },
  section: {
    marginVertical: 8,
  },
  sliderSection: {
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  segmentedContainer: {
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  playbackRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  playbackButton: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: 10,
    flex: 1,
    height: 44,
    justifyContent: 'center',
  },
  playbackStatus: {
    fontSize: 14,
    minWidth: 52,
    textAlign: 'right',
  },
  dropdownRow: {
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  dropdownColumn: {
    flex: 1,
  },
  dropdownLabel: {
    fontSize: 12,
    marginBottom: 6,
  },
  dropdownBox: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: 10,
    flexDirection: 'row',
    gap: 4,
    height: 44,
    paddingHorizontal: 12,
  },
  dropdownValue: {
    flex: 1,
    fontSize: 14,
  },
  sliderLabel: {
    fontSize: 16,
    marginBottom: 8,
  },
  bottomSpacing: {
    height: 24,
  },
  modalContent: {
    maxHeight: '80%',
  },
  pronunciationInput: {
    marginBottom: 8,
  },
  languageFilterContainer: {
    marginBottom: 16,
  },
  filterLabel: {
    fontSize: 12,
    marginBottom: 8,
  },
  languageChipsScroll: {
    flexGrow: 0,
  },
  languageChip: {
    marginEnd: 8,
    marginBottom: 8,
  },
  voiceList: {
    maxHeight: 350,
    marginTop: 8,
  },
  voiceItem: {
    borderCurve: 'continuous',
    borderRadius: 4,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 12,
    marginBottom: 4,
  },
  voiceItemContent: {
    flex: 1,
  },
  voiceItemText: {
    fontSize: 16,
    marginBottom: 4,
  },
  voiceItemLanguage: {
    fontSize: 12,
  },
  noVoicesText: {
    textAlign: 'center',
    padding: 20,
    fontSize: 14,
  },
  languageChipText: {
    fontSize: 12,
  },
  checkIcon: {
    fontSize: 16,
  },
});
