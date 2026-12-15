import React from 'react';
import { render, screen } from '@testing-library/react';
import CodeEditor from './CodeEditor';
import { ThemeProvider } from '../context/ThemeContext';

jest.mock('@monaco-editor/react', () => {
  const ReactRuntime = require('react');

  return function MockMonacoEditor({ theme }) {
    return ReactRuntime.createElement('div', {
      'data-testid': 'monaco-editor',
      'data-theme': theme,
    });
  };
});

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: jest.fn(() => ({
      matches: false,
      media: '(prefers-color-scheme: dark)',
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    })),
  });
});

afterEach(() => {
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
  document.documentElement.style.removeProperty('color-scheme');
});

test('uses the light Monaco theme when the active application theme is light', () => {
  render(
    <ThemeProvider>
      <CodeEditor code="" setCode={() => {}} language="javascript" />
    </ThemeProvider>
  );

  expect(screen.getByTestId('monaco-editor')).toHaveAttribute('data-theme', 'kodikos-light');
});

test('preserves an explicit Monaco theme override', () => {
  render(
    <ThemeProvider>
      <CodeEditor
        code=""
        setCode={() => {}}
        language="javascript"
        theme="hc-black"
      />
    </ThemeProvider>
  );

  expect(screen.getByTestId('monaco-editor')).toHaveAttribute('data-theme', 'hc-black');
});
