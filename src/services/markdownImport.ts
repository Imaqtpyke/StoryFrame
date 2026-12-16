import {
  Beat,
  GenerateStoryRequest,
  HistoryItem,
  Scene,
  StoryFormat,
  StoryGenerationResult,
  StyleProfile,
} from '../types';
import { extractStoryTitle } from './historyStorage';

function stripWrappingQuotesAndTicks(value: string): string {
  let trimmed = (value || '').trim();
  if (
    (trimmed.startsWith('`') && trimmed.endsWith('`') && trimmed.length >= 2)
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith('“') && trimmed.endsWith('”'))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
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

export function parseProductionStoryboardMarkdown(rawMarkdown: string): HistoryItem {
  const normalized = rawMarkdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');

  let platform = 'TikTok';
  let format: StoryFormat = 'short';
  let generationMode: 'image' | 'video' = 'image';
  let videoWorkflow: 'standard' | 'i2v' | undefined;
  let targetVideoDuration: number | undefined;
  let estimatedTotalDuration = 0;
  let yearStampSetting: boolean | undefined;

  const styleProfile: StyleProfile = {
    artStyle: '',
    colorPalette: '',
    lighting: '',
    eraAndSetting: '',
  };
  const characterSheet: Record<string, string> = {};
  const locationSheet: Record<string, string> = {};
  const narratorScriptLines: string[] = [];
  const scenes: Scene[] = [];

  type TopSection =
    | 'header'
    | 'style'
    | 'characters'
    | 'locations'
    | 'script'
    | 'breakdown'
    | 'other';

  let section: TopSection = 'header';
  let currentScene: Scene | null = null;
  let currentBeat: Beat | null = null;
  let readingNarratorLine = false;
  let tableHeaders: string[] = [];

  const flushBeat = () => {
    if (currentScene && currentBeat) {
      if (!currentBeat.imagePrompt && currentBeat.i2vMotionPrompt) {
        currentBeat.imagePrompt = currentBeat.i2vMotionPrompt;
      } else if (!currentBeat.imagePrompt && currentBeat.startFramePrompt) {
        currentBeat.imagePrompt = currentBeat.startFramePrompt;
      }
      currentScene.beats.push(currentBeat);
      currentBeat = null;
    }
  };

  const flushScene = () => {
    flushBeat();
    if (!currentScene) return;
    if (currentScene.beats.length === 0 && currentScene.narratorLine) {
      currentScene.beats.push({
        beatIndex: 1,
        textSpan: currentScene.narratorLine,
        imagePrompt: currentScene.narratorLine,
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
    const line = lines[i].trim();

    if (/^##\s+Visual Style Profile\b/i.test(line)) {
      flushScene();
      section = 'style';
      continue;
    }
    if (/^##\s+(?:Cast|Character)\s+Continuity Sheet\b/i.test(line)) {
      flushScene();
      section = 'characters';
      continue;
    }
    if (/^##\s+Location Continuity Sheet\b/i.test(line)) {
      flushScene();
      section = 'locations';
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
    if (/^##\s+/.test(line)) {
      flushScene();
      section = 'other';
      continue;
    }

    if (section === 'header') {
      const platMatch = line.match(/^(?:-\s+)?\*\*Platform:?\*\*:?\s*(.+)$/i);
      if (platMatch) {
        const parsed = parsePlatformAndFormat(platMatch[1]);
        platform = parsed.platform;
        format = parsed.format;
        continue;
      }
      const modeMatch = line.match(/^(?:-\s+)?\*\*(?:Generation\s+)?Mode:?\*\*:?\s*(.+)$/i);
      if (modeMatch) {
        const modeVal = modeMatch[1];
        if (/text to video/i.test(modeVal)) {
          generationMode = 'video';
          videoWorkflow = /flow i2v|start frame \+ motion/i.test(modeVal) ? 'i2v' : 'standard';
          const clipSecMatch = modeVal.match(/~?(\d+)\s*s\s*clips?/i);
          if (clipSecMatch) {
            targetVideoDuration = parseInt(clipSecMatch[1], 10);
          }
        } else {
          generationMode = 'image';
        }
        continue;
      }
      const clipDurMatch = line.match(/^(?:-\s+)?\*\*Clip Duration:?\*\*:?\s*(\d+)\s*s/i);
      if (clipDurMatch) {
        targetVideoDuration = parseInt(clipDurMatch[1], 10);
        continue;
      }
      const durMatch = line.match(/^(?:-\s+)?\*\*(?:Estimated|Total) Duration:?\*\*:?\s*(.+)$/i);
      if (durMatch) {
        estimatedTotalDuration = parseDurationText(durMatch[1]);
        continue;
      }
      const ysMatch = line.match(/^(?:-\s+)?\*\*Year Stamp:?\*\*:?\s*(.+)$/i);
      if (ysMatch) {
        yearStampSetting = !/^(?:off|false|no)$/i.test(ysMatch[1].trim());
        continue;
      }
      continue;
    }

    if (section === 'style') {
      const kv = line.match(/^-\s+\*\*(.+?):?\*\*:?\s*(.+)$/);
      if (kv) {
        const key = kv[1].replace(/:$/, '').trim().toLowerCase();
        const val = kv[2].trim();
        if (key === 'art style') styleProfile.artStyle = val;
        else if (key === 'color palette') styleProfile.colorPalette = val;
        else if (key === 'lighting') styleProfile.lighting = val;
        else if (key === 'era') styleProfile.era = val;
        else if (key === 'setting') styleProfile.setting = val;
        else if (key === 'era & setting' || key === 'era and setting') {
          styleProfile.eraAndSetting = val;
        }
      }
      continue;
    }

    if (section === 'characters') {
      const kv = line.match(/^-\s+\*\*(.+?):?\*\*:?\s*(.+)$/);
      if (kv) {
        characterSheet[kv[1].replace(/:$/, '').trim()] = kv[2].trim();
      }
      continue;
    }

    if (section === 'locations') {
      const kv = line.match(/^-\s+\*\*(.+?):?\*\*:?\s*(.+)$/);
      if (kv) {
        locationSheet[kv[1].replace(/:$/, '').trim()] = kv[2].trim();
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

      // Beat heading formats:
      // #### Beat 1 (1.7s) (Medium Shot · eye-level · Static)
      // #### Beat 1 (Medium Shot · eye-level · Smooth Push-In)
      const beatHeaderMatch = line.match(
        /^####\s+Beat\s+(\d+)(?:\s*\(([^)]+)\))?(?:\s*\(([^)]+)\))?/i
      );
      if (beatHeaderMatch) {
        flushBeat();
        readingNarratorLine = false;
        const beatIndex = parseInt(beatHeaderMatch[1], 10) || currentScene.beats.length + 1;
        const parenOne = (beatHeaderMatch[2] || '').trim();
        const parenTwo = (beatHeaderMatch[3] || '').trim();
        let parsedDuration = 0;
        let rawMeta = '';

        if (parenOne && /^\d+(?:\.\d+)?\s*s$/i.test(parenOne)) {
          parsedDuration = parseDurationText(parenOne);
          rawMeta = parenTwo;
        } else {
          rawMeta = [parenOne, parenTwo].filter(Boolean).join(' · ');
        }

        const metaParts = rawMeta
          .split('·')
          .map((p) => p.trim())
          .filter(Boolean);
        currentBeat = {
          beatIndex,
          textSpan: currentScene.narratorLine || '',
          imagePrompt: '',
          estimatedSeconds: parsedDuration > 0 ? parsedDuration : currentScene.estimatedSeconds || targetVideoDuration || 3,
          shotType: metaParts[0] || undefined,
          cameraAngle: metaParts[1] || undefined,
          cameraMovement: metaParts[2] || undefined,
        };
        continue;
      }

      if (currentBeat) {
        const kv = line.match(/^-\s+\*\*(.+?):?\*\*:?\s*(.+)$/);
        if (kv) {
          const key = kv[1].replace(/:$/, '').trim().toLowerCase();
          const val = stripWrappingQuotesAndTicks(kv[2]);
          if (key.includes('voiceover')) {
            currentBeat.textSpan = val;
          } else if (key === 'claim') {
            currentBeat.claimText = val;
          } else if (key === 'proof') {
            const isSym = /\(symbolic\)\s*$/i.test(val);
            const cleanedProof = val.replace(/\s*\(symbolic\)\s*$/i, '').trim();
            currentBeat.proofElements = cleanedProof
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);
            if (isSym) currentBeat.proofSymbolic = true;
          } else if (key === 'year stamp') {
            currentBeat.yearStamp = val;
          } else if (key === 'overlay text') {
            const ovMatch = val.match(/^(.+?)\s*\(([^,]+),\s*([^,]+),\s*(\d+(?:\.\d+)?)\s*s?\)$/i);
            if (ovMatch) {
              currentBeat.overlayText = {
                text: ovMatch[1].trim(),
                suggestedFont: ovMatch[2].trim(),
                position: ovMatch[3].trim() === 'upper_third' ? 'upper_third' : 'upper_third',
                duration: parseFloat(ovMatch[4]) || currentBeat.estimatedSeconds || 2,
              };
            }
          } else if (key.includes('start frame')) {
            currentBeat.startFramePrompt = val;
          } else if (key.includes('flow motion')) {
            currentBeat.i2vMotionPrompt = val;
            currentBeat.imagePrompt = val;
          } else if (key === 'prompt') {
            currentBeat.imagePrompt = val;
          }
          continue;
        }
      }

      if (/^(?:>\s*)?\*\*(?:Narrator Line|Narration):?\*\*:?/i.test(line)) {
        const inlineRest = line.replace(/^(?:>\s*)?\*\*(?:Narrator Line|Narration):?\*\*:?\s*/i, '').trim();
        if (inlineRest) {
          currentScene.narratorLine = stripWrappingQuotesAndTicks(inlineRest);
          readingNarratorLine = false;
        } else {
          readingNarratorLine = true;
        }
        continue;
      }

      // Legacy Markdown table format fallback
      if (line.startsWith('|')) {
        readingNarratorLine = false;
        const cells = line
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());

        if (cells.every((c) => /^:?-{2,}:?$/.test(c))) {
          continue;
        }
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
          const durationVal = parseDurationText(getCol(['duration'])) || 3;
          const shotType = getCol(['shot size', 'shot']) || undefined;
          const cameraAngle = getCol(['angle']) || undefined;
          const cameraMovement = getCol(['movement']) || undefined;
          const textSpan = stripWrappingQuotesAndTicks(getCol(['spoken words', 'spoken', 'narration']));
          const startFramePrompt = getCol(['start frame']) || undefined;
          const flowMotionPrompt = getCol(['flow motion', 'motion prompt']) || undefined;
          const visualPrompt = getCol(['visual image prompt', 'visual video prompt', 'visual prompt', 'prompt']);

          currentScene.beats.push({
            beatIndex,
            textSpan,
            imagePrompt: flowMotionPrompt || visualPrompt || startFramePrompt || '',
            estimatedSeconds: durationVal,
            shotType,
            cameraAngle,
            cameraMovement,
            ...(startFramePrompt ? { startFramePrompt } : {}),
            ...(flowMotionPrompt ? { i2vMotionPrompt: flowMotionPrompt } : {}),
          });
        }
        continue;
      }

      if (readingNarratorLine) {
        if (!line) {
          if (currentScene.narratorLine) readingNarratorLine = false;
        } else {
          currentScene.narratorLine = currentScene.narratorLine
            ? `${currentScene.narratorLine} ${stripWrappingQuotesAndTicks(line)}`.trim()
            : stripWrappingQuotesAndTicks(line);
        }
      }
    }
  }

  flushScene();

  if (scenes.length === 0) {
    throw new Error('Could not find any scenes or beats in this Markdown storyboard.');
  }

  const computedTotalDuration =
    Math.round(scenes.reduce((sum, s) => sum + (s.estimatedSeconds || 0), 0) * 10) / 10;
  const totalDurationSeconds = estimatedTotalDuration > 0 ? estimatedTotalDuration : computedTotalDuration;

  const fullStoryText = (
    narratorScriptLines.join(' ').trim() ||
    scenes.map((s) => s.narratorLine).filter(Boolean).join(' ').trim()
  ).trim();

  const storyTitle = extractStoryTitle(fullStoryText || 'Imported Storyboard');

  const derivedEra = (styleProfile.era || '').trim();
  const derivedSetting = (
    styleProfile.setting ||
    Object.keys(locationSheet).join(', ') ||
    styleProfile.eraAndSetting ||
    'Grounded narrative setting'
  ).trim();
  const combinedEraSetting =
    [derivedEra, derivedSetting].filter(Boolean).join('; ') || 'Grounded narrative setting';

  const result: StoryGenerationResult = {
    title: storyTitle,
    totalDurationSeconds,
    styleProfile: {
      artStyle: styleProfile.artStyle || 'Cinematic storyboard visual style',
      colorPalette: styleProfile.colorPalette || 'Balanced cinematic contrast',
      lighting: styleProfile.lighting || 'Atmospheric directional lighting',
      ...(derivedEra ? { era: derivedEra } : {}),
      setting: derivedSetting,
      eraAndSetting: styleProfile.eraAndSetting || combinedEraSetting,
    },
    characterSheet,
    locationSheet,
    scenes,
    generationMode,
    ...(videoWorkflow ? { videoWorkflow } : {}),
    ...(targetVideoDuration ? { targetVideoDuration } : {}),
    ...(yearStampSetting !== undefined ? { yearStamp: yearStampSetting } : {}),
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
    ...(yearStampSetting !== undefined ? { yearStamp: yearStampSetting } : {}),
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
  throw new Error(
    'Unrecognized Markdown format. Please select a StoryFrame .json backup or an exported StoryFrame .md storyboard file.'
  );
}
