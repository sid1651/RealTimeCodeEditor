import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { toast } from 'react-hot-toast';
import { clearAuthSession, getStoredToken, getStoredUser, saveAuthSession } from '../utils/auth';
import { api, SESSION_EXPIRED_EVENT } from '../utils/api';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(() => getStoredUser());
  const [token, setToken] = useState(() => getStoredToken());
  const [isAuthLoading, setIsAuthLoading] = useState(true);

  useEffect(() => {
    const bootstrap = async () => {
      if (!token) {
        setIsAuthLoading(false);
        return;
      }

      const storedUser = getStoredUser();

      // If we already have a persisted session, let the app render immediately
      // and refresh the canonical user record in the background.
      if (storedUser) {
        setIsAuthLoading(false);
      }

      try {
        const { data } = await api.get('/api/auth/me');
        setUser(data.user);
      } catch (error) {
        const status = error.response?.status;

        if (status === 401 || status === 403) {
          // The token is expired or revoked — a stored user cannot save it.
          clearAuthSession();
          setUser(null);
          setToken(null);
        } else if (storedUser) {
          // Network hiccup / server down: keep the persisted session for now.
          console.error('Auth bootstrap failed, keeping stored session for now.', error);
          setUser(storedUser);
        } else {
          clearAuthSession();
          setUser(null);
          setToken(null);
        }
      } finally {
        setIsAuthLoading(false);
      }
    };

    bootstrap();
  }, [token]);

  // Any authenticated API call that comes back 401 (expired/revoked token)
  // dispatches this event from the axios interceptor.
  useEffect(() => {
    const handleSessionExpired = () => {
      setToken(null);
      setUser(null);
      setIsAuthLoading(false);
      toast.error('Your session has expired. Please sign in again.');
    };

    window.addEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
  }, []);

  const login = useCallback(({ token: nextToken, user: nextUser }) => {
    saveAuthSession({ token: nextToken, user: nextUser });
    setToken(nextToken);
    setUser(nextUser);
    setIsAuthLoading(false);
  }, []);

  const updateUser = useCallback((nextUser) => {
    saveAuthSession({ token, user: nextUser });
    setUser(nextUser);
  }, [token]);

  const logout = () => {
    clearAuthSession();
    setToken(null);
    setUser(null);
  };

  const value = useMemo(() => ({
    user,
    token,
    isAuthenticated: Boolean(token && user),
    isAuthLoading,
    login,
    updateUser,
    logout,
  }), [user, token, isAuthLoading, login, updateUser]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider.');
  }

  return context;
};
