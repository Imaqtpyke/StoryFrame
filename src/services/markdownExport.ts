import { Beat, GenerationMode, Scene, StoryFormat, StoryGenerationResult } from '../types';
import { evaluateVideoClipVoiceoverPace, formatSrtTimestamp } from './timelineExport';
import { escapeRegExp, isConfinedSingleSettingStory } from './pipeline/activeHelpers';
import { buildSceneStateGraph } from './pipeline/sceneStateGraph';
import { resolveBeatReferences } from './storyReferences';
import { sanitizeStoryTitle, stripLightingFromArtStyle } from './textSanitizers';

const DANGLING_SLUG_WORDS = new Set([
  'a',
  'an',
  'the',
  'and',
  'or',
  'but',
  'of',
  'in',
  'on',
  'at',
  'to',
  'for',
  'with',
  'by',
  'from',
  'into',
  'as',
  'is',
  'was',
  'are',
  'be',
  'that',
  'this',
  'your',
  'you',
  'it',
  'its',
]);

function slugifyWordsSafe(raw: string, maxLength: number): string {
  const normalized = (raw || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]+/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!normalized) return '';

  const words = normalized.split(/\s+/).filter(Boolean);
  const picked: string[] = [];
  let currentLength = 0;

  for (const word of words) {
    const nextLength = picked.length === 0 ? word.length : currentLength + 1 + word.length;
    if (nextLength > maxLength) {
      if (picked.length === 0) {
        picked.push(word.slice(0, maxLength));
      }
      break;
    }
    picked.push(word);
    currentLength = nextLength;
  }

  while (picked.length > 1 && DANGLING_SLUG_WORDS.has(picked[picked.length - 1])) {
    picked.pop();
  }

  return picked.join('-');
}

function normalizePlatformSlug(platform: string, format: StoryFormat): string {
  const cleaned = (platform || '').trim();
  if (!cleaned || /^general\s*\/?\s*any\b/i.test(cleaned)) {
    return format === 'long' ? '16x9' : '9x16';
  }
  const slug = cleaned
    .toLowerCase()
    .replace(/\(?\s*9\s*:\s*16\s*\)?/g, '9x16')
    .replace(/\(?\s*16\s*:\s*9\s*\)?/g, '16x9')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || (format === 'long' ? '16x9' : '9x16');
}

/**
 * Sanitizes a user-provided filename into a safe, clean `.md` basename without
 * path separators, reserved OS characters, or duplicate `.md` extensions.
 */
export function sanitizeMarkdownFilename(rawName: string, fallback = 'storyframe-storyboard'): string {
  const withoutExt = (rawName || '')
    .trim()
    .replace(/(?:\.markdown|\.md)+$/i, '')
    .trim();
  const safe = withoutExt
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 80)
    .replace(/[._-]+$/g, '');
  return `${safe || fallback}.md`;
}

/**
 * Builds a readable, word-boundary-safe Markdown export filename that never cuts
 * words in half and distinguishes image vs video storyboards.
 */
export function buildMarkdownExportFilename(options: {
  title?: string;
  fallbackText?: string;
  format: StoryFormat;
  platform: string;
  generationMode?: GenerationMode;
  customName?: string;
}): string {
  if (options.customName && options.customName.trim()) {
    return sanitizeMarkdownFilename(options.customName);
  }
  const rawTitle = sanitizeStoryTitle(options.title, options.fallbackText || 'storyboard');
  const titleSlug = slugifyWordsSafe(rawTitle, 48) || 'storyboard';
  const platformSlug = normalizePlatformSlug(options.platform, options.format);
  const modeSlug = options.generationMode === 'video' ? 'video' : 'image';
  return `${titleSlug}-${platformSlug}-${modeSlug}-storyboard.md`;
}

export function resolveBeatClipSeconds(
  beat: Beat,
  scene: Scene,
  resultTargetVideoDuration?: number
): number {
  const raw =
    resultTargetVideoDuration ||
    scene.estimatedSeconds ||
    beat.estimatedSeconds ||
    5;
  return Math.max(1, Math.round(raw));
}

function stripAspectRatioFlag(prompt: string): string {
  return (prompt || '')
    .replace(/\s*--ar\s+\d+\s*:\s*\d+\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function getDisplayPromptForBeat(
  beat: Beat,
  result: StoryGenerationResult
): { primaryPrompt: string; startFramePrompt?: string } {
  const isI2V = result.generationMode === 'video';
  if (isI2V) {
    const startFramePrompt = beat.startFramePrompt || '';
    const primaryPrompt = stripAspectRatioFlag(beat.i2vMotionPrompt || beat.imagePrompt || '');
    return { primaryPrompt, startFramePrompt };
  }
  return { primaryPrompt: beat.imagePrompt || '' };
}

interface BeatIssueEntry {
  sceneIndex: number;
  beatIndex: number;
  beatDur: number;
  shotType: string;
  cameraAngle: string;
  textSpan: string;
  notes: string[];
  primaryPrompt: string;
  startFramePrompt?: string;
}

function collectBeatIssueEntries(result: StoryGenerationResult): {
  issueEntries: BeatIssueEntry[];
  notesByBeatKey: Map<string, string[]>;
} {
  const isVideo = result.generationMode === 'video';
  const includeVoiceoverAudio = isVideo && Boolean(result.videoVoiceoverAudio);
  const issueEntries: BeatIssueEntry[] = [];
  const notesByBeatKey = new Map<string, string[]>();

  for (const scene of result.scenes || []) {
    for (const beat of scene.beats || []) {
      const beatDur = isVideo
        ? resolveBeatClipSeconds(beat, scene, result.targetVideoDuration)
        : Math.round((beat.estimatedSeconds || 0.8) * 10) / 10;
      const notes: string[] = [];
      const flagged = (beat.flaggedIssue || '').trim();
      if (flagged) {
        notes.push(flagged);
      }
      if (includeVoiceoverAudio) {
        const paceWarning = evaluateVideoClipVoiceoverPace(beat.textSpan || '', beatDur);
        if (paceWarning.isTight && paceWarning.message) {
          notes.push(paceWarning.message);
        }
      }
      if (notes.length > 0) {
        const key = `${scene.index}:${beat.beatIndex}`;
        notesByBeatKey.set(key, notes);
        const { primaryPrompt, startFramePrompt } = getDisplayPromptForBeat(beat, result);
        issueEntries.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          beatDur,
          shotType: beat.shotType || 'Medium Shot',
          cameraAngle: beat.cameraAngle || 'eye-level',
          textSpan: beat.textSpan || '',
          notes,
          primaryPrompt,
          startFramePrompt,
        });
      }
    }
  }

  return { issueEntries, notesByBeatKey };
}

export function generateProductionMarkdown(
  result: StoryGenerationResult,
  format: StoryFormat,
  platform: string
): string {
  const isVideo = result.generationMode === 'video';
  const isI2V = isVideo;
  const scenes = result.scenes || [];
  const fullStory = scenes
    .map((s) => (s.narratorLine || '').trim())
    .filter(Boolean)
    .join(' ');
  const { issueEntries, notesByBeatKey } = collectBeatIssueEntries(result);
  const stateGraph = buildSceneStateGraph(result);
  const lines: string[] = [];

  lines.push('# Production Storyboard & Shot List');
  lines.push('');
  if (result.title?.trim()) {
    lines.push(`- **Title:** ${sanitizeStoryTitle(result.title)}`);
  }
  lines.push(`- **Platform:** ${platform} (${format === 'long' ? '16:9 Widescreen' : '9:16 Vertical'})`);
  lines.push(
    `- **Mode:** ${isVideo ? 'Text to Video (Google Flow Start Frame + Motion)' : 'Text to Image'}`
  );
  if (result.resolvedArchetype) {
    const isConfinedWhatIf =
      result.resolvedArchetype === 'what_if_speculative' &&
      fullStory.length > 0 &&
      isConfinedSingleSettingStory(fullStory) &&
      (result.storyBible?.locations?.length ?? 0) <= 3;
    const archetypeLabels: Record<string, string> = {
      what_if_speculative: isConfinedWhatIf
        ? 'What-If / Speculative (Continuity-Locked)'
        : 'What-If / Speculative (Multi-Location)',
      science_anatomy_explainer: 'Science & Mechanism (Zack D. Style)',
      listicle_fact_shorts: 'Faceless Facts & Listicle',
      historical_documentary: 'Historical Documentary',
      mystery_thriller: 'Mystery & Thriller',
      character_narrative: 'Character Narrative',
    };
    lines.push(`- **Story Adapter:** ${archetypeLabels[result.resolvedArchetype] || result.resolvedArchetype}`);
  }
  if (isVideo) {
    lines.push(`- **Clip Duration:** ${result.targetVideoDuration || 5}s per clip`);
  } else if (result.yearStamp !== undefined) {
    lines.push(`- **Year Stamp:** ${result.yearStamp ? 'On' : 'Off'}`);
  }
  if (result.autoSubtitles) {
    lines.push(`- **Auto-Embed Subtitles:** On`);
  }
  const isSoftBeatNote = (note: string): boolean => {
    const clean = (note || '').toLowerCase();
    return /\b(?:under\s+\d+\s+words|word[- ]count|body\/hand\s+pose|gaze\/facing\s+direction|light\s+direction|frame\s+position|prior[- ]beat\s+setup|introduce\s+[^.]+\s+in\s+beat|split[- ]verb|time[- ]cue|year[- ]stamp\s+reminder|consider\s+(?:adding|showing|varying)|soft\s+note|minor)\b/.test(
      clean
    );
  };
  const realEntries = issueEntries.filter((entry) => entry.notes.some((n) => !isSoftBeatNote(n)));
  const softOnlyEntries = issueEntries.filter((entry) => entry.notes.length > 0 && entry.notes.every((n) => isSoftBeatNote(n)));

  lines.push(`- **Total Duration:** ${result.totalDurationSeconds}s across ${scenes.length} scenes`);
  lines.push(`- **Flagged Beats:** ${issueEntries.length} (${realEntries.length} real, ${softOnlyEntries.length} soft)`);
  if (stateGraph.overlayCues.length > 0) {
    lines.push(`- **Overlay Text-Card Notes:** ${stateGraph.overlayCues.length}`);
  }
  lines.push('');

  lines.push('## Story');
  lines.push('');
  lines.push(fullStory || '_No narration text available._');
  lines.push('');

  if (scenes.length > 0) {
    lines.push('### Scene Narration Breakdown');
    lines.push('');
    for (const scene of scenes) {
      const clipSec = isVideo
        ? scene.estimatedSeconds || (scene.beats?.length || 1) * (result.targetVideoDuration || 5)
        : scene.estimatedSeconds;
      lines.push(`- **Scene ${scene.index} (${clipSec}s):** "${scene.narratorLine}"`);
    }
    lines.push('');
  }

  if (result.styleProfile) {
    lines.push('## Visual Style Profile');
    const cleanedArtStyle =
      stripLightingFromArtStyle(result.styleProfile.artStyle) || result.styleProfile.artStyle;
    lines.push(`- **Art Style:** ${cleanedArtStyle}`);
    lines.push(`- **Color Palette:** ${result.styleProfile.colorPalette}`);
    lines.push(`- **Lighting:** ${result.styleProfile.lighting}`);
    const locFallback = Object.keys(result.locationSheet || {}).join(', ');
    const eraVal = (result.styleProfile.era || '').trim();
    const settingVal = (result.styleProfile.setting || locFallback || '').trim();
    if (eraVal) {
      lines.push(`- **Era:** ${eraVal}`);
    }
    if (settingVal) {
      lines.push(`- **Setting:** ${settingVal}`);
    } else if (!eraVal && result.styleProfile.eraAndSetting) {
      lines.push(`- **Setting:** ${result.styleProfile.eraAndSetting}`);
    }
    lines.push('');
  }

  const normalizeLookupKey = (val: string) => val.trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
  const bibleCast = result.storyBible?.cast || [];
  const bibleLocations = result.storyBible?.locations || [];

  const referencedCastIds = new Set<string>();
  const referencedCastKeys = new Set<string>();
  const referencedLocationIds = new Set<string>();
  const referencedLocationKeys = new Set<string>();
  const referencedPropIds = new Set<string>();
  const referencedPropKeys = new Set<string>();
  const resolvedRefsByBeatKey = new Map<string, string[]>();
  const sheetSearchCorpusParts: string[] = [];
  for (const scene of scenes) {
    if (scene.narratorLine) {
      sheetSearchCorpusParts.push(scene.narratorLine);
    }
    for (const beat of scene.beats || []) {
      const resolved = resolveBeatReferences(beat, result.storyBible);
      resolvedRefsByBeatKey.set(`${scene.index}:${beat.beatIndex}`, resolved.all);
      for (const cName of resolved.cast) {
        const key = normalizeLookupKey(cName);
        if (key) referencedCastKeys.add(key);
      }
      if (resolved.location) {
        const key = normalizeLookupKey(resolved.location);
        if (key) referencedLocationKeys.add(key);
      }
      for (const pName of resolved.props) {
        const key = normalizeLookupKey(pName);
        if (key) referencedPropKeys.add(key);
      }
      for (const cid of beat.castIds || []) {
        if (cid) referencedCastIds.add(cid);
      }
      if (beat.locationId) {
        referencedLocationIds.add(beat.locationId);
      }
      const legacyPropIds = (beat as Beat & { propIds?: string[] }).propIds;
      for (const pid of legacyPropIds || []) {
        if (pid) referencedPropIds.add(pid);
      }
      for (const vid of beat.visibleIds || []) {
        if (vid) {
          referencedCastIds.add(vid);
          referencedPropIds.add(vid);
        }
      }
      if (beat.focusId) {
        referencedCastIds.add(beat.focusId);
        referencedPropIds.add(beat.focusId);
      }
      if (beat.textSpan) sheetSearchCorpusParts.push(beat.textSpan);
      if (beat.imagePrompt) sheetSearchCorpusParts.push(beat.imagePrompt);
      if (beat.startFramePrompt) sheetSearchCorpusParts.push(beat.startFramePrompt);
      if (beat.i2vMotionPrompt) sheetSearchCorpusParts.push(beat.i2vMotionPrompt);
    }
  }
  const sheetSearchCorpus = sheetSearchCorpusParts.join('\n');
  const matchesSheetCorpus = (candidate?: string): boolean => {
    const clean = (candidate || '').trim();
    if (!clean) return false;
    return new RegExp(`\\b${escapeRegExp(clean)}\\b`, 'i').test(sheetSearchCorpus);
  };

  const charEntries = Object.entries(result.characterSheet || {}).filter(([name]) => {
    const lookupKey = normalizeLookupKey(name);
    const member = bibleCast.find(
      (c) => normalizeLookupKey(c.name) === lookupKey || normalizeLookupKey(c.id) === lookupKey
    );
    if (member?.id && referencedCastIds.has(member.id)) return true;
    if (lookupKey && referencedCastKeys.has(lookupKey)) return true;
    if (member?.name && referencedCastKeys.has(normalizeLookupKey(member.name))) return true;
    return matchesSheetCorpus(name) || matchesSheetCorpus(member?.name);
  });
  if (charEntries.length > 0) {
    lines.push('## Cast Continuity Sheet');
    for (const [name, desc] of charEntries) {
      const lookupKey = normalizeLookupKey(name);
      const member = bibleCast.find(
        (c) => normalizeLookupKey(c.name) === lookupKey || normalizeLookupKey(c.id) === lookupKey
      );
      let cleanedDesc = (desc || '').trim();
      if (member?.role) {
        const rolePrefixRe = new RegExp(
          `^${member.role.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:\\s*`,
          'i'
        );
        cleanedDesc = cleanedDesc.replace(rolePrefixRe, '').trim();
      }
      lines.push(`- **${name}:** ${cleanedDesc}`);
      if (member) {
        const descLower = cleanedDesc.toLowerCase();
        const addIfDistinct = (label: string, value?: string) => {
          const clean = (value || '').trim();
          if (!clean) return;
          if (descLower.includes(clean.toLowerCase())) return;
          lines.push(`  - _${label}:_ ${clean}`);
        };
        addIfDistinct('Face', member.faceLock);
        addIfDistinct('Hands', member.handsLock);
        addIfDistinct('Footwear', member.bootsLock);
        if (Array.isArray(member.signature) && member.signature.length > 0) {
          lines.push(`  - _Signature:_ ${member.signature.join(', ')}`);
        }
        addIfDistinct('Exterior', member.exteriorLock);
        addIfDistinct('Interior', member.interiorLock);
        addIfDistinct('Detail', member.detailLock);
      }
    }
    lines.push('');
  }

  const allLocEntries = Object.entries(result.locationSheet || {});
  const locEntries = allLocEntries.filter(([name]) => {
    const lookupKey = normalizeLookupKey(name);
    const loc = bibleLocations.find(
      (l) => normalizeLookupKey(l.name) === lookupKey || normalizeLookupKey(l.id) === lookupKey
    );
    if (loc?.id && referencedLocationIds.has(loc.id)) return true;
    if (lookupKey && referencedLocationKeys.has(lookupKey)) return true;
    if (loc?.name && referencedLocationKeys.has(normalizeLookupKey(loc.name))) return true;
    return matchesSheetCorpus(name) || matchesSheetCorpus(loc?.name);
  });
  if (locEntries.length > 0) {
    lines.push('## Location Continuity Sheet');
    for (const [name, desc] of locEntries) {
      lines.push(`- **${name}:** ${desc}`);
      const lookupKey = normalizeLookupKey(name);
      const loc = bibleLocations.find(
        (l) => normalizeLookupKey(l.name) === lookupKey || normalizeLookupKey(l.id) === lookupKey
      );
      if (loc) {
        const descLower = (desc || '').toLowerCase();
        const addIfDistinct = (label: string, value?: string) => {
          const clean = (value || '').trim();
          if (!clean) return;
          if (descLower.includes(clean.toLowerCase())) return;
          lines.push(`  - _${label}:_ ${clean}`);
        };
        if (Array.isArray(loc.fixedElements) && loc.fixedElements.length > 0) {
          lines.push(`  - _Fixed Elements:_ ${loc.fixedElements.join(', ')}`);
        }
        addIfDistinct('Exterior', loc.exteriorLock);
        addIfDistinct('Interior', loc.interiorLock);
        addIfDistinct('Detail', loc.detailLock);
        addIfDistinct('Intact', loc.intactLock);
        addIfDistinct('Devastated', loc.devastatedLock);
        if (Array.isArray(loc.lightingVariants) && loc.lightingVariants.length > 0) {
          for (const lv of loc.lightingVariants) {
            if (lv.lighting && lv.lock) {
              lines.push(`  - _Lighting (${lv.lighting}):_ ${lv.lock}`);
            }
          }
        }
      }
    }
    lines.push('');
  }

  const locationKeySet = new Set(allLocEntries.map(([name]) => normalizeLookupKey(name)).filter(Boolean));
  const bibleProps = (result.storyBible?.props || []).filter((prop) => {
    const key = normalizeLookupKey(prop.name || '');
    if (key && locationKeySet.has(key)) return false;
    if (prop.id && referencedPropIds.has(prop.id)) return true;
    if (key && referencedPropKeys.has(key)) return true;
    return matchesSheetCorpus(prop.name);
  });
  const exportedSheetNameKeys = new Set<string>();
  for (const [name] of charEntries) {
    const k = normalizeLookupKey(name);
    if (k) exportedSheetNameKeys.add(k);
    const member = bibleCast.find(
      (c) => normalizeLookupKey(c.name) === k || normalizeLookupKey(c.id) === k
    );
    if (member?.name) exportedSheetNameKeys.add(normalizeLookupKey(member.name));
  }
  for (const [name] of locEntries) {
    const k = normalizeLookupKey(name);
    if (k) exportedSheetNameKeys.add(k);
    const loc = bibleLocations.find(
      (l) => normalizeLookupKey(l.name) === k || normalizeLookupKey(l.id) === k
    );
    if (loc?.name) exportedSheetNameKeys.add(normalizeLookupKey(loc.name));
  }
  for (const prop of bibleProps) {
    const k = normalizeLookupKey(prop.name || '');
    if (k) exportedSheetNameKeys.add(k);
  }
  if (bibleProps.length > 0) {
    lines.push('## Prop Continuity Sheet');
    for (const prop of bibleProps) {
      const variants =
        prop.stateVariants && prop.stateVariants.length > 0
          ? ` _(states: ${prop.stateVariants.map((v) => v.state).join(', ')})_`
          : '';
      lines.push(`- **${prop.name}:** ${prop.shortLock}${variants}`);
      const baseLower = (prop.shortLock || '').toLowerCase();
      const addIfDistinct = (label: string, value?: string) => {
        const clean = (value || '').trim();
        if (!clean || baseLower.includes(clean.toLowerCase())) return;
        lines.push(`  - _${label}:_ ${clean}`);
      };
      addIfDistinct('Exterior', prop.exteriorLock);
      addIfDistinct('Interior', prop.interiorLock);
      addIfDistinct('Detail', prop.detailLock);
      if (Array.isArray(prop.stateVariants)) {
        for (const sv of prop.stateVariants) {
          if (sv.state && sv.lock) {
            lines.push(`  - _State (${sv.state}):_ ${sv.lock}`);
          }
        }
      }
    }
    lines.push('');
  }

  const bibleHeroObjects = (result.storyBible?.heroObjects || []).filter(
    (h) => h.name && Array.isArray(h.requiredFeatures) && h.requiredFeatures.length > 0
  );
  if (bibleHeroObjects.length > 0) {
    lines.push('## Hero Objects');
    for (const hero of bibleHeroObjects) {
      lines.push(
        `- **${hero.name} (from Scene ${hero.sceneIndex}):** ${hero.requiredFeatures.join(', ')}`
      );
    }
    lines.push('');
  }

  const validWhereabouts = (result.storyBible?.whereabouts || []).filter((entry) => {
    const who = (entry.castName || entry.castId || '').trim();
    return Boolean(who) && !/^(?:none|n\/?a|unknown|empty|no\s+one|nobody|null|undefined)$/i.test(who);
  });
  const bibleStateTimeline = result.storyBible?.stateTimeline || [];
  const bibleColorScript = result.storyBible?.colorScript || [];
  if (validWhereabouts.length > 0 || bibleStateTimeline.length > 0 || bibleColorScript.length > 0) {
    lines.push('## Continuity & State Reference');
    if (validWhereabouts.length > 0) {
      lines.push('### Character Whereabouts');
      for (const entry of validWhereabouts) {
        const who = entry.castName || entry.castId;
        lines.push(`- **Scene ${entry.sceneIndex} · ${who}:** ${entry.place} (${entry.insideOutside}, ${entry.suited})`);
      }
      lines.push('');
    }
    if (bibleStateTimeline.length > 0) {
      const castNameById = new Map(
        (result.storyBible?.cast || []).map((c) => [c.id, c.name])
      );
      lines.push('### Character State Timeline');
      for (const st of bibleStateTimeline) {
        const who = castNameById.get(st.castId) || st.castId;
        const range = st.untilSceneIndex ? `Scenes ${st.fromSceneIndex}-${st.untilSceneIndex}` : `From Scene ${st.fromSceneIndex}`;
        const condLow = st.condition.trim().toLowerCase();
        const extraMarkers = st.visibleMarkers
          .map((m) => m.trim())
          .filter((m) => m && m.toLowerCase() !== condLow);
        const markers = extraMarkers.length > 0 ? ` - ${extraMarkers.join(', ')}` : '';
        lines.push(`- **${who} (${range}):** ${st.condition}${markers}`);
      }
      lines.push('');
    }
    if (bibleColorScript.length > 0) {
      lines.push('### Color Script');
      for (const cs of bibleColorScript) {
        const light = cs.lightHue ? ` · light: ${cs.lightHue}` : '';
        lines.push(`- **Scene ${cs.sceneIndex}:** ${cs.palette}${light}`);
      }
      lines.push('');
    }
  }

  lines.push('## Director Shot List Breakdown');
  lines.push('');

  for (const scene of scenes) {
    const clipSec = isVideo
      ? scene.estimatedSeconds || (scene.beats?.length || 1) * (result.targetVideoDuration || 5)
      : scene.estimatedSeconds;
    lines.push(`### SCENE ${scene.index} (${clipSec}s)`);
    lines.push(`> **Narration:** "${scene.narratorLine}"`);
    lines.push('');

    for (const beat of scene.beats || []) {
      const { primaryPrompt, startFramePrompt } = getDisplayPromptForBeat(beat, result);
      const beatDur = isVideo
        ? resolveBeatClipSeconds(beat, scene, result.targetVideoDuration)
        : Math.round((beat.estimatedSeconds || 0.8) * 10) / 10;
      const beatNotes = notesByBeatKey.get(`${scene.index}:${beat.beatIndex}`) || [];
      lines.push(
        `#### Beat ${beat.beatIndex} (${beatDur}s) (${beat.shotType || 'Medium Shot'} · ${beat.cameraAngle || 'eye-level'} · ${beat.cameraMovement || (isVideo ? 'Smooth Push-In' : 'Static')})`
      );
      if (beat.textSpan) {
        lines.push(`- **Voiceover Line:** "${beat.textSpan}"`);
      }
      if (beat.yearStamp) {
        lines.push(`- **Year Stamp:** ${beat.yearStamp}`);
      }
      const rawAttachRefs = resolvedRefsByBeatKey.get(`${scene.index}:${beat.beatIndex}`) || [];
      const attachRefs = rawAttachRefs
        .filter((refName) => exportedSheetNameKeys.has(normalizeLookupKey(refName)))
        .join(', ');
      if (attachRefs) {
        lines.push(`- **Attach References:** ${attachRefs}`);
      }
      if (isVideo && beat.transitionType) {
        const transitionDesc =
          beat.transitionType === 'Continuous'
            ? 'Continuous (Chain Last Frame from Previous Clip)'
            : 'Cut';
        lines.push(`- **Transition:** ${transitionDesc}`);
      }
      for (const note of beatNotes) {
        lines.push(`- **Issue Note:** ${note}`);
      }
      const beatNode = stateGraph.byKey[`S${scene.index}B${beat.beatIndex}`];
      if (beatNode && beatNode.overlayTexts.length > 0) {
        for (const cue of beatNode.overlayTexts) {
          const kindLabel =
            cue.kind === 'title_card'
              ? 'TITLE CARD'
              : cue.kind === 'note'
                ? 'NOTE'
                : cue.kind === 'sign'
                  ? 'SIGN'
                  : 'QUOTE';
          lines.push(
            `- **Overlay Note (${kindLabel}):** "${cue.text}" (${formatSrtTimestamp(cue.startSec)} --> ${formatSrtTimestamp(cue.endSec)})`
          );
        }
      }
      if (isI2V && startFramePrompt) {
        lines.push(`- **Start Frame (Still):** \`${startFramePrompt}\``);
        lines.push(`- **Flow Motion Prompt:** \`${primaryPrompt}\``);
      } else {
        lines.push(`- **Prompt:** \`${primaryPrompt}\``);
      }
      lines.push('');
    }
  }

  lines.push('## Overlay & Text-Card Notes');
  lines.push('');
  if (stateGraph.overlayCues.length === 0) {
    lines.push('No quoted notes, signs, or editor text-card overlays were detected in this storyboard.');
    lines.push('');
  } else {
    for (const cue of stateGraph.overlayCues) {
      const kindLabel =
        cue.kind === 'title_card'
          ? 'TITLE CARD'
          : cue.kind === 'note'
            ? 'NOTE'
            : cue.kind === 'sign'
              ? 'SIGN'
              : 'QUOTE';
      const shot = cue.shotType ? ` · ${cue.shotType}` : '';
      lines.push(
        `- **Scene ${cue.sceneIndex} · Beat ${cue.beatIndex} [${kindLabel}]** (${formatSrtTimestamp(cue.startSec)} --> ${formatSrtTimestamp(cue.endSec)}${shot}): "${cue.text}"`
      );
    }
    lines.push('');
  }

  lines.push('## Beat Issue Notes');
  lines.push('');

  if (issueEntries.length === 0) {
    lines.push('No beat issue notes were flagged in this storyboard.');
    lines.push('');
  } else {
    const renderIssueEntry = (entry: (typeof issueEntries)[number]) => {
      lines.push(
        `#### Scene ${entry.sceneIndex} · Beat ${entry.beatIndex} (${entry.beatDur}s · ${entry.shotType} · ${entry.cameraAngle})`
      );
      if (entry.textSpan) {
        lines.push(`- **Voiceover Line:** "${entry.textSpan}"`);
      }
      for (const note of entry.notes) {
        lines.push(`- **Note:** ${note}`);
      }
      if (isI2V && entry.startFramePrompt) {
        lines.push(`- **Start Frame (Still):** \`${entry.startFramePrompt}\``);
        lines.push(`- **Flow Motion Prompt:** \`${entry.primaryPrompt}\``);
      } else if (entry.primaryPrompt) {
        lines.push(`- **Prompt:** \`${entry.primaryPrompt}\``);
      }
      lines.push('');
    };

    if (realEntries.length > 0) {
      lines.push('### Real Issues');
      lines.push('');
      for (const entry of realEntries) {
        renderIssueEntry(entry);
      }
    }

    if (softOnlyEntries.length > 0) {
      lines.push('### Soft Notes');
      lines.push('');
      for (const entry of softOnlyEntries) {
        renderIssueEntry(entry);
      }
    }
  }

  if (stateGraph.anomalies.length > 0) {
    lines.push('### Continuity Check Notes');
    lines.push('');
    for (const item of stateGraph.anomalies) {
      const level = item.severity === 'error' ? 'ERROR' : 'WARN';
      lines.push(`- **[${level}] Scene ${item.sceneIndex} · Beat ${item.beatIndex} (${item.code}):** ${item.message}`);
    }
    lines.push('');
  }

  return lines.join('\n').trim() + '\n';
}

export function buildCopyAllPromptsText(result: StoryGenerationResult): string {
  const isVideo = result.generationMode === 'video';
  const isI2V = isVideo;
  const blocks: string[] = [];

  for (const scene of result.scenes) {
    for (const beat of scene.beats || []) {
      const { primaryPrompt, startFramePrompt } = getDisplayPromptForBeat(beat, result);
      const beatDur = isVideo
        ? resolveBeatClipSeconds(beat, scene, result.targetVideoDuration)
        : Math.round((beat.estimatedSeconds || 0.8) * 10) / 10;
      const yearStampLine = beat.yearStamp ? `\nYear Stamp: ${beat.yearStamp}` : '';
      if (isI2V && startFramePrompt) {
        blocks.push(
          `[Scene ${scene.index} · Beat ${beat.beatIndex} · ${beatDur}s]\nVoiceover: "${beat.textSpan}"${yearStampLine}\nStart Frame:\n${startFramePrompt}\n\nFlow Motion:\n${primaryPrompt}`
        );
      } else {
        blocks.push(
          `[Scene ${scene.index} · Beat ${beat.beatIndex} · ${beatDur}s]\nVoiceover: "${beat.textSpan}"${yearStampLine}\nPrompt:\n${primaryPrompt}`
        );
      }
    }
  }

  return blocks.join('\n\n---\n\n');
}

export function buildCopyCleanPromptsText(result: StoryGenerationResult): string {
  const lines: string[] = [];

  for (const scene of result.scenes) {
    for (const beat of scene.beats || []) {
      const { primaryPrompt } = getDisplayPromptForBeat(beat, result);
      const cleaned = (primaryPrompt || '').replace(/\s+/g, ' ').trim();
      if (cleaned) {
        lines.push(cleaned);
      }
    }
  }

  return lines.join('\n');
}
