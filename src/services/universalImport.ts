import {
  Beat,
  GenerateStoryRequest,
  HistoryItem,
  Scene,
  StoryFormat,
  StoryGenerationResult,
} from '../types';
import { extractStoryTitle, importHistoryItems } from './historyStorage';
import { markIndexedDbHydrated } from './indexedDbStore';
import { parseMarkdownFileToHistoryItem } from './markdownImport';
import { restoreWorkspaceBackup } from './workspaceStorage';

export const ALLOWED_STORYFRAME_EXPORT_EXTENSIONS = [
  '.json',
  '.md',
  '.markdown',
  '.csv',
  '.edl',
  '.srt',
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
  fallbackFormat: StoryFormat = 'short',
  explicitPlatform?: string
): { format: StoryFormat; platform: string } {
  const combined = texts.join('\n').toLowerCase();
  const isLong =
    /\b16:9\b|widescreen|landscape/.test(combined) ||
    fallbackFormat === 'long';
  const format: StoryFormat = isLong ? 'long' : 'short';
  const platform =
    explicitPlatform && explicitPlatform.trim()
      ? explicitPlatform.trim()
      : format === 'long'
        ? 'YouTube'
        : 'TikTok';
  return { format, platform };
}

function normalizeSingleStoryboardJson(rawObj: Record<string, unknown>): HistoryItem {
  const rawScenes = Array.isArray(rawObj.scenes) ? rawObj.scenes : [];
  if (rawScenes.length === 0) {
    throw new Error('This JSON file does not contain any StoryFrame scenes.');
  }

  const normalizedScenes: Scene[] = rawScenes
    .map((s: any, idx: number): Scene | null => {
      if (!s || typeof s !== 'object') return null;
      const beatsRaw = Array.isArray(s.beats) ? s.beats : [];
      const beats: Beat[] = beatsRaw.map((b: any, bIdx: number) => ({
        beatIndex: typeof b?.beatIndex === 'number' ? b.beatIndex : bIdx + 1,
        textSpan: String(b?.textSpan ?? ''),
        imagePrompt: String(b?.imagePrompt ?? b?.i2vMotionPrompt ?? b?.startFramePrompt ?? ''),
        estimatedSeconds: typeof b?.estimatedSeconds === 'number' && b.estimatedSeconds > 0 ? b.estimatedSeconds : 2,
        ...(b?.shotType ? { shotType: String(b.shotType) } : {}),
        ...(b?.cameraAngle ? { cameraAngle: String(b.cameraAngle) } : {}),
        ...(b?.cameraMovement ? { cameraMovement: String(b.cameraMovement) } : {}),
        ...(b?.visualSoundEffect ? { visualSoundEffect: String(b.visualSoundEffect) } : {}),
        ...(b?.temporalAnchor ? { temporalAnchor: String(b.temporalAnchor) } : {}),
        ...(b?.transitionHint ? { transitionHint: String(b.transitionHint) } : {}),
        ...(b?.soundCue ? { soundCue: String(b.soundCue) } : {}),
        ...(b?.optics ? { optics: String(b.optics) } : {}),
        ...(b?.depicts ? { depicts: String(b.depicts) } : {}),
        ...(b?.startFramePrompt ? { startFramePrompt: String(b.startFramePrompt) } : {}),
        ...(b?.i2vMotionPrompt ? { i2vMotionPrompt: String(b.i2vMotionPrompt) } : {}),
      }));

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
        ...(Array.isArray(s.establishedCharacters) ? { establishedCharacters: s.establishedCharacters } : {}),
        ...(Array.isArray(s.establishedSettings) ? { establishedSettings: s.establishedSettings } : {}),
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

  const thumbObj = rawObj.thumbnail && typeof rawObj.thumbnail === 'object' ? (rawObj.thumbnail as any) : undefined;
  const ctaObj = rawObj.ctaPrompt && typeof rawObj.ctaPrompt === 'object' ? (rawObj.ctaPrompt as any) : undefined;
  const rawFormatHint: StoryFormat =
    thumbObj?.aspectRatio === '16:9' || ctaObj?.aspectRatio === '16:9' ? 'long' : 'short';
  const explicitPlatform =
    typeof thumbObj?.targetPlatform === 'string'
      ? thumbObj.targetPlatform
      : ctaObj?.platform === 'youtube_shorts'
        ? 'YouTube Shorts'
        : ctaObj?.platform === 'tiktok'
          ? 'TikTok'
          : undefined;

  const { format, platform } = inferFormatAndPlatformFromPrompts(
    promptSamples,
    rawFormatHint,
    explicitPlatform
  );

  const fullStory = normalizedScenes
    .map((s) => s.narratorLine)
    .filter(Boolean)
    .join(' ')
    .trim();
  const titleFromPayload = typeof rawObj.title === 'string' && rawObj.title.trim() ? rawObj.title.trim() : '';
  const storyTitle = titleFromPayload || extractStoryTitle(fullStory || 'Imported Storyboard');

  const rawStyle = rawObj.styleProfile && typeof rawObj.styleProfile === 'object' ? (rawObj.styleProfile as any) : {};
  const styleProfile = {
    artStyle: String(rawStyle.artStyle || 'Cinematic storyboard visual style'),
    colorPalette: String(rawStyle.colorPalette || 'Balanced cinematic contrast'),
    lighting: String(rawStyle.lighting || 'Atmospheric directional lighting'),
    eraAndSetting: String(rawStyle.eraAndSetting || 'Grounded narrative setting'),
    ...(rawStyle.lensAndFilmStock ? { lensAndFilmStock: String(rawStyle.lensAndFilmStock) } : {}),
    ...(rawStyle.styleFamily ? { styleFamily: rawStyle.styleFamily } : {}),
  };

  const totalDuration =
    typeof rawObj.totalDurationSeconds === 'number' && rawObj.totalDurationSeconds > 0
      ? rawObj.totalDurationSeconds
      : Math.round(normalizedScenes.reduce((sum, s) => sum + s.estimatedSeconds, 0) * 10) / 10;

  const generationMode = rawObj.generationMode === 'video' ? 'video' : 'image';
  const videoWorkflow =
    generationMode === 'video' && (rawObj.videoWorkflow === 'i2v' || rawObj.videoWorkflow === 'standard')
      ? rawObj.videoWorkflow
      : undefined;

  const result: StoryGenerationResult = {
    ...(rawObj as unknown as StoryGenerationResult),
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

function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const next = csvText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell);
        cell = '';
      } else if (ch === '\n') {
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows.filter((r) => r.some((c) => c.trim().length > 0));
}

function unescapeSpreadsheetCell(raw: string): string {
  const trimmed = raw.trim();
  if (/^'[=+\-@\t\r]/.test(trimmed)) {
    return trimmed.slice(1);
  }
  return trimmed;
}

function parseCsvShotListToHistoryItem(rawCsv: string): HistoryItem {
  const rows = parseCsvRows(normalizeTextInput(rawCsv));
  if (rows.length < 2) {
    throw new Error('This CSV file does not contain any shot list rows.');
  }

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const findCol = (candidates: string[]): number =>
    headers.findIndex((h) => candidates.some((c) => h.includes(c)));

  const sceneCol = findCol(['scene']);
  const beatCol = findCol(['beat']);
  const durCol = findCol(['estimated seconds', 'duration']);
  const shotCol = findCol(['shot type', 'shot size', 'shot']);
  const angleCol = findCol(['camera angle', 'angle']);
  const moveCol = findCol(['camera movement', 'movement']);
  const spokenCol = findCol(['spoken narration', 'spoken', 'dialogue', 'narration']);
  const startFrameCol = findCol(['start frame']);
  const motionCol = findCol(['flow motion', 'motion prompt']);
  const promptCol = findCol(['visual video prompt', 'visual image prompt', 'prompt']);

  if (sceneCol < 0 || beatCol < 0 || (spokenCol < 0 && promptCol < 0 && startFrameCol < 0 && motionCol < 0)) {
    throw new Error('Unrecognized CSV columns. Please select a shot list exported from StoryFrame.');
  }

  const isI2V = startFrameCol >= 0 && motionCol >= 0;
  const isVideo =
    isI2V || headers.some((h) => h.includes('video prompt') || h.includes('flow motion'));

  const sceneMap = new Map<number, Beat[]>();
  const allPrompts: string[] = [];

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const sceneMatch = (row[sceneCol] || '').match(/(\d+)/);
    const sceneIndex = sceneMatch ? parseInt(sceneMatch[1], 10) : 1;
    const beatMatch = (row[beatCol] || '').match(/(\d+)/);
    const existing = sceneMap.get(sceneIndex) || [];
    const beatIndex = beatMatch ? parseInt(beatMatch[1], 10) : existing.length + 1;

    const durMatch = durCol >= 0 ? (row[durCol] || '').match(/(\d+(?:\.\d+)?)/) : null;
    const estimatedSeconds = durMatch ? Math.max(0.5, parseFloat(durMatch[1])) : 2;
    const textSpan = spokenCol >= 0 ? unescapeSpreadsheetCell(row[spokenCol] || '') : '';
    const startFramePrompt = startFrameCol >= 0 ? unescapeSpreadsheetCell(row[startFrameCol] || '') : '';
    const motionPrompt = motionCol >= 0 ? unescapeSpreadsheetCell(row[motionCol] || '') : '';
    const visualPrompt = promptCol >= 0 ? unescapeSpreadsheetCell(row[promptCol] || '') : '';
    const imagePrompt = motionPrompt || visualPrompt || startFramePrompt;

    if (imagePrompt) allPrompts.push(imagePrompt);
    if (startFramePrompt) allPrompts.push(startFramePrompt);

    existing.push({
      beatIndex,
      textSpan,
      imagePrompt,
      estimatedSeconds,
      ...(shotCol >= 0 && row[shotCol] ? { shotType: unescapeSpreadsheetCell(row[shotCol]) } : {}),
      ...(angleCol >= 0 && row[angleCol] ? { cameraAngle: unescapeSpreadsheetCell(row[angleCol]) } : {}),
      ...(moveCol >= 0 && row[moveCol] ? { cameraMovement: unescapeSpreadsheetCell(row[moveCol]) } : {}),
      ...(startFramePrompt ? { startFramePrompt } : {}),
      ...(motionPrompt ? { i2vMotionPrompt: motionPrompt } : {}),
    });
    sceneMap.set(sceneIndex, existing);
  }

  const scenes: Scene[] = Array.from(sceneMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([index, beats]) => {
      const narratorLine = beats.map((b) => b.textSpan).filter(Boolean).join(' ').trim();
      const estimatedSeconds =
        Math.round(beats.reduce((sum, b) => sum + b.estimatedSeconds, 0) * 10) / 10;
      return {
        index,
        narratorLine,
        estimatedSeconds,
        beats,
      };
    });

  if (scenes.length === 0) {
    throw new Error('Could not parse any scenes from this CSV shot list.');
  }

  const fullStory = scenes.map((s) => s.narratorLine).filter(Boolean).join(' ').trim();
  const storyTitle = extractStoryTitle(fullStory || 'Imported Shot List');
  const totalDurationSeconds =
    Math.round(scenes.reduce((sum, s) => sum + s.estimatedSeconds, 0) * 10) / 10;
  const { format, platform } = inferFormatAndPlatformFromPrompts(allPrompts);

  const result: StoryGenerationResult = {
    title: storyTitle,
    totalDurationSeconds,
    styleProfile: {
      artStyle: 'Imported from StoryFrame CSV Shot List',
      colorPalette: 'Balanced cinematic contrast',
      lighting: 'Atmospheric directional lighting',
      eraAndSetting: 'Grounded narrative setting',
    },
    characterSheet: {},
    locationSheet: {},
    scenes,
    generationMode: isVideo ? 'video' : 'image',
    ...(isI2V ? { videoWorkflow: 'i2v' as const } : isVideo ? { videoWorkflow: 'standard' as const } : {}),
    timingSource: 'actual',
  };

  const request: GenerateStoryRequest = {
    story: fullStory || storyTitle,
    characterStyle: '',
    format,
    platform,
    durationMode: 'automatic',
    generationMode: result.generationMode || 'image',
    ...(result.videoWorkflow ? { videoWorkflow: result.videoWorkflow } : {}),
    beatMode: 'automatic',
  };

  return {
    id: `story_csv_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    timestamp: Date.now(),
    storyTitle,
    request,
    result,
  };
}

function smpteToSeconds(tc: string, fps: number = 24): number {
  const m = tc.trim().match(/^(\d+):(\d+):(\d+):(\d+)$/);
  if (!m) return 0;
  const h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  const s = parseInt(m[3], 10);
  const f = parseInt(m[4], 10);
  return h * 3600 + min * 60 + s + f / fps;
}

function parseEdlToHistoryItem(rawEdl: string): HistoryItem {
  const lines = normalizeTextInput(rawEdl).split('\n');
  let titleHint = '';
  const eventRegex = /^(\d{3,})\s+\S+\s+V\s+C\s+(\d+:\d+:\d+:\d+)\s+(\d+:\d+:\d+:\d+)/;

  interface EdlBlock {
    duration: number;
    clipName: string;
    shotType?: string;
    cameraMovement?: string;
    dialogue: string;
    startFramePrompt?: string;
    motionPrompt?: string;
    prompt?: string;
  }

  const blocks: EdlBlock[] = [];
  let current: EdlBlock | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.toUpperCase().startsWith('TITLE:')) {
      titleHint = line.slice(6).trim().replace(/_/g, ' ');
      continue;
    }

    const ev = line.match(eventRegex);
    if (ev) {
      if (current) blocks.push(current);
      const srcIn = smpteToSeconds(ev[2]);
      const srcOut = smpteToSeconds(ev[3]);
      current = {
        duration: Math.max(1, Math.round((srcOut - srcIn) * 10) / 10 || 2),
        clipName: '',
        dialogue: '',
      };
      continue;
    }

    if (!current) continue;

    if (line.startsWith('* FROM CLIP NAME:')) {
      current.clipName = line.slice('* FROM CLIP NAME:'.length).trim();
    } else if (line.startsWith('* SHOT TYPE:')) {
      const rest = line.slice('* SHOT TYPE:'.length).trim();
      const parts = rest.split('|');
      current.shotType = parts[0]?.trim() || undefined;
      if (parts[1]) {
        current.cameraMovement = parts[1].replace(/^\s*CAMERA:\s*/i, '').trim() || undefined;
      }
    } else if (line.startsWith('* DIALOGUE:')) {
      current.dialogue = line.slice('* DIALOGUE:'.length).trim();
    } else if (line.startsWith('* COMMENT:')) {
      if (!current.dialogue) current.dialogue = line.slice('* COMMENT:'.length).trim();
    } else if (line.startsWith('* START FRAME:')) {
      current.startFramePrompt = line.slice('* START FRAME:'.length).trim();
    } else if (line.startsWith('* MOTION PROMPT:')) {
      current.motionPrompt = line.slice('* MOTION PROMPT:'.length).trim();
    } else if (line.startsWith('* PROMPT:')) {
      current.prompt = line.slice('* PROMPT:'.length).trim();
    }
  }
  if (current) blocks.push(current);

  const hasStoryFrameMarkers = blocks.some(
    (b) =>
      /^SCENE_\d+/i.test(b.clipName) ||
      Boolean(b.prompt || b.startFramePrompt || b.motionPrompt)
  );
  if (blocks.length === 0 || !hasStoryFrameMarkers) {
    throw new Error('Unrecognized EDL format. Please select a Timeline EDL exported from StoryFrame.');
  }

  const sceneMap = new Map<number, Beat[]>();
  const allPrompts: string[] = [];

  blocks.forEach((b, idx) => {
    const match = b.clipName.match(/SCENE_(\d+)(?:_BEAT_(\d+))?/i);
    const sceneIndex = match ? parseInt(match[1], 10) : idx + 1;
    const existing = sceneMap.get(sceneIndex) || [];
    const beatIndex = match && match[2] ? parseInt(match[2], 10) : existing.length + 1;

    const imagePrompt = b.motionPrompt || b.prompt || b.startFramePrompt || '';
    if (imagePrompt) allPrompts.push(imagePrompt);
    if (b.startFramePrompt) allPrompts.push(b.startFramePrompt);

    existing.push({
      beatIndex,
      textSpan: b.dialogue,
      imagePrompt,
      estimatedSeconds: b.duration,
      ...(b.shotType ? { shotType: b.shotType } : {}),
      ...(b.cameraMovement ? { cameraMovement: b.cameraMovement } : {}),
      ...(b.startFramePrompt ? { startFramePrompt: b.startFramePrompt } : {}),
      ...(b.motionPrompt ? { i2vMotionPrompt: b.motionPrompt } : {}),
    });
    sceneMap.set(sceneIndex, existing);
  });

  const isI2V = blocks.some((b) => Boolean(b.startFramePrompt && b.motionPrompt));
  const scenes: Scene[] = Array.from(sceneMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([index, beats]) => ({
      index,
      narratorLine: beats.map((b) => b.textSpan).filter(Boolean).join(' ').trim(),
      estimatedSeconds: Math.round(beats.reduce((sum, b) => sum + b.estimatedSeconds, 0) * 10) / 10,
      beats,
    }));

  const fullStory = scenes.map((s) => s.narratorLine).filter(Boolean).join(' ').trim();
  const storyTitle = extractStoryTitle(fullStory || titleHint || 'Imported Timeline EDL');
  const totalDurationSeconds =
    Math.round(scenes.reduce((sum, s) => sum + s.estimatedSeconds, 0) * 10) / 10;
  const { format, platform } = inferFormatAndPlatformFromPrompts(
    allPrompts,
    'short',
    titleHint && !/STORYBOARD/i.test(titleHint) ? titleHint : undefined
  );

  const generationMode = isI2V || allPrompts.some((p) => /\bvideo\b|\bcamera motion\b/i.test(p))
    ? 'video'
    : 'image';

  const result: StoryGenerationResult = {
    title: storyTitle,
    totalDurationSeconds,
    styleProfile: {
      artStyle: 'Imported from StoryFrame Timeline EDL',
      colorPalette: 'Balanced cinematic contrast',
      lighting: 'Atmospheric directional lighting',
      eraAndSetting: 'Grounded narrative setting',
    },
    characterSheet: {},
    locationSheet: {},
    scenes,
    generationMode,
    ...(isI2V ? { videoWorkflow: 'i2v' as const } : {}),
    timingSource: 'actual',
  };

  const request: GenerateStoryRequest = {
    story: fullStory || storyTitle,
    characterStyle: '',
    format,
    platform,
    durationMode: 'automatic',
    generationMode,
    ...(isI2V ? { videoWorkflow: 'i2v' as const } : {}),
    beatMode: 'automatic',
  };

  return {
    id: `story_edl_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    timestamp: Date.now(),
    storyTitle,
    request,
    result,
  };
}

function srtTimestampToSeconds(ts: string): number {
  const m = ts.trim().match(/^(\d{2}):(\d{2}):(\d{2})[,.](\d{3})$/);
  if (!m) return 0;
  return (
    parseInt(m[1], 10) * 3600 +
    parseInt(m[2], 10) * 60 +
    parseInt(m[3], 10) +
    parseInt(m[4], 10) / 1000
  );
}

function parseSrtToHistoryItem(rawSrt: string): HistoryItem {
  const blocks = normalizeTextInput(rawSrt)
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  const cues: { text: string; seconds: number }[] = [];

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const timeLineIdx = lines.findIndex((l) =>
      /^\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[,.]\d{3}/.test(l)
    );
    if (timeLineIdx < 0) continue;

    const timeMatch = lines[timeLineIdx].match(
      /^(\d{2}:\d{2}:\d{2}[,.]\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}[,.]\d{3})/
    );
    if (!timeMatch) continue;

    const start = srtTimestampToSeconds(timeMatch[1]);
    const end = srtTimestampToSeconds(timeMatch[2]);
    const seconds = Math.max(0.5, Math.round((end - start) * 10) / 10);
    const text = lines.slice(timeLineIdx + 1).join(' ').trim();
    if (text) {
      cues.push({ text, seconds });
    }
  }

  if (cues.length === 0) {
    throw new Error('Could not find valid subtitle timing blocks in this SRT file.');
  }

  // Group cues into balanced scenes (up to 4 beats per scene)
  const chunkSize = cues.length <= 4 ? 1 : 3;
  const scenes: Scene[] = [];
  for (let i = 0; i < cues.length; i += chunkSize) {
    const group = cues.slice(i, i + chunkSize);
    const beats: Beat[] = group.map((c, idx) => ({
      beatIndex: idx + 1,
      textSpan: c.text,
      imagePrompt: c.text,
      estimatedSeconds: c.seconds,
    }));
    scenes.push({
      index: scenes.length + 1,
      narratorLine: group.map((c) => c.text).join(' ').trim(),
      estimatedSeconds: Math.round(group.reduce((sum, c) => sum + c.seconds, 0) * 10) / 10,
      beats,
    });
  }

  const fullStory = cues.map((c) => c.text).join(' ').trim();
  const storyTitle = extractStoryTitle(fullStory || 'Imported Subtitles');
  const totalDurationSeconds =
    Math.round(scenes.reduce((sum, s) => sum + s.estimatedSeconds, 0) * 10) / 10;

  const result: StoryGenerationResult = {
    title: storyTitle,
    totalDurationSeconds,
    styleProfile: {
      artStyle: 'Imported from SRT Subtitles',
      colorPalette: 'Balanced cinematic contrast',
      lighting: 'Atmospheric directional lighting',
      eraAndSetting: 'Grounded narrative setting',
    },
    characterSheet: {},
    locationSheet: {},
    scenes,
    generationMode: 'image',
    timingSource: 'actual',
  };

  const request: GenerateStoryRequest = {
    story: fullStory,
    characterStyle: '',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    beatMode: 'automatic',
  };

  return {
    id: `story_srt_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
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
      'Unsupported file type. Please choose a valid file exported from StoryFrame.'
    );
  }

  const normalized = normalizeTextInput(rawContent);
  const trimmed = normalized.trimStart();
  if (!trimmed) {
    throw new Error('The selected file is empty.');
  }

  // Handle JSON (workspace backup OR single-storyboard production export)
  if (ext === '.json') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('Invalid JSON structure. Please select a valid StoryFrame export.');
    }

    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      if (obj.app === 'StoryFrame' || Array.isArray(obj.history) || Array.isArray(obj.stylePresets)) {
        const summary = await restoreWorkspaceBackup(obj, 'merge');
        return {
          kind: 'workspace_backup',
          message: `Restored workspace (${summary.historyCount} stories, ${summary.presetsCount} presets, ${summary.seriesCount} series).`,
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

  let importedItem: HistoryItem;
  if (ext === '.md' || ext === '.markdown') {
    importedItem = parseMarkdownFileToHistoryItem(normalized);
  } else if (ext === '.csv') {
    importedItem = parseCsvShotListToHistoryItem(normalized);
  } else if (ext === '.edl') {
    importedItem = parseEdlToHistoryItem(normalized);
  } else if (ext === '.srt') {
    importedItem = parseSrtToHistoryItem(normalized);
  } else {
    throw new Error('Unsupported file format.');
  }

  await importHistoryItems([importedItem], 'merge');
  markIndexedDbHydrated();
  const sceneCount = importedItem.result.scenes.length;
  const beatCount = importedItem.result.scenes.reduce((acc, s) => acc + (s.beats?.length || 0), 0);
  return {
    kind: 'storyboard',
    message: `Imported "${importedItem.storyTitle}" (${sceneCount} ${sceneCount === 1 ? 'scene' : 'scenes'}, ${beatCount} ${beatCount === 1 ? 'beat' : 'beats'}) into Story History.`,
  };
}
