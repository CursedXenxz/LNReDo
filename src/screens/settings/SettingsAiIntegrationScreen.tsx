import { useState } from 'react';
import { FlatList, ScrollView, StyleSheet } from 'react-native';
import { TextInput } from 'react-native-paper';

import { Appbar, Dialog, List, RadioButton, SafeAreaView } from '@components';
import { useBoolean } from '@hooks';
import { useTheme } from '@hooks/persisted';
import { useAiTranslation } from '@hooks/persisted/useAiTranslation';
import { getString } from '@i18n/translations';
import { AiIntegrationSettingsScreenProps } from '@navigators/types';
import {
  AI_PROVIDERS,
  fetchAvailableModels,
  getProviderPreset,
  testAiApi,
} from '@services/translation/aiTranslation';
import { showToast } from '@utils/showToast';
import SettingSwitch from './components/SettingSwitch';

type TestState =
  | { status: 'idle' }
  | { status: 'testing' }
  | { status: 'ready' }
  | { status: 'error'; message: string };

const SettingsAiIntegrationScreen = ({
  navigation,
}: AiIntegrationSettingsScreenProps) => {
  const theme = useTheme();
  const { settings, setSettings, setProvider } = useAiTranslation();

  const [testState, setTestState] = useState<TestState>({ status: 'idle' });
  const [models, setModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);

  const {
    value: providerDialogVisible,
    setTrue: showProviderDialog,
    setFalse: hideProviderDialog,
  } = useBoolean();
  const {
    value: apiKeyDialogVisible,
    setTrue: showApiKeyDialog,
    setFalse: hideApiKeyDialog,
  } = useBoolean();
  const {
    value: baseUrlDialogVisible,
    setTrue: showBaseUrlDialog,
    setFalse: hideBaseUrlDialog,
  } = useBoolean();
  const {
    value: modelDialogVisible,
    setTrue: showModelDialog,
    setFalse: hideModelDialog,
  } = useBoolean();
  const {
    value: languageDialogVisible,
    setTrue: showLanguageDialog,
    setFalse: hideLanguageDialog,
  } = useBoolean();
  const {
    value: promptDialogVisible,
    setTrue: showPromptDialog,
    setFalse: hidePromptDialog,
  } = useBoolean();

  const [apiKeyInput, setApiKeyInput] = useState('');
  const [baseUrlInput, setBaseUrlInput] = useState('');
  const [modelInput, setModelInput] = useState('');
  const [languageInput, setLanguageInput] = useState('');
  const [promptInput, setPromptInput] = useState('');

  const providerPreset = getProviderPreset(settings.provider);
  const isCustom = settings.provider === 'custom';
  const isDisabled = settings.provider === 'none';

  const openApiKeyDialog = () => {
    setApiKeyInput(settings.apiKey);
    showApiKeyDialog();
  };

  const openBaseUrlDialog = () => {
    setBaseUrlInput(settings.baseUrl);
    showBaseUrlDialog();
  };

  const openModelDialog = () => {
    setModelInput(settings.model);
    showModelDialog();
  };

  const openLanguageDialog = () => {
    setLanguageInput(settings.targetLanguage);
    showLanguageDialog();
  };

  const openPromptDialog = () => {
    setPromptInput(settings.customPrompt);
    showPromptDialog();
  };

  const handleRefreshModels = async () => {
    setLoadingModels(true);
    try {
      const available = await fetchAvailableModels(settings);
      setModels(available);
      if (!available.length) {
        showToast(getString('aiIntegrationScreen.modelsLoadFailed'));
      }
      openModelDialog();
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error));
      // Fall back to typing the model name by hand.
      openModelDialog();
    } finally {
      setLoadingModels(false);
    }
  };

  const handleTestApi = async () => {
    setTestState({ status: 'testing' });
    try {
      await testAiApi(settings);
      setTestState({ status: 'ready' });
    } catch (error) {
      setTestState({
        status: 'error',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const testDescription =
    testState.status === 'ready'
      ? getString('aiIntegrationScreen.apiReady')
      : testState.status === 'testing'
        ? getString('aiIntegrationScreen.testing')
        : testState.status === 'error'
          ? testState.message
          : getString('aiIntegrationScreen.testApiIdle');

  const textInputProps = {
    mode: 'outlined' as const,
    placeholderTextColor: theme.onSurfaceDisabled,
    underlineColor: theme.outline,
    style: [{ color: theme.onSurface }, styles.textInput],
    theme: { colors: { ...theme } },
  };

  return (
    <SafeAreaView excludeTop>
      <Appbar
        mode="small"
        title={getString('aiIntegration')}
        handleGoBack={() => navigation.goBack()}
        theme={theme}
      />
      <ScrollView>
        <List.Section>
          <List.SubHeader theme={theme}>
            {getString('aiIntegrationScreen.provider')}
          </List.SubHeader>
          <List.Item
            title={getString('aiIntegrationScreen.aiProvider')}
            description={
              isDisabled
                ? providerPreset.name
                : `${getString('aiIntegrationScreen.aiProviderDescription')}\n${
                    providerPreset.name
                  }`
            }
            icon="creation"
            right="chevron-right"
            onPress={showProviderDialog}
            theme={theme}
          />
          <List.Item
            title={getString('aiIntegrationScreen.apiKey')}
            description={
              settings.apiKey.trim()
                ? getString('aiIntegrationScreen.configured')
                : getString('aiIntegrationScreen.notConfigured')
            }
            icon="key-variant"
            disabled={isDisabled}
            onPress={openApiKeyDialog}
            theme={theme}
          />
          {isCustom ? (
            <List.Item
              title={getString('aiIntegrationScreen.baseUrl')}
              description={settings.baseUrl || undefined}
              icon="link-variant"
              onPress={openBaseUrlDialog}
              theme={theme}
            />
          ) : null}
          <List.Item
            title={getString('aiIntegrationScreen.model')}
            description={
              settings.model.trim()
                ? settings.model
                : getString('aiIntegrationScreen.modelLoadHint')
            }
            icon="creation-outline"
            right={loadingModels ? undefined : 'refresh'}
            disabled={isDisabled || loadingModels}
            onPress={handleRefreshModels}
            theme={theme}
          />
          <List.Item
            title={getString('aiIntegrationScreen.testApi')}
            description={testDescription}
            icon={
              testState.status === 'ready'
                ? 'check-circle'
                : 'check-circle-outline'
            }
            disabled={isDisabled || testState.status === 'testing'}
            onPress={handleTestApi}
            theme={theme}
          />
        </List.Section>
        <List.Section>
          <List.SubHeader theme={theme}>
            {getString('aiIntegrationScreen.translation')}
          </List.SubHeader>
          <List.Item
            title={getString('aiIntegrationScreen.translateTo')}
            description={settings.targetLanguage}
            icon="translate"
            onPress={openLanguageDialog}
            theme={theme}
          />
          <List.Item
            title={getString('aiIntegrationScreen.customPrompt')}
            description={
              settings.customPrompt.trim()
                ? settings.customPrompt.trim()
                : getString('aiIntegrationScreen.customPromptEmpty')
            }
            icon="pencil-outline"
            onPress={openPromptDialog}
            theme={theme}
          />
          <SettingSwitch
            label={getString('aiIntegrationScreen.autoTranslate')}
            description={getString(
              'aiIntegrationScreen.autoTranslateDescription',
            )}
            value={settings.autoTranslate}
            onPress={() =>
              setSettings({ autoTranslate: !settings.autoTranslate })
            }
            theme={theme}
          />
        </List.Section>
      </ScrollView>

      <Dialog.Root
        visible={providerDialogVisible}
        onDismiss={hideProviderDialog}
      >
        <Dialog.Title>
          {getString('aiIntegrationScreen.aiProvider')}
        </Dialog.Title>
        <Dialog.ScrollArea>
          <FlatList
            data={AI_PROVIDERS}
            keyExtractor={item => item.id}
            renderItem={({ item }) => (
              <RadioButton
                label={item.name}
                status={settings.provider === item.id}
                onPress={() => {
                  setProvider(item.id);
                  setTestState({ status: 'idle' });
                  hideProviderDialog();
                }}
                theme={theme}
              />
            )}
            style={styles.list}
          />
        </Dialog.ScrollArea>
        <Dialog.Actions>
          <Dialog.Action onPress={hideProviderDialog}>
            {getString('common.cancel')}
          </Dialog.Action>
        </Dialog.Actions>
      </Dialog.Root>

      <Dialog.Root visible={apiKeyDialogVisible} onDismiss={hideApiKeyDialog}>
        <Dialog.Title>{getString('aiIntegrationScreen.apiKey')}</Dialog.Title>
        <Dialog.Content>
          <TextInput
            {...textInputProps}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            value={apiKeyInput}
            onChangeText={setApiKeyInput}
            placeholder={getString('aiIntegrationScreen.enterApiKey')}
          />
        </Dialog.Content>
        <Dialog.Actions>
          <Dialog.Action onPress={hideApiKeyDialog}>
            {getString('common.cancel')}
          </Dialog.Action>
          <Dialog.Action
            onPress={() => {
              setSettings({ apiKey: apiKeyInput.trim() });
              setTestState({ status: 'idle' });
              hideApiKeyDialog();
            }}
            title={getString('common.save')}
          />
        </Dialog.Actions>
      </Dialog.Root>

      <Dialog.Root visible={baseUrlDialogVisible} onDismiss={hideBaseUrlDialog}>
        <Dialog.Title>{getString('aiIntegrationScreen.baseUrl')}</Dialog.Title>
        <Dialog.Content>
          <TextInput
            {...textInputProps}
            autoCapitalize="none"
            autoCorrect={false}
            value={baseUrlInput}
            onChangeText={setBaseUrlInput}
            placeholder={getString('aiIntegrationScreen.enterBaseUrl')}
          />
        </Dialog.Content>
        <Dialog.Actions>
          <Dialog.Action onPress={hideBaseUrlDialog}>
            {getString('common.cancel')}
          </Dialog.Action>
          <Dialog.Action
            onPress={() => {
              setSettings({ baseUrl: baseUrlInput.trim() });
              setTestState({ status: 'idle' });
              hideBaseUrlDialog();
            }}
            title={getString('common.save')}
          />
        </Dialog.Actions>
      </Dialog.Root>

      <Dialog.Root visible={modelDialogVisible} onDismiss={hideModelDialog}>
        <Dialog.Title>{getString('aiIntegrationScreen.model')}</Dialog.Title>
        <Dialog.Content>
          <TextInput
            {...textInputProps}
            autoCapitalize="none"
            autoCorrect={false}
            value={modelInput}
            onChangeText={setModelInput}
            placeholder={getString('aiIntegrationScreen.enterModel')}
          />
        </Dialog.Content>
        <Dialog.ScrollArea>
          <FlatList
            data={models}
            keyExtractor={item => item}
            renderItem={({ item }) => (
              <RadioButton
                label={item}
                status={settings.model === item}
                onPress={() => {
                  setSettings({ model: item });
                  setTestState({ status: 'idle' });
                  hideModelDialog();
                }}
                theme={theme}
              />
            )}
            style={styles.list}
          />
        </Dialog.ScrollArea>
        <Dialog.Actions>
          <Dialog.Action onPress={hideModelDialog}>
            {getString('common.cancel')}
          </Dialog.Action>
          <Dialog.Action
            onPress={() => {
              if (modelInput.trim()) {
                setSettings({ model: modelInput.trim() });
                setTestState({ status: 'idle' });
              }
              hideModelDialog();
            }}
            title={getString('common.save')}
          />
        </Dialog.Actions>
      </Dialog.Root>

      <Dialog.Root
        visible={languageDialogVisible}
        onDismiss={hideLanguageDialog}
      >
        <Dialog.Title>
          {getString('aiIntegrationScreen.translateTo')}
        </Dialog.Title>
        <Dialog.Content>
          <TextInput
            {...textInputProps}
            autoCapitalize="words"
            value={languageInput}
            onChangeText={setLanguageInput}
          />
        </Dialog.Content>
        <Dialog.Actions>
          <Dialog.Action onPress={hideLanguageDialog}>
            {getString('common.cancel')}
          </Dialog.Action>
          <Dialog.Action
            onPress={() => {
              if (languageInput.trim()) {
                setSettings({ targetLanguage: languageInput.trim() });
              }
              hideLanguageDialog();
            }}
            title={getString('common.save')}
          />
        </Dialog.Actions>
      </Dialog.Root>

      <Dialog.Root visible={promptDialogVisible} onDismiss={hidePromptDialog}>
        <Dialog.Title>
          {getString('aiIntegrationScreen.customPrompt')}
        </Dialog.Title>
        <Dialog.Description>
          {getString('aiIntegrationScreen.customPromptDescription')}
        </Dialog.Description>
        <Dialog.Content>
          <TextInput
            {...textInputProps}
            multiline
            value={promptInput}
            onChangeText={setPromptInput}
          />
        </Dialog.Content>
        <Dialog.Actions>
          <Dialog.Action onPress={hidePromptDialog}>
            {getString('common.cancel')}
          </Dialog.Action>
          <Dialog.Action
            onPress={() => {
              setSettings({ customPrompt: promptInput.trim() });
              hidePromptDialog();
            }}
            title={getString('common.save')}
          />
        </Dialog.Actions>
      </Dialog.Root>
    </SafeAreaView>
  );
};

export default SettingsAiIntegrationScreen;

const styles = StyleSheet.create({
  list: {
    maxHeight: 480,
  },
  textInput: {
    fontSize: 16,
  },
});
