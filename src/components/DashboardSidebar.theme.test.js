import React from 'react';
import { render, screen } from '@testing-library/react';
import DashboardSidebar from './DashboardSidebar';
import { ThemeProvider } from '../context/ThemeContext';

jest.mock('react-router-dom', () => ({
  useNavigate: () => jest.fn(),
}), { virtual: true });

jest.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: { name: 'Ada', email: 'ada@example.com' },
    logout: jest.fn(),
  }),
}));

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
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.style.removeProperty('color-scheme');
});

test('renders the theme control in the existing sidebar footer', () => {
  render(
    <ThemeProvider>
      <DashboardSidebar active="settings" />
    </ThemeProvider>
  );

  const toggle = screen.getByRole('button', { name: 'Switch to dark mode' });
  expect(toggle).toBeInTheDocument();
  expect(toggle).toHaveTextContent('Light mode');
  expect(screen.getByRole('button', { name: 'Sign Out' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Settings' })).toBeInTheDocument();
});
