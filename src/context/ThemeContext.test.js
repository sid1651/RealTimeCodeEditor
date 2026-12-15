import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider, useTheme } from './ThemeContext';
import ThemeToggle from '../components/ThemeToggle';

const originalMatchMedia = window.matchMedia;

const installMatchMedia = (initialMatches) => {
  let matches = initialMatches;
  const listeners = new Set();
  const mediaQuery = {
    media: '(prefers-color-scheme: dark)',
    get matches() {
      return matches;
    },
    onchange: null,
    addEventListener: (type, listener) => {
      if (type === 'change') listeners.add(listener);
    },
    removeEventListener: (type, listener) => {
      if (type === 'change') listeners.delete(listener);
    },
    addListener: (listener) => listeners.add(listener),
    removeListener: (listener) => listeners.delete(listener),
    dispatchEvent: () => true,
  };

  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: jest.fn(() => mediaQuery),
  });

  return {
    setMatches(nextMatches) {
      matches = nextMatches;
      const event = { matches, media: mediaQuery.media };
      act(() => {
        listeners.forEach((listener) => listener(event));
      });
    },
  };
};

const ThemeReadout = () => {
  const { theme } = useTheme();
  return <output aria-label="Active theme">{theme}</output>;
};

afterEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.style.removeProperty('color-scheme');

  if (originalMatchMedia) {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
  } else {
    delete window.matchMedia;
  }
});

test('uses the system dark preference and synchronizes browser chrome', () => {
  installMatchMedia(true);

  render(
    <ThemeProvider>
      <ThemeReadout />
    </ThemeProvider>
  );

  expect(screen.getByLabelText('Active theme')).toHaveTextContent('dark');
  expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
  expect(document.documentElement.style.colorScheme).toBe('dark');
});

test('follows system preference changes until a manual theme is chosen', () => {
  const systemTheme = installMatchMedia(false);

  render(
    <ThemeProvider>
      <ThemeReadout />
    </ThemeProvider>
  );

  expect(screen.getByLabelText('Active theme')).toHaveTextContent('light');

  systemTheme.setMatches(true);

  expect(screen.getByLabelText('Active theme')).toHaveTextContent('dark');
  expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
});

test('persists a manual toggle across provider remounts', () => {
  installMatchMedia(false);

  const firstRender = render(
    <ThemeProvider>
      <ThemeToggle />
    </ThemeProvider>
  );

  fireEvent.click(screen.getByRole('button', { name: 'Switch to dark mode' }));

  expect(screen.getByRole('button', { name: 'Switch to light mode' })).toBeInTheDocument();
  expect(document.documentElement).toHaveAttribute('data-theme', 'dark');

  firstRender.unmount();

  render(
    <ThemeProvider>
      <ThemeReadout />
    </ThemeProvider>
  );

  expect(screen.getByLabelText('Active theme')).toHaveTextContent('dark');
});
