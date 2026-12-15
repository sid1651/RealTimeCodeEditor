import React from 'react';
import { Moon, Sun } from '../icons';
import { useTheme } from '../context/ThemeContext';
import './ThemeToggle.css';

const ThemeToggle = () => {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === 'dark';
  const nextTheme = isDark ? 'light' : 'dark';
  const Icon = isDark ? Moon : Sun;

  return (
    <button
      type="button"
      className="themeToggle"
      onClick={toggleTheme}
      aria-label={`Switch to ${nextTheme} mode`}
      aria-pressed={isDark}
      title={`Switch to ${nextTheme} mode`}
    >
      <span className="themeToggleIcon" aria-hidden="true">
        <Icon size={15} strokeWidth={2} />
      </span>
      <span className="themeToggleLabel">{isDark ? 'Dark mode' : 'Light mode'}</span>
      <span className="themeToggleHint" aria-hidden="true">Switch</span>
    </button>
  );
};

export default ThemeToggle;
