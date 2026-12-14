import React, { createContext, useContext, useState, useEffect } from 'react';
import { GeminiModelQuality, GeminiPipelineTask, TaskModelOverrides } from '../types';
import { resetModelHealthCache } from '../services/geminiModelRegistry';

const GEMINI_STORAGE_KEY = 'byok_gemini_key';
const MODEL_QUALITY_STORAGE_KEY = 'storyframe_model_quality_tier';
const TASK_OVERRIDES_STORAGE_KEY = 'storyframe_task_model_overrides';

interface ApiKeyContextType {
  apiKey: string;
  hasCustomKey: boolean;
  rememberInSession: boolean;
  modelQuality: GeminiModelQuality;
  taskModelOverrides: TaskModelOverrides;
  setModelQuality: (quality: GeminiModelQuality) => void;
  setTaskModelOverride: (task: GeminiPipelineTask, modelId: string) => void;
  resetTaskModelOverrides: () => void;
  setCustomApiKey: (key: string, remember: boolean) => void;
  clearCustomApiKey: () => void;
}

const ApiKeyContext = createContext<ApiKeyContextType>({
  apiKey: '',
  hasCustomKey: false,
  rememberInSession: false,
  modelQuality: 'auto',
  taskModelOverrides: {},
  setModelQuality: () => {},
  setTaskModelOverride: () => {},
  resetTaskModelOverrides: () => {},
  setCustomApiKey: () => {},
  clearCustomApiKey: () => {},
});

export const ApiKeyProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const envGeminiKey =
    typeof import.meta !== 'undefined' &&
    Boolean((import.meta as any).env?.DEV) &&
    (import.meta as any).env?.VITE_GEMINI_API_KEY
      ? String((import.meta as any).env.VITE_GEMINI_API_KEY).trim()
      : '';

  const [apiKey, setApiKey] = useState<string>(envGeminiKey);
  const [rememberInSession, setRememberInSession] = useState<boolean>(false);
  const [modelQuality, setModelQualityState] = useState<GeminiModelQuality>('auto');
  const [taskModelOverrides, setTaskModelOverrides] = useState<TaskModelOverrides>({});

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
      if (
        storedQuality === 'auto' ||
        storedQuality === 'lite' ||
        storedQuality === 'high' ||
        storedQuality === 'standard'
      ) {
        setModelQualityState(storedQuality);
      }

      const storedOverrides = sessionStorage.getItem(TASK_OVERRIDES_STORAGE_KEY);
      if (storedOverrides) {
        const parsed = JSON.parse(storedOverrides);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          setTaskModelOverrides(parsed as TaskModelOverrides);
        }
      }
    } catch {
      // Ignore sessionStorage access errors
    }
  }, [envGeminiKey]);

  const setModelQuality = (quality: GeminiModelQuality) => {
    setModelQualityState(quality);
    try {
      sessionStorage.setItem(MODEL_QUALITY_STORAGE_KEY, quality);
    } catch {
      // Ignore storage errors
    }
  };

  const setTaskModelOverride = (task: GeminiPipelineTask, modelId: string) => {
    setTaskModelOverrides((prev) => {
      const next = { ...prev };
      const clean = (modelId || '').trim();
      if (!clean || clean === 'auto') {
        delete next[task];
      } else {
        next[task] = clean;
      }
      try {
        sessionStorage.setItem(TASK_OVERRIDES_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const resetTaskModelOverrides = () => {
    setTaskModelOverrides({});
    try {
      sessionStorage.removeItem(TASK_OVERRIDES_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  };

  const setCustomApiKey = (newKey: string, remember: boolean) => {
    const trimmed = newKey.trim();
    resetModelHealthCache();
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
    resetModelHealthCache();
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
        taskModelOverrides,
        setModelQuality,
        setTaskModelOverride,
        resetTaskModelOverrides,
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
