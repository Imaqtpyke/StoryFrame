import React, { createContext, useContext, useState, useEffect } from 'react';
import { GeminiModelQuality } from '../types';

const GEMINI_STORAGE_KEY = 'byok_gemini_key';
const MODEL_QUALITY_STORAGE_KEY = 'storyframe_model_quality_tier';
const QUOTA_SAVER_STORAGE_KEY = 'storyframe_quota_saver_mode';

interface ApiKeyContextType {
  apiKey: string;
  hasCustomKey: boolean;
  rememberInSession: boolean;
  modelQuality: GeminiModelQuality;
  setModelQuality: (quality: GeminiModelQuality) => void;
  quotaSaverMode: boolean;
  setQuotaSaverMode: (enabled: boolean) => void;
  setCustomApiKey: (key: string, remember: boolean) => void;
  clearCustomApiKey: () => void;
}

const ApiKeyContext = createContext<ApiKeyContextType>({
  apiKey: '',
  hasCustomKey: false,
  rememberInSession: false,
  modelQuality: 'standard',
  setModelQuality: () => {},
  quotaSaverMode: false,
  setQuotaSaverMode: () => {},
  setCustomApiKey: () => {},
  clearCustomApiKey: () => {},
});

const VALID_SINGLE_MODEL_TIERS: GeminiModelQuality[] = [
  'standard',
  'hydrogen',
  'flash38',
  'flash35lite',
  'lite',
  'high',
];

export const ApiKeyProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const viteEnv =
    typeof import.meta !== 'undefined'
      ? (import.meta as unknown as { env?: Record<string, unknown> }).env
      : undefined;
  const envGeminiKey =
    Boolean(viteEnv?.DEV) && typeof viteEnv?.VITE_GEMINI_API_KEY === 'string'
      ? viteEnv.VITE_GEMINI_API_KEY.trim()
      : '';

  const [apiKey, setApiKey] = useState<string>(envGeminiKey);
  const [rememberInSession, setRememberInSession] = useState<boolean>(false);
  const [modelQuality, setModelQualityState] = useState<GeminiModelQuality>('standard');
  const [quotaSaverMode, setQuotaSaverModeState] = useState<boolean>(false);

  useEffect(() => {
    try {
      const storedGemini = sessionStorage.getItem(GEMINI_STORAGE_KEY);
      if (storedGemini && storedGemini.trim()) {
        setApiKey(storedGemini.trim());
        setRememberInSession(true);
      } else if (envGeminiKey) {
        setApiKey(envGeminiKey);
      }

      const storedQuality = sessionStorage.getItem(MODEL_QUALITY_STORAGE_KEY);
      if (storedQuality === 'flash36') {
        setModelQualityState('flash38');
        sessionStorage.setItem(MODEL_QUALITY_STORAGE_KEY, 'flash38');
      } else if (storedQuality === 'neon' || storedQuality === 'carbon') {
        setModelQualityState('standard');
        sessionStorage.setItem(MODEL_QUALITY_STORAGE_KEY, 'standard');
      } else if (storedQuality && VALID_SINGLE_MODEL_TIERS.includes(storedQuality as GeminiModelQuality)) {
        setModelQualityState(storedQuality as GeminiModelQuality);
      }

      const storedQuotaSaver = sessionStorage.getItem(QUOTA_SAVER_STORAGE_KEY);
      if (storedQuotaSaver === '1') {
        setQuotaSaverModeState(true);
      }
    } catch {
      // Ignore sessionStorage access errors
    }
  }, [envGeminiKey]);

  const setModelQuality = (quality: GeminiModelQuality) => {
    const nextQuality = VALID_SINGLE_MODEL_TIERS.includes(quality) ? quality : 'standard';
    setModelQualityState(nextQuality);
    try {
      sessionStorage.setItem(MODEL_QUALITY_STORAGE_KEY, nextQuality);
    } catch {
      // Ignore storage errors
    }
  };

  const setQuotaSaverMode = (enabled: boolean) => {
    setQuotaSaverModeState(enabled);
    try {
      if (enabled) {
        sessionStorage.setItem(QUOTA_SAVER_STORAGE_KEY, '1');
      } else {
        sessionStorage.removeItem(QUOTA_SAVER_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  };

  const setCustomApiKey = (newKey: string, remember: boolean) => {
    const trimmed = newKey.trim();
    setRememberInSession(remember);
    setApiKey(trimmed);
    try {
      if (remember && trimmed) {
        sessionStorage.setItem(GEMINI_STORAGE_KEY, trimmed);
      } else {
        sessionStorage.removeItem(GEMINI_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  };

  const clearCustomApiKey = () => {
    setApiKey('');
    setRememberInSession(false);
    try {
      sessionStorage.removeItem(GEMINI_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  };

  return (
    <ApiKeyContext.Provider
      value={{
        apiKey,
        hasCustomKey: Boolean(apiKey && apiKey.trim().length > 0),
        rememberInSession,
        modelQuality,
        setModelQuality,
        quotaSaverMode,
        setQuotaSaverMode,
        setCustomApiKey,
        clearCustomApiKey,
      }}
    >
      {children}
    </ApiKeyContext.Provider>
  );
};

export function useApiKey(): ApiKeyContextType {
  return useContext(ApiKeyContext);
}
