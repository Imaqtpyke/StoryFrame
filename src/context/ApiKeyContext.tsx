import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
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
  'flash35lite',
  'flash31lite',
  'lite',
  'high',
];

function normalizeStoredModelTier(raw: string | null): GeminiModelQuality | null {
  if (!raw) return null;
  if (raw === 'lite') return 'flash35lite';
  if (raw === 'flash38' || raw === 'flash36' || raw === 'neon' || raw === 'carbon' || raw === 'auto') {
    return 'standard';
  }
  return VALID_SINGLE_MODEL_TIERS.includes(raw as GeminiModelQuality)
    ? (raw as GeminiModelQuality)
    : null;
}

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

      const normalized = normalizeStoredModelTier(sessionStorage.getItem(MODEL_QUALITY_STORAGE_KEY));
      if (normalized) {
        setModelQualityState(normalized);
        sessionStorage.setItem(MODEL_QUALITY_STORAGE_KEY, normalized);
      }

      const storedQuotaSaver = sessionStorage.getItem(QUOTA_SAVER_STORAGE_KEY);
      if (storedQuotaSaver === '1') {
        setQuotaSaverModeState(true);
      }
    } catch {
      // Ignore sessionStorage access errors
    }
  }, [envGeminiKey]);

  const setModelQuality = useCallback((quality: GeminiModelQuality) => {
    const nextQuality = normalizeStoredModelTier(quality) || 'standard';
    setModelQualityState(nextQuality);
    try {
      sessionStorage.setItem(MODEL_QUALITY_STORAGE_KEY, nextQuality);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const setQuotaSaverMode = useCallback((enabled: boolean) => {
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
  }, []);

  const setCustomApiKey = useCallback((newKey: string, remember: boolean) => {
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
  }, []);

  const clearCustomApiKey = useCallback(() => {
    setApiKey('');
    setRememberInSession(false);
    try {
      sessionStorage.removeItem(GEMINI_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const value = useMemo<ApiKeyContextType>(
    () => ({
      apiKey,
      hasCustomKey: Boolean(apiKey && apiKey.trim().length > 0),
      rememberInSession,
      modelQuality,
      setModelQuality,
      quotaSaverMode,
      setQuotaSaverMode,
      setCustomApiKey,
      clearCustomApiKey,
    }),
    [
      apiKey,
      rememberInSession,
      modelQuality,
      setModelQuality,
      quotaSaverMode,
      setQuotaSaverMode,
      setCustomApiKey,
      clearCustomApiKey,
    ]
  );

  return <ApiKeyContext.Provider value={value}>{children}</ApiKeyContext.Provider>;
};

export function useApiKey(): ApiKeyContextType {
  return useContext(ApiKeyContext);
}
