import React, { createContext, useContext, useState, useEffect } from 'react';
import { GeminiModelQuality } from '../types';

const GEMINI_STORAGE_KEY = 'byok_gemini_key';
const MODEL_QUALITY_STORAGE_KEY = 'storyframe_model_quality_tier';

interface ApiKeyContextType {
  apiKey: string;
  hasCustomKey: boolean;
  rememberInSession: boolean;
  modelQuality: GeminiModelQuality;
  setModelQuality: (quality: GeminiModelQuality) => void;
  setCustomApiKey: (key: string, remember: boolean) => void;
  clearCustomApiKey: () => void;
}

const ApiKeyContext = createContext<ApiKeyContextType>({
  apiKey: '',
  hasCustomKey: false,
  rememberInSession: false,
  modelQuality: 'standard',
  setModelQuality: () => {},
  setCustomApiKey: () => {},
  clearCustomApiKey: () => {},
});

const VALID_SINGLE_MODEL_TIERS: GeminiModelQuality[] = [
  'standard',
  'flash38',
  'flash36',
  'flash35lite',
  'lite',
  'high',
];

export const ApiKeyProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const envGeminiKey =
    typeof import.meta !== 'undefined' &&
    Boolean((import.meta as any).env?.DEV) &&
    (import.meta as any).env?.VITE_GEMINI_API_KEY
      ? String((import.meta as any).env.VITE_GEMINI_API_KEY).trim()
      : '';

  const [apiKey, setApiKey] = useState<string>(envGeminiKey);
  const [rememberInSession, setRememberInSession] = useState<boolean>(false);
  const [modelQuality, setModelQualityState] = useState<GeminiModelQuality>('standard');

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
      if (storedQuality && VALID_SINGLE_MODEL_TIERS.includes(storedQuality as GeminiModelQuality)) {
        setModelQualityState(storedQuality as GeminiModelQuality);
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
