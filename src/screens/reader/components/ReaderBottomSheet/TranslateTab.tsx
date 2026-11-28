import React, { useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { TextInput } from 'react-native-paper';

import { List } from '@components';
import { useTheme } from '@hooks/persisted';
import { useAiTranslation } from '@hooks/persisted/useAiTranslation';
import { translateChapterHtml } from '@services/translation/aiTranslation';
import { showToast } from '@utils/showToast';
import { useChapterContext } from '../../ChapterContext';
import ReaderSheetPreferenceItem from './ReaderSheetPreferenceItem';

interface TranslateTabProps {
  scrollRef?: React.Ref<ScrollViewInstance>;
}

const TranslateTab = ({ scrollRef }: TranslateTabProps) => {
  const theme = useTheme();
  const { chapter, chapterText } = useChapterContext();
  const {
    settings,
    setSettings,
    activeChapterId,
    setActiveChapterId,
    getCachedTranslation,
    saveTranslation,
    removeTranslation,
  } = useAiTranslation();

  const [isTranslating, setIsTranslating] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [errorText, setErrorText] = useState('');

  const cached = getCachedTranslation(chapter.id);
  const showingTranslation = !!cached && activeChapterId === chapter.id;

  const handleTranslate = async () => {
    if (isTranslating) return;
    setErrorText('');
    setProgressText('Starting…');
    setIsTranslating(true);
    try {
      const translatedHtml = await translateChapterHtml(
        chapterText,
        settings,
        ({ doneBatches, totalBatches }) =>
          setProgressText(
            `Translating part ${doneBatches} of ${totalBatches}…`,
          ),
      );
      saveTranslation(chapter.id, {
        html: translatedHtml,
        targetLanguage: settings.targetLanguage,
        model: settings.model,
      });
      setActiveChapterId(chapter.id);
      showToast(`Chapter translated to ${settings.targetLanguage}`);
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : String(error));
    } finally {
      setIsTranslating(false);
      setProgressText('');
    }
  };

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.container}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.contentContainer}
    >
      <View style={styles.section}>
        <List.SubHeader theme={theme}>AI Translation</List.SubHeader>
        <Text style={[styles.note, { color: theme.onSurfaceVariant }]}>
          Translate this chapter with your own AI API key. Works with any
          OpenAI-compatible API (OpenAI, OpenRouter, DeepSeek, Groq, Gemini, a
          local server…). The key is stored only on this device.
        </Text>

        <List.Item
          title={
            isTranslating
              ? 'Translating…'
              : cached
              ? 'Re-translate this chapter'
              : 'Translate this chapter'
          }
          description={
            progressText ||
            (cached
              ? `Translated to ${cached.targetLanguage} · ${cached.model}`
              : `Target language: ${settings.targetLanguage}`)
          }
          onPress={handleTranslate}
          right="chevron-right"
          theme={theme}
        />

        {cached ? (
          <>
            <ReaderSheetPreferenceItem
              label="Show translation"
              value={showingTranslation}
              onPress={() =>
                setActiveChapterId(showingTranslation ? undefined : chapter.id)
              }
              theme={theme}
            />
            <List.Item
              title="Remove translation"
              onPress={() => {
                removeTranslation(chapter.id);
                if (showingTranslation) setActiveChapterId(undefined);
              }}
              right="chevron-right"
              theme={theme}
            />
          </>
        ) : null}

        {errorText ? (
          <Text style={[styles.error, { color: theme.error }]}>
            {errorText}
          </Text>
        ) : null}
      </View>

      <View style={styles.section}>
        <List.SubHeader theme={theme}>Your API</List.SubHeader>
        <View style={styles.inputs}>
          <TextInput
            label="API key"
            value={settings.apiKey}
            onChangeText={apiKey => setSettings({ apiKey })}
            mode="outlined"
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
          />
          <TextInput
            label="Base URL"
            value={settings.baseUrl}
            onChangeText={baseUrl => setSettings({ baseUrl })}
            mode="outlined"
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
          />
          <TextInput
            label="Model"
            value={settings.model}
            onChangeText={model => setSettings({ model })}
            mode="outlined"
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
          />
          <TextInput
            label="Translate to (language)"
            value={settings.targetLanguage}
            onChangeText={targetLanguage => setSettings({ targetLanguage })}
            mode="outlined"
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
          />
        </View>
      </View>

      <View style={styles.bottomSpacing} />
    </ScrollView>
  );
};

export default React.memo(TranslateTab);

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
  note: {
    fontSize: 13,
    lineHeight: 18,
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  error: {
    fontSize: 13,
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  inputs: {
    paddingHorizontal: 16,
  },
  input: {
    marginBottom: 8,
  },
  bottomSpacing: {
    height: 24,
  },
});
