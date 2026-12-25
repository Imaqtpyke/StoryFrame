import type { Beat, StoryGenerationResult } from '../types';
import { inferSceneMoodFromText, inferThemeFromMarkdownOrStyle } from './markdownParser';
import {
  BACKDROP_3D_MODES,
  CAMERA_MOVES,
  MOTION_TEMPLATE_CATALOG,
  MOTION_TEMPLATE_IDS,
  TRANSITION_TYPES,
  type AspectRatioMode,
  type Backdrop3DMode,
  type CameraMove,
  type MotionTemplateId,
  type SfxType,
  type StylePresetId,
  type TransitionType,
  type VideoStudioBeat,
  type VideoStudioProject,
  type WordTimestamp,
} from './types';

export const DEFAULT_HEADLINE_MAX_WORDS = 9;
export const DEFAULT_SUBLINE_MAX_WORDS = 18;
export const DEFAULT_MIN_BEAT_SEC = 1.5;
export const DEFAULT_MAX_BEAT_SEC = 10;

export function clampWordCount(text: string, maxWords: number): string {
  const cleaned = (text || '').replace(/[\u2013\u2014]/g, ' - ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  const words = cleaned.split(' ');
  if (words.length <= maxWords) return cleaned;
  return words.slice(0, maxWords).join(' ');
}

export function extractStatCandidate(text: string): { value: string; label: string } | null {
  const currencyMatch = text.match(/\$[\d,]+(?:\.\d+)?[KMBkmb]?/);
  if (currencyMatch) {
    return { value: currencyMatch[0], label: 'Reported Figure' };
  }
  const percentMatch = text.match(/\d+(?:\.\d+)?%/);
  if (percentMatch) {
    return { value: percentMatch[0], label: 'Measured Rate' };
  }
  const yearMatch = text.match(/\b(1[6-9]\d{2}|20\d{2})\b/);
  if (yearMatch) {
    return { value: yearMatch[0], label: 'Timeline Marker' };
  }
  const numberUnitMatch = text.match(/\b(\d[\d,]*(?:\.\d+)?)\s*(hours?|days?|years?|minutes?|seconds?|million|billion|users?|steps?|times?|countr(?:y|ies)|cit(?:y|ies)|customers?|creators?|buyers?|clients?|teams?|x)\b/i);
  if (numberUnitMatch) {
    return {
      value: `${numberUnitMatch[1]}`,
      label: numberUnitMatch[2].toUpperCase().slice(0, 1) + numberUnitMatch[2].slice(1).toLowerCase(),
    };
  }
  return null;
}

export function splitHeadlineAndSubline(narration: string): { headline: string; subline: string } {
  const cleaned = (narration || '').replace(/[\u2013\u2014]/g, ' - ').replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return { headline: 'Opening Frame', subline: 'Add narration or card copy to animate this beat.' };
  }
  const sentenceParts = cleaned.split(/(?<=[.!?])\s+/).filter(Boolean);
  const firstSentence = sentenceParts[0] || cleaned;
  const words = firstSentence.split(' ');
  const headline = clampWordCount(words.slice(0, Math.min(7, words.length)).join(' '), DEFAULT_HEADLINE_MAX_WORDS);
  const remaining =
    sentenceParts.length > 1
      ? sentenceParts.slice(1).join(' ')
      : words.length > 7
        ? words.slice(7).join(' ')
        : '';
  const subline = clampWordCount(remaining, DEFAULT_SUBLINE_MAX_WORDS);
  return { headline, subline };
}

export function buildItemsFromNarration(narration: string, headline: string): string[] {
  const cleaned = (narration || '').replace(/[\u2013\u2014]/g, ' - ').trim();
  const clauses = cleaned
    .split(/[.;:,]\s+/)
    .map((part) => clampWordCount(part, 7))
    .filter((part) => part.length > 2);
  if (clauses.length >= 2) {
    return clauses.slice(0, 4);
  }
  return [
    clampWordCount(headline, 6) || 'Key Beat Highlight',
    'Visual motion locked to narration',
    'Ready for media or 3D backdrop',
  ];
}

export function buildWordTimingsFromText(text: string, durationSec: number): WordTimestamp[] {
  const safeDuration = Math.max(0.5, durationSec);
  const words = (text || '')
    .replace(/[\u2013\u2014]/g, ' - ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  if (words.length === 0) return [];

  // Weight each word slightly by length plus punctuation pause so karaoke pacing feels natural.
  const weights = words.map((word) => {
    const base = Math.max(2, word.replace(/[^\p{L}\p{N}]/gu, '').length);
    const pause = /[.!?]$/.test(word) ? 2.4 : /[,;:]$/.test(word) ? 1.4 : 0;
    return base + pause;
  });
  const totalWeight = weights.reduce((acc, w) => acc + w, 0) || words.length;
  const usableDuration = Math.max(0.4, safeDuration - 0.12);
  let cursor = 0.04;

  return words.map((word, idx) => {
    const span = (weights[idx] / totalWeight) * usableDuration;
    const startSec = Number(cursor.toFixed(3));
    const endSec = Number(Math.min(safeDuration, cursor + span).toFixed(3));
    cursor += span;
    return { word, startSec, endSec: Math.max(startSec + 0.04, endSec) };
  });
}

export interface KaraokeWordGroup {
  words: WordTimestamp[];
  startSec: number;
  endSec: number;
  activeWordIndex: number;
}

export function groupWordsForKaraoke(
  words: WordTimestamp[],
  localTimeSec: number,
  groupSize = 3
): KaraokeWordGroup | null {
  if (!words || words.length === 0) return null;
  const size = Math.max(2, Math.min(4, Math.round(groupSize)));
  let activeIdx = words.findIndex((w) => localTimeSec >= w.startSec && localTimeSec <= w.endSec);
  if (activeIdx === -1) {
    if (localTimeSec < words[0].startSec) {
      activeIdx = 0;
    } else if (localTimeSec > words[words.length - 1].endSec) {
      activeIdx = words.length - 1;
    } else {
      // Between words: select the previous completed word so captions do not flicker blank.
      for (let i = words.length - 1; i >= 0; i -= 1) {
        if (localTimeSec >= words[i].startSec) {
          activeIdx = i;
          break;
        }
      }
      if (activeIdx === -1) activeIdx = 0;
    }
  }

  const groupIndex = Math.floor(activeIdx / size);
  const startIdx = groupIndex * size;
  const slice = words.slice(startIdx, startIdx + size);
  if (slice.length === 0) return null;

  return {
    words: slice,
    startSec: slice[0].startSec,
    endSec: slice[slice.length - 1].endSec,
    activeWordIndex: activeIdx - startIdx,
  };
}

export function getDefaultSfxForTemplate(template: MotionTemplateId): SfxType {
  return MOTION_TEMPLATE_CATALOG.find((t) => t.id === template)?.defaultSfx ?? 'pop';
}

function chooseInitialTemplate(
  narration: string,
  index: number,
  total: number,
  hasMedia: boolean
): MotionTemplateId {
  const lower = narration.toLowerCase();
  if (index === total - 1 && total >= 3) return 'comment_follow_cta';
  if (hasMedia) return 'full_bleed_media';
  if (/(\$\d|\bdollars?\b|\brevenue\b|\bsales\b|\bprofit\b|\bearned\b|\bpayout\b|\bmrr\b|\barr\b|\bstripe\b)/.test(lower)) {
    return 'stripe_revenue';
  }
  if (/(\bnotif|\balerts?\b|\bping\b|\bmessages?\b|\binbox\b|\btexted\b|\breminder\b)/.test(lower)) {
    return 'notification_stack';
  }
  if (/(\bchecklist\b|\bsteps?\b|\brule\b|\bfirst\b|\bsecond\b|\bthird\b|\bdone\b|\bcomplete\b)/.test(lower)) {
    return 'checklist_progress';
  }
  if (/(\bcode\b|\bcommands?\b|\bterminal\b|\bprompt\b|\bscript\b|\binstall\b)/.test(lower)) {
    return 'terminal_typing';
  }
  if (/(\block\b|\bsecret\b|\bvault\b|\bhidden\b|\bprivate\b|\bunlock\b|\bsecurity\b)/.test(lower)) {
    return 'glass_vault_reveal';
  }
  if (/(\bbefore\b|\bafter\b|\bvs\.?\b|\bversus\b|\bcompare\b|\binstead\b|\breplace\b)/.test(lower)) {
    return 'split_before_after';
  }
  if (/(\bmap\b|\bcountr(y|ies)\b|\bcit(y|ies)\b|\bglobal\b|\bregion\b|\bworld\b|\busers?\b|\bmillion\b|\bpercent\b|%)/.test(lower)) {
    return 'map_stat_counter';
  }
  if (/\b(1[6-9]\d{2}|20\d{2})\b/.test(lower) || /\b\d+(?:\.\d+)?x\b/i.test(lower)) {
    return 'bold_stat_slam';
  }
  if (/(\bphone\b|\bapp\b|\bfeed\b|\bscroll\b|\btiktok\b|\bscreen\b|\bmobile\b)/.test(lower)) {
    return 'scrolling_mobile';
  }
  if (index === 0) return 'bold_stat_slam';
  const fallbackPool: MotionTemplateId[] = [
    'kinetic_quote',
    'notification_stack',
    'checklist_progress',
    'map_stat_counter',
    'glass_vault_reveal',
    'scrolling_mobile',
    'split_before_after',
  ];
  return fallbackPool[index % fallbackPool.length];
}

function pickAlternateTemplate(forbidden: Set<MotionTemplateId>, seedIndex: number): MotionTemplateId {
  for (let offset = 0; offset < MOTION_TEMPLATE_IDS.length; offset += 1) {
    const candidate = MOTION_TEMPLATE_IDS[(seedIndex + offset) % MOTION_TEMPLATE_IDS.length];
    if (!forbidden.has(candidate)) return candidate;
  }
  return MOTION_TEMPLATE_IDS[seedIndex % MOTION_TEMPLATE_IDS.length];
}

export function enforceMotionVariety(beats: VideoStudioBeat[]): VideoStudioBeat[] {
  const repaired = beats.map((b) => ({ ...b }));
  for (let i = 0; i < repaired.length; i += 1) {
    const current = repaired[i];
    const headline = clampWordCount(current.headline, DEFAULT_HEADLINE_MAX_WORDS);
    const subline = clampWordCount(current.subline, DEFAULT_SUBLINE_MAX_WORDS);
    const durationSec = Number(
      Math.max(DEFAULT_MIN_BEAT_SEC, Math.min(DEFAULT_MAX_BEAT_SEC, current.durationSec || 3)).toFixed(2)
    );

    let template = current.template;
    if (i >= 2 && repaired[i - 1].template === template && repaired[i - 2].template === template) {
      const forbidden = new Set<MotionTemplateId>([template, repaired[i - 1].template]);
      template = pickAlternateTemplate(forbidden, i + 3);
    }

    let cameraMove: CameraMove = current.cameraMove;
    if (i >= 2 && repaired[i - 1].cameraMove === cameraMove && repaired[i - 2].cameraMove === cameraMove) {
      cameraMove = CAMERA_MOVES[(i + 1) % CAMERA_MOVES.length];
    }

    let transition: TransitionType = current.transition;
    if (i >= 2 && repaired[i - 1].transition === transition && repaired[i - 2].transition === transition) {
      transition = TRANSITION_TYPES[(i + 1) % TRANSITION_TYPES.length];
    }

    const validBackdrop: Backdrop3DMode = BACKDROP_3D_MODES.includes(current.backdrop3D)
      ? current.backdrop3D
      : 'none';

    const captionWords =
      current.captionWords.length > 0 && Math.abs(durationSec - current.durationSec) < 0.05
        ? current.captionWords
        : buildWordTimingsFromText(current.narration || headline, durationSec);

    repaired[i] = {
      ...current,
      headline,
      subline,
      durationSec,
      template,
      cameraMove,
      transition,
      backdrop3D: validBackdrop,
      captionWords,
      items: current.items.slice(0, 5).map((item) => clampWordCount(item, 8)).filter(Boolean),
    };
  }
  return repaired;
}

export function detectStylePresetFromStoryboard(result: StoryGenerationResult): StylePresetId {
  const haystack = `${result.styleProfile?.artStyle ?? ''} ${result.styleProfile?.colorPalette ?? ''} ${result.styleProfile?.lighting ?? ''}`.toLowerCase();
  if (/(dark glass|obsidian|saas|emerald|neon)/.test(haystack)) {
    return 'dark_saas_glass';
  }
  if (/(warm|amber|vintage|sepia|editorial|candle|brass|parchment|golden)/.test(haystack)) {
    return 'warm_editorial';
  }
  if (/(bright|white|clean|pastel|minimal|daylight|studio light|paper)/.test(haystack)) {
    return 'minimal_clean_light';
  }
  if (/(documentary|noir|contrast|historical|archival|film|grit)/.test(haystack)) {
    return 'high_contrast_doc';
  }
  return 'dark_saas_glass';
}

export function inferStoryboardId(result: StoryGenerationResult): string {
  const title = (result.title || 'untitled').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32);
  const firstLine = (result.scenes[0]?.narratorLine || '').slice(0, 40);
  let hash = 0;
  const seed = `${result.title || ''}|${result.scenes.length}|${firstLine}`;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return `sb-${title || 'story'}-${hash.toString(16)}`;
}

function clampBeatDuration(beat: Beat, targetVideoDuration?: number): number {
  const raw = typeof beat.estimatedSeconds === 'number' && beat.estimatedSeconds > 0
    ? beat.estimatedSeconds
    : typeof targetVideoDuration === 'number' && targetVideoDuration > 0
      ? targetVideoDuration
      : 3.5;
  return Number(Math.max(2, Math.min(8, raw)).toFixed(2));
}

export function buildInitialProjectFromStoryboard(
  result: StoryGenerationResult,
  options?: {
    platform?: string;
    aspectRatio?: AspectRatioMode;
    storyboardId?: string;
    sourceMarkdown?: string;
  }
): VideoStudioProject {
  const platformLower = (options?.platform || '').toLowerCase();
  const inferredAspect: AspectRatioMode =
    options?.aspectRatio ??
    (/(youtube(?!.*short)|landscape|16:9|widescreen|long)/.test(platformLower) ? '16:9' : '9:16');

  const stylePreset = detectStylePresetFromStoryboard(result);
  const storyboardId = options?.storyboardId || inferStoryboardId(result);
  const styleHaystack = `${result.styleProfile?.artStyle ?? ''} ${result.styleProfile?.colorPalette ?? ''} ${result.styleProfile?.lighting ?? ''} ${options?.sourceMarkdown?.slice(0, 1800) ?? ''}`;
  const customTheme = inferThemeFromMarkdownOrStyle(styleHaystack, stylePreset);

  const flatPairs: Array<{ sceneIndex: number; beat: Beat }> = [];
  for (const scene of result.scenes || []) {
    if (scene.beats && scene.beats.length > 0) {
      for (const beat of scene.beats) {
        flatPairs.push({ sceneIndex: scene.index, beat });
      }
    } else if (scene.narratorLine) {
      flatPairs.push({
        sceneIndex: scene.index,
        beat: {
          beatIndex: 1,
          textSpan: scene.narratorLine,
          imagePrompt: scene.startFramePrompt || scene.narratorLine,
          estimatedSeconds: scene.estimatedSeconds || 4,
        },
      });
    }
  }

  const total = Math.max(1, flatPairs.length);
  const beats: VideoStudioBeat[] = flatPairs.map(({ sceneIndex, beat }, idx) => {
    const narration = (beat.textSpan || '').replace(/[\u2013\u2014]/g, ' - ').trim();
    const { headline, subline } = splitHeadlineAndSubline(narration);
    const stat = extractStatCandidate(narration);
    const durationSec = clampBeatDuration(beat, result.targetVideoDuration);
    const template = chooseInitialTemplate(narration, idx, total, false);
    const backdrop3D: Backdrop3DMode =
      stylePreset === 'dark_saas_glass' && (idx === 0 || template === 'glass_vault_reveal')
        ? 'neon_grid'
        : template === 'map_stat_counter'
          ? 'orbital_rings'
          : 'none';
    const sceneMood = inferSceneMoodFromText(
      `${narration} ${beat.imagePrompt || ''} ${beat.startFramePrompt || ''}`
    );

    return {
      id: `beat-s${sceneIndex}-b${beat.beatIndex}-${idx}`,
      sceneIndex,
      beatIndex: beat.beatIndex,
      durationSec,
      template,
      headline: headline || `Beat ${idx + 1}`,
      subline,
      statValue: stat?.value,
      statLabel: stat?.label,
      items: buildItemsFromNarration(narration, headline),
      narration,
      captionWords: buildWordTimingsFromText(narration || headline, durationSec),
      cameraMove: CAMERA_MOVES[idx % CAMERA_MOVES.length],
      transition: TRANSITION_TYPES[idx % TRANSITION_TYPES.length],
      backdrop3D,
      sceneMood,
      sfx: getDefaultSfxForTemplate(template),
      sfxOffsetSec: 0.08,
      agentStatus: 'idle',
      promptHint: beat.imagePrompt || beat.startFramePrompt || '',
      yearStamp: beat.yearStamp,
      soundCue: beat.soundCue,
      shotType: beat.shotType,
    };
  });

  const safeBeats = enforceMotionVariety(
    beats.length > 0
      ? beats
      : [
          {
            id: 'beat-s1-b1-0',
            sceneIndex: 1,
            beatIndex: 1,
            durationSec: 3.5,
            template: 'bold_stat_slam',
            headline: 'Your Video Studio',
            subline: 'Pick a template, drop media, and export MP4.',
            statValue: '30 FPS',
            statLabel: 'Frame Accurate',
            items: ['Spring motion cards', 'Karaoke captions', 'MP4 export'],
            narration: 'Your Video Studio is ready to animate every beat.',
            captionWords: buildWordTimingsFromText(
              'Your Video Studio is ready to animate every beat.',
              3.5
            ),
            cameraMove: 'zoom_in',
            transition: 'whip_left',
            backdrop3D: 'neon_grid',
            sceneMood: 'dust_motes',
            sfx: 'chime',
            sfxOffsetSec: 0.08,
            agentStatus: 'idle',
          },
        ]
  );

  const defaultMusic =
    stylePreset === 'high_contrast_doc'
      ? 'documentary_pulse'
      : stylePreset === 'warm_editorial'
        ? 'warm_pad'
        : 'tech_pulse';

  return {
    id: `vs-${storyboardId}`,
    storyboardId,
    title: (result.title || 'Untitled Storyboard').replace(/[\u2013\u2014]/g, ' - '),
    aspectRatio: inferredAspect,
    fps: 30,
    stylePreset,
    customTheme,
    captionStyle: result.autoSubtitles === false ? 'off' : 'karaoke_pop',
    captionWordsPerGroup: 3,
    sfxEnabled: true,
    sfxVolume: 0.45,
    ambientMusicPreset: defaultMusic,
    ambientMusicVolume: 0.35,
    musicDucking: true,
    filmGrain: true,
    showSafeZone: false,
    ttsVoice: 'Charon',
    beats: safeBeats,
    updatedAt: Date.now(),
    blueprintSource: 'deterministic',
    sourceMarkdown: options?.sourceMarkdown,
  };
}

export function syncTextFromStoryboardPreservingMedia(
  existing: VideoStudioProject,
  result: StoryGenerationResult
): VideoStudioProject {
  const fresh = buildInitialProjectFromStoryboard(result, {
    aspectRatio: existing.aspectRatio,
    storyboardId: existing.storyboardId,
  });

  const byKey = new Map<string, VideoStudioBeat>();
  for (const beat of existing.beats) {
    byKey.set(`${beat.sceneIndex}-${beat.beatIndex}`, beat);
  }

  const mergedBeats: VideoStudioBeat[] = fresh.beats.map((freshBeat, idx) => {
    const prev = byKey.get(`${freshBeat.sceneIndex}-${freshBeat.beatIndex}`) || existing.beats[idx];
    if (!prev) return freshBeat;
    return {
      ...prev,
      headline: freshBeat.headline,
      subline: freshBeat.subline,
      narration: freshBeat.narration,
      promptHint: freshBeat.promptHint,
      captionWords: buildWordTimingsFromText(freshBeat.narration || freshBeat.headline, prev.durationSec),
    };
  });

  return {
    ...existing,
    title: fresh.title,
    beats: enforceMotionVariety(mergedBeats),
    updatedAt: Date.now(),
  };
}

export function getTotalDuration(project: Pick<VideoStudioProject, 'beats'>): number {
  return Number(
    project.beats.reduce((sum, beat) => sum + Math.max(0.5, beat.durationSec), 0).toFixed(3)
  );
}

export interface ActiveBeatLocation {
  beat: VideoStudioBeat;
  index: number;
  startSec: number;
  endSec: number;
  localTimeSec: number;
  progress: number;
}

export function getActiveBeatAtTime(
  beats: VideoStudioBeat[],
  timeSec: number
): ActiveBeatLocation {
  if (beats.length === 0) {
    throw new Error('Video Studio project has no beats.');
  }
  const safeTime = Math.max(0, timeSec);
  let cursor = 0;
  for (let i = 0; i < beats.length; i += 1) {
    const beat = beats[i];
    const startSec = cursor;
    const endSec = cursor + Math.max(0.5, beat.durationSec);
    if (safeTime < endSec || i === beats.length - 1) {
      const localTimeSec = Math.max(0, Math.min(beat.durationSec, safeTime - startSec));
      const progress = Math.max(0, Math.min(1, localTimeSec / Math.max(0.5, beat.durationSec)));
      return { beat, index: i, startSec, endSec, localTimeSec, progress };
    }
    cursor = endSec;
  }
  const last = beats[beats.length - 1];
  return {
    beat: last,
    index: beats.length - 1,
    startSec: Math.max(0, cursor - last.durationSec),
    endSec: cursor,
    localTimeSec: last.durationSec,
    progress: 1,
  };
}

export function getBeatStartTime(beats: VideoStudioBeat[], targetIndex: number): number {
  let cursor = 0;
  for (let i = 0; i < Math.min(targetIndex, beats.length); i += 1) {
    cursor += Math.max(0.5, beats[i].durationSec);
  }
  return Number(cursor.toFixed(3));
}

/**
 * Deterministic damped spring easing (fast snap-in with subtle settle overshoot).
 * t is elapsed seconds since entrance start.
 */
export function springProgress(t: number, stiffness = 210, damping = 18): number {
  if (t <= 0) return 0;
  const omega = Math.sqrt(Math.max(1, stiffness));
  const zeta = damping / (2 * omega);
  if (zeta < 1) {
    const omegaD = omega * Math.sqrt(1 - zeta * zeta);
    const decay = Math.exp(-zeta * omega * t);
    const val = 1 - decay * (Math.cos(omegaD * t) + ((zeta * omega) / omegaD) * Math.sin(omegaD * t));
    return Math.max(0, Math.min(1.18, val));
  }
  const decay = Math.exp(-omega * t);
  return Math.max(0, Math.min(1, 1 - decay * (1 + omega * t)));
}

export function easeOutCubic(u: number): number {
  const x = Math.max(0, Math.min(1, u));
  return 1 - Math.pow(1 - x, 3);
}

export interface SilenceRange {
  startSec: number;
  endSec: number;
}

/**
 * Detects silent segments inside mono/stereo PCM samples so users can auto-trim dead air.
 */
export function detectSilenceRanges(
  samples: Float32Array,
  sampleRate: number,
  threshold = 0.015,
  minSilenceSec = 0.45
): SilenceRange[] {
  if (!samples.length || sampleRate <= 0) return [];
  const windowSize = Math.max(1, Math.floor(sampleRate * 0.02)); // 20ms windows
  const ranges: SilenceRange[] = [];
  let inSilence = false;
  let silenceStart = 0;

  for (let i = 0; i < samples.length; i += windowSize) {
    const end = Math.min(samples.length, i + windowSize);
    let sumSq = 0;
    for (let j = i; j < end; j += 1) {
      sumSq += samples[j] * samples[j];
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - i));
    const sec = i / sampleRate;
    if (rms < threshold) {
      if (!inSilence) {
        inSilence = true;
        silenceStart = sec;
      }
    } else if (inSilence) {
      if (sec - silenceStart >= minSilenceSec) {
        ranges.push({
          startSec: Number(silenceStart.toFixed(3)),
          endSec: Number(sec.toFixed(3)),
        });
      }
      inSilence = false;
    }
  }

  if (inSilence) {
    const endSec = samples.length / sampleRate;
    if (endSec - silenceStart >= minSilenceSec) {
      ranges.push({
        startSec: Number(silenceStart.toFixed(3)),
        endSec: Number(endSec.toFixed(3)),
      });
    }
  }
  return ranges;
}

export function createDemoStoryboardResult(): StoryGenerationResult {
  return {
    title: 'Zero-to-Launch Micro App Playbook',
    totalDurationSeconds: 21,
    generationMode: 'video',
    targetVideoDuration: 3.5,
    styleProfile: {
      artStyle: 'Modern dark glass editorial motion graphics',
      colorPalette: 'Obsidian black, crisp alabaster, emerald accent',
      lighting: 'Soft directional rim light with subtle depth glow',
      eraAndSetting: 'Contemporary SaaS creator workflow',
      styleFamily: 'minimalist_flat',
    },
    characterSheet: {},
    locationSheet: {},
    scenes: [
      {
        index: 1,
        narratorLine: 'In 2026 one focused creator shipped a tiny app and hit $14,820 in monthly revenue.',
        estimatedSeconds: 7,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'In 2026 one focused creator shipped a tiny app in just seven nights.',
            imagePrompt: 'Minimalist dark desk lit by crisp laptop glow, geometric glass interface',
            estimatedSeconds: 3.5,
          },
          {
            beatIndex: 2,
            textSpan: 'Stripe alerts started firing: $14,820 in recurring revenue within thirty days.',
            imagePrompt: 'Clean revenue payout notification cards stacking against obsidian backdrop',
            estimatedSeconds: 3.5,
          },
        ],
      },
      {
        index: 2,
        narratorLine: 'First ping arrived while sleeping. Then three steps turned traffic into daily buyers.',
        estimatedSeconds: 7,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'The first ping arrived at 3 AM while she slept peacefully.',
            imagePrompt: 'Stacked mobile notifications glowing softly on dark matte surface',
            estimatedSeconds: 3.5,
          },
          {
            beatIndex: 2,
            textSpan: 'Three checklist steps: pick one pain, ship a crisp preview, post daily proofs.',
            imagePrompt: 'Checklist card marking three launch steps complete with green checkmarks',
            estimatedSeconds: 3.5,
          },
        ],
      },
      {
        index: 3,
        narratorLine: 'Over 42 countries converted organically. Save this workflow for your next launch.',
        estimatedSeconds: 7,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Over 42 countries converted organically with zero paid ads spent.',
            imagePrompt: 'Abstract radar dot-grid world map highlighting active user regions',
            estimatedSeconds: 3.5,
          },
          {
            beatIndex: 2,
            textSpan: 'Save this blueprint and follow for the full launch breakdown.',
            imagePrompt: 'Editorial outro card with comment bubble and clean follow action',
            estimatedSeconds: 3.5,
          },
        ],
      },
    ],
  };
}

export function formatTimecode(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const mins = Math.floor(clamped / 60);
  const secs = Math.floor(clamped % 60);
  const tenths = Math.floor((clamped % 1) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
