import Editor from '@monaco-editor/react';
import { MONACO_THEME_DARK, MONACO_THEME_LIGHT, mapLanguageToMonaco, setupMonaco } from '../editor/monacoSetup';
import { useTheme } from '../context/ThemeContext';

export default function CodeEditor({
  code,
  setCode,
  language,
  theme: themeOverride,
  onMount,
  onBeforeMount,
  readOnly = false,
  options = {},
}) {
  const { theme: activeTheme } = useTheme();
  const monacoLanguage = mapLanguageToMonaco(language);
  const editorTheme = themeOverride ?? (activeTheme === 'dark' ? MONACO_THEME_DARK : MONACO_THEME_LIGHT);

  return (
    <Editor
      height="100%"
      language={monacoLanguage}
      value={code}
      theme={editorTheme}
      beforeMount={(monaco) => {
        setupMonaco(monaco);
        onBeforeMount?.(monaco);
      }}
      onMount={onMount}
      onChange={(value) => setCode(value || '')}
      options={{
        automaticLayout: true,
        minimap: { enabled: false },
        fontSize: 13,
        fontFamily: "'JetBrains Mono', ui-monospace, Menlo, monospace",
        lineHeight: 20,
        tabSize: 2,
        wordWrap: 'on',
        quickSuggestions: true,
        suggestOnTriggerCharacters: true,
        wordBasedSuggestions: 'allDocuments',
        acceptSuggestionOnEnter: 'on',
        bracketPairColorization: { enabled: true },
        formatOnPaste: true,
        formatOnType: true,
        scrollBeyondLastLine: false,
        readOnly,
        renderLineHighlight: 'line',
        padding: { top: 12, bottom: 12 },
        ...options,
      }}
    />
  );
}
