/**
 * Stage 4: Verification, Repair & Critic Pipeline
 * Runs 7 deterministic code checks on all generated beats,
 * repairs failing beats individually up to 2 times,
 * and performs an independent critic call per scene.
 */

import { StoryBible, AiProvider, GenerationMode, GeminiModelQuality } from '../types';
import { WrittenPromptBeat } from './stage3PromptWriter';
import { composeDenseCharacterLock, composeDenseLocationLock } from './pipelineSchemas';
import { callGroqChatCompletion, extractCleanJson, resolveDefaultGroqModel } from './groqClient';
import { executeGeminiSchemaCall } from './unifiedAiService';

export interface BeatCheckResult {
  passed: boolean;
  issues: string[];
}

export const BANNED_TEXT_WORDS = [
  'quote',
  'quotation',
  'subtitles',
  'subtitle',
  'caption',
  'captions',
  'on-screen',
  'onscreen',
  'typography',
  'signage',
  'lettering',
  'overlay text',
  'white text',
  'black text',
  'glowing text',
  'bold text',
  'credit text',
  'line of text',
  'lines of text',
  'pixel-font text',
  'written text',
  'visible text',
  'text is visible',
  'single sentence',
  'reading "',
  'words "',
  'text "',
];

/**
 * Creates 4-word shingles from a string for similarity testing
 */
export function getFourWordShingles(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .filter(Boolean);
  const shingles = new Set<string>();
  for (let i = 0; i <= words.length - 4; i++) {
    shingles.add(words.slice(i, i + 4).join(' '));
  }
  return shingles;
}

/**
 * Calculates Jaccard similarity between two sets of shingles
 */
export function calculateShingleOverlap(setA: Set<string>, setB: Set<string>): number {
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const s of setA) {
    if (setB.has(s)) intersection++;
  }
  return intersection / Math.min(setA.size, setB.size);
}

/**
 * Check 1: Narration word coverage
 */
export function verifyWordCoverage(beats: WrittenPromptBeat[], totalWordCount: number): BeatCheckResult {
  const issues: string[] = [];
  if (beats.length === 0) {
    return { passed: false, issues: ['No beats provided for scene'] };
  }

  for (let i = 0; i < beats.length; i++) {
    const b = beats[i];
    if (i === 0 && b.wordRange[0] !== 0) {
      issues.push(`First beat does not start at word index 0 (starts at ${b.wordRange[0]})`);
    }
    if (i > 0) {
      const prev = beats[i - 1];
      if (b.wordRange[0] !== prev.wordRange[1] + 1) {
        issues.push(`Gap or overlap between Beat ${prev.beatIndex} (end: ${prev.wordRange[1]}) and Beat ${b.beatIndex} (start: ${b.wordRange[0]})`);
      }
    }
  }

  const lastBeat = beats[beats.length - 1];
  if (lastBeat.wordRange[1] !== totalWordCount - 1) {
    issues.push(`Final beat does not end at word index ${totalWordCount - 1} (ends at ${lastBeat.wordRange[1]})`);
  }

  return { passed: issues.length === 0, issues };
}

const ABSTRACT_NARRATION_LEAK_CUE =
  /\b(?:realized|remembered|decided|discovered|described|explained|whispered|wondered|thought|believed|promised|expected|built|subscribe|continued|revealed|never\s+knew|since\s+birth|years\s+ago|was\s+the|every\s+single)\b/i;

function isConcreteWorldEntityNgram(ngram: string, bible?: StoryBible): boolean {
  if (!bible) return false;
  const worldCorpus = [
    ...(bible.cast || []).flatMap((c) => [
      c.id.replace(/_/g, ' '),
      c.role,
      c.visualLock,
      c.permanentAnatomy || '',
      c.eraWardrobe || '',
      c.surfacePatterns || '',
    ]),
    ...(bible.locations || []).flatMap((l) => [
      l.id.replace(/_/g, ' '),
      l.visualLock,
      l.surfacePatterns || '',
      l.spatialPlacement || '',
    ]),
    bible.threat?.canonicalLook || '',
    bible.spatialMap || '',
    ...(bible.referents || []).flatMap((r) => [r.concreteEntity, r.visualDepiction]),
  ]
    .join(' ')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ');

  return worldCorpus.includes(ngram);
}

/**
 * Check 2: Quotation marks, verbatim narration-clause leaks (exempting concrete Bible entity noun phrases),
 * banned text keywords, and stray overlay digits.
 */
export function verifyTextLeaks(beat: WrittenPromptBeat, bible?: StoryBible): BeatCheckResult {
  const issues: string[] = [];
  const prompt = beat.imagePrompt || '';

  // Quotation marks check
  if (prompt.includes('"') || prompt.includes('“') || prompt.includes('”')) {
    issues.push(`Contains quotation marks in prompt text`);
  }

  // Banned text words check
  const lowerPrompt = prompt.toLowerCase();
  for (const banned of BANNED_TEXT_WORDS) {
    if (lowerPrompt.includes(banned)) {
      issues.push(`Contains banned text-inducing keyword: "${banned}"`);
    }
  }

  // Spoken narration leak check: flag 5+ consecutive copied words OR 3+ word abstract/meta narrator clauses,
  // while exempting concrete cast/prop/location noun phrases like "solar-powered mechanical beasts".
  const spokenWords = beat.textSpan
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const normalizedLowerPrompt = lowerPrompt.replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ');

  if (spokenWords.length >= 5) {
    for (let i = 0; i <= spokenWords.length - 5; i++) {
      const fiveGram = spokenWords.slice(i, i + 5).join(' ');
      if (!isConcreteWorldEntityNgram(fiveGram, bible) && normalizedLowerPrompt.includes(fiveGram)) {
        issues.push(`Contains verbatim spoken narration clause leak: "${fiveGram}"`);
        break;
      }
    }
  }
  if (!issues.some((iss) => iss.includes('spoken narration')) && spokenWords.length >= 3) {
    const commonConnectives = new Set(['in the middle', 'at the edge', 'of the church', 'on the ground']);
    for (let i = 0; i <= spokenWords.length - 3; i++) {
      const trigram = spokenWords.slice(i, i + 3).join(' ');
      if (
        !commonConnectives.has(trigram) &&
        ABSTRACT_NARRATION_LEAK_CUE.test(trigram) &&
        !isConcreteWorldEntityNgram(trigram, bible) &&
        normalizedLowerPrompt.includes(trigram)
      ) {
        issues.push(`Contains 3-consecutive-word spoken narration leak: "${trigram}"`);
        break;
      }
    }
  }

  // No stray digits in image prompt if present in overlay (matching whole numbers & ignoring --ar aspect flags)
  if (beat.overlayText) {
    const promptWithoutAr = prompt.replace(/--ar\s+[0-9:]+/gi, '');
    const digitMatch = beat.overlayText.match(/\d+/g);
    if (digitMatch) {
      for (const d of digitMatch) {
        const digitBoundaryRegex = new RegExp(`(?<!\\d)${d}(?!\\d)`);
        if (digitBoundaryRegex.test(promptWithoutAr)) {
          issues.push(`Prompt mentions digit sequence "${d}" which belongs solely in overlayText`);
        }
      }
    }
  }

  return { passed: issues.length === 0, issues };
}

/**
 * Check 3: Subject presence and valid sentence openings
 */
export function verifySubjectAndGrammar(beat: WrittenPromptBeat, _bible: StoryBible): BeatCheckResult {
  const issues: string[] = [];
  const prompt = (beat.imagePrompt || '').trim();

  if (!prompt) {
    return { passed: false, issues: ['Prompt is completely empty'] };
  }

  // Starts with lowercase check
  if (/^[a-z]/.test(prompt)) {
    issues.push('Prompt starts with a lowercase letter');
  }

  // Checks for bare pronoun or detached body part opening
  const badOpenings = [
    /^(?:his|her|their|its)\s+(?:bare\s+)?(?:feet|hands|shoulders|arms|face|eyes|fingers|back)\b/i,
    /^(?:shoulders|hands|feet|arms|face|eyes)\s+(?:slumped|reaching|twisted|frozen)\b/i,
    /^(?:he|she|they|it)\s+(?:stands|kneels|looks|walks|reaches)\b/i,
  ];

  for (const pattern of badOpenings) {
    if (pattern.test(prompt)) {
      issues.push('Prompt starts with a bare pronoun or detached body part instead of a grounded subject');
    }
  }

  return { passed: issues.length === 0, issues };
}

function stripLockedBibleContextForShingles(prompt: string, bible?: StoryBible): string {
  let clean = (prompt || '')
    .replace(/^(?:Cinematic 16:9 widescreen composition|Vertical 9:16 portrait composition)(?:\s*[,.:;-]\s*|\s+)*/gi, '')
    .replace(/\s*--ar\s+[0-9:]+.*$/i, '')
    .replace(/\bVisual Style:[^.]*\.?/gi, '')
    .replace(/\bFeaturing\s+[^.(]+\([^)]*\)\.?/gi, '');

  if (bible) {
    const lockedSegments: string[] = [];
    for (const c of bible.cast || []) {
      lockedSegments.push(
        composeDenseCharacterLock(c, 80),
        c.visualLock,
        c.permanentAnatomy || '',
        c.eraWardrobe || '',
        c.surfacePatterns || ''
      );
      const escName = c.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/_/g, '[\\s_]?');
      clean = clean.replace(new RegExp(`\\b${escName}\\s*\\([^)]+\\)`, 'gi'), c.id);
    }
    for (const l of bible.locations || []) {
      lockedSegments.push(
        composeDenseLocationLock(l, 80),
        l.visualLock,
        l.surfacePatterns || '',
        l.spatialPlacement || ''
      );
    }
    for (const seg of lockedSegments) {
      const trimmed = (seg || '').trim();
      if (trimmed.length >= 16) {
        const esc = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        clean = clean.replace(new RegExp(esc, 'gi'), ' ');
      }
    }
  }

  return clean.replace(/\s{2,}/g, ' ').trim();
}

/**
 * Check 4: Near-duplicate check with scene beats (masking shared 60-80 word character/location locks)
 */
export function verifyNearDuplicates(
  beat: WrittenPromptBeat,
  allSceneBeats: WrittenPromptBeat[],
  bible?: StoryBible
): BeatCheckResult {
  const issues: string[] = [];
  const thisShingles = getFourWordShingles(stripLockedBibleContextForShingles(beat.imagePrompt, bible));
  const lowerThisPrompt = (beat.imagePrompt || '').toLowerCase();
  const lowerThisSpan = (beat.textSpan || '').toLowerCase();

  // Extract main physical action signatures (e.g. pulling/reaching for book) to prevent repeating Beat 1's action on a later reaction beat
  const actionSignaturePatterns: Array<{ id: string; regex: RegExp; spanAllowRegex: RegExp }> = [
    {
      id: 'reaching/pulling object from shelf',
      regex: /\b(?:reaches?\s+(?:up|toward)|hand\s+pulls?|grasps?|pulls?\s+(?:a|an|the)\s+(?:thick|old|heavy|worn|dusty)?\s*(?:leather-bound\s+)?(?:book|volume|tome))\b/i,
      spanAllowRegex: /\b(?:pull|pulls|grab|grabs|reach|reaches|shelf|book|take|takes)\b/i,
    },
    {
      id: 'opening door/hatch',
      regex: /\b(?:opens?|pulls?\s+open|swings?\s+open)\s+(?:a|an|the)\s+(?:door|hatch|lid|gate)\b/i,
      spanAllowRegex: /\b(?:open|opens|hatch|door|gate|lid)\b/i,
    },
  ];

  for (const other of allSceneBeats) {
    if (other.beatIndex === beat.beatIndex) continue;
    const otherShingles = getFourWordShingles(stripLockedBibleContextForShingles(other.imagePrompt, bible));
    const overlap = calculateShingleOverlap(thisShingles, otherShingles);
    if (overlap >= 0.5) {
      issues.push(
        `High 4-word shingle similarity (${Math.round(overlap * 100)}%) with Beat ${other.beatIndex}`
      );
    }

    if (other.beatIndex < beat.beatIndex) {
      const lowerOtherPrompt = (other.imagePrompt || '').toLowerCase();
      for (const sig of actionSignaturePatterns) {
        if (
          sig.regex.test(lowerThisPrompt) &&
          sig.regex.test(lowerOtherPrompt) &&
          !sig.spanAllowRegex.test(lowerThisSpan)
        ) {
          issues.push(
            `Repeats Beat ${other.beatIndex}'s action (${sig.id}) even though Spoken Words "${beat.textSpan}" describe a different moment`
          );
          break;
        }
      }
    }
  }

  return { passed: issues.length === 0, issues };
}

/**
 * Check 5: Entity Whitelist & Forbidden Anachronisms
 */
export function verifyForbiddenElements(beat: WrittenPromptBeat, bible: StoryBible): BeatCheckResult {
  const issues: string[] = [];
  const lowerPrompt = beat.imagePrompt.toLowerCase();

  // Forbidden terms from bible
  for (const forbidden of bible.forbidden) {
    const cleanForbidden = forbidden.toLowerCase().trim();
    if (cleanForbidden && lowerPrompt.includes(cleanForbidden)) {
      issues.push(`Contains forbidden element or anachronism: "${forbidden}"`);
    }
  }

  // Detect unstated common inventions
  const knownInventions = [
    '20-foot clawed shadow',
    'clawed shadow',
    'black vortex',
    'vortex of shadow',
    'demonic silhouette',
    'chalked plague cross',
    'bottle-glass',
  ];
  for (const inv of knownInventions) {
    if (lowerPrompt.includes(inv)) {
      issues.push(`Contains unstated invented trope: "${inv}"`);
    }
  }

  return { passed: issues.length === 0, issues };
}

function extractDynamicThreatKeywords(bible: StoryBible): string[] {
  const baseline = ['glowing amber eyes', 'cracked parchment skin', 'black ink veins', 'ink veins'];
  const rawCanonical = (bible.threat?.canonicalLook || '').trim();
  if (
    !rawCanonical ||
    /^(?:none|n\/a|no\s+(?:threat|active(?:\s+physical)?\s+threat|antagonist|monster|hazard)|not\s+applicable)[.\s]*$/i.test(
      rawCanonical
    )
  ) {
    return baseline;
  }
  const canonical = rawCanonical.toLowerCase();

  const castText = (bible.cast || []).map((c) => c.visualLock.toLowerCase()).join(' | ');
  const dynamic = canonical
    .split(/[,;.]|\band\b|\bwith\b/i)
    .map((part) => part.trim().replace(/^a\s+|^an\s+|^the\s+/i, ''))
    .filter((part) => part.split(/\s+/).length >= 2 && part.length >= 8 && !castText.includes(part));

  return Array.from(new Set([...baseline, ...dynamic]));
}

/**
 * Check 6: Style Bleed & Threat Containment
 */
export function verifyStyleBleed(
  beat: WrittenPromptBeat,
  bible: StoryBible,
  generationMode: GenerationMode = 'image'
): BeatCheckResult {
  const issues: string[] = [];
  const lowerPrompt = beat.imagePrompt.toLowerCase();
  const hasThreatInSubjects = (beat.subjectIds || []).some((id) =>
    id.toLowerCase().includes('threat') || id.toLowerCase().includes('monster') || id.toLowerCase().includes('dead')
  );

  // Threat keywords extracted from threat canonicalLook plus baseline leak checks
  const threatKeywords = extractDynamicThreatKeywords(bible);
  for (const kw of threatKeywords) {
    if (lowerPrompt.includes(kw) && !hasThreatInSubjects) {
      issues.push(`Threat visual feature "${kw}" bled into a non-threat beat`);
    }
  }

  // Image mode audio & base kinetic leak check
  if (generationMode === 'image') {
    if (/\b(?:electric\s+hum|humming|buzzing|hissing|groaning|creaking)\b/i.test(beat.imagePrompt)) {
      issues.push('Image prompt contains audio/sound cue');
    }
    if (/\bswirls?\b/i.test(beat.imagePrompt)) {
      issues.push('Image prompt contains active motion verb "swirl" instead of a frozen still-frame state');
    }
  }

  // Optical bokeh check on stylized non-photoreal styles
  const fam = bible.styleFamily;
  if (
    (fam === 'stylized_3d' || fam === 'illustration_2d' || fam === 'minimalist_flat') &&
    /\b(?:out[-\s]+of[-\s]+focus|shallow\s+depth\s+of\s+field|bokeh)\b/i.test(beat.imagePrompt)
  ) {
    issues.push(`Optical camera lens blur ("out of focus" / "shallow depth of field") contradicts ${fam} style`);
  }

  // Fake precision check
  if (/\b\d{3,4}\s*K\b/i.test(beat.imagePrompt)) {
    issues.push('Contains fake precision Kelvin lighting value');
  }
  if (/\b\d+%\s*(?:weight|fill|key)\b/i.test(beat.imagePrompt)) {
    issues.push('Contains fake precision percentage');
  }
  if (/\b\d+[- ]degree\b/i.test(beat.imagePrompt)) {
    issues.push('Contains fake precision degree angle');
  }

  return { passed: issues.length === 0, issues };
}

export function verifyShotLabelMatch(
  beat: WrittenPromptBeat,
  generationMode: GenerationMode = 'image',
  bible?: StoryBible
): BeatCheckResult {
  const issues: string[] = [];
  const lowerPrompt = beat.imagePrompt.toLowerCase();
  const shotSize = (beat.shotSize || '').toLowerCase();

  // OTS requires at least two non-location subjects
  if (shotSize.includes('over-the-shoulder') || shotSize.includes('ots')) {
    const locationIds = new Set((bible?.locations || []).map((l) => l.id.toLowerCase().trim()));
    const castIds = new Set([
      ...(bible?.cast || []).map((c) => c.id.toLowerCase().trim()),
      ...(bible?.parallelCast || []).flatMap((pc) => [
        pc.sourceId.toLowerCase().trim(),
        pc.parallelId.toLowerCase().trim(),
      ]),
    ]);
    const locRegex =
      /\b(?:aisle|room|hallway|library|cabin|church|street|sky|ocean|forest|house|corridor|observatory|chamber|workshop|kitchen|diner|cavern|lab|laboratory|cockpit|mansion|alley|bridge|harbor|beach|shore|tower|train|car|boat|ship|stage|studio|booth|cell|vault|ruins|desert|oasis|jungle|mountain|cave|tunnel|office|classroom|hospital|clinic|garden|yard|market|plaza|square|crossroads|stall|scene)\b/i;
    const personSubjects = (beat.subjectIds || []).filter((id) => {
      const lower = id.toLowerCase().trim();
      if (!lower || locationIds.has(lower) || locRegex.test(lower)) return false;
      if (castIds.size > 0) {
        return (
          castIds.has(lower) ||
          /\b(?:threat|monster|dead|crowd|villagers|peasants|guards|soldiers|crew|operatives)\b/i.test(lower)
        );
      }
      return true;
    });
    if (personSubjects.length < 2) {
      issues.push('Over-the-shoulder (OTS) shot requires at least two people/subjects in metadata');
    }
  }

  // Contradiction checks
  if (shotSize.includes('wide') && (lowerPrompt.includes('extreme close-up') || lowerPrompt.includes('tight facial detail'))) {
    issues.push('Shot label "wide" contradicts tight close-up language in prompt');
  }
  if ((shotSize.includes('close-up') || shotSize.includes('macro')) && lowerPrompt.includes('wide panoramic establishing')) {
    issues.push('Shot label "close-up" contradicts wide establishing language in prompt');
  }
  if (
    (shotSize.includes('close-up') || shotSize.includes('extreme close-up')) &&
    /\b(?:floor\s+grating|occupies\s+the\s+frame\s+between|cylindrical\s+hull\s+interior)\b/.test(lowerPrompt)
  ) {
    issues.push('Shot label "close-up" contradicts wide multi-subject interior room/floor framing');
  }
  if (
    (shotSize.includes('close-up') || shotSize.includes('extreme close-up')) &&
    /\b(?:submersible\s+interior|cabin\s+interior|room\s+interior|inside\s+(?:a|an|the)\s+(?:submersible|cabin|room|chamber|hallway|corridor|church\s+nave))\b/.test(
      lowerPrompt
    ) &&
    (beat.subjectIds || []).filter((id) => !/\b(?:interior|room|cabin|submersible|chamber|hallway|church|scene)\b/i.test(id)).length >= 2
  ) {
    issues.push('Shot label "close-up" contradicts multi-subject interior room framing');
  }
  if (
    shotSize.includes('close-up') &&
    /\b(?:boots?|shoes?|sandals?|sneakers?|footwear)\b/.test(lowerPrompt) &&
    /\b(?:face|eyes|stares?|wide-eyed|expression|brow|chin|lips)\b/.test(lowerPrompt)
  ) {
    issues.push('Close-Up facial shot leaks full-body footwear (boots/shoes)');
  }

  // Conflicting simultaneous camera vectors in Text-to-Video mode
  if (generationMode === 'video') {
    const hasPushIn = /\b(?:dolly in|push in|push-in)\b/.test(lowerPrompt);
    const hasPullOut = /\b(?:dolly out|pull back|pull-out)\b/.test(lowerPrompt);
    if (hasPushIn && hasPullOut) {
      issues.push('Conflicting simultaneous camera motion vectors (push-in and pull-out) in single video beat');
    }
    if (/\bpan left\b/.test(lowerPrompt) && /\bpan right\b/.test(lowerPrompt)) {
      issues.push('Conflicting simultaneous camera pan directions (pan left and pan right) in single video beat');
    }
    if (/\btilt up\b/.test(lowerPrompt) && /\btilt down\b/.test(lowerPrompt)) {
      issues.push('Conflicting simultaneous camera tilt directions (tilt up and tilt down) in single video beat');
    }
  }

  return { passed: issues.length === 0, issues };
}

export function verifyEntityWhitelist(beat: WrittenPromptBeat, bible: StoryBible): BeatCheckResult {
  const issues: string[] = [];
  const validIds = new Set<string>([
    ...bible.cast.map((c) => c.id.toLowerCase()),
    ...(bible.parallelCast || []).flatMap((pc) => [pc.sourceId.toLowerCase(), pc.parallelId.toLowerCase()]),
    ...bible.locations.map((l) => l.id.toLowerCase()),
    'threat',
    'monster',
    'villagers',
    'peasants',
    'crowd',
    'church',
    'scene',
  ]);

  for (const subId of beat.subjectIds || []) {
    const cleanId = subId.toLowerCase().trim();
    if (cleanId && !validIds.has(cleanId)) {
      issues.push(`Subject ID "${subId}" is not whitelisted in the Story Bible`);
    }
  }

  return { passed: issues.length === 0, issues };
}

/**
 * Check 8: Story-flow actor presence, blocking alignment, and verb-target sightlines
 */
export function verifyBeatStoryFlow(beat: WrittenPromptBeat, bible: StoryBible): BeatCheckResult {
  const issues: string[] = [];
  const lowerPrompt = (beat.imagePrompt || '').toLowerCase();
  const span = (beat.textSpan || '').trim();

  // Check active cast presence (do not silently vanish required cast IDs)
  for (const subId of beat.subjectIds || []) {
    const castMember = (bible.cast || []).find(
      (c) => c.id.toLowerCase() === subId.toLowerCase()
    );
    if (!castMember) continue;
    const idTokens = castMember.id.toLowerCase().replace(/_/g, ' ').split(/\s+/).filter((w) => w.length > 2);
    const roleTokens = (castMember.role || '').toLowerCase().split(/\s+/).filter((w) => w.length > 3);
    const lockTokens = `${castMember.visualLock} ${castMember.eraWardrobe || ''}`
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 4)
      .slice(0, 6);

    const escapeRegExp = (str: string) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const hasNameOrRole = [...idTokens, ...roleTokens].some((tok) => {
      const escaped = escapeRegExp(tok);
      return new RegExp(`(?:^|[^a-z0-9_])${escaped}(?:$|[^a-z0-9_])`, 'i').test(lowerPrompt);
    });
    const matchedLockCount = lockTokens.filter((tok) => lowerPrompt.includes(tok)).length;

    if (!hasNameOrRole && matchedLockCount < 2) {
      issues.push(
        `Missing required subject "${castMember.id}" (${castMember.role}) from beat prompt despite being active in subjectIds`
      );
    }
  }

  // Check verb-target sightline visibility ("seeking an oasis" -> target must appear, not empty face crop)
  const sightMatch = span.match(
    /\b(?:seeking|searching\s+for|looking\s+for|spotting|approaching|heading\s+toward|gazing\s+toward|scanning\s+for)\s+(?:an?\s+|the\s+)?([a-z0-9_-]+)/i
  );
  if (sightMatch && sightMatch[1]) {
    const targetWord = sightMatch[1].toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (targetWord.length >= 3 && !lowerPrompt.includes(targetWord)) {
      issues.push(
        `Spoken phrase seeks/approaches "${targetWord}", but "${targetWord}" is missing from visual prompt sightline`
      );
    }
  }

  return { passed: issues.length === 0, issues };
}

/**
 * Runs all deterministic code checks for a single beat
 */
export function verifyBeatCodeChecks(
  beat: WrittenPromptBeat,
  sceneBeats: WrittenPromptBeat[],
  bible: StoryBible,
  format: 'short' | 'long' = 'long',
  generationMode: GenerationMode = 'image',
  targetVideoDuration?: number
): BeatCheckResult {
  const issues: string[] = [];

  // Check 1: Text & subtitle leaks
  const textCheck = verifyTextLeaks(beat, bible);
  if (!textCheck.passed) issues.push(...textCheck.issues);

  // Check 2: Grounded subject & valid grammar
  const subjectCheck = verifySubjectAndGrammar(beat, bible);
  if (!subjectCheck.passed) issues.push(...subjectCheck.issues);

  // Check 3: Near-duplicates
  const duplicateCheck = verifyNearDuplicates(beat, sceneBeats, bible);
  if (!duplicateCheck.passed) issues.push(...duplicateCheck.issues);

  // Check 4: Forbidden tropes & anachronisms
  const forbiddenCheck = verifyForbiddenElements(beat, bible);
  if (!forbiddenCheck.passed) issues.push(...forbiddenCheck.issues);

  // Check 5: Style bleed & fake precision
  const styleCheck = verifyStyleBleed(beat, bible, generationMode);
  if (!styleCheck.passed) issues.push(...styleCheck.issues);

  // Check 6: Shot-label match & video motion vector consistency
  const labelCheck = verifyShotLabelMatch(beat, generationMode, bible);
  if (!labelCheck.passed) issues.push(...labelCheck.issues);

  // Check 7: Entity whitelist
  const entityCheck = verifyEntityWhitelist(beat, bible);
  if (!entityCheck.passed) issues.push(...entityCheck.issues);

  // Check 8: Story-flow actor presence & verb-target sightlines
  const flowCheck = verifyBeatStoryFlow(beat, bible);
  if (!flowCheck.passed) issues.push(...flowCheck.issues);

  // Pacing boundaries (Image Phrase Cuts allow 2-6 word phrases up to ~2.8s at 140 WPM without triggering repairs)
  const minDwell = generationMode === 'video' ? 0.8 : 0.45;
  const maxDwell =
    generationMode === 'video'
      ? Math.max(format === 'short' ? 2.2 : 3.0, targetVideoDuration || 4.0)
      : format === 'short'
        ? 2.8
        : 3.0;
  if (beat.estimatedSeconds < minDwell || beat.estimatedSeconds > maxDwell) {
    issues.push(`Beat duration (~${beat.estimatedSeconds}s) violates dwell bounds (${minDwell}s - ${maxDwell}s)`);
  }

  return { passed: issues.length === 0, issues };
}

/**
 * Single-beat repair loop: regenerates a failing beat up to 2 rounds
 */
export async function repairFailingBeat(
  beat: WrittenPromptBeat,
  issues: string[],
  bible: StoryBible,
  apiKey: string,
  modelQuality: GeminiModelQuality = 'standard',
  provider: AiProvider = 'gemini',
  groqModel?: string,
  userSignal?: AbortSignal,
  generationMode: GenerationMode = 'image'
): Promise<WrittenPromptBeat> {
  const isVideoMode = generationMode === 'video';
  const modeRule = isVideoMode
    ? '7. Keep ONE smooth camera vector that settles cleanly (never stack push-in with pull-out) and end with brief ambient foley (no dialogue).'
    : '7. Keep this as a frozen still-frame moment with ZERO camera motion verbs and ZERO audio/sound cues.';

  const castLocksText = (bible.cast || [])
    .filter(
      (c) =>
        (beat.subjectIds || []).length === 0 ||
        (beat.subjectIds || []).some((id) => id.toLowerCase() === c.id.toLowerCase())
    )
    .map((c) => `- ${c.id} (${c.role}): ${composeDenseCharacterLock(c, 80)}`)
    .join('\n');
  const locationLocksText = (bible.locations || [])
    .map((l) => `- ${l.id}: ${composeDenseLocationLock(l, 80)}`)
    .join('\n');

  const prompt = `You are a prompt doctor. Fix this single AI ${isVideoMode ? 'video' : 'image'} prompt which failed quality checks.

FAILING PROMPT:
"""${beat.imagePrompt}"""

DETECTED ISSUES:
${issues.map((iss) => `- ${iss}`).join('\n')}

BEAT REQUIREMENTS:
- What We See: ${beat.depicts}
- Shot Size: ${beat.shotSize}
- Camera Angle: ${beat.angle}
- Required Subjects: ${(beat.subjectIds || []).join(', ') || 'See Bible Cast'}${beat.blockingCue ? `\n- Spatial Blocking: ${beat.blockingCue}` : ''}
- Spoken Words (DO NOT QUOTE VERBATIM AS TEXT): "${beat.textSpan}"
- Style: ${bible.worldStyle}

LOCKED BIBLE BLUEPRINTS (Preserve exact identity, anatomy, clothing & patterns):
${castLocksText || 'None specified'}
${locationLocksText ? `\nLocations:\n${locationLocksText}` : ''}

REPAIR RULES:
1. Write 60 to 110 words preserving the locked character and location descriptions accurately while fixing ONLY the detected issues.
2. DO NOT quote spoken words or mention text, numbers, quotation marks, or captions.
3. Start cleanly with framing and EVERY required subject present in frame (honoring Spatial Blocking and sightlines).
4. No bare pronouns or detached limbs at start.
5. No fake precision (no Kelvin, %, degrees).
6. Resolve any figurative metaphors to concrete story entities.
${modeRule}

Return ONLY the corrected prompt text as plain string with no markdown formatting.`;

  try {
    if (provider === 'groq') {
      const fixedText = await callGroqChatCompletion(
        apiKey,
        [{ role: 'user', content: prompt }],
        {
          model: resolveDefaultGroqModel(groqModel, modelQuality),
          jsonMode: false,
          includeReasoningOptions: true,
          temperature: 0.1,
          signal: userSignal,
        }
      );
      const cleanFixedText = fixedText ? fixedText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim() : '';
      if (cleanFixedText) {
        return {
          ...beat,
          imagePrompt: cleanFixedText.replace(/^["']|["']$/g, ''),
        };
      }
    } else {
      const fixedText = await executeGeminiSchemaCall<string>({
        apiKey,
        prompt,
        modelQuality,
        responseMimeType: 'text/plain',
        temperature: 0.1,
        thinkingLevel: 'minimal',
        errorContext: 'Beat repair',
        userSignal,
        maxAttempts: 2,
        timeoutMs: 18000,
      });
      if (typeof fixedText === 'string' && fixedText.trim()) {
        return {
          ...beat,
          imagePrompt: fixedText.trim().replace(/^["']|["']$/g, ''),
        };
      }
    }
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw err;
    }
    // If repair call fails, return original
  }

  return beat;
}

/**
 * Independent Critic Pass per Scene
 */
export async function runSceneCritic(
  sceneIndex: number,
  narrationSlice: string,
  beats: WrittenPromptBeat[],
  bible: StoryBible,
  apiKey: string,
  modelQuality: GeminiModelQuality = 'standard',
  provider: AiProvider = 'gemini',
  groqModel?: string,
  userSignal?: AbortSignal
): Promise<Map<number, string[]>> {
  const critiqueMap = new Map<number, string[]>();

  if (userSignal?.aborted) {
    throw new DOMException('Cancelled by user', 'AbortError');
  }

  const prompt = `You are an independent script supervisor and critic.
Evaluate whether the following final image prompts accurately visualize the story without hallucinating or leaking text.

NARRATION FOR SCENE ${sceneIndex}:
"""${narrationSlice}"""

STORY BIBLE FACTS:
Referents: ${bible.referents.map((r) => `"${r.phrase}" -> ${r.concreteEntity}`).join('; ')}
Withheld: ${bible.withheld.join('; ')}
Forbidden: ${bible.forbidden.join('; ')}

PROMPTS TO CRITIQUE:
${beats.map((b) => `BEAT ${b.beatIndex}:
- Spoken: "${b.textSpan}"
- Depicts: ${b.depicts}
- Prompt: "${b.imagePrompt}"`).join('\n\n')}

For each beat, answer:
1. Does the picture show what the story actually means?
2. Are figurative metaphors resolved to concrete entities?
3. Does it reveal anything withheld?
4. Are any elements, creatures, or characters invented?

Output JSON format:
{
  "critiques": [
    { "beatIndex": 1, "passed": true, "issues": [] }
  ]
}`;

  try {
    let parsed: any = null;

    if (provider === 'groq') {
      const rawText = await callGroqChatCompletion(
        apiKey,
        [{ role: 'user', content: prompt }],
        {
          model: resolveDefaultGroqModel(groqModel, modelQuality),
          jsonMode: true,
          temperature: 0.1,
          signal: userSignal,
        }
      );
      parsed = extractCleanJson(rawText);
    } else {
      parsed = await executeGeminiSchemaCall<any>({
        apiKey,
        prompt,
        modelQuality,
        responseMimeType: 'application/json',
        temperature: 0.1,
        thinkingLevel: 'minimal',
        errorContext: `Scene ${sceneIndex} critic`,
        userSignal,
      });
    }

    if (parsed) {
      for (const item of parsed.critiques || []) {
        if (!item.passed && Array.isArray(item.issues) && item.issues.length > 0) {
          critiqueMap.set(item.beatIndex, item.issues);
        }
      }
    }
  } catch (err: any) {
    if (err?.name === 'AbortError' || userSignal?.aborted) {
      throw err;
    }
    // Critic pass is non-blocking on network failure
  }

  return critiqueMap;
}

/**
 * Main Stage 4 entry point: verifies, repairs, and returns final verified beats
 */
export async function stage4VerifyAndRepairScene(
  sceneIndex: number,
  sceneNarration: string,
  beats: WrittenPromptBeat[],
  bible: StoryBible,
  format: 'short' | 'long' = 'long',
  apiKey: string,
  modelQuality: GeminiModelQuality = 'standard',
  userSignal?: AbortSignal,
  onStatusMessage?: (msg: string) => void,
  provider: AiProvider = 'gemini',
  groqModel?: string,
  options?: { runLlmCritic?: boolean; generationMode?: GenerationMode; targetVideoDuration?: number }
): Promise<WrittenPromptBeat[]> {
  const verifiedBeats: WrittenPromptBeat[] = [];
  const genMode = options?.generationMode || 'image';
  const targetVideoDuration = options?.targetVideoDuration;

  for (let i = 0; i < beats.length; i++) {
    if (userSignal?.aborted) {
      throw new DOMException('Cancelled by user', 'AbortError');
    }

    let currentBeat = beats[i];
    const initialCheck = verifyBeatCodeChecks(currentBeat, beats, bible, format, genMode, targetVideoDuration);
    const isPromptRewritableIssue = (issue: string): boolean => !/^Beat duration \(/i.test(issue);
    const rewritableInitialIssues = initialCheck.issues.filter(isPromptRewritableIssue);

    if (rewritableInitialIssues.length > 0) {
      if (onStatusMessage) {
        onStatusMessage(`Repairing Beat ${currentBeat.beatIndex} in Scene ${sceneIndex}...`);
      }

      // Round 1 Repair
      let repaired = await repairFailingBeat(currentBeat, rewritableInitialIssues, bible, apiKey, modelQuality, provider, groqModel, userSignal, genMode);
      let secondCheck = verifyBeatCodeChecks(repaired, beats, bible, format, genMode, targetVideoDuration);
      let rewritableSecondIssues = secondCheck.issues.filter(isPromptRewritableIssue);

      // Round 2 Repair if prompt-rewritable issues persist
      if (rewritableSecondIssues.length > 0) {
        repaired = await repairFailingBeat(repaired, rewritableSecondIssues, bible, apiKey, modelQuality, provider, groqModel, userSignal, genMode);
        secondCheck = verifyBeatCodeChecks(repaired, beats, bible, format, genMode, targetVideoDuration);
        rewritableSecondIssues = secondCheck.issues.filter(isPromptRewritableIssue);
      }

      if (!secondCheck.passed) {
        // Flag in output instead of hiding
        repaired = { ...repaired, flaggedIssue: secondCheck.issues.join('; ') };
      } else {
        repaired = { ...repaired, flaggedIssue: undefined };
      }
      currentBeat = repaired;
    } else if (!initialCheck.passed) {
      currentBeat = { ...currentBeat, flaggedIssue: initialCheck.issues.join('; ') };
    }

    verifiedBeats.push(currentBeat);
  }

  // Independent LLM critic pass is opt-in to keep long-form execution fast on free-tier quotas
  if (options?.runLlmCritic) {
    const criticIssues = await runSceneCritic(sceneIndex, sceneNarration, verifiedBeats, bible, apiKey, modelQuality, provider, groqModel, userSignal);
    for (const b of verifiedBeats) {
      const issues = criticIssues.get(b.beatIndex);
      if (issues && issues.length > 0) {
        b.flaggedIssue = b.flaggedIssue ? `${b.flaggedIssue}; Critic: ${issues.join(', ')}` : `Critic: ${issues.join(', ')}`;
      }
    }
  }

  return verifiedBeats;
}
