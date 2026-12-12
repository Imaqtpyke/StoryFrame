import {
  Beat,
  CtaEngagementType,
  CtaPlatform,
  CtaPromptData,
  GenerateStoryRequest,
  HistoryItem,
  Scene,
  StoryFormat,
  StoryGenerationResult,
  StyleProfile,
  ThumbnailData,
} from '../types';
import { extractStoryTitle } from './historyStorage';
import { parseManuscriptMarkdown } from './scriptParser';

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith('“') && trimmed.endsWith('”'))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function parseRomanOrInt(token: string): number | null {
  const cleaned = token.trim().toUpperCase();
  if (/^\d+$/.test(cleaned)) {
    return parseInt(cleaned, 10);
  }
  if (!/^[IVXLCDM]+$/.test(cleaned)) {
    return null;
  }
  const map: Record<string, number> = {
    I: 1,
    V: 5,
    X: 10,
    L: 50,
    C: 100,
    D: 500,
    M: 1000,
  };
  let total = 0;
  for (let i = 0; i < cleaned.length; i++) {
    const curr = map[cleaned[i]] || 0;
    const next = map[cleaned[i + 1]] || 0;
    if (curr < next) {
      total -= curr;
    } else {
      total += curr;
    }
  }
  return total > 0 ? total : null;
}

function parseDurationText(raw: string): number {
  const cleaned = raw.replace(/[~()]/g, '').trim();
  const minSec = cleaned.match(/(\d+(?:\.\d+)?)\s*m(?:\s*(\d+(?:\.\d+)?)\s*s)?/i);
  if (minSec) {
    const mins = parseFloat(minSec[1]) || 0;
    const secs = parseFloat(minSec[2] || '0') || 0;
    return Math.round((mins * 60 + secs) * 10) / 10;
  }
  const secOnly = cleaned.match(/(\d+(?:\.\d+)?)\s*s/i);
  if (secOnly) {
    return Math.round(parseFloat(secOnly[1]) * 10) / 10;
  }
  const bareNum = cleaned.match(/(\d+(?:\.\d+)?)/);
  if (bareNum) {
    return Math.round(parseFloat(bareNum[1]) * 10) / 10;
  }
  return 0;
}

function extractFencedBlock(lines: string[], startIndex: number): { content: string; nextIndex: number } {
  let i = startIndex;
  while (i < lines.length && !lines[i].trim().startsWith('```')) {
    if (lines[i].trim().startsWith('## ') || lines[i].trim().startsWith('### ')) {
      return { content: '', nextIndex: i - 1 };
    }
    i++;
  }
  if (i >= lines.length) {
    return { content: '', nextIndex: i };
  }
  const collected: string[] = [];
  i++; // move past opening ```
  while (i < lines.length && !lines[i].trim().startsWith('```')) {
    collected.push(lines[i]);
    i++;
  }
  return { content: collected.join('\n').trim(), nextIndex: i };
}

function parsePlatformAndFormat(rawValue: string): { platform: string; format: StoryFormat } {
  const trimmed = rawValue.trim();
  const lower = trimmed.toLowerCase();
  const format: StoryFormat =
    lower.includes('16:9') || lower.includes('widescreen') || lower.includes('landscape')
      ? 'long'
      : 'short';

  if (lower.startsWith('general/any')) {
    return {
      platform: format === 'long' ? 'General/Any (16:9)' : 'General/Any (9:16)',
      format,
    };
  }

  const parenIdx = trimmed.indexOf('(');
  const baseName = (parenIdx >= 0 ? trimmed.slice(0, parenIdx) : trimmed).trim();
  return {
    platform: baseName || (format === 'long' ? 'YouTube' : 'TikTok'),
    format,
  };
}

export function isProductionStoryboardMarkdown(rawText: string): boolean {
  const normalized = rawText.replace(/^\uFEFF/, '').trimStart();
  return (
    /^#\s+Production Storyboard\s*&\s*Shot List\b/im.test(normalized) ||
    (/^##\s+Director Shot List Breakdown\b/im.test(normalized) &&
      /^###\s+SCENE\s+/im.test(normalized))
  );
}

export function isClipManuscriptMarkdown(rawText: string): boolean {
  const normalized = rawText.replace(/^\uFEFF/, '');
  return (
    /^(?:###\s+)?Clip\s+\d+(?:\s*[:—–(-])/im.test(normalized) &&
    /\*\*Voice-?over:\*\*/im.test(normalized)
  );
}

export function parseProductionStoryboardMarkdown(rawMarkdown: string): HistoryItem {
  const normalized = rawMarkdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');

  let platform = 'TikTok';
  let format: StoryFormat = 'short';
  let generationMode: 'image' | 'video' = 'image';
  let videoWorkflow: 'standard' | 'i2v' | undefined;
  let targetVideoDuration: number | undefined;
  let estimatedTotalDuration = 0;

  const styleProfile: StyleProfile = {
    artStyle: '',
    colorPalette: '',
    lighting: '',
    eraAndSetting: '',
  };
  const characterSheet: Record<string, string> = {};
  const locationSheet: Record<string, string> = {};
  const assumptions: string[] = [];
  const narratorScriptLines: string[] = [];
  const scenes: Scene[] = [];

  let hasThumbnail = false;
  const thumbnailDraft: Partial<ThumbnailData> = {
    heroMoment: 'Key story turning point',
    expression: 'intense, emotionally charged expression',
    bgDescription: 'atmospheric story environment with strong depth contrast',
    accentColor: 'amber',
    hookText: 'THE UNSEEN TRUTH',
    fontStyle: 'bold editorial sans-serif',
    compiledPrompt: '',
    cleanPlatePrompt: '',
  };

  let hasCta = false;
  const ctaDraft: Partial<CtaPromptData> = {
    platform: 'tiktok',
    modality: 'image',
    questionText: 'What would you do in this situation?',
    engagementType: 'question',
    compiledPrompt: '',
    cleanPlatePrompt: '',
  };

  type TopSection =
    | 'header'
    | 'style'
    | 'characters'
    | 'locations'
    | 'assumptions'
    | 'script'
    | 'breakdown'
    | 'thumbnail'
    | 'cta';

  let section: TopSection = 'header';
  let currentScene: Scene | null = null;
  let readingNarratorLine = false;
  let tableHeaders: string[] = [];

  const flushScene = () => {
    if (!currentScene) return;
    if (currentScene.beats.length === 0 && currentScene.narratorLine) {
      currentScene.beats.push({
        beatIndex: 1,
        textSpan: currentScene.narratorLine,
        imagePrompt: currentScene.videoPrompt || currentScene.startFramePrompt || currentScene.narratorLine,
        estimatedSeconds: currentScene.estimatedSeconds || 3,
      });
    }
    const beatSum = currentScene.beats.reduce((sum, b) => sum + (b.estimatedSeconds || 0), 0);
    if (!currentScene.estimatedSeconds && beatSum > 0) {
      currentScene.estimatedSeconds = Math.round(beatSum * 10) / 10;
    }
    scenes.push(currentScene);
    currentScene = null;
    readingNarratorLine = false;
    tableHeaders = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const line = rawLine.trim();

    // Major ## sections
    if (/^##\s+Visual Style Profile\b/i.test(line)) {
      flushScene();
      section = 'style';
      continue;
    }
    if (/^##\s+Character Continuity Sheet\b/i.test(line)) {
      flushScene();
      section = 'characters';
      continue;
    }
    if (/^##\s+Location Continuity Sheet\b/i.test(line)) {
      flushScene();
      section = 'locations';
      continue;
    }
    if (/^##\s+Story Bible Assumptions\b/i.test(line)) {
      flushScene();
      section = 'assumptions';
      continue;
    }
    if (/^##\s+Complete Narrator Script\b/i.test(line)) {
      flushScene();
      section = 'script';
      continue;
    }
    if (/^##\s+Director Shot List Breakdown\b/i.test(line)) {
      flushScene();
      section = 'breakdown';
      continue;
    }
    if (/^##\s+Production Cover\s*&\s*Hero Thumbnail\b/i.test(line)) {
      flushScene();
      section = 'thumbnail';
      hasThumbnail = true;
      continue;
    }
    if (/^##\s+Story-Adaptive Call-to-Action Outro Prompt\b/i.test(line)) {
      flushScene();
      section = 'cta';
      hasCta = true;
      continue;
    }

    if (section === 'header') {
      const platMatch = line.match(/^\*\*Platform\*\*:\s*(.+)$/i);
      if (platMatch) {
        const parsed = parsePlatformAndFormat(platMatch[1]);
        platform = parsed.platform;
        format = parsed.format;
        continue;
      }
      const modeMatch = line.match(/^\*\*Generation Mode\*\*:\s*(.+)$/i);
      if (modeMatch) {
        const modeVal = modeMatch[1];
        if (/text to video/i.test(modeVal)) {
          generationMode = 'video';
          videoWorkflow = /flow i2v/i.test(modeVal) ? 'i2v' : 'standard';
          const clipSecMatch = modeVal.match(/~?(\d+)\s*s\s*clips?/i);
          if (clipSecMatch) {
            targetVideoDuration = parseInt(clipSecMatch[1], 10);
          }
        } else {
          generationMode = 'image';
        }
        continue;
      }
      const durMatch = line.match(/^\*\*Estimated Duration\*\*:\s*(.+)$/i);
      if (durMatch) {
        estimatedTotalDuration = parseDurationText(durMatch[1]);
        continue;
      }
      continue;
    }

    if (section === 'style') {
      const kv = line.match(/^-\s+\*\*(.+?)\*\*:\s*(.+)$/);
      if (kv) {
        const key = kv[1].trim().toLowerCase();
        const val = kv[2].trim();
        if (key === 'art style') styleProfile.artStyle = val;
        else if (key === 'color palette') styleProfile.colorPalette = val;
        else if (key === 'lighting') styleProfile.lighting = val;
        else if (key === 'era & setting') styleProfile.eraAndSetting = val;
        else if (key === 'lens & film stock') styleProfile.lensAndFilmStock = val;
      }
      continue;
    }

    if (section === 'characters') {
      const kv = line.match(/^-\s+\*\*(.+?)\*\*:\s*(.+)$/);
      if (kv) {
        characterSheet[kv[1].trim()] = kv[2].trim();
      }
      continue;
    }

    if (section === 'locations') {
      const kv = line.match(/^-\s+\*\*(.+?)\*\*:\s*(.+)$/);
      if (kv) {
        locationSheet[kv[1].trim()] = kv[2].trim();
      }
      continue;
    }

    if (section === 'assumptions') {
      const item = line.match(/^-\s+(.+)$/);
      if (item) {
        assumptions.push(item[1].trim());
      }
      continue;
    }

    if (section === 'script') {
      if (line.startsWith('>')) {
        narratorScriptLines.push(line.replace(/^>\s*/, '').trim());
      } else if (line && narratorScriptLines.length > 0) {
        narratorScriptLines.push(line);
      }
      continue;
    }

    if (section === 'breakdown') {
      const sceneHeaderMatch = line.match(/^###\s+SCENE\s+([IVXLCDM]+|\d+)(?:\s*\(([^)]+)\))?/i);
      if (sceneHeaderMatch) {
        flushScene();
        const parsedIdx = parseRomanOrInt(sceneHeaderMatch[1]);
        const prevMax = scenes.reduce((max, s) => Math.max(max, s.index), 0);
        const sceneIndex = parsedIdx && parsedIdx > prevMax ? parsedIdx : scenes.length + 1;
        const sceneSec = sceneHeaderMatch[2] ? parseDurationText(sceneHeaderMatch[2]) : 0;
        currentScene = {
          index: sceneIndex,
          narratorLine: '',
          estimatedSeconds: sceneSec,
          beats: [],
        };
        readingNarratorLine = false;
        tableHeaders = [];
        continue;
      }

      if (!currentScene) continue;

      if (/^\*\*Narrator Line\*\*:/i.test(line)) {
        const inlineRest = line.replace(/^\*\*Narrator Line\*\*:\s*/i, '').trim();
        if (inlineRest) {
          currentScene.narratorLine = stripQuotes(inlineRest);
          readingNarratorLine = false;
        } else {
          readingNarratorLine = true;
        }
        continue;
      }

      if (/^####\s+AI Video Generation Prompt/i.test(line)) {
        readingNarratorLine = false;
        const { content, nextIndex } = extractFencedBlock(lines, i + 1);
        if (content) {
          currentScene.videoPrompt = content;
        }
        i = nextIndex;
        continue;
      }

      if (/^####\s+Start Frame Keyframe Prompt/i.test(line)) {
        readingNarratorLine = false;
        const { content, nextIndex } = extractFencedBlock(lines, i + 1);
        if (content) {
          currentScene.startFramePrompt = content;
        }
        i = nextIndex;
        continue;
      }

      if (line.startsWith('|')) {
        readingNarratorLine = false;
        const cells = line
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());

        // Separator row e.g. | :--- | :--- |
        if (cells.every((c) => /^:?-{2,}:?$/.test(c))) {
          continue;
        }

        // Table header row
        if (cells[0] && /^beat$/i.test(cells[0])) {
          tableHeaders = cells.map((h) => h.toLowerCase());
          continue;
        }

        if (tableHeaders.length > 0 && cells.length >= 2) {
          const getCol = (prefixes: string[]): string => {
            const idx = tableHeaders.findIndex((h) => prefixes.some((p) => h.includes(p)));
            return idx >= 0 && idx < cells.length ? cells[idx] : '';
          };

          const beatNumMatch = (getCol(['beat']) || '').match(/(\d+)/);
          const beatIndex = beatNumMatch ? parseInt(beatNumMatch[1], 10) : currentScene.beats.length + 1;
          const durationVal = parseDurationText(getCol(['duration'])) || 2;
          const shotType = getCol(['shot size', 'shot']) || undefined;
          const cameraAngle = getCol(['angle']) || undefined;
          const cameraMovement = getCol(['movement']) || undefined;
          const textSpan = stripQuotes(getCol(['spoken words', 'spoken', 'narration']));
          const startFramePrompt = getCol(['start frame']) || undefined;
          const flowMotionPrompt = getCol(['flow motion', 'motion prompt']) || undefined;
          const visualPrompt = getCol(['visual image prompt', 'visual video prompt', 'visual prompt', 'prompt']);

          const beat: Beat = {
            beatIndex,
            textSpan,
            imagePrompt: flowMotionPrompt || visualPrompt || startFramePrompt || '',
            estimatedSeconds: durationVal,
            shotType,
            cameraAngle,
            cameraMovement,
            ...(startFramePrompt ? { startFramePrompt } : {}),
            ...(flowMotionPrompt ? { i2vMotionPrompt: flowMotionPrompt } : {}),
          };
          currentScene.beats.push(beat);
        }
        continue;
      }

      if (readingNarratorLine) {
        if (!line) {
          if (currentScene.narratorLine) {
            readingNarratorLine = false;
          }
        } else {
          currentScene.narratorLine = currentScene.narratorLine
            ? `${currentScene.narratorLine} ${stripQuotes(line)}`.trim()
            : stripQuotes(line);
        }
      }
      continue;
    }

    if (section === 'thumbnail') {
      const kv = line.match(/^-\s+\*\*(.+?)\*\*:\s*(.+)$/);
      if (kv) {
        const key = kv[1].trim().toLowerCase();
        const val = kv[2].trim();
        if (key === 'aspect ratio') {
          thumbnailDraft.aspectRatio = val.includes('16:9') ? '16:9' : '9:16';
        } else if (key === 'curiosity hook') {
          thumbnailDraft.hookText = stripQuotes(val);
        } else if (key === 'typography style') {
          thumbnailDraft.fontStyle = val;
        }
        continue;
      }
      if (/^###\s+Production Thumbnail Prompt/i.test(line)) {
        const { content, nextIndex } = extractFencedBlock(lines, i + 1);
        if (content) thumbnailDraft.compiledPrompt = content;
        i = nextIndex;
        continue;
      }
      if (/^###\s+Clean Plate Prompt/i.test(line)) {
        const { content, nextIndex } = extractFencedBlock(lines, i + 1);
        if (content) thumbnailDraft.cleanPlatePrompt = content;
        i = nextIndex;
        continue;
      }
      continue;
    }

    if (section === 'cta') {
      const kv = line.match(/^-\s+\*\*(.+?)\*\*:\s*(.+)$/);
      if (kv) {
        const key = kv[1].trim().toLowerCase();
        const val = kv[2].trim();
        if (key === 'platform') {
          const lowerP = val.toLowerCase();
          const ctaPlat: CtaPlatform = lowerP.includes('youtube')
            ? 'youtube_shorts'
            : lowerP.includes('tiktok')
              ? 'tiktok'
              : 'general';
          ctaDraft.platform = ctaPlat;
        } else if (key === 'modality') {
          ctaDraft.modality = /video/i.test(val) ? 'video' : 'image';
        } else if (key === 'intrigue question') {
          ctaDraft.questionText = stripQuotes(val);
        } else if (key === 'engagement focus') {
          const lowerE = val.toLowerCase();
          const focus: CtaEngagementType =
            lowerE === 'follow_subscribe' || lowerE === 'dilemma' ? lowerE : 'question';
          ctaDraft.engagementType = focus;
        }
        continue;
      }
      if (/^###\s+Production CTA Prompt/i.test(line)) {
        const { content, nextIndex } = extractFencedBlock(lines, i + 1);
        if (content) ctaDraft.compiledPrompt = content;
        i = nextIndex;
        continue;
      }
      if (/^###\s+Clean Plate CTA Prompt/i.test(line)) {
        const { content, nextIndex } = extractFencedBlock(lines, i + 1);
        if (content) ctaDraft.cleanPlatePrompt = content;
        i = nextIndex;
        continue;
      }
    }
  }

  flushScene();

  if (scenes.length === 0) {
    throw new Error('Could not find any scenes or shot tables in this Markdown storyboard.');
  }

  const computedTotalDuration = Math.round(
    scenes.reduce((sum, s) => sum + (s.estimatedSeconds || 0), 0) * 10
  ) / 10;
  const totalDurationSeconds = estimatedTotalDuration > 0 ? estimatedTotalDuration : computedTotalDuration;

  const fullStoryText = (
    narratorScriptLines.join(' ').trim() ||
    scenes.map((s) => s.narratorLine).filter(Boolean).join(' ').trim()
  ).trim();

  const storyTitle = extractStoryTitle(fullStoryText || 'Imported Storyboard');

  const thumbnail: ThumbnailData | undefined =
    hasThumbnail && (thumbnailDraft.compiledPrompt || thumbnailDraft.cleanPlatePrompt)
      ? {
          heroMoment: thumbnailDraft.heroMoment || 'Key story turning point',
          expression: thumbnailDraft.expression || 'intense, emotionally charged expression',
          bgDescription: thumbnailDraft.bgDescription || 'atmospheric story environment',
          accentColor: thumbnailDraft.accentColor || 'amber',
          hookText: thumbnailDraft.hookText || 'THE UNSEEN TRUTH',
          fontStyle: thumbnailDraft.fontStyle || 'bold editorial sans-serif',
          compiledPrompt: thumbnailDraft.compiledPrompt || thumbnailDraft.cleanPlatePrompt || '',
          cleanPlatePrompt: thumbnailDraft.cleanPlatePrompt || thumbnailDraft.compiledPrompt || '',
          aspectRatio: thumbnailDraft.aspectRatio || (format === 'long' ? '16:9' : '9:16'),
          targetPlatform: platform,
        }
      : undefined;

  const ctaPrompt: CtaPromptData | undefined =
    hasCta && (ctaDraft.compiledPrompt || ctaDraft.cleanPlatePrompt)
      ? {
          questionText: ctaDraft.questionText || 'What do you think happened next?',
          engagementType: ctaDraft.engagementType || 'question',
          platform: ctaDraft.platform || 'tiktok',
          modality: ctaDraft.modality || 'image',
          aspectRatio: format === 'long' ? '16:9' : '9:16',
          compiledPrompt: ctaDraft.compiledPrompt || ctaDraft.cleanPlatePrompt || '',
          cleanPlatePrompt: ctaDraft.cleanPlatePrompt || ctaDraft.compiledPrompt || '',
        }
      : undefined;

  const result: StoryGenerationResult = {
    title: storyTitle,
    totalDurationSeconds,
    styleProfile: {
      artStyle: styleProfile.artStyle || 'Cinematic storyboard visual style',
      colorPalette: styleProfile.colorPalette || 'Balanced cinematic contrast',
      lighting: styleProfile.lighting || 'Atmospheric directional lighting',
      eraAndSetting: styleProfile.eraAndSetting || 'Grounded narrative setting',
      ...(styleProfile.lensAndFilmStock ? { lensAndFilmStock: styleProfile.lensAndFilmStock } : {}),
    },
    characterSheet,
    locationSheet,
    scenes,
    generationMode,
    ...(videoWorkflow ? { videoWorkflow } : {}),
    ...(targetVideoDuration ? { targetVideoDuration } : {}),
    ...(thumbnail ? { thumbnail } : {}),
    ...(ctaPrompt ? { ctaPrompt } : {}),
    ...(assumptions.length > 0 ? { assumptions } : {}),
    timingSource: 'actual',
  };

  const request: GenerateStoryRequest = {
    story: fullStoryText || storyTitle,
    characterStyle: styleProfile.artStyle || '',
    format,
    platform,
    durationMode: 'automatic',
    generationMode,
    ...(videoWorkflow ? { videoWorkflow } : {}),
    ...(targetVideoDuration ? { targetVideoDuration } : {}),
    beatMode: 'automatic',
  };

  return {
    id: `story_md_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    timestamp: Date.now(),
    storyTitle,
    request,
    result,
  };
}

export function parseMarkdownFileToHistoryItem(rawText: string): HistoryItem {
  const cleaned = rawText.replace(/^\uFEFF/, '');
  if (isProductionStoryboardMarkdown(cleaned)) {
    return parseProductionStoryboardMarkdown(cleaned);
  }
  if (isClipManuscriptMarkdown(cleaned)) {
    const parsedScript = parseManuscriptMarkdown(cleaned);
    const fullStory = parsedScript.clips.map((c) => c.voiceOver).join(' ').trim() || parsedScript.title;
    const request: GenerateStoryRequest = {
      story: cleaned,
      characterStyle: parsedScript.storyResult.styleProfile.artStyle,
      format: parsedScript.format,
      platform: parsedScript.format === 'long' ? 'YouTube' : 'TikTok',
      durationMode: 'preset',
      durationSeconds: parsedScript.totalDurationSeconds || 48,
      generationMode: parsedScript.generationMode,
      targetVideoDuration: parsedScript.storyResult.targetVideoDuration || 4,
      beatMode: 'automatic',
    };
    return {
      id: `story_md_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      timestamp: Date.now(),
      storyTitle: parsedScript.title || extractStoryTitle(fullStory),
      request,
      result: parsedScript.storyResult,
    };
  }
  throw new Error(
    'Unrecognized Markdown format. Please select a StoryFrame .json backup or an exported StoryFrame .md storyboard file.'
  );
}
