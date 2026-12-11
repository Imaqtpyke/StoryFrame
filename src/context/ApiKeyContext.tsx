import React, { createContext, useContext, useState, useEffect } from 'react';
import { AiProvider, GeminiModelQuality } from '../types';

const GEMINI_STORAGE_KEY = 'byok_gemini_key';
const GROQ_STORAGE_KEY = 'byok_groq_key';
const PROVIDER_STORAGE_KEY = 'storyframe_ai_provider';
const MODEL_QUALITY_STORAGE_KEY = 'storyframe_model_quality_tier';
const GROQ_MODEL_STORAGE_KEY = 'storyframe_groq_model_tier';

interface ApiKeyContextType {
  // Provider
  aiProvider: AiProvider;
  setAiProvider: (provider: AiProvider) => void;

  // Active Key (reflects current active provider)
  apiKey: string;
  hasCustomKey: boolean;
  rememberInSession: boolean;
  rememberGeminiInSession: boolean;
  rememberGroqInSession: boolean;

  // Provider-specific keys
  geminiApiKey: string;
  groqApiKey: string;

  // Model selection
  modelQuality: GeminiModelQuality; // Gemini: lite (3.1 Flash Lite), standard (4 Hydrogen), high (3.1 Pro Preview)
  groqModel: string; // Groq: openai/gpt-oss-120b (Recommended), qwen/qwen3.8-27b, openai/gpt-oss-20b
  setModelQuality: (quality: GeminiModelQuality) => void;
  setGroqModel: (model: string) => void;

  // Key operations
  setCustomApiKey: (key: string, remember: boolean, targetProvider?: AiProvider) => void;
  clearCustomApiKey: (targetProvider?: AiProvider) => void;
}

const ApiKeyContext = createContext<ApiKeyContextType>({
  aiProvider: 'gemini',
  setAiProvider: () => {},
  apiKey: '',
  hasCustomKey: false,
  rememberInSession: false,
  rememberGeminiInSession: false,
  rememberGroqInSession: false,
  geminiApiKey: '',
  groqApiKey: '',
  modelQuality: 'standard',
  groqModel: 'openai/gpt-oss-120b',
  setCustomApiKey: () => {},
  clearCustomApiKey: () => {},
  setModelQuality: () => {},
  setGroqModel: () => {},
});

export const ApiKeyProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const envGeminiKey =
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_GEMINI_API_KEY
      ? String((import.meta as any).env.VITE_GEMINI_API_KEY).trim()
      : '';

  const envGroqKey =
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_GROQ_API_KEY
      ? String((import.meta as any).env.VITE_GROQ_API_KEY).trim()
      : '';

  const [aiProvider, setAiProviderState] = useState<AiProvider>('gemini');
  const [geminiApiKey, setGeminiApiKey] = useState<string>(envGeminiKey);
  const [groqApiKey, setGroqApiKey] = useState<string>(envGroqKey);
  const [rememberGeminiInSession, setRememberGeminiInSession] = useState<boolean>(false);
  const [rememberGroqInSession, setRememberGroqInSession] = useState<boolean>(false);
  const [modelQuality, setModelQualityState] = useState<GeminiModelQuality>('standard');
  const [groqModel, setGroqModelState] = useState<string>('openai/gpt-oss-120b');

  useEffect(() => {
    try {
      // 1. Restore Provider
      const storedProvider = sessionStorage.getItem(PROVIDER_STORAGE_KEY);
      if (storedProvider === 'groq' || storedProvider === 'gemini') {
        setAiProviderState(storedProvider);
      }

      // 2. Restore Gemini Key
      const storedGemini = sessionStorage.getItem(GEMINI_STORAGE_KEY);
      if (storedGemini && storedGemini.trim()) {
        setGeminiApiKey(storedGemini.trim());
        setRememberGeminiInSession(true);
      } else if (envGeminiKey) {
        setGeminiApiKey(envGeminiKey);
      }

      // 3. Restore Groq Key
      const storedGroq = sessionStorage.getItem(GROQ_STORAGE_KEY);
      if (storedGroq && storedGroq.trim()) {
        setGroqApiKey(storedGroq.trim());
        setRememberGroqInSession(true);
      } else if (envGroqKey) {
        setGroqApiKey(envGroqKey);
      }

      // 4. Restore Model Tiers
      const storedQuality = sessionStorage.getItem(MODEL_QUALITY_STORAGE_KEY);
      if (storedQuality === 'lite' || storedQuality === 'high' || storedQuality === 'standard') {
        setModelQualityState(storedQuality);
      }

      const storedGroqModel = sessionStorage.getItem(GROQ_MODEL_STORAGE_KEY);
      if (storedGroqModel && storedGroqModel.trim()) {
        setGroqModelState(storedGroqModel.trim());
      }
    } catch {
      // Ignore sessionStorage access errors
    }
  }, [envGeminiKey, envGroqKey]);

  const setAiProvider = (provider: AiProvider) => {
    setAiProviderState(provider);
    try {
      sessionStorage.setItem(PROVIDER_STORAGE_KEY, provider);
    } catch {
      // Ignore storage errors
    }
  };

  const setModelQuality = (quality: GeminiModelQuality) => {
    setModelQualityState(quality);
    try {
      sessionStorage.setItem(MODEL_QUALITY_STORAGE_KEY, quality);
    } catch {
      // Ignore storage errors
    }
  };

  const setGroqModel = (model: string) => {
    setGroqModelState(model);
    try {
      sessionStorage.setItem(GROQ_MODEL_STORAGE_KEY, model);
    } catch {
      // Ignore storage errors
    }
  };

  const setCustomApiKey = (newKey: string, remember: boolean, targetProvider?: AiProvider) => {
    const trimmed = newKey.trim();
    const target = targetProvider || aiProvider;

    if (target === 'groq') {
      setRememberGroqInSession(remember);
      setGroqApiKey(trimmed);
      try {
        if (remember && trimmed) {
          sessionStorage.setItem(GROQ_STORAGE_KEY, trimmed);
        } else {
          sessionStorage.removeItem(GROQ_STORAGE_KEY);
        }
      } catch {
        // Ignore storage errors
      }
    } else {
      setRememberGeminiInSession(remember);
      setGeminiApiKey(trimmed);
      try {
        if (remember && trimmed) {
          sessionStorage.setItem(GEMINI_STORAGE_KEY, trimmed);
        } else {
          sessionStorage.removeItem(GEMINI_STORAGE_KEY);
        }
      } catch {
        // Ignore storage errors
      }
    }
  };

  const clearCustomApiKey = (targetProvider?: AiProvider) => {
    const target = targetProvider || aiProvider;
    if (target === 'groq') {
      setGroqApiKey('');
      setRememberGroqInSession(false);
      try {
        sessionStorage.removeItem(GROQ_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
    } else {
      setGeminiApiKey('');
      setRememberGeminiInSession(false);
      try {
        sessionStorage.removeItem(GEMINI_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
    }
  };

  // Active key & session preference based on currently selected provider
  const activeKey = aiProvider === 'groq' ? groqApiKey : geminiApiKey;
  const rememberInSession = aiProvider === 'groq' ? rememberGroqInSession : rememberGeminiInSession;

  return (
    <ApiKeyContext.Provider
      value={{
        aiProvider,
        setAiProvider,
        apiKey: activeKey,
        hasCustomKey: Boolean(activeKey && activeKey.trim().length > 0),
        rememberInSession,
        rememberGeminiInSession,
        rememberGroqInSession,
        geminiApiKey,
        groqApiKey,
        modelQuality,
        groqModel,
        setCustomApiKey,
        clearCustomApiKey,
        setModelQuality,
        setGroqModel,
      }}
    >
      {children}
    </ApiKeyContext.Provider>
  );
};

export function useApiKey(): ApiKeyContextType {
  return useContext(ApiKeyContext);
}
