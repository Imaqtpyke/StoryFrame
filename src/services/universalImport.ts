import {
  Beat,
  GenerateStoryRequest,
  HistoryItem,
  Scene,
  StoryFormat,
  StoryGenerationResult,
  StyleProfile,
  VisualStyleFamily,
} from '../types';
import { extractStoryTitle, importHistoryItems } from './historyStorage';
import { markIndexedDbHydrated } from './indexedDbStore';
import { parseMarkdownFileToHistoryItem } from './markdownImport';
import { restoreWorkspaceBackup } from './workspaceStorage';

export const ALLOWED_STORYFRAME_EXPORT_EXTENSIONS = [
  '.json',
  '.md',
  '.markdown',
] as const;

export interface UniversalImportResult {
  kind: 'workspace_backup' | 'storyboard';
  message: string;
}

function getFileExtension(filename: string): string {
  const lower = (filename || '').trim().toLowerCase();
  const lastDot = lower.lastIndexOf('.');
  if (lastDot < 0) return '';
  return lower.slice(lastDot);
}

function normalizeTextInput(raw: string): string {
  return (raw || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function inferFormatAndPlatformFromPrompts(
  texts: string[],
  fallbackFormat: StoryFormat = 'short'
): { format: StoryFormat; platform: string } {
  const combined = texts.join('\n').toLowerCase();
  const isLong = /\b16:9\b|widescreen|landscape/.test(combined) || fallbackFormat === 'long';
  const format: StoryFormat = isLong ? 'long' : 'short';
  const platform = format === 'long' ? 'YouTube' : 'TikTok';
  return { format, platform };
}

export function normalizeSingleStoryboardJson(rawObj: Record<string, unknown>): HistoryItem {
  const rawScenes = Array.isArray(rawObj.scenes) ? rawObj.scenes : [];
  if (rawScenes.length === 0) {
    throw new Error('This JSON file does not contain any StoryFrame scenes.');
  }

  const normalizedScenes: Scene[] = rawScenes
    .map((rawScene: unknown, idx: number): Scene | null => {
      if (!rawScene || typeof rawScene !== 'object') return null;
      const s = rawScene as Record<string, unknown>;
      const beatsRaw = Array.isArray(s.beats) ? s.beats : [];
      const beats: Beat[] = beatsRaw.map((rawBeat: unknown, bIdx: number) => {
        const b = rawBeat && typeof rawBeat === 'object' ? (rawBeat as Record<string, unknown>) : {};
        return {
          beatIndex: typeof b.beatIndex === 'number' ? b.beatIndex : bIdx + 1,
          textSpan: String(b.textSpan ?? ''),
          imagePrompt: String(b.imagePrompt ?? b.i2vMotionPrompt ?? b.startFramePrompt ?? ''),
          estimatedSeconds: typeof b.estimatedSeconds === 'number' && b.estimatedSeconds > 0 ? b.estimatedSeconds : 3,
          ...(b.shotType ? { shotType: String(b.shotType) } : {}),
          ...(b.cameraAngle ? { cameraAngle: String(b.cameraAngle) } : {}),
          ...(b.cameraMovement ? { cameraMovement: String(b.cameraMovement) } : {}),
          ...(b.soundCue ? { soundCue: String(b.soundCue) } : {}),
          ...(b.startFramePrompt ? { startFramePrompt: String(b.startFramePrompt) } : {}),
          ...(b.i2vMotionPrompt ? { i2vMotionPrompt: String(b.i2vMotionPrompt) } : {}),
        };
      });

      const narratorLine = String(s.narratorLine ?? beats.map((b) => b.textSpan).filter(Boolean).join(' '));
      const beatSum = beats.reduce((acc, b) => acc + b.estimatedSeconds, 0);
      return {
        index: typeof s.index === 'number' ? s.index : idx + 1,
        narratorLine,
        estimatedSeconds:
          typeof s.estimatedSeconds === 'number' && s.estimatedSeconds > 0
            ? s.estimatedSeconds
            : Math.round(beatSum * 10) / 10 || 4,
        beats:
          beats.length > 0
            ? beats
            : [
                {
                  beatIndex: 1,
                  textSpan: narratorLine,
                  imagePrompt: String(s.videoPrompt ?? s.startFramePrompt ?? narratorLine),
                  estimatedSeconds: typeof s.estimatedSeconds === 'number' ? s.estimatedSeconds : 4,
                },
              ],
        ...(s.videoPrompt ? { videoPrompt: String(s.videoPrompt) } : {}),
        ...(s.startFramePrompt ? { startFramePrompt: String(s.startFramePrompt) } : {}),
      };
    })
    .filter((s): s is Scene => s !== null);

  if (normalizedScenes.length === 0) {
    throw new Error('This JSON file contains invalid scene records.');
  }

  const promptSamples: string[] = [];
  normalizedScenes.forEach((sc) => {
    sc.beats.forEach((b) => {
      if (b.imagePrompt) promptSamples.push(b.imagePrompt);
      if (b.startFramePrompt) promptSamples.push(b.startFramePrompt);
    });
  });

  const { format, platform } = inferFormatAndPlatformFromPrompts(promptSamples, 'short');

  const fullStory = normalizedScenes
    .map((s) => s.narratorLine)
    .filter(Boolean)
    .join(' ')
    .trim();
  const titleFromPayload = typeof rawObj.title === 'string' && rawObj.title.trim() ? rawObj.title.trim() : '';
  const storyTitle = titleFromPayload || extractStoryTitle(fullStory || 'Imported Storyboard');

  const rawStyle =
    rawObj.styleProfile && typeof rawObj.styleProfile === 'object'
      ? (rawObj.styleProfile as Record<string, unknown>)
      : {};
  const VALID_STYLE_FAMILIES: ReadonlySet<string> = new Set<VisualStyleFamily>([
    'photoreal',
    'stylized_3d',
    'stop_motion',
    'illustration_2d',
    'minimalist_flat',
  ]);
  const parsedStyleFamily =
    typeof rawStyle.styleFamily === 'string' && VALID_STYLE_FAMILIES.has(rawStyle.styleFamily)
      ? (rawStyle.styleFamily as VisualStyleFamily)
      : undefined;
  const styleProfile: StyleProfile = {
    artStyle: String(rawStyle.artStyle || 'Cinematic storyboard visual style'),
    colorPalette: String(rawStyle.colorPalette || 'Balanced cinematic contrast'),
    lighting: String(rawStyle.lighting || 'Atmospheric directional lighting'),
    ...(rawStyle.era ? { era: String(rawStyle.era) } : {}),
    ...(rawStyle.setting ? { setting: String(rawStyle.setting) } : {}),
    eraAndSetting: String(
      rawStyle.eraAndSetting ||
        [rawStyle.era, rawStyle.setting].filter(Boolean).join('; ') ||
        'Grounded narrative setting'
    ),
    ...(parsedStyleFamily ? { styleFamily: parsedStyleFamily } : {}),
  };

  const totalDuration =
    typeof rawObj.totalDurationSeconds === 'number' && rawObj.totalDurationSeconds > 0
      ? rawObj.totalDurationSeconds
      : Math.round(normalizedScenes.reduce((sum, s) => sum + s.estimatedSeconds, 0) * 10) / 10;

  const generationMode = rawObj.generationMode === 'video' ? 'video' : 'image';
  const videoWorkflow: 'i2v' | undefined = generationMode === 'video' ? 'i2v' : undefined;

  const result: StoryGenerationResult = {
    title: storyTitle,
    totalDurationSeconds: totalDuration,
    styleProfile,
    characterSheet:
      rawObj.characterSheet && typeof rawObj.characterSheet === 'object'
        ? (rawObj.characterSheet as Record<string, string>)
        : {},
    locationSheet:
      rawObj.locationSheet && typeof rawObj.locationSheet === 'object'
        ? (rawObj.locationSheet as Record<string, string>)
        : {},
    scenes: normalizedScenes,
    generationMode,
    ...(videoWorkflow ? { videoWorkflow } : {}),
    ...(typeof rawObj.targetVideoDuration === 'number'
      ? { targetVideoDuration: rawObj.targetVideoDuration }
      : {}),
  };

  const request: GenerateStoryRequest = {
    story: fullStory || storyTitle,
    characterStyle: styleProfile.artStyle,
    format,
    platform,
    durationMode: 'automatic',
    generationMode,
    ...(videoWorkflow ? { videoWorkflow } : {}),
    ...(typeof result.targetVideoDuration === 'number'
      ? { targetVideoDuration: result.targetVideoDuration }
      : {}),
    beatMode: 'automatic',
  };

  return {
    id: `story_json_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    timestamp: Date.now(),
    storyTitle,
    request,
    result,
  };
}

export async function importAnyStoryFrameFile(
  fileName: string,
  rawContent: string
): Promise<UniversalImportResult> {
  const ext = getFileExtension(fileName);
  if (!ext || !(ALLOWED_STORYFRAME_EXPORT_EXTENSIONS as readonly string[]).includes(ext)) {
    throw new Error(
      'Unsupported file type. Please choose a StoryFrame .json backup or .md storyboard file.'
    );
  }

  const normalized = normalizeTextInput(rawContent);
  const trimmed = normalized.trimStart();
  if (!trimmed) {
    throw new Error('The selected file is empty.');
  }

  if (ext === '.json') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('Invalid JSON structure. Please select a valid StoryFrame backup.');
    }

    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      if (obj.app === 'StoryFrame' || Array.isArray(obj.history) || Array.isArray(obj.stylePresets)) {
        const summary = await restoreWorkspaceBackup(obj, 'merge');
        return {
          kind: 'workspace_backup',
          message: `Restored workspace (${summary.historyCount} stories, ${summary.presetsCount} presets).`,
        };
      }
      if (Array.isArray(obj.scenes)) {
        const item = normalizeSingleStoryboardJson(obj);
        await importHistoryItems([item], 'merge');
        markIndexedDbHydrated();
        const sceneCount = item.result.scenes.length;
        const beatCount = item.result.scenes.reduce((acc, s) => acc + (s.beats?.length || 0), 0);
        return {
          kind: 'storyboard',
          message: `Imported "${item.storyTitle}" (${sceneCount} ${sceneCount === 1 ? 'scene' : 'scenes'}, ${beatCount} ${beatCount === 1 ? 'beat' : 'beats'}) into Story History.`,
        };
      }
    }

    throw new Error('Unrecognized JSON file. This is not a StoryFrame backup or storyboard export.');
  }

  const importedItem = parseMarkdownFileToHistoryItem(normalized);
  await importHistoryItems([importedItem], 'merge');
  markIndexedDbHydrated();
  const sceneCount = importedItem.result.scenes.length;
  const beatCount = importedItem.result.scenes.reduce((acc, s) => acc + (s.beats?.length || 0), 0);
  return {
    kind: 'storyboard',
    message: `Imported "${importedItem.storyTitle}" (${sceneCount} ${sceneCount === 1 ? 'scene' : 'scenes'}, ${beatCount} ${beatCount === 1 ? 'beat' : 'beats'}) into Story History.`,
  };
}
