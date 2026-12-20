import {
  AllowedShotType,
  Beat,
  Scene,
  StoryBible,
} from "../../types";
import { PlannedClipScene } from "../groundedCheckpoint";
import { isFullClauseText, isStandaloneDatePhrase } from "../beatSplitting";
import { splitDetailEntriesPreservingAbbreviations } from "./promptTextUtils";
import {
  isConfinedSingleSettingStory,
  isDynamicMultiLocationArchetype,
} from "../storyAdapter";
import {
  ALLOWED_SHOT_TYPES,
  ALWAYS_EXTERIOR_LOC_NAME_RE,
  analyzeOppositeSidesNarrative,
  buildObjectStatusLedger,
  buildPropNameRegex,
  CURVED_PROP_NAME_RE,
  CURVED_SHAPE_BANNED_RE,
  CUTOFF_TAIL_WORDS_RE,
  deduplicateLockClauses,
  deriveStyleVocabulary,
  detectPointedDestinations,
  detectTimePhraseShift,
  DOUBLE_COLOR_MODIFIER_COLOR_RE,
  escapeRegExp,
  extractHeroObjectsFromNarration,
  extractQuantityCuesAndAgents,
  extractNamedShortCodes,
  extractNarratedSignQuotes,
  GENERIC_ALT_LIFE_RE,
  getObjectPhaseWindow,
  hasArgumentWording,
  hasFiniteOrActionVerb,
  hasMalformedLockFragment,
  hasVerbEndingInIng,
  inferLocationType,
  isAbstractNarrationSentence,
  isAnimalOrBirdEntity,
  isCabinOrInteriorActionText,
  isConcreteAlternateLife,
  isLightWordAllowedInPalette,
  INTERIOR_EXTERIOR_NOISE_RE,
  isInvalidStateTimelineEntry,
  isNarratedHeroObjectWarranted,
  isSentenceBrokenOrCutoff,
  locationMatchesPlaceName,
  resolveYearStampTargets,
  OCCASION_NAME_RE,
  OCCASION_VISUAL_CUE_RE,
  PROP_ONLY_ROLE_RE,
  TRAILING_DANGLING_PREP_ADJ_RE,
} from "./lockSanitizers";
import {
  analyzeFinalClauseOverlap,
  CAMEL_CASE_ALLOWLIST,
  computeTokenOverlapRatio,
  deduplicatePromptSentences,
  detectEraAnachronisms,
  detectMentalStateWords,
  detectSoundWordsInImagePrompt,
  isMaterializedSoundContext,
  detectSplitVerbObjectGap,
  detectVisualPunchlines,
  extractCanonicalPlacement,
  extractMomentInsetsFromNarration,
  extractPrimaryActionVerbLemma,
  GENERIC_CAST_NAME_TOKENS,
  GROUP_PHRASE_RE,
  hasVisiblePlaceContrastLink,
  inferMaxSceneEffectLevel,
  INLINE_CONFLICTING_FRAMING_RE,
  isBootsOnlyCrop,
  isCastMemberMentionedInText,
  isExteriorLocationOrView,
  isFaceEyesCrop,
  isHandsLeverObjectCrop,
  isPlaceContrastBeatText,
  isShopInteriorActionText,
  LOC_LIGHTING_BAN_RE,
  parseGroupCountVal,
  PLACEHOLDER_WORDING_RE,
  PLACEMENT_PHRASE_RE,
  resolveStyleTagForLocation,
  SCENE_GROUP_GROWTH_RE,
  selectVisibleSignatureFeatures,
  STOPWORDS_RESTATEMENT,
  stripStyleTagAndTailForChecks,
  TITLE_CARD_SENTENCE_RE,
  WRITER_STYLE_PHRASES_RE,
} from "./promptCompiler";
import {
  ADVISORY_WARNING_ISSUE_CODES,
  type ContinuityIssueRecord,
  isErrorSeverityIssue,
} from "./continuityTypes";
export {
  ADVISORY_WARNING_ISSUE_CODES,
  type ContinuityIssueRecord,
  isErrorSeverityIssue,
};

/**
 * Deterministic continuity & state-ledger validator for Image mode (Part 8-13 checks).
 */
export function validateContinuityAndLedger(
  scenes: Scene[],
  bible: StoryBible,
  generationMode: 'image' | 'video' = 'image',
  options?: {
    yearStampEnabled?: boolean;
    expectedYearStamp?: string;
    expectedYearTarget?: { sceneIndex: number; beatIndex: number };
    expectedYearTargets?: Array<{ sceneIndex: number; beatIndex: number; year: string }>;
  }
): ContinuityIssueRecord[] {
  if (generationMode === 'video') return [];
  const issues: ContinuityIssueRecord[] = [];
  const props = Array.isArray(bible.props) ? bible.props : [];
  const fullNarrationForContinuity = scenes.map((sc) => sc.narratorLine || '').join(' ');
  const isDynamicContinuityStory =
    isDynamicMultiLocationArchetype(bible.archetype) &&
    !isConfinedSingleSettingStory(fullNarrationForContinuity);
  const plannedForLedger: PlannedClipScene[] = scenes.map((sc) => ({
    index: sc.index,
    narratorLine: sc.narratorLine || '',
    estimatedSeconds: sc.estimatedSeconds || 3,
    beats: (sc.beats || []).map((b) => ({
      beatIndex: b.beatIndex,
      textSpan: b.textSpan || '',
      estimatedSeconds: b.estimatedSeconds || 1.5,
    })),
  }));
  const resolvedYearTargets: Array<{ sceneIndex: number; beatIndex: number; year: string }> =
    options?.yearStampEnabled === false
      ? []
      : Array.isArray(options?.expectedYearTargets)
        ? options.expectedYearTargets
        : options?.expectedYearTarget && options?.expectedYearStamp
          ? [{ ...options.expectedYearTarget, year: options.expectedYearStamp }]
          : resolveYearStampTargets(plannedForLedger, true);
  const yearTargetMap = new Map<string, string>(
    resolvedYearTargets.map((t) => [`${t.sceneIndex}:${t.beatIndex}`, t.year])
  );
  const objectLedger =
    Array.isArray(bible.objectStatusLedger) && bible.objectStatusLedger.length > 0
      ? bible.objectStatusLedger
      : buildObjectStatusLedger(plannedForLedger, bible);
  const pointedDests = detectPointedDestinations(plannedForLedger);

  const flat: Array<{ scene: Scene; beat: Beat }> = [];
  for (const scene of scenes) {
    for (const beat of scene.beats || []) {
      flat.push({ scene, beat });
    }
  }

  // Part 14 Rule 6 & Part 20 Rule 9: Detect duplicate exterior or duplicate interior locations in Story Bible
  if (bible.locations.length >= 2) {
    const seenSideArchetype = new Map<string, string>();
    for (const loc of bible.locations) {
      const side = inferLocationType(loc, bible);
      const archMatch = loc.name
        .toLowerCase()
        .match(/\b(tower|lighthouse|shop|cottage|house|castle|temple|manor|cabin|library|archive|observatory|lunar\s+module|command\s+module|eagle)\b/);
      if (archMatch) {
        const core = archMatch[1] === 'eagle' ? 'lunar module' : archMatch[1];
        const key = `${core}:${side}`;
        if (seenSideArchetype.has(key)) {
          issues.push({
            sceneIndex: scenes[0]?.index || 1,
            beatIndex: 1,
            code: 'duplicate_location',
            message: `Duplicate ${side} location for "${core}": "${seenSideArchetype.get(key)}" and "${loc.name}" must be merged into one location`,
          });
          break;
        }
        seenSideArchetype.set(key, loc.name);
      }
    }
  }

  for (let i = 0; i < flat.length; i++) {
    const { scene, beat } = flat[i];
    const prev = i > 0 ? flat[i - 1] : null;
    const prompt = beat.imagePrompt || '';
    const matchedLocEarly = beat.locationId
      ? bible.locations.find((l) => l.id === beat.locationId)
      : bible.locations.find((l) => new RegExp(`\\b${escapeRegExp(l.name)}\\b`, 'i').test(prompt)) || bible.locations[0];
    const locStyleInfo = resolveStyleTagForLocation(bible, matchedLocEarly, {
      hasVisibleCast: (beat.castIds?.length ?? 0) > 0,
      lighting: beat.lighting,
      view: beat.view,
    });
    const expectedTagBase = locStyleInfo.styleTag.replace(/[.]+$/, '').trim();
    const body = stripStyleTagAndTailForChecks(prompt, expectedTagBase);

    // (a) Featured prop missing from previous beat's visibleIds or prompt
    if (prev && props.length > 0) {
      const isSpotlightBeat =
        /\bclose[-\s]?up\b/i.test(beat.shotType || '') ||
        /\b(?:illuminat|spotlights?|beam\s+hits?|focuses\s+on|latch|opens|lifts|draws|cradles|nested\s+inside)\b/i.test(
          `${beat.textSpan} ${body}`
        );

      if (isSpotlightBeat) {
        const beatVis = new Set((beat.visibleIds || []).map((v) => v.toLowerCase()));
        const prevVis = new Set((prev.beat.visibleIds || []).map((v) => v.toLowerCase()));

        for (const prop of props) {
          const propIdLow = prop.id.toLowerCase();
          const propNameLow = prop.name.toLowerCase();
          const propNameRx = buildPropNameRegex(prop.name, props);
          const pureActionOnlyForProp = (body.split(/\bDetails:\s*/i)[0] || '').trim();
          const propMentionedInBeat =
            beatVis.has(propIdLow) ||
            beatVis.has(propNameLow) ||
            propNameRx.test(pureActionOnlyForProp);

          const propIsFeatured =
            propMentionedInBeat &&
            (beat.focusId === prop.id ||
              propNameRx.test(beat.textSpan || '') ||
              (/\bclose[-\s]?up\b/i.test(beat.shotType || '') && propNameRx.test(pureActionOnlyForProp)) ||
              new RegExp(`\\b(?:illuminat|hits?|opens?|latch(?:es)?|grips?|focuses\\s+on|cradles?)[^.]{0,50}\\b${escapeRegExp(prop.name)}\\b`, 'i').test(pureActionOnlyForProp));

          if (!propIsFeatured) continue;
          if (prop.firstSceneIndex !== undefined && prop.firstSceneIndex > scene.index) continue;
          if (prop.firstSceneIndex !== undefined && prev.scene.index < prop.firstSceneIndex) continue;
          // Allow an object stored inside a container (case/briefcase/satchel/box/chest) or newly revealed on a door lock beat to appear on its reveal beat
          const isContainerItself = /\b(?:case|briefcase|bag|satchel|box|trunk|chest|luggage|backpack|purse|envelope|folder|pouch|jar|crate|locker|drawer)\b/i.test(prop.name);
          const containerRevealContext = /\b(?:open|opens|opened|hinges?|lid|latch|unbuckl|draws?|retriev|pull|reveal|contain|inside)\b/i.test(
            `${prev.beat.textSpan} ${prev.beat.imagePrompt || ''} ${beat.textSpan} ${body}`
          );
          const isInsideContainerOpening =
            !isContainerItself &&
            /\b(?:case|briefcase|satchel|bag|box|trunk|chest|luggage|backpack|purse|crate|drawer|pocket)\b/i.test(
              `${prev.beat.textSpan} ${prev.beat.imagePrompt || ''} ${beat.textSpan} ${body}`
            ) &&
            containerRevealContext;
          const isFirstNamedPropInScene =
            prop.firstSceneIndex !== undefined &&
            prop.firstSceneIndex === scene.index &&
            isContainerItself &&
            /\b(?:open|opens|opened|pull|pulls|grab|grabs|lift|lifts|reveal|take|takes|set|sets)\b/i.test(
              `${beat.textSpan} ${scene.narratorLine || ''}`
            );
          const isRevealedOnOpenOrAppear =
            isFirstNamedPropInScene ||
            (/\bappeared\b/i.test(scene.narratorLine || '') && /\b(?:lock|door\s*lock|brass\s+lock)\b/i.test(prop.name)) ||
            ((bible.withheld || []).some((w) => propNameRx.test(w)) &&
              Boolean(beat.states?.some((s) => s.includes('lock_revealed') || s.includes('inserted')))) ||
            Boolean(prev.beat.states?.some((s) => s.includes('lock_revealed')));
          if (isInsideContainerOpening || isRevealedOnOpenOrAppear) continue;

          const prevPromptLow = (prev.beat.imagePrompt || '').toLowerCase();
          const propSigTokens = propNameLow.split(/\s+/).filter((w) => w.length >= 4);
          const prevHasAllPropTokens =
            propSigTokens.length > 0 && propSigTokens.every((t) => new RegExp(`\\b${escapeRegExp(t)}\\b`, 'i').test(prevPromptLow));
          const prevHasAnyCompoundComponent =
            /\band\b/i.test(propNameLow) &&
            propSigTokens.some((t) => new RegExp(`\\b${escapeRegExp(t)}\\b`, 'i').test(prevPromptLow));
          const propLockPhrases = [
            prop.shortLock || '',
            prop.detailLock || '',
            prop.exteriorLock || '',
            prop.interiorLock || '',
          ]
            .join(',')
            .split(/[,;]+/)
            .map((c) => c.trim().toLowerCase())
            .filter((c) => c.split(/\s+/).filter((w) => w.length >= 4).length >= 2);
          const prevHasPropLockSignature = propLockPhrases.some((phrase) => {
            const phraseTokens = phrase
              .replace(/^(?:of|an?|the|small|large|heavy|glowing|soft[-\s]?pink|orange)\s+/gi, '')
              .split(/\s+/)
              .filter((w) => w.length >= 4 && !/^(?:with|from|into|onto|that|this|image|small|large|heavy|wireframe|square|cube)$/i.test(w));
            return (
              phraseTokens.length >= 2 &&
              phraseTokens.slice(0, 3).every((t) => new RegExp(`\\b${escapeRegExp(t)}\\b`, 'i').test(prevPromptLow))
            );
          });
          const prevHasProp =
            prevVis.has(propIdLow) ||
            prevVis.has(propNameLow) ||
            propNameRx.test(prev.beat.imagePrompt || '') ||
            prevHasAllPropTokens ||
            prevHasAnyCompoundComponent ||
            prevHasPropLockSignature;

          const introducedEarlierInStory = flat.slice(0, Math.max(0, i - 1)).some((earlier) => {
            const eVis = new Set((earlier.beat.visibleIds || []).map((v) => v.toLowerCase()));
            return (
              eVis.has(propIdLow) ||
              eVis.has(propNameLow) ||
              propNameRx.test(earlier.beat.imagePrompt || '')
            );
          });
          const isPropVanishingOrDissipating =
            /\b(?:vanish(?:es|ed|ing)?|dissipat(?:e|es|ed|ing)|disappear(?:s|ed|ing)?|fad(?:e|es|ed|ing)\s+(?:away|out|completely)|evaporat(?:e|es|ed|ing)|dissolv(?:e|es|ed|ing)\s+(?:into|away)|previously\s+hovered)\b/i.test(
              `${beat.textSpan || ''} ${pureActionOnlyForProp}`
            );

          const matchedPropLocObj = beat.locationId
            ? bible.locations.find((l) => l.id === beat.locationId)
            : undefined;
          const beatLocFixedElements = (
            matchedPropLocObj
              ? [
                  ...(matchedPropLocObj.fixedElements || []),
                  matchedPropLocObj.visualLock || '',
                  matchedPropLocObj.exteriorLock || '',
                  matchedPropLocObj.interiorLock || '',
                ]
              : []
          )
            .join(' ')
            .toLowerCase();
          const propWords = propNameLow.split(/\s+/).filter((w) => w.length >= 4);
          const isLocationFixedElement =
            Boolean(beatLocFixedElements) &&
            (beatLocFixedElements.includes(propNameLow) || propWords.some((w) => beatLocFixedElements.includes(w)));
          const isPlacedOntoProp = new RegExp(
            `\\b(?:deposit(?:s|ed|ing)?|plac(?:e|es|ed|ing)|set(?:s|ting)?|lay(?:s|ing)?)\\b[^.]{0,55}\\b(?:onto|on|upon)\\b[^.]{0,35}\\b${escapeRegExp(prop.name)}\\b`,
            'i'
          ).test(pureActionOnlyForProp);

          const currSpanLowForProp = (beat.textSpan || '').toLowerCase();
          const prevSpanLowForProp = (prev.beat.textSpan || '').toLowerCase();
          const prevIsStampBeatForProp = yearTargetMap.has(`${prev.scene.index}:${prev.beat.beatIndex}`);
          const isFirstSceneActionDebut =
            scene.index === 1 &&
            beat.beatIndex <= 3 &&
            propWords.some((w) => currSpanLowForProp.includes(w) && !prevSpanLowForProp.includes(w)) &&
            !/\b(?:key|box|watch|coin|case)\b/i.test(propNameLow);
          const isDiagnosticEvidenceProp =
            /\b(?:geiger\s+counter|magnifying\s+glass|microscope|telescope|thermometer|barometer|seismograph|spectrograph|radiometer|dosimeter)\b/i.test(
              propNameLow
            ) &&
            /\b(?:radiation|nuclear|isotope|decipher|codebreak|script|magnif|bacteria|virus|cell|star|planet|pressure|temp|seismic|tremor)\b/i.test(
              currSpanLowForProp
            ) &&
            !/\b(?:radiation|nuclear|isotope|decipher|codebreak|script|magnif)\b/i.test(prevSpanLowForProp);

          const isShelfDiscoveryDebut =
            /\b(?:aisle|shelves?|shelf|rack|counter|display)\b/i.test(prevPromptLow) &&
            /\b(?:reach(?:es|ing)?|pull(?:s|ing)?|grab(?:s|bing)?|pick(?:s|ing)?\s+up|lift(?:s|ing)?|select(?:s|ing)?)\b/i.test(
              pureActionOnlyForProp
            ) &&
            /\b(?:shelf|shelves|rack|aisle|stack(?:ed)?)\b/i.test(pureActionOnlyForProp);

          const isFormationAnticipation =
            /\b(?:begins?\s+to\s+form|starts?\s+to\s+form|starting\s+to\s+form|manifest(?:s|ing)?|coalesc(?:e|es|ing)|gather(?:s|ing)?\s+in\s+the\s+air|create(?:s)?\s+literal|sparks?\s+above|energy\s+arcs?|expand(?:s|ing)?\s+(?:rapidly\s+)?against\s+the\s+inner\s+contours|fill(?:s|ing)?\s+(?:the\s+)?(?:mold|cavity)|taking\s+on\s+the\s+[^.]{0,30}\bshape\s+of|conforming\s+(?:strictly\s+)?to\s+the\s+(?:interior\s+)?(?:walls|mold|cavity)|being\s+(?:blown|molded|forged|cast)\s+into)\b/i.test(
              `${prevPromptLow} ${prevSpanLowForProp} ${pureActionOnlyForProp.toLowerCase()}`
            );

          const isSequentialPayloadDebut =
            prop.firstSceneIndex !== undefined &&
            prop.firstSceneIndex === scene.index &&
            prev.scene.index === scene.index &&
            /\b(?:or|as\s+well\s+as|instead)\b/i.test(scene.narratorLine || '') &&
            propWords.some((w) => currSpanLowForProp.includes(w) && !prevSpanLowForProp.includes(w)) &&
            /\b(?:loads?|loading|nests?|nesting|grips?|gripping|places?|placing)\b/i.test(pureActionOnlyForProp) &&
            !/\bopen(?:s|ed|ing)?\b/i.test((beat.states || []).join(' '));

          const isMetaphorPropReveal = new RegExp(
            `\\b(?:internal|metaphor(?:ical)?|symbolic|mental|inner)\\s+(?:[a-z-]+\\s+){0,2}${escapeRegExp(propNameLow)}\\b`,
            'i'
          ).test(scene.narratorLine || '');

          if (
            !prevHasProp &&
            !prevIsStampBeatForProp &&
            !introducedEarlierInStory &&
            !isPropVanishingOrDissipating &&
            !isLocationFixedElement &&
            !isPlacedOntoProp &&
            !isFirstSceneActionDebut &&
            !isDiagnosticEvidenceProp &&
            !isShelfDiscoveryDebut &&
            !isFormationAnticipation &&
            !isSequentialPayloadDebut &&
            !isMetaphorPropReveal &&
            prev.scene.index <= scene.index
          ) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: beat.beatIndex,
              code: 'missing_prop_setup',
              message: `Featured prop "${prop.name}" must appear in the previous beat before being spotlighted`,
            });
          }
        }
      }
    }

    // (b) Placeholder wording & Part 13 Rule 1 ("X: N/A", empty lock line, "unknown") & Part 15 7a
    const hasKeyPlaceholder = /\b[A-Za-z0-9 '&-]+:\s*(?:N\/?A|unknown|none|not\s+applicable)(?!\w)/i.test(prompt);
    const hasEmptyDetailLine = /\b[A-Za-z0-9 '&-]+:\s*(?:[.,;]|$)/m.test((body.match(/\bDetails:\s*(.*)$/i) || ['', ''])[1] || '');
    const hasPlaceholderUnknown =
      /\[\s*unknown\s*\]|\(\s*unknown\s*\)|\bunknown\s+(?:value|lock|trait|detail|placeholder|element|prop|character|entity)\b|(?:^|[:;,]\s*)unknown(?=\s*[:;,.]|$)/i.test(
        body
      );
    if (PLACEHOLDER_WORDING_RE.test(body) || hasKeyPlaceholder || hasEmptyDetailLine || /\bN\/A\b/i.test(body) || hasPlaceholderUnknown) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'placeholder_wording',
        message: 'Contains vague placeholder wording, "X: N/A", "unknown", or an empty lock line',
      });
    }

    // (c) blocky/rectangular/prismatic/jagged on a curved-prop beat
    const isLowPolyStyle = /\b(?:low[-\s]?poly(?:gon)?|ps1|pixelated\s+graphics|flat[-\s]?shaded|early\s+(?:90s|3d)\s+console)\b/i.test(
      `${bible.worldStyle || ''} ${bible.styleTag || ''}`
    );
    const curvedDirectModifierRx = new RegExp(
      `(?:${CURVED_SHAPE_BANNED_RE.source})(?:,|\\s)+(?:[a-z-]+\\s+){0,3}(?:${CURVED_PROP_NAME_RE.source})|(?:${CURVED_PROP_NAME_RE.source})\\s+(?:is|are|looks?|appears?)\\s+(?:a\\s+|an\\s+)?(?:[a-z-]+\\s+){0,2}(?:${CURVED_SHAPE_BANNED_RE.source})`,
      'i'
    );
    const sentences = body.split(/(?<=[.!?])\s+/).filter(Boolean);
    for (const sentence of sentences) {
      if (!CURVED_PROP_NAME_RE.test(sentence)) continue;
      // Exempt explicit rectilinear room/furniture/device words (and low-poly characters, hands, creatures, textures)
      const maskedSentence = sentence
        .replace(
          /\b(?:blocky|rectangular|prismatic|jagged|square[-\s]?shaped)\s+(?:[a-z]+\s+){0,2}(?:trunks?|beams?|rafters?|walls?|crates?|floors?|planks?|platforms?|grid|pillars?|doorway|shadows?|particles?|suction\s+cups?|table|tables|desk|desks|napkin|napkins|bezel|smartphone|phone|mobile|screen|tablet|device|monitor|keyboard|pass|card|book|paper|sheet|frame|sign|flyer|form|box|brick|block|pouch|casing)\b/gi,
          'woodwork'
        )
        .replace(
          isLowPolyStyle
            ? /\b(?:blocky|jagged)(?:,|\s)+(?:[a-z-]+\s+){0,3}(?:low[-\s]?poly(?:gon)?|surfaces?|textures?|edges?|tentacles?|limbs?|geometry|hands?|fingers?|arms?|shoulders?|diner|human|person|fly|housefly|insect|wings?|eyes?|body|legs?|head|paws?|tail|fur|gecko|squirrel|coin|rock|rocks|stone|basalt|cliff|cliffs|shards?|debris|crater|polygon|polygons)\b/gi
            : /(?!)/,
          'geometry'
        );
      if (curvedDirectModifierRx.test(maskedSentence)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'curved_prop_shape',
          message: 'Uses blocky/rectangular/prismatic/jagged shape words on a curved object',
        });
        break;
      }
    }

    // (d) State change with no showing beat
    if (prev) {
      const prevStates = (prev.beat.states || []).map((s) => s.toLowerCase());
      const currStates = (beat.states || []).map((s) => s.toLowerCase());
      const prevClosedCase =
        prevStates.some((s) => s.includes('case:closed')) ||
        /\bclosed\b[^.]{0,30}\bcase\b/i.test(prev.beat.imagePrompt || '');
      const currOpenCase =
        currStates.some((s) => s.includes('case:open')) ||
        /\b(?:partially\s+open|lid\s+hinges\s+open|case\s+is\s+open)\b/i.test(body);
      const showsOpeningAction =
        /\b(?:opens|opening|unlatch(?:es|ing)?|lifts?\s+(?:the\s+)?lid|hinges?\s+open|pushes?\s+(?:the\s+lid\s+)?open|pulls?\s+(?:the\s+lid\s+)?open|cracks?\s+open)\b/i.test(
          `${beat.textSpan} ${prev.beat.textSpan} ${body}`
        );

      if (prevClosedCase && currOpenCase && !showsOpeningAction) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'ungrounded_state_change',
          message: 'Prop opens without a beat showing the opening action',
        });
      }

      const prevWasAttic =
        prevStates.some((s) => s.includes('attic') && !s.includes('dissolved')) ||
        (/\battic\b/i.test(prev.beat.imagePrompt || '') && !/\b(?:dissolv|transform|vanish|concert\s+hall)\b/i.test(prev.beat.imagePrompt || ''));
      const currHallGone =
        /\b(?:attic\s+is\s+(?:completely\s+)?gone|completely\s+vanished)\b/i.test(body) &&
        !/\b(?:dissolv|transform)\b/i.test(prev.beat.imagePrompt || '');
      if (prevWasAttic && currHallGone) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'ungrounded_state_change',
          message: 'Environment vanishes or changes state without a transition beat showing it transform',
        });
      }
    }

    // (e) Intensity exceeding scene effectLevel / narration ceiling
    const maxLevel = inferMaxSceneEffectLevel(scene, bible);
    if (typeof scene.effectLevel === 'number' && scene.effectLevel > maxLevel) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'effect_level_exceeded',
        message: `Scene effect level ${scene.effectLevel} exceeds ceiling ${maxLevel}`,
      });
    } else if (
      maxLevel <= 2 &&
      /\b(?:entire\s+attic[^.]{0,30}\bglitch|glitch(?:ing|es)?|explod(?:e|es|ing)|explosion|erupts?|shatter(?:s|ing)?|cyclone|dissolves?\s+into)\b/i.test(
        body
      )
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'effect_level_exceeded',
        message: `Effect exceeds subtle scene ceiling (maxLevel ${maxLevel})`,
      });
    } else if (
      !/\b(?:explod|explosion|erupt|shatter|blast)\b/i.test(scene.narratorLine || '') &&
      /\b(?:explosion|explodes?|erupts?|shatters?|blast)\b/i.test(body)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'effect_level_exceeded',
        message: 'Invents explosive event not present in the narration',
      });
    }

    // (f) Unbalanced parentheses or incomplete sentence / broken possessive lock
    const openParens = (prompt.match(/\(/g) || []).length;
    const closeParens = (prompt.match(/\)/g) || []).length;
    const hasBrokenPossessive = /[,)]\s*['’]s\b/.test(prompt);
    const hasTruncatedLock =
      /\b(?:features\s+low-resolution|with\s+a|wearing\s+a|and\s+her|and\s+his|with\s+neutral|(?:exhibiting|showing|displaying)\s+(?:stiff|rigid|calm|neutral|blank))\s*[.,]/i.test(
        prompt
      ) ||
      /\bthe\s+(?:shows|reveals|captures|displays|depicts)\b/i.test(body) ||
      /\bstill\s+and\s+still\b/i.test(body) ||
      /(?<!\b(?:high|low|sharp|strong|stark|soft|dramatic|visual|tonal|in|by)\s+)\bcontrast(?:s|ing|ed)?,\s+(?:[a-z])/i.test(body) ||
      /\b(?:and|or)\s+(?:a|an)\s+(?:neutral|calm|intense|steady|blank)\s*[.,]/i.test(prompt) ||
      /,\s*contrasting\s*[.!?]/i.test(prompt) ||
      /,\s*\./.test(prompt) ||
      /\.\s*,/.test(prompt);
    if (openParens !== closeParens || hasBrokenPossessive || hasTruncatedLock) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'broken_lock_or_sentence',
        message: 'Lock or sentence has unbalanced parentheses, split possessive, or mid-clause cutoff',
      });
    }

    // (g) styleTag count !== 1 & Rule 9 per-location mood tag split
    if (expectedTagBase) {
      const tagMatches = prompt.match(new RegExp(escapeRegExp(expectedTagBase), 'gi')) || [];
      if (tagMatches.length !== 1) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'style_tag_count',
          message: `Expected styleTag "${expectedTagBase}" exactly 1 time, found ${tagMatches.length}`,
        });
      }
    }
    if (locStyleInfo.isMoodSplitStory) {
      const isGardenBeat =
        Boolean(matchedLocEarly && /\b(?:memory\s+garden|garden|dreamscape)\b/i.test(matchedLocEarly.name)) ||
        /\bAt\s+Memory\s+Garden\b/i.test(prompt);
      if (!isGardenBeat && /\b(?:ethereal|memory-like)\b/i.test(prompt)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'style_tag_count',
          message: '"ethereal" and "memory-like" mood tags must appear ONLY on Memory Garden beats',
        });
      } else if (isGardenBeat && !/\bethereal\b/i.test(prompt)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'style_tag_count',
          message: 'Memory Garden beat must include "memory-like, ethereal" style mood',
        });
      }
    }

    // Color script forbidden hues check (exempt declared paletteAccents and active prop-sheet colors)
    const sceneColor = bible.colorScript?.find((cs) => cs.sceneIndex === scene.index);
    if (sceneColor && Array.isArray(sceneColor.forbiddenHues) && sceneColor.forbiddenHues.length > 0) {
      const accentAllowedText = (bible.paletteAccents || [])
        .map((a) => `${a.element || ''} ${a.colors || ''}`)
        .join(' ');
      const activePropIds = new Set([...(beat.visibleIds || []), ...(beat.focusId ? [beat.focusId] : [])]);
      const activePropLocksText = (bible.props || [])
        .filter(
          (p) =>
            activePropIds.has(p.id) ||
            (p.name && new RegExp(`\\b${escapeRegExp(p.name)}\\b`, 'i').test(body))
        )
        .map((p) => [p.shortLock, p.exteriorLock, p.interiorLock, p.detailLock].filter(Boolean).join(' '))
        .join(' ');
      for (const hue of sceneColor.forbiddenHues) {
        if (!hue) continue;
        const hueRe = new RegExp(`\\b${escapeRegExp(hue)}\\b`, 'i');
        if (!hueRe.test(body)) continue;
        const isDeclaredAccent =
          hueRe.test(accentAllowedText) &&
          (bible.paletteAccents || []).some((acc) => {
            if (!hueRe.test(acc.colors || '')) return false;
            const toks = (acc.element || '')
              .toLowerCase()
              .split(/[^a-z0-9]+/)
              .filter((t) => t.length >= 3);
            return toks.some((tok) => new RegExp(`\\b${escapeRegExp(tok)}\\b`, 'i').test(body));
          });
        const isActivePropLockedHue = hueRe.test(activePropLocksText);
        if (isDeclaredAccent || isActivePropLockedHue) continue;
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'color_script_conflict',
          message: `Uses forbidden hue "${hue}" before scene color script allows it`,
        });
        break;
      }
    }

    const actionPartOnly = body.split(/\bDetails:\s*/i)[0] || body;

    // Part 8 (1 & 2): View-aware lock contamination & missing setting check
    const isInteriorFrame =
      beat.view === 'interior' ||
      /\b(?:inside\s+the\s+(?:cabin|cockpit|command\s+module|lunar\s+module)|interior\s+of\s+(?:the\s+)?(?:lunar\s+module|command\s+module)|cramped\s+cockpit\s+interior)\b/i.test(
        actionPartOnly
      );
    if (isInteriorFrame && INTERIOR_EXTERIOR_NOISE_RE.test(body)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'wrong_view_lock',
        message: 'Interior beat contains exterior-only silhouette details such as landing legs',
      });
    }
    const headerStartsInside = /\bInside\s+[^,]+/i.test(actionPartOnly.slice(0, 120));
    const headerStartsAtExterior = /\bAt\s+[^,]+?\s+under\s+[^,]*\bindoor\s+light/i.test(actionPartOnly.slice(0, 180));
    if (headerStartsInside && /\bDetails:[^.]*\b(?:house\s+exterior|exterior\s+with\s+brick\s+walls|building\s+facade)\b/i.test(body)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'wrong_view_lock',
        message: 'Interior room beat leaked exterior facade lock in Details',
      });
    }
    if (headerStartsAtExterior) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'overcast_light_conflict',
        message: 'Exterior beat header uses "indoor light" instead of natural outdoor lighting',
      });
    }
    if (
      /\b(?:pacific\s+ocean|splashdown|splashed\s+down)\b/i.test(`${scene.narratorLine} ${body}`) &&
      /\b(?:star\s+void|star\s+textures?|star[-\s]?field|black\s+background\s+void|earth\s+sphere|glowing\s+(?:pixelated\s+)?sphere)\b/i.test(
        body
      )
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'wrong_view_lock',
        message: 'Ocean splashdown beat contains deep-space star void or Earth sphere',
      });
    }
    if (
      beat.view === 'detail' &&
      /\b(?:boots?|gloves?|hands?)\b/i.test(actionPartOnly) &&
      !/\b(?:face|eyes?|visor|full\s+figure)\b/i.test(actionPartOnly) &&
      /\b(?:reflective\s+visor|bob\s+hair|dark\s+trousers|stiff,?\s+rigid\s+posture)\b/i.test(body)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'wrong_view_lock',
        message: 'Body-part detail shot contains full-body or unrelated face lock',
      });
    }

    // Check if beat/scene requires a setting missing from bible.locations
    const neededSetting = /\bPacific\s+Ocean\b/i.test(scene.narratorLine || '')
      ? 'Pacific Ocean'
      : /\b(?:entered|inside)\s+(?:the\s+)?lunar\s+module\b/i.test(scene.narratorLine || '')
        ? 'Lunar Module Interior'
        : /\b(?:remained\s+in|rejoining|inside)\s+(?:the\s+)?command\s+module\b/i.test(scene.narratorLine || '')
          ? 'Command Module Interior'
          : null;
    if (
      neededSetting &&
      !bible.locations.some((l) => locationMatchesPlaceName(l.name, neededSetting))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'missing_location',
        message: `Scene requires missing Story Bible location "${neededSetting}"`,
      });
    }

    // Part 8 (4): Whereabouts validation (inside/outside + premature appearance + suited status)
    if (Array.isArray(bible.whereabouts) && bible.whereabouts.length > 0) {
      const isDynamicWhereaboutsBypass = isDynamicContinuityStory;
      const nonCastEntityNames = [
        ...props.map((p) => p.name),
        ...bible.locations.map((l) => l.name),
      ];
      const beatCastSet = new Set<string>();
      for (const c of bible.cast) {
        if (isCastMemberMentionedInText(c, actionPartOnly, bible.cast, nonCastEntityNames)) {
          beatCastSet.add(c.id);
        }
      }
      if (beatCastSet.size === 0 && Array.isArray(beat.castIds)) {
        const hasAnyPersonCueInAct = /\b(?:figure|person|people|man|woman|boy|girl|soldier|astronaut|officer|commuter|planner|shopkeeper|citizen|worker|crowd|hand|hands|he|she|they)\b/i.test(
          actionPartOnly
        );
        const hasDistinctUncastRole = /\b(?:intruder|stranger|operative|burglar|thief|donor|client|victim|suspect|silhouette|hooded\s+figure|shadowy\s+figure|masked\s+figure)\b/i.test(
          actionPartOnly
        );
        if (hasAnyPersonCueInAct && !hasDistinctUncastRole) {
          for (const cid of beat.castIds) {
            const member = bible.cast.find((c) => c.id === cid || c.name === cid);
            if (!member) continue;
            const isExplicitlyVisible =
              (Array.isArray(beat.visibleIds) && beat.visibleIds.includes(member.id)) ||
              new RegExp(`\\b${escapeRegExp(member.name)}\\s*:`, 'i').test(body);
            const firstArr = (() => {
              const mw = (bible.whereabouts || []).filter(
                (w) => w.castId === member.id || w.castName?.toLowerCase() === member.name.toLowerCase()
              );
              return mw.length > 0 ? Math.min(...mw.map((w) => w.sceneIndex)) : member.firstSceneIndex || 1;
            })();
            // Never attribute a pre-arrival character to an unnamed generic cue unless explicitly visible/labeled
            if (scene.index < firstArr && !isExplicitlyVisible) continue;
            beatCastSet.add(cid);
          }
        }
      }
      for (const cid of beatCastSet) {
        const member = bible.cast.find((c) => c.id === cid || c.name === cid);
        if (!member) continue;
        const memberWhereabouts = bible.whereabouts.filter(
          (w) =>
            w.castId === member.id ||
            w.castName?.toLowerCase() === member.name.toLowerCase()
        );
        const firstArrivalScene =
          memberWhereabouts.length > 0
            ? Math.min(...memberWhereabouts.map((w) => w.sceneIndex))
            : member.firstSceneIndex || 1;
        const skipArrivalForDynamicRole =
          isDynamicWhereaboutsBypass &&
          !/\b(?:crew|expedition|commander|captain|maya|armstrong|aldrin|collins|whittlesey|pigeon)\b/i.test(
            member.name
          );
        const sceneNarrMentionsMember = (() => {
          const narr = (scene.narratorLine || '').toLowerCase();
          if (!narr) return false;
          const cleanName = member.name.replace(/^(?:the|a|an)\s+/i, '').trim().toLowerCase();
          if (cleanName.length >= 4 && new RegExp(`\\b${escapeRegExp(cleanName)}\\b`, 'i').test(narr)) {
            return true;
          }
          return false;
        })();
        if (!skipArrivalForDynamicRole && !sceneNarrMentionsMember && scene.index < firstArrivalScene) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'whereabouts_mismatch',
            message: `${member.name} shown in Scene ${scene.index} before first narrated arrival (Scene ${firstArrivalScene})`,
          });
          continue;
        }
        const wb = memberWhereabouts.find((w) => w.sceneIndex === scene.index);
        if (!wb) continue;
        const isTransitionDissolveScene = /\b(?:dissolv(?:e|es|ed|ing)\s+into|walls?\s+began\s+to\s+dissolve)\b/i.test(
          scene.narratorLine || ''
        );
        const ledgerBeatForWb = Array.isArray(bible.beatLedger)
          ? bible.beatLedger.find((e) => e.sceneIndex === scene.index && e.beatIndex === beat.beatIndex)
          : undefined;
        const hasNarratedExitCue =
          /\b(?:leave|leaves|leaving|left|flee|flees|fled|walked\s+out|ran\s+out|step\s+outside|walk\s+outside|exit|abandon)\s+(?:your\s+|the\s+)?(?:property|house|home|building|apartment|room|yard|door)\b|\b(?:stepped\s+out|step\s+outside|walk\s+outside|left\s+the\s+room|escaped\s+into|came\s+out|do\s+not\s+return\s+to\s+(?:your\s+|the\s+)?(?:home|house|apartment|room|building))\b/i.test(
            scene.narratorLine || ''
          );
        const sceneHasMixedIndoorOutdoor =
          (scene.beats || []).some((sb) => sb.view === 'interior') &&
          (scene.beats || []).some((sb) => sb.view === 'exterior');
        const isNarratedExitTransitionMatch =
          hasNarratedExitCue &&
          ((Boolean(ledgerBeatForWb) && beat.view === ledgerBeatForWb!.view) ||
            (!ledgerBeatForWb && sceneHasMixedIndoorOutdoor));
        const beatLocObj = beat.locationId
          ? bible.locations.find((l) => l.id === beat.locationId)
          : undefined;
        const isDifferentIndoorRoom = Boolean(
          wb.locationId &&
            beatLocObj &&
            beatLocObj.id !== wb.locationId &&
            beatLocObj.locationType === 'interior' &&
            beat.view === 'interior'
        );
        if (
          !isDynamicWhereaboutsBypass &&
          !isTransitionDissolveScene &&
          !isNarratedExitTransitionMatch &&
          wb.insideOutside === 'inside' &&
          (beat.view === 'exterior' ||
            isDifferentIndoorRoom ||
            /\b(?:standing\s+on\s+the\s+(?:launch\s+pad|surface)|floating\s+in\s+the\s+dark\s+void|looking\s+up\s+towards\s+the\s+massive)\b/i.test(
              actionPartOnly
            ))
        ) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'whereabouts_mismatch',
            message: isDifferentIndoorRoom
              ? `${member.name} placed in ${beatLocObj?.name || 'another room'} while whereabouts table says inside (${wb.place})`
              : `${member.name} placed outdoors while whereabouts table says inside (${wb.place})`,
          });
        } else if (
          !isDynamicWhereaboutsBypass &&
          !isTransitionDissolveScene &&
          !isNarratedExitTransitionMatch &&
          wb.insideOutside === 'outside' &&
          (beat.view === 'interior' ||
            /\b(?:inside\s+the\s+(?:cockpit|cabin|command\s+module|lunar\s+module))\b/i.test(
              actionPartOnly
            ))
        ) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'whereabouts_mismatch',
            message: `${member.name} placed indoors while whereabouts table says outside (${wb.place})`,
          });
        }
        if (
          wb.suited === 'unsuited' &&
          /\b(?:pressurized\s+(?:white\s+)?space\s*suit|space\s+helmet|reflective\s+(?:gold\s+)?visor)\b/i.test(
            body
          )
        ) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'whereabouts_mismatch',
            message: `${member.name} shown in EVA space suit while whereabouts table says unsuited`,
          });
        }
        const declaredSuitProp = (bible.props || []).find((p) =>
          /\b(?:suit|glider\s+suit|spacesuit|diving\s+suit|flight\s+suit|exosuit)\b/i.test(p.name)
        );
        if (
          wb.suited === 'suited' &&
          declaredSuitProp &&
          !/\b(?:suit|suited|glider|spacesuit|helmet|visor|wing[-\s]?membrane)\b/i.test(body)
        ) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            severity: 'warning',
            code: 'whereabouts_mismatch',
            message: `${member.name} missing ${declaredSuitProp.name} while whereabouts table says suited`,
          });
        }
      }
    }

    // Part 8 (6): Abstract narration unapproved props (skipped for dynamic speculative/explainer stories that use concrete metaphors)
    const isDynamicSpeculativeArchetype =
      bible.archetype === 'what_if_speculative' ||
      bible.archetype === 'science_anatomy_explainer' ||
      bible.archetype === 'listicle_fact_shorts';
    const isAbstractBeat =
      !isDynamicSpeculativeArchetype &&
      (Boolean(beat.isAbstractNarration) ||
        Boolean(scene.isAbstractNarration) ||
        isAbstractNarrationSentence(scene.narratorLine || ''));
    if (isAbstractBeat) {
      const approvedNames = [
        ...(bible.props || []).map((p) => p.name.toLowerCase()),
        ...(bible.motifs || []).map((m) => m.toLowerCase()),
      ];
      const concreteObjectsToCheck = [
        'compass',
        'pencil',
        'lunar map',
        'console display screen',
        'display screen',
        'blueprint',
        'desk',
        'chair',
        'clipboard',
        'telescope',
        'astronaut glove',
        'metallic table',
      ];
      for (const obj of concreteObjectsToCheck) {
        const isApproved = approvedNames.some((app) => app.includes(obj) || obj.includes(app));
        if (!isApproved && new RegExp(`\\b${escapeRegExp(obj)}\\b`, 'i').test(actionPartOnly)) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'abstract_unapproved_prop',
            message: `Abstract narration beat invented unapproved object "${obj}" outside Bible props/motifs`,
          });
          break;
        }
      }
    }

    // Part 8 (7): Palette accent & monochrome conflict validation
    if (Array.isArray(bible.paletteAccents) && bible.paletteAccents.length > 0) {
      if (/\bmonochrome\b/i.test(bible.colorPalette || '')) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'palette_out_of_bounds',
          message: 'Story Bible colorPalette declares monochrome alongside colored accents',
        });
      }
      const allowedColorText = [
        bible.colorPalette || '',
        ...(bible.paletteAccents || []).map((a) => a.colors),
        ...(bible.cast || []).map((c) => `${c.visualLock || ''} ${c.shortLock || ''}`),
        ...(bible.props || []).map((p) => `${p.shortLock || ''} ${p.exteriorLock || ''} ${p.interiorLock || ''} ${p.detailLock || ''}`),
        ...(bible.locations || []).map((l) =>
          [
            l.visualLock || '',
            l.exteriorLock || '',
            l.interiorLock || '',
            l.detailLock || '',
            ...(Array.isArray(l.fixedElements) ? l.fixedElements : []),
          ].join(' ')
        ),
        sceneColor?.palette || '',
        sceneColor?.lightHue || '',
      ]
        .join(' ')
        .toLowerCase();
      const hueChecks: Array<{ rx: RegExp; allowedRx?: RegExp; key: string }> = [
        { rx: /\borange\b/i, key: 'orange' },
        { rx: /\b(?:purple|violet|lavender)\b/i, key: 'purple' },
        {
          rx: /\bmagenta\b/i,
          allowedRx: /\b(?:purple|violet|magenta|lavender|pink|rose)\b/i,
          key: 'purple',
        },
        { rx: /\b(?:pink|rose)\b/i, key: 'pink' },
        { rx: /\b(?:green|emerald)\b/i, key: 'green' },
        { rx: /\b(?:red|crimson)\b/i, key: 'red' },
        { rx: /\bblues?\b/i, key: 'blue' },
        { rx: /\b(?:neon|cyan|teal)\b/i, key: 'neon' },
        { rx: /\bsunset\b/i, key: 'sunset' },
      ];
      let actionMaskedProperNames = actionPartOnly;
      for (const loc of bible.locations || []) {
        const n = (loc.name || '').trim();
        if (n.length >= 4) {
          actionMaskedProperNames = actionMaskedProperNames.replace(new RegExp(escapeRegExp(n), 'gi'), ' ');
        }
      }
      for (const prop of bible.props || []) {
        const n = (prop.name || '').trim();
        if (n.length >= 4) {
          actionMaskedProperNames = actionMaskedProperNames.replace(new RegExp(escapeRegExp(n), 'gi'), ' ');
        }
      }
      for (const member of bible.cast || []) {
        const n = (member.name || '').trim();
        if (n.length >= 4) {
          actionMaskedProperNames = actionMaskedProperNames.replace(new RegExp(escapeRegExp(n), 'gi'), ' ');
        }
      }
      const actionWithoutNaturalOrganicHues = actionMaskedProperNames
        .replace(
          /\b(?:green\s+(?:lettuce|spinach|basil|herbs?|peas?|apples?|peppers?|cabbage|salad|grass|leaves?|foliage|vines?|moss|stems?|pickles?|olives?|tea)|red\s+(?:tomato(?:es)?|apples?|peppers?|berries|cherries|onion|cabbage|meat|sauce|wine)|orange\s+(?:carrots?|peels?|juice|slices?|squash|pumpkin|flames?|fire|embers?|hearth|stove|torch(?:es)?)|purple\s+(?:grapes?|onions?|cabbage|berries|eggplant)|pink\s+(?:salmon|ham|meat|flesh|tongue))\b/gi,
          ' '
        )
        .replace(
          /\b(?:without\s+(?:any\s+)?(?:trace\s+of\s+)?|devoid\s+of\s+(?:any\s+)?|free\s+of\s+(?:any\s+)?|lacks?\s+(?:any\s+)?|missing\s+(?:any\s+)?|no\s+(?:trace\s+of\s+)?)(?:[a-z]+\s+){0,3}(?:orange|purple|violet|magenta|lavender|pink|rose|green|emerald|red|crimson|blue|neon|cyan|teal|sunset)(?:\s+(?:color|hue|tint|glow|gradient)s?)?/gi,
          ' '
        );
      for (const hc of hueChecks) {
        const allowRx = hc.allowedRx || hc.rx;
        if (hc.rx.test(actionWithoutNaturalOrganicHues) && !allowRx.test(allowedColorText)) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'palette_out_of_bounds',
            message: `Hue "${hc.key}" is outside the Story Bible palette and declared element accents`,
          });
          break;
        }
      }
    }

    // Part 8 (8 & 9): Allowed labels, clean prose without style/framing leakage, and >= 1.0s non-clause timing
    if (!ALLOWED_SHOT_TYPES.includes(beat.shotType as AllowedShotType)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'invalid_label_or_style',
        message: `shotType "${beat.shotType}" must be one of ${ALLOWED_SHOT_TYPES.join(', ')}`,
      });
    }
    if (
      (beat.shotType || '').toLowerCase() === (beat.cameraAngle || '').toLowerCase() ||
      INLINE_CONFLICTING_FRAMING_RE.test(actionPartOnly) ||
      WRITER_STYLE_PHRASES_RE.test(actionPartOnly) ||
      Boolean(
        beat.cameraAngle &&
          /\blow-angle\b/i.test(beat.cameraAngle) &&
          (/\b(?:looking|facing|gazing|staring)\s+slightly\s+down(?:ward|wards)?\b/i.test(actionPartOnly) ||
            /\b(?:looking|gazing)\s+down(?:ward|wards)?\s+(?:at|toward)\s+(?:the\s+)?(?:floor|ground|slate|earth|mud|boots?|duckboards?)\b/i.test(
              actionPartOnly
            ))
      ) ||
      Boolean(
        /\bclose[-\s]?up\b/i.test(beat.shotType || '') &&
          /\b(?:heels\s+together,\s*back\s+straight|legs\s+braced\s+wide(?:\s+apart)?|boot\s+heels)\b/i.test(actionPartOnly)
      )
    ) {
      WRITER_STYLE_PHRASES_RE.lastIndex = 0;
      INLINE_CONFLICTING_FRAMING_RE.lastIndex = 0;
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'invalid_label_or_style',
        message: 'Beat contains duplicate shot/angle label, conflicting framing prose, or extra style phrase',
      });
    }
    WRITER_STYLE_PHRASES_RE.lastIndex = 0;
    INLINE_CONFLICTING_FRAMING_RE.lastIndex = 0;

    if ((beat.estimatedSeconds || 0) < 1.0 && !isFullClauseText(beat.textSpan || '') && !isStandaloneDatePhrase(beat.textSpan || '')) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'subsecond_nonclause_beat',
        message: `Beat ${beat.beatIndex} (${beat.estimatedSeconds}s) is under 1.0s and not a full clause`,
      });
    }

    // Part 9 (1): Rebalanced prompt body (35 to 50 words + framing/gaze/pose/light specifics) & <35% Details budget
    const pureActionBody = actionPartOnly
      .replace(
        /^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*/i,
        ''
      )
      .replace(TITLE_CARD_SENTENCE_RE, '')
      .replace(/[.]+$/, '')
      .trim();
    const actionWordCount = pureActionBody ? pureActionBody.split(/\s+/).filter(Boolean).length : 0;
    const hasDepthPos = /\b(?:foreground|midground|background)\b/i.test(pureActionBody);
    const hasSidePos = /\b(?:left|right|center|centered)\b/i.test(pureActionBody);
    const hasGaze = /\b(?:gaze|gazes|gazing|look|looks|looking|stare|stares|staring|face|faces|facing|peer|peers|peering|eye|eyes|watch|watches|watching|observ(?:e|es|ing)|analyz(?:e|es|ing)|stud(?:y|ies|ying)|survey(?:s|ing)?|monitor(?:s|ing)?|examin(?:e|es|ing)|gestur(?:e|es|ing)(?:\s+toward)?|sweeps?|sweeping|back\s+to\s+(?:the\s+)?camera|turns?|turned|turning|angled|tilted|pointed|pointing|directed|oriented|scans?|scanning|inspects?|inspecting|aims?|aiming|aimed|focus|focuses|focused|track|tracks|tracking|glances?|glancing|follow|follows|following|meeting|squints?|squinting|side\s+profile(?:\s+view)?|in\s+profile|collinear|reach(?:es|ing)?\s+(?:forward|upward|downward|left|right|out|toward|towards))\b/i.test(
      pureActionBody
    );
    const pureActionNoZeroFigures = pureActionBody.replace(/\bwith\s+zero\s+figures\s+present\b/gi, '');
    const hasAnimateCastMention = (beat.castIds || []).some((cid) => {
      const member = bible.cast.find((c) => c.id === cid || c.name === cid);
      if (!member) return false;
      if (/\b(?:sphere|orb|cube|device|machine|probe|spacecraft|object|artifact|monolith)\b/i.test(`${member.name} ${member.role}`)) {
        return false;
      }
      return isCastMemberMentionedInText(member, pureActionNoZeroFigures, bible.cast, [
        ...props.map((p) => p.name),
        ...bible.locations.map((l) => l.name),
      ]);
    });
    const hasAnimatedSubject =
      beat.showsActors !== false &&
      (hasAnimateCastMention ||
        /\b(?:soldiers?|officer|astronaut|armstrong|aldrin|collins|whittlesey|pigeon|bird|cher\s+ami|crew|troops|maya|citizen|citizens|commuter|commuters|planner|shopkeeper|workers?|pedestrians?|crowd|person|people|figures?|man|woman|men|women|boy|girl|he|she|they)\b/i.test(
          pureActionNoZeroFigures
        ));
    const isDetailCropBeat =
      beat.view === 'detail' || /\b(?:close[-\s]?up|extreme\s+close[-\s]?up)\b/i.test(beat.shotType || '');
    const isFaceProfileDetailBeat = isDetailCropBeat && isFaceEyesCrop(pureActionBody);
    const isDetailBodyPartNoGaze =
      isDetailCropBeat && (isBootsOnlyCrop(pureActionBody) || isHandsLeverObjectCrop(pureActionBody));
    const isOrganicSurfaceDetailBeat =
      isDetailCropBeat &&
      /\b(?:sap|bark|fissures?|resin|roots?|filaments?|threads?|mycelium|soil|torso|wood)\b/i.test(pureActionBody) &&
      /\b(?:ooz(?:e|es|ed|ing)|harden(?:s|ed|ing)?|seep(?:s|ed|ing)?|leak(?:s|ed|ing)?|widens?|widening|react(?:s|ed|ing)?|puls(?:e|es|ed|ing)|glow(?:s|ed|ing)?|coil(?:s|ed|ing)?|wrap(?:s|ped|ping)?|weav(?:e|es|ing)|spread(?:s|ing)?)\b/i.test(
        pureActionBody
      );
    const isDepictedArtifactOrStillGraphic =
      /\b(?:ink\s+sketch(?:es)?|ink\s+illustrations?|parchment\s+drawing|caricature|sepia[-\s]?toned\s+photograph|photograph\s+(?:is\s+)?pinned|commemorative\s+text|metal\s+text\s+engraving|memorial\s+plaque|book\s+cover)\b/i.test(
        pureActionBody
      );
    const isOtsVistaBeat =
      /\bover[-\s]?the[-\s]?shoulder\b/i.test(beat.cameraAngle || '') &&
      /\b(?:gaz(?:e|es|ing)|looks?|looking|watches?|watching|surveys?|views?)\b/i.test(pureActionBody) &&
      /\b(?:horizon|landscape|rows?|sky|city|fields?|distance|expanse|valley|ocean|harbor|farmland)\b/i.test(pureActionBody);
    const hasPose =
      !hasAnimatedSubject ||
      isFaceProfileDetailBeat ||
      isOrganicSurfaceDetailBeat ||
      isDepictedArtifactOrStillGraphic ||
      isOtsVistaBeat ||
      /\b(?:crouch|crouches|crouching|stand|stands|standing|kneel|kneels|kneeling|sit|sits|sitting|seated|lean|leans|leaning|reach|reaches|reaching|grip|grips|gripping|hold|holds|holding|lift|lifts|lifting|tilt|tilts|tilting|tilted|pour|pours|pouring|step|steps|stepping|walk|walks|walking|march|marches|marching|migrat(?:e|es|ing)|board|boards|boarding|lower|lowers|lowering|steady|steadies|steadying|halt|halts|halting|bank|banks|banking|glide|glides|gliding|beat|beats|beating|raise|raises|raising|huddle|huddling|press|presses|pressing|push|pushes|pushing|drag|drags|dragging|sweep|sweeps|sweeping|scrub|scrubs|scrubbing|polish|polishes|polishing|wrestle|wrestles|wrestling|shave|shaves|shaving|carve|carves|carving|sculpt|sculpts|sculpting|paint|paints|painting|trim|trims|trimming|hang|hangs|hanging|dangle|dangling|brace|braces|bracing|braced|aim|aims|aiming|point|points|pointing|pin|pins|pinning|write|writes|writing|perch|perches|perching|tuck|tucks|tucking|blast|blasts|blasting|bob|bobs|bobbing|hover|hovers|hovering|climb|climbs|climbing|pull|pulls|pulling|extend|extends|extending|clutch|clutches|clutching|roll|rolls|rolling|rest|rests|resting|flutters|fluttering|tumble|tumbles|tumbling|spread|spreads|spreading|squeezes?|yank|yanks?|stride|strides?|striding|sprint|sprints|sprinting|run|runs|running|charge|charges|charging|lunge|lunges|lunging|bound|bounds|bounding|trot|trots|trotting|gallop|gallops|galloping|nod|nods|nodding|pivot|pivots|pivoting|slide|slides|sliding|smooth|smooths|smoothing|fix|fixes|fixing|swat|swats|swatting|snatch|snatches|snatching|unclasp|unclasping|clasps?|hunch(?:es|ed)?|bent|bends|bending|retreat|retreats|retreating|stare|stares|staring|pace|paces|pacing|gesture|gestures|gesturing|arrange|arranges|arranging|coalesc(?:e|es|ed|ing)|crystalliz(?:e|es|ed|ing)|materializ(?:e|es|ed|ing)|emerg(?:e|es|ed|ing)|forming|rippl(?:e|es|ed|ing)|curled|retract(?:s|ed|ing)?|detach(?:es|ed|ing)?|motionless|orbit(?:s|ed|ing)?|drift(?:s|ed|ing)?|float(?:s|ed|ing)?|graz(?:e|es|ed|ing)|shriveled|compressed|collaps(?:e|es|ed|ing)|wraps?|wrapping|coils?|coiling|cushion(?:s|ing)?|absorb(?:s|ing)?|move|moves|moving|hands?|fingers?|arms?|shoulders?|wings?|chest|legs?|heads?|beaks?|tails?|paws?|snouts?|muzzles?|claws?|ears?|haunches)\b/i.test(
        pureActionBody
      );
    const hasLightDir = /\b(?:sunlight|daylight|starlight|torchlight|moonlight|needlelight|light|lighting|lamps?|lamplight|lanterns?|bulbs?|sconces?|chandeliers?|torches?|candles?|candlelight|firelight|floodlights?|spotlights?|fixtures?|skylights?|beam|glow(?:s|ed|ing)?|glare|flash(?:es|ing)?|rim[-\s]?lit|backlit|shadows?|overhead|upper\s+left|upper\s+right|top[-\s]?(?:left|right)|from\s+above|from\s+(?:the\s+)?(?:top|bottom|upper|lower|side)[-\s]?(?:left|right)|from\s+the\s+left|from\s+the\s+right|bioluminescen(?:t|ce)|luminescen(?:t|ce)|illuminat(?:e|es|ed|ing)|radiat(?:e|es|ed|ing)|puls(?:e|es|ing))\b/i.test(
      pureActionBody
    );
    const isStampTargetEarly = yearTargetMap.has(`${scene.index}:${beat.beatIndex}`);
    const minBodyWords = isStampTargetEarly ? 18 : isDetailCropBeat ? 25 : 35;
    const isWideEstablishingExterior =
      /^wide\s+establishing$/i.test(beat.shotType || '') && beat.view === 'exterior' && actionWordCount >= minBodyWords && hasPose;
    if (
      actionWordCount < minBodyWords ||
      !hasDepthPos ||
      !hasSidePos ||
      (hasAnimatedSubject && !hasGaze && !isOrganicSurfaceDetailBeat && !isDetailBodyPartNoGaze && !isWideEstablishingExterior) ||
      !hasPose ||
      !hasLightDir
    ) {
      const missingParts: string[] = [];
      if (actionWordCount < minBodyWords) missingParts.push(`only ${actionWordCount} words (min ${minBodyWords})`);
      if (!hasDepthPos || !hasSidePos) missingParts.push('frame position (foreground/midground/background + left/right)');
      if (hasAnimatedSubject && !hasGaze && !isOrganicSurfaceDetailBeat && !isDetailBodyPartNoGaze && !isWideEstablishingExterior) missingParts.push('gaze/facing direction');
      if (!hasPose) missingParts.push('body/hand pose');
      if (!hasLightDir) missingParts.push('light direction');
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'body_too_short',
        message: `Prompt body missing specifics or under ${minBodyWords} words: ${missingParts.join(', ')}`,
      });
    }

    // Rule 3: Reject any body containing an under-4-word stub sentence ("Air ripples.", "The botanist stands.")
    const pureBodyWithoutCards = pureActionBody.replace(TITLE_CARD_SENTENCE_RE, '').trim();
    const pureBodySentences = pureBodyWithoutCards
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (pureBodySentences.length >= 2) {
      const stubSent = pureBodySentences
        .slice(1)
        .find((s) => {
          const w = s.split(/\s+/).filter(Boolean).length;
          return w > 0 && w < 4;
        });
      if (stubSent) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'short_tail_sentence',
          message: `Body stub sentence "${stubSent}" is under 4 words; fold one concrete visible change into the main sentence`,
        });
      }
    }

    // Rule 4: Restatement check (>60% of final clause words repeated earlier in body)
    const restatement = analyzeFinalClauseOverlap(pureActionBody);
    if (restatement.isRestatement) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'restated_final_clause',
        message: `Final clause restates earlier body (${Math.round(restatement.overlapRatio * 100)}% overlap); spend freed words on a new visible detail`,
      });
    }

    const detailsMatch = body.match(/\bDetails:\s*(.*)$/i);
    const detailsSegment = detailsMatch ? `Details: ${detailsMatch[1]}` : '';
    if (detailsSegment && prompt.length > 0 && detailsSegment.length / prompt.length >= 0.35) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'details_too_long',
        message: `Details block is ${Math.round((detailsSegment.length / prompt.length) * 100)}% of prompt (must stay under 35%)`,
      });
    }

    // Part 9 (2, 4, 5), Part 13 Rule 7, & Part 15 Bug 7a: Validate Details:
    const parsedDetails: Array<{ label: string; lock: string }> = [];
    if (Array.isArray(beat.detailsEntries) && beat.detailsEntries.length > 0) {
      for (const item of beat.detailsEntries) {
        if (item?.label && item?.lock) {
          parsedDetails.push({ label: item.label.trim(), lock: item.lock.trim() });
        }
      }
    }
    if (detailsMatch && detailsMatch[1]) {
      const rawEntries =
        parsedDetails.length > 0
          ? parsedDetails.map((e) => `${e.label}: ${e.lock}`)
          : splitDetailEntriesPreservingAbbreviations(detailsMatch[1]);
      const usePreParsed = parsedDetails.length > 0;
      if (usePreParsed) parsedDetails.length = 0;
      for (const entryStr of rawEntries) {
        if (!/^[A-Z]/.test(entryStr)) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'broken_lock_or_sentence',
            message: `Lock fragment "${entryStr}" does not start with a capital letter`,
          });
          continue;
        }
        const colonIdx = entryStr.indexOf(':');
        if (colonIdx <= 0) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'broken_lock_or_sentence',
            message: `Malformed lock fragment "${entryStr}" missing entity label`,
          });
          continue;
        }
        const label = entryStr.slice(0, colonIdx).trim();
        const lock = entryStr.slice(colonIdx + 1).trim();
        parsedDetails.push({ label, lock });

        const lockWords = lock.split(/\s+/).filter(Boolean).length;
        const hasBannedPlacement =
          /\b(?:along\s+a\s+trench\s+parapet|held\s+by\s+a\s+soldier|under\s+an\s+overcast\s+sky|crouching\s+in|flying\s+through|aiming\s+rifles\s+from|pinned\s+to\s+a\s+small\s+wooden\s+display\s+stand)\b/i.test(
            lock
          );
        if (hasVerbEndingInIng(lock) || hasBannedPlacement || lockWords > 15) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'pose_or_verb_in_lock',
            message: `Lock for "${label}" must be pose-neutral appearance only (<=15 words, no -ing verbs or placement)`,
          });
        }

        const dedupedCheck = deduplicateLockClauses(lock);
        const dupLockAdj = lock.match(
          /\b(small|large|tiny|huge|red|blue|yellow|green|white|black|dark|light|bright|blocky|plastic|neutral|glossy|smooth|flat|rigid|wooden|clear)\s+\1\b/i
        );
        if (hasMalformedLockFragment(lock) || (dedupedCheck && dedupedCheck.length + 5 < lock.length) || dupLockAdj) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'broken_lock_or_sentence',
            message: dupLockAdj
              ? `Lock for "${label}" contains consecutive duplicate word "${dupLockAdj[1]} ${dupLockAdj[1]}"`
              : `Lock for "${label}" repeats duplicate items or contains a malformed fragment ("${lock}")`,
          });
        }

        const isPropOrLocDetailLabel =
          (bible.props || []).some((p) => p.name.toLowerCase() === label.toLowerCase()) ||
          (bible.locations || []).some((l) => l.name.toLowerCase() === label.toLowerCase());
        const lockWithoutHandMirror = lock.replace(/\bhand[-\s]?mirror\b/gi, 'mirror');
        if (beat.view === 'detail' && !isPropOrLocDetailLabel) {
          if (
            isBootsOnlyCrop(pureActionBody) &&
            /\b(?:fingers?|fingernails?|hands?|palms?|wrists?|gloves?|gloved?\s+hands?|leather-gloved|gold\s+ring|glasses|spectacles|hair|face|apron)\b/i.test(
              lockWithoutHandMirror
            )
          ) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: beat.beatIndex,
              code: 'wrong_entity_detail_lock',
              message: `Boot/foot crop for "${label}" must use boots lock without fingers/hands/gloves/ring/face details`,
            });
          } else if (
            isFaceEyesCrop(pureActionBody) &&
            /\b(?:hands?|fingers?|fingernails?|gloves?|boots?|shoes?|apron|gold\s+ring)\b/i.test(lockWithoutHandMirror)
          ) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: beat.beatIndex,
              code: 'wrong_entity_detail_lock',
              message: `Face/eyes crop for "${label}" must use face lock without hands or boots`,
            });
          } else if (isHandsLeverObjectCrop(pureActionBody) && /\b(?:glasses|spectacles|lenses|face|eyes?|hair|beard|boots?|shoes?)\b/i.test(lock)) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: beat.beatIndex,
              code: 'wrong_entity_detail_lock',
              message: `Hand crop for "${label}" must use hands lock without glasses, face, hair, or boots`,
            });
          }
        }

        // Entity lock validation: lock must belong to its labeled entity and never attach human gear to animal/bird
        const matchedCast = bible.cast.find((c) => c.name.toLowerCase() === label.toLowerCase());
        const matchedProp = (bible.props || []).find((p) => p.name.toLowerCase() === label.toLowerCase());
        const matchedLoc = bible.locations.find((l) => l.name.toLowerCase() === label.toLowerCase());

        if (matchedCast && isAnimalOrBirdEntity(matchedCast)) {
          if (/\b(?:gloved?\s+hands?|sleeve\s+cuffs?|boots?|helmet|trousers|puttees|uniform|coat|tunic|belt)\b/i.test(lock)) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: beat.beatIndex,
              code: 'wrong_entity_detail_lock',
              message: `Animal cast "${label}" received human apparel/hand lock ("${lock}")`,
            });
          }
        }

        const matchedEntityText = matchedCast
          ? [
              matchedCast.name,
              matchedCast.visualLock,
              matchedCast.shortLock || '',
              matchedCast.exteriorLock || '',
              matchedCast.interiorLock || '',
              matchedCast.detailLock || '',
              matchedCast.bootsLock || '',
              matchedCast.handsLock || '',
              matchedCast.faceLock || '',
              ...(matchedCast.signature || []),
              ...(bible.stateTimeline || [])
                .filter((st) => st.castId === matchedCast.id || st.castId.toLowerCase() === matchedCast.name.toLowerCase())
                .flatMap((st) => st.visibleMarkers),
            ]
              .join(' ')
              .toLowerCase()
          : matchedProp
            ? [
                matchedProp.name,
                matchedProp.shortLock,
                matchedProp.exteriorLock || '',
                matchedProp.interiorLock || '',
                matchedProp.detailLock || '',
                ...(matchedProp.stateVariants || []).map((v) => v.lock),
              ]
                .join(' ')
                .toLowerCase()
            : matchedLoc
              ? [
                  matchedLoc.name,
                  matchedLoc.visualLock,
                  matchedLoc.exteriorLock || '',
                  matchedLoc.interiorLock || '',
                  matchedLoc.detailLock || '',
                  ...(matchedLoc.lightingVariants || []).map((v) => v.lock),
                ]
                  .join(' ')
                  .toLowerCase()
              : '';

        if (matchedEntityText) {
          const stopWords = new Set(['with', 'from', 'into', 'that', 'this', 'tiny', 'small', 'dark', 'light', 'crisp', 'worn', 'muddy']);
          const lockWordsCheck = lock
            .toLowerCase()
            .replace(/[^a-z0-9\s-]/g, ' ')
            .split(/\s+/)
            .filter((w) => w.length >= 4 && !stopWords.has(w));
          const anyOverlap = lockWordsCheck.some((w) => matchedEntityText.includes(w));
          if (lockWordsCheck.length >= 2 && !anyOverlap) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: beat.beatIndex,
              code: 'wrong_entity_detail_lock',
              message: `Detail lock "${lock}" does not match Bible traits of "${label}"`,
            });
          }
        }
      }
    }

    // Part 9 (5): State-aware lighting & prop variant conflicts
    const isBrightGoldenOrClearing =
      beat.lighting === 'golden' ||
      beat.lighting === 'clearing' ||
      /\b(?:golden\s+(?:sunlight|daylight)|clearing\s+(?:golden\s+)?daylight|ceremony\s+courtyard|warm\s+sunlight)\b/i.test(
        pureActionBody
      );
    if (isBrightGoldenOrClearing && /\bovercast\b/i.test(detailsSegment)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'state_variant_mismatch',
        message: 'Overcast lighting lock injected into golden or clearing daylight beat',
      });
    }
    if (
      /\b(?:note|paper)\b/i.test(pureActionBody) &&
      /\b(?:crate|blank|writes?|writing|pencil|folds?)\b/i.test(pureActionBody) &&
      !/\bcapsule\b/i.test(pureActionBody) &&
      /\btucked\s+inside\s+(?:a\s+|the\s+)?(?:tiny\s+)?(?:metallic\s+)?brass\s+capsule\b/i.test(detailsSegment)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'state_variant_mismatch',
        message: 'Note lock says tucked inside capsule while note is on crate or being written',
      });
    }
    if (
      /\bmedal\b/i.test(`${pureActionBody} ${detailsSegment}`) &&
      /\b(?:chest|neck|pigeon|bird|wears?|wearing|pins?|presents?|award)\b/i.test(pureActionBody) &&
      /\bdisplay\s+stand\b/i.test(detailsSegment)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'state_variant_mismatch',
        message: 'Medal lock says display stand while medal is worn on chest or presented',
      });
    }

    // Part 9 (7): Unapproved invented ceremony/prop furniture (e.g. pedestal)
    const narrationFullLow = scenes.map((sc) => sc.narratorLine || '').join(' ').toLowerCase();
    const biblePropNamesLow = [
      ...(bible.props || []).map((p) => p.name.toLowerCase()),
      ...(bible.locations || []).map((l) =>
        `${l.name || ''} ${l.visualLock || ''} ${l.interiorLock || ''} ${l.exteriorLock || ''} ${(l.fixedElements || []).join(' ')}`.toLowerCase()
      ),
    ].join(' ');
    const hasPublicSpeechContext =
      /\b(?:politician|politicians|speech|speeches|public\s+speaking|debate|rally|mayor|president|senator|lecture|addressing\s+the\s+crowd)\b/.test(
        narrationFullLow
      );
    const unapprovedProps = ['pedestal', 'podium', 'plinth', 'dais', 'display stand'];
    for (const badObj of unapprovedProps) {
      if (hasPublicSpeechContext && (badObj === 'podium' || badObj === 'pedestal')) {
        continue;
      }
      const rx = new RegExp(`\\b${escapeRegExp(badObj)}\\b`, 'i');
      if (rx.test(body) && !rx.test(narrationFullLow) && !rx.test(biblePropNamesLow)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'unapproved_invented_prop',
          message: `Beat invented unapproved prop "${badObj}" absent from narration and Story Bible`,
        });
        break;
      }
    }

    // Part 9 (3): Signature features visibility check
    const combinedVisibleText = `${pureActionBody} ${detailsSegment}`.toLowerCase();
    const beatCastIdsForSig = new Set<string>();
    const visibleCastInBeat = (beat.visibleIds || []).filter((id) => bible.cast.some((c) => c.id === id));
    const beatIsEmptyVanishedFrame =
      /\b(?:completely\s+empty|vacant\s+floorboards|once\s+stood|vanished\s+completely|empty\s+room|no\s+trace\s+of|uninhabited|zero\s+figures?(?:\s+present)?|no\s+figures?(?:\s+present)?|no\s+people(?:\s+present)?|without\s+any\s+figures?|nobody\s+present|devoid\s+of\s+people)\b/i.test(
        pureActionBody
      ) &&
      visibleCastInBeat.length === 0;
    // Strip location names (e.g. "Fleming's London Lab") so possessive place names do not count as on-screen character mentions
    let actionWithoutLocationNames = pureActionBody;
    for (const loc of bible.locations || []) {
      const locName = (loc.name || '').trim();
      if (locName.length >= 4) {
        actionWithoutLocationNames = actionWithoutLocationNames.replace(
          new RegExp(escapeRegExp(locName), 'gi'),
          ' '
        );
      }
    }
    for (const c of bible.cast) {
      const explicitInDetails = new RegExp(`\\b${escapeRegExp(c.name)}\\s*:`, 'i').test(detailsSegment);
      if (beatIsEmptyVanishedFrame && !explicitInDetails) continue;
      if (
        isCastMemberMentionedInText(c, actionWithoutLocationNames, bible.cast, [
          ...props.map((p) => p.name),
          ...(bible.locations || []).map((l) => l.name),
        ])
      ) {
        if (
          /\b(?:once\s+stood|no\s+trace\s+of|empty\s+chair\s+where)\b/i.test(pureActionBody) &&
          !explicitInDetails &&
          (!Array.isArray(beat.visibleIds) || !beat.visibleIds.includes(c.id))
        ) {
          continue;
        }
        beatCastIdsForSig.add(c.id);
      }
    }
    if (beatCastIdsForSig.size === 0 && !beatIsEmptyVanishedFrame && Array.isArray(beat.castIds)) {
      const hasAnyHumanSubject = /\b(?:figure|person|people|man|woman|boy|girl|soldier|astronaut|officer|commuter|planner|shopkeeper|citizen|worker|crowd|hand|hands|he|she|they)\b/i.test(
        actionWithoutLocationNames
      );
      const hasDistinctUncastRole = /\b(?:intruder|stranger|operative|burglar|thief|donor|client|victim|suspect|silhouette|hooded\s+figure|shadowy\s+figure|masked\s+figure)\b/i.test(
        actionWithoutLocationNames
      );
      if (hasAnyHumanSubject && !hasDistinctUncastRole) {
        for (const cid of beat.castIds) beatCastIdsForSig.add(cid);
      }
    }
    for (const cid of beatCastIdsForSig) {
      const member = bible.cast.find((c) => c.id === cid || c.name === cid);
      if (!member || !Array.isArray(member.signature) || member.signature.length === 0) continue;
      if (beat.view === 'detail' && beat.focusId && beat.focusId !== member.id && beat.focusId !== member.name) {
        continue;
      }
      const isHandsOrBootsClose =
        beat.view === 'detail' &&
        /\b(?:hands?|gloves?|fingers?|boots?|feet|leg|legs|capsule)\b/i.test(pureActionBody) &&
        !/\b(?:face|eyes?|head|beak|visor|glasses|wings?|wingtips?|chest)\b/i.test(pureActionBody);

      const memberWb = (bible.whereabouts || []).find(
        (w) =>
          w.sceneIndex === scene.index &&
          (w.castId === member.id || w.castName?.toLowerCase() === member.name.toLowerCase())
      );
      const expectedSigs = selectVisibleSignatureFeatures(member, beat.view || 'exterior', pureActionBody, memberWb);
      if (expectedSigs.length > 0 && !isHandsOrBootsClose) {
        const hasSig = expectedSigs.some((sig) => {
          const coreTokens = sig
            .toLowerCase()
            .split(/\s+/)
            .filter((w) => w.length >= 4 || /^(?:eye|sap|cap|red|hat|fur)$/i.test(w));
          const eyewearEquivalent =
            /\b(?:glasses|spectacles)\b/i.test(sig) && /\b(?:glasses|spectacles)\b/i.test(combinedVisibleText);
          const woodLimbEquivalent =
            /\b(?:knotted|gnarled|wood(?:en)?|vine[-\s]?like)\b[^.]{0,30}\b(?:limbs?|roots?|hands?|fingers?|arms?)\b/i.test(sig) &&
            /\b(?:knotted|gnarled|wood(?:en|[- ]like)?|vine[-\s]?like)\b[^.]{0,30}\b(?:limbs?|roots?|hands?|fingers?|arms?)\b/i.test(
              combinedVisibleText
            );
          const eyeSocketEquivalent =
            /\bhollow\b[^.]{0,20}\beye\s*sockets?\b/i.test(sig) &&
            /\bhollow\b[^.]{0,20}\beye\s*sockets?\b/i.test(combinedVisibleText);
          const tokenHits = coreTokens.filter((t) => combinedVisibleText.includes(t)).length;
          return (
            eyewearEquivalent ||
            woodLimbEquivalent ||
            eyeSocketEquivalent ||
            combinedVisibleText.includes(sig.toLowerCase()) ||
            (coreTokens.length > 0 && (tokenHits === coreTokens.length || (coreTokens.length >= 3 && tokenHits >= coreTokens.length - 1)))
          );
        });
        if (!hasSig) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'missing_signature_feature',
            message: `${member.name} missing crop-visible signature marker (${expectedSigs.join(' or ')})`,
          });
        }
      }
    }

    // Part 9 (6): Persistent character state propagation (stateTimeline)
    if (Array.isArray(bible.stateTimeline) && bible.stateTimeline.length > 0) {
      for (const st of bible.stateTimeline) {
        if (isInvalidStateTimelineEntry(st.condition, st.visibleMarkers || [])) continue;
        const afterStart =
          scene.index > st.fromSceneIndex ||
          (scene.index === st.fromSceneIndex && beat.beatIndex >= (st.fromBeatIndex ?? 1));
        const beforeEnd = st.untilSceneIndex === undefined || scene.index <= st.untilSceneIndex;
        if (!afterStart || !beforeEnd) continue;

        const targetMember = bible.cast.find(
          (c) => c.id.toLowerCase() === st.castId.toLowerCase() || c.name.toLowerCase() === st.castId.toLowerCase()
        );
        const charShown =
          beatCastIdsForSig.has(st.castId) ||
          (targetMember &&
            (beatCastIdsForSig.has(targetMember.id) ||
              new RegExp(`\\b${escapeRegExp(targetMember.name)}\\b`, 'i').test(pureActionBody)));
        if (!charShown) continue;

        // Skip off-frame lower-body/pocket/belt markers on tight Close-Up / ECU / Macro shots
        const isTightCropShot =
          beat.view === 'detail' ||
          /\b(?:close[- ]?up|extreme\s+close[- ]?up|macro|insert|detail)\b/i.test(beat.shotType || '');
        if (isTightCropShot) {
          const allMarkersOffFrame = (st.visibleMarkers || []).length > 0 &&
            (st.visibleMarkers || []).every((m) =>
              /\b(?:pocket|pockets|belt|waist|hip|hips|boot|boots|shoe|shoes|feet|foot|pants|trousers|knee|knees|leg|legs|ankle|ankles)\b/i.test(m)
            );
          if (allMarkersOffFrame) continue;
        }

        const markerSynonyms: Record<string, string[]> = {
          visor: ['helmet', 'glass', 'faceplate', 'shield'],
          helmet: ['visor', 'faceplate'],
          glass: ['visor', 'helmet', 'lens'],
          frost: ['ice', 'icy', 'rime', 'crystalline', 'crystals', 'crystal'],
          frosted: ['ice', 'icy', 'frost', 'rime', 'crystals', 'crystal'],
          frosting: ['ice', 'icy', 'frost', 'rime', 'crystals', 'crystal'],
          ice: ['frost', 'frosted', 'frosting', 'icy', 'rime'],
          crystals: ['crystal', 'frost', 'frosted', 'ice', 'crystalline'],
          crystal: ['crystals', 'frost', 'frosted', 'ice'],
          blood: ['crimson', 'bleeding', 'stain', 'bloodstain'],
        };
        const markerStop = new Set(['with', 'from', 'onto', 'over', 'into', 'that', 'this', 'covered', 'across', 'upon', 'around']);
        const matchesStateMarker = (marker: string): boolean => {
          const mLow = marker.toLowerCase().trim();
          if (!mLow) return false;
          if (combinedVisibleText.includes(mLow)) return true;
          const mToks = mLow
            .replace(/[^a-z0-9\s-]/g, ' ')
            .split(/\s+/)
            .filter((w) => w.length >= 3 && !markerStop.has(w) && w !== 'the' && w !== 'and' && w !== 'for');
          if (mToks.length === 0) return false;
          const hits = mToks.filter((t) => {
            if (new RegExp(`\\b${escapeRegExp(t)}\\b`, 'i').test(combinedVisibleText)) return true;
            const syns = markerSynonyms[t];
            return Boolean(syns && syns.some((s) => new RegExp(`\\b${escapeRegExp(s)}\\b`, 'i').test(combinedVisibleText)));
          }).length;
          return hits / mToks.length >= 0.7;
        };
        if (scene.index === st.fromSceneIndex && st.fromBeatIndex === undefined) {
          const triggerCueRx = /\b(frost(?:ed|ing|s)?|ice|icy|crystal(?:s)?|blood|bleed(?:ing)?|wound(?:ed)?|burn(?:ed|t|ing)?|crack(?:ed|s)?|torn|soot|ash|mud|wet|soaked|frozen|freeze)\b/gi;
          const cues = `${st.condition || ''} ${(st.visibleMarkers || []).join(' ')}`.match(triggerCueRx) || [];
          const laterBeats = (scene.beats || []).filter((sb) => sb.beatIndex > beat.beatIndex);
          if (cues.length > 0 && laterBeats.length > 0) {
            const currLow = `${beat.textSpan || ''} ${combinedVisibleText}`.toLowerCase();
            const laterLow = laterBeats.map((sb) => sb.textSpan || '').join(' ').toLowerCase();
            const inCurr = cues.some((c) => currLow.includes(c.toLowerCase().slice(0, Math.min(4, c.length))));
            const inLater = cues.some((c) => laterLow.includes(c.toLowerCase().slice(0, Math.min(4, c.length))));
            if (!inCurr && inLater) continue;
          }
        }
        const hasWoundMarker =
          st.visibleMarkers.some(matchesStateMarker) ||
          /\b(?:crimson\s+(?:chest|feathers?|stain|streak|droplets|blood)|blood|wound(?:ed)?|eye\s+(?:shut|squeezes?\s+shut|closed|blinded)|injured\s+leg|limp|severed|bandaged)\b/i.test(
            combinedVisibleText
          );
        if (!hasWoundMarker) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'missing_persistent_state',
            message: `${targetMember?.name || st.castId} missing persistent state marker (${st.visibleMarkers.join(', ')}) from Scene ${st.fromSceneIndex}`,
          });
        }
      }
    }
  }

  // Part 8 (5) & Part 9 (7 & 8): Scene-level Verb Payoff, Implied Agents, Cause-Before-Effect, Quantity Proxies
  for (const scene of scenes) {
    if (!scene.beats || scene.beats.length === 0) continue;
    const isAbs = Boolean(scene.isAbstractNarration) || isAbstractNarrationSentence(scene.narratorLine || '');

    if (!isAbs) {
      const sceneNarrText = scene.narratorLine || '';
      const isAbsenceMysteryScene =
        /\b(?:completely\s+abandoned|abandoned|not\s+a\s+single\s+soul|no\s+one\s+(?:was\s+)?(?:ever\s+)?found|nobody\s+(?:was\s+)?(?:ever\s+)?found|fate\s+of\s+the\s+crew|vanished\s+without\s+a\s+trace|deserted|ghost\s+ship|empty\s+streets?|no\s+dancers?\s+remain|leaving\s+behind\s+only\s+questions)\b/i.test(
          sceneNarrText
        );
      const NON_ACTOR_PLACEHOLDER_OR_ABSTRACT_RE =
        /^(?:actors?|actor|characters?|figures?|human|humans|humanity|human\s+psyche|society|world|modern\s+world|everyone|nobody|no\s+one|none|n\/a|caribbean|mexico|hawaii|europe|asia|africa|america|north\s+america|south\s+america|united\s+states|atlantic|pacific|indian\s+ocean|arctic|antarctic|earth|mars|moon|sun)$/i;

      const rawKeyActors = Array.isArray(scene.keyActors) ? scene.keyActors : [];
      const meaningfulKeyActors = isAbsenceMysteryScene
        ? []
        : rawKeyActors
            .map((ka) => (ka || '').trim())
            .filter((ka) => {
              if (!ka) return false;
              if (NON_ACTOR_PLACEHOLDER_OR_ABSTRACT_RE.test(ka)) return false;
              const low = ka.toLowerCase();
              if (bible.locations.some((l) => l.name.toLowerCase().includes(low) || low.includes(l.name.toLowerCase()))) {
                return false;
              }
              if (props.some((p) => p.name.toLowerCase().includes(low) || low.includes(p.name.toLowerCase()))) {
                return false;
              }
              // Skip concept/theory/title nouns that are not declared cast members (e.g., "Fermi Paradox", "Rare Earth", "Kintsugi philosophy")
              const isDeclaredCast = bible.cast.some(
                (c) =>
                  c.name.toLowerCase().includes(low) ||
                  low.includes(c.name.toLowerCase()) ||
                  c.id.toLowerCase() === low
              );
              if (
                !isDeclaredCast &&
                new RegExp(
                  `\\b${escapeRegExp(ka)}\\s+(?:paradox|effect|theory|hypothesis|philosophy|earth|principle|law|catastrophe|syndrome|fallacy|constant|equation|anomaly)\\b`,
                  'i'
                ).test(sceneNarrText)
              ) {
                return false;
              }
              if (
                !isDeclaredCast &&
                /^(?:kintsugi|fermi|paradox|rare|great\s+silence|rare\s+earth|dark\s+forest|mandela|toba|voynich|entropy|gravity|relativity|evolution|philosophy|theory|hypothesis|effect|phenomenon|mystery|silence)$/i.test(
                  ka
                )
              ) {
                return false;
              }
              // When the narration mentions "the crew" only as an absence ("cargo intact... crew's belongings untouched"),
              // don't require living crew members on screen.
              if (/\bcrew\b/i.test(ka) && /\b(?:belongings|personal|intact|untouched|abandoned|missing|fate\s+of)\b/i.test(sceneNarrText)) {
                return false;
              }
              return true;
            });

      const hasKeyActionMeta = Boolean(scene.keyAction && scene.keyAction.trim());
      const hasKeyActorsMeta = meaningfulKeyActors.length > 0;
      if (hasKeyActionMeta || hasKeyActorsMeta) {
        const anyKeyActionBeat = scene.beats.some((b) => {
          if (!b.showsKeyAction) return false;
          const act = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || b.imagePrompt || '';
          if (/\blaunch/i.test(scene.keyAction || '') && !/\b(?:liftoff|lift\s*off|ascending|rising|clear\s+of\s+the\s+pad|exhaust\s+plume|roaring\s+flame|blasting\s+upward)\b/i.test(act)) {
            return false;
          }
          return true;
        });
        const anyActorsBeat = scene.beats.some((b) => {
          if (!b.showsActors) return false;
          const actStr = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
          const hasFocusMatch = Boolean(
            b.focusId &&
              meaningfulKeyActors.some(
                (ka) =>
                  ka.toLowerCase().includes(b.focusId!.toLowerCase()) ||
                  b.focusId!.toLowerCase().includes(ka.toLowerCase())
              )
          );
          const hasCastOrPeople =
            hasFocusMatch ||
            (Array.isArray(b.castIds) && b.castIds.length > 0) ||
            /\b(?:crew|astronauts?|pilots?|humans?|soldiers?|officers?|gunners?|troops?|rescuers?|armstrong|aldrin|collins|maya|whittlesey|engineers?|technicians?|dancers?|townspeople|crowds?|figures?|people)\b/i.test(
              actStr
            );
          return hasCastOrPeople;
        });
        const sceneHasStampBeat = scene.beats.some((b) => yearTargetMap.has(`${scene.index}:${b.beatIndex}`));
        const keyActorsOnlyNonHumanOrStamp =
          sceneHasStampBeat &&
          meaningfulKeyActors.every(
            (ka) =>
              props.some((p) => p.name.toLowerCase().includes(ka.toLowerCase()) || ka.toLowerCase().includes(p.name.toLowerCase())) ||
              bible.locations.some((l) => l.name.toLowerCase().includes(ka.toLowerCase())) ||
              bible.cast.every((c) => !new RegExp(`\\b${escapeRegExp(c.name)}\\b`, 'i').test(sceneNarrText))
          );

        const missingAction = hasKeyActionMeta && !anyKeyActionBeat;
        const missingActors = hasKeyActorsMeta && !anyActorsBeat && !keyActorsOnlyNonHumanOrStamp;
        if (missingAction || missingActors) {
          const message =
            missingAction && missingActors
              ? `Scene ${scene.index} must tag and visually depict both keyAction (${scene.keyAction || 'action'}) and keyActors (${meaningfulKeyActors.join(', ')})`
              : missingAction
                ? `Scene ${scene.index} must tag and visually depict keyAction (${scene.keyAction || 'action'})`
                : `Scene ${scene.index} must tag and visually depict keyActors (${meaningfulKeyActors.join(', ')})`;
          issues.push({
            sceneIndex: scene.index,
            beatIndex: scene.beats[0].beatIndex,
            code: 'missing_verb_payoff',
            message,
          });
        }
      }

      // Part 9 (7): Implied agents & cause-before-effect
      const extracted = extractQuantityCuesAndAgents(scene.narratorLine || '');
      const agentsToVerify =
        Array.isArray(scene.impliedAgents) && scene.impliedAgents.length > 0
          ? scene.impliedAgents
          : extracted.impliedAgents;

      for (const agent of agentsToVerify) {
        if (agent === 'artillery battery crew') {
          const hasBatteryCast = bible.cast.some((c) =>
            /\b(?:artillery|battery|gunner|cannoneer)\b/i.test(`${c.id} ${c.name} ${c.role}`)
          );
          const firstBatteryIdx = scene.beats.findIndex((b) => {
            const act = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
            return /\b(?:artillery\s+battery|battery\s+crew|gun\s+crew|gunners?|howitzer|cannon)\b/i.test(act);
          });
          const firstImpactIdx = scene.beats.findIndex((b) => {
            const act = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
            return /\b(?:shell\s+streaks?|shells?\s+streak|detonat|amber\s+sparks\s+rain|shells?\s+land|impact|explod)\b/i.test(
              act
            );
          });
          if (!hasBatteryCast || firstBatteryIdx === -1) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: scene.beats[0].beatIndex,
              code: 'missing_cause_or_agent',
              message: `Scene ${scene.index} implies artillery firing and must include the artillery battery crew in Bible and scene`,
            });
          } else if (firstImpactIdx !== -1 && firstImpactIdx < firstBatteryIdx) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: scene.beats[firstImpactIdx].beatIndex,
              code: 'missing_cause_or_agent',
              message: `Cause must appear before effect: show artillery battery firing before shell impact in Scene ${scene.index}`,
            });
          }
        } else if (agent === 'relief troops') {
          const hasReliefCast = bible.cast.some((c) =>
            /\b(?:relief|rescuer|rescuing)\b/i.test(`${c.id} ${c.name} ${c.role}`)
          );
          const hasReliefBeat = scene.beats.some((b) => {
            const act = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
            return /\b(?:relief\s+(?:troops|patrol|soldiers|squad)|rescuers?|rescuing\s+soldiers|allied\s+patrol)\b/i.test(act);
          });
          if (!hasReliefCast || !hasReliefBeat) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: scene.beats[scene.beats.length - 1].beatIndex,
              code: 'missing_cause_or_agent',
              message: `Scene ${scene.index} narration states soldiers were rescued and must show relief troops`,
            });
          }
        } else if (agent === 'presenting officer') {
          const hasOfficerCast = bible.cast.some((c) =>
            /\b(?:presenting\s+officer|french\s+officer|awarding\s+officer|general)\b/i.test(`${c.id} ${c.name} ${c.role}`)
          );
          const hasOfficerBeat = scene.beats.some((b) => {
            const act = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
            return /\b(?:presenting\s+officer|french\s+officer|officer|commander|general)\b/i.test(act);
          });
          if (!hasOfficerCast || !hasOfficerBeat) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: scene.beats[0].beatIndex,
              code: 'missing_cause_or_agent',
              message: `Scene ${scene.index} narration awards a medal and must show a presenting officer`,
            });
          }
        } else if (agent === 'receiving officer') {
          const hasReceiverCast = bible.cast.some((c) =>
            /\b(?:receiving\s+officer|signal\s+officer|command\s+officer)\b/i.test(`${c.id} ${c.name} ${c.role}`)
          );
          const hasReceiverBeat = scene.beats.some((b) => {
            const act = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
            return /\b(?:receiving\s+officer|signal\s+officer|command\s+officer|officer)\b/i.test(act);
          });
          if (!hasReceiverCast || !hasReceiverBeat) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: scene.beats[0].beatIndex,
              code: 'missing_cause_or_agent',
              message: `Scene ${scene.index} narration states message arrived and must show a receiving officer`,
            });
          }
        }
      }

      // Part 9 (8): Quantity cues need concrete visual proxy (exclude speed/rate units like "thousand miles per hour")
      const rawQtyCues =
        Array.isArray(scene.quantityCues) && scene.quantityCues.length > 0
          ? scene.quantityCues
          : extracted.quantityCues;
      const qtyCues = rawQtyCues.filter((q) => {
        if (/\b(?:miles|kilometers|km|feet|meters)\b/i.test(q)) {
          const speedRx = new RegExp(`${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(?:per\\s+(?:hour|second|minute)|an?\\s+hour|/\\s*(?:h|hr|s|sec))\\b`, 'i');
          if (speedRx.test(scene.narratorLine || '')) return false;
        }
        return true;
      });
      if (qtyCues.length > 0) {
        const isAntiquityTimeSpanCue =
          qtyCues.every((q) => /\b(?:hundred|thousand|million)\s+years?\b/i.test(q)) &&
          /\b(?:years?\s+old|ancient|tombs?|archaeolog|centuries|fossil)\b/i.test(scene.narratorLine || '');
        const isShortTimeSpanCue = qtyCues.every((q) =>
          /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty|fifty|sixty)\s+(?:seconds?|minutes?|hours?)\b/i.test(q)
        );
        const isYearOrDecadeSpanCue = qtyCues.every((q) =>
          /\b(?:\d+|one|two|three|four|five|ten|twenty|thirty|forty|fifty|sixty|hundred)\s+(?:years?|decades?|centur(?:y|ies)|months?|weeks?)\b/i.test(q)
        );
        const isDistanceSpanCue = qtyCues.every((q) =>
          /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|twenty|fifty|hundred)\s+(?:miles?|kilometers?|km|blocks?|yards?|feet|meters?)\b/i.test(q)
        );
        const stampBeatHadQuantityTag = scene.beats.some(
          (b) => b.showsQuantityProxy === true && yearTargetMap.has(`${scene.index}:${b.beatIndex}`)
        );
        const hasQuantityProxy = scene.beats.some((b) => {
          const act = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
          const isStampB = yearTargetMap.has(`${scene.index}:${b.beatIndex}`);
          const stampText = `${b.yearStamp || ''} ${yearTargetMap.get(`${scene.index}:${b.beatIndex}`) || ''}`;
          if (
            isAntiquityTimeSpanCue &&
            /\b(?:ancient|tomb|earthenware|clay\s+pot|sealed\s+rim|sand|dust|ruins|hieroglyph|weathered|patina|relic|artifact)\b/i.test(
              act
            )
          ) {
            return true;
          }
          if (
            isShortTimeSpanCue &&
            /\b(?:clock|watch|timer|stopwatch|digital\s+numbers?|dial|countdown|hands?\s+of\s+the\s+clock|display\s+reading)\b/i.test(
              act
            )
          ) {
            return true;
          }
          if (
            isYearOrDecadeSpanCue &&
            (/\b(?:1[5-9]|20|21)\d{2}\b|\b(?:calendar|almanac|date\s+['"]?\d+|ink\s+digits?\s+reading|years?\s+ago|decades?\s+ago)\b/i.test(
              `${act} ${stampText}`
            ) ||
              (isStampB && stampText.trim().length > 0))
          ) {
            return true;
          }
          if (
            isDistanceSpanCue &&
            /\b(?:distance\s+marker|mile(?:post|\s+marker)|sign\s+(?:clearly\s+)?(?:displays?|reads?)|['"]?\d+\s*(?:miles?|km|blocks?|yards?|meters?|feet)['"]?)\b/i.test(
              act
            )
          ) {
            return true;
          }
          if (
            (b.showsQuantityProxy !== false || (stampBeatHadQuantityTag && !isStampB)) &&
            /\b(?:crowded\s+rows|shoulder[-\s]to[-\s]shoulder|packed\s+(?:into|along)|dozens\s+of|hundreds\s+of|stacks?\s+of|empty\s+(?:ration\s+)?tins?)\b/i.test(
              act
            )
          ) {
            return true;
          }
          if (!b.showsQuantityProxy) return false;
          return /\b(?:rows?|ranks?|packed|crowded|stretching|long\s+line|column|dozens|scores|shoulder[-\s]to[-\s]shoulder|empty\s+(?:ration\s+)?tins?|stacked|three\s+(?:distinct\s+)?(?:landscape\s+)?zones?|canopy|ridge|valley|distant\s+treeline|sun\s+angle|shadow\s+length|shifting\s+sun|gauges?|dial|crates?|formations?)\b/i.test(
            act
          );
        });
        if (!hasQuantityProxy) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: scene.beats[0].beatIndex,
            code: 'missing_quantity_proxy',
            message: `Scene ${scene.index} quantity cue (${qtyCues.join(', ')}) requires a tagged beat with a concrete visual proxy`,
          });
        }
      }
    }
  }

  // ============================================================================
  // PART 12 VALIDATORS: Sanitizer, Location/Lighting, Locks, Reveal/Payoff,
  // Beam State Ledger, Fixed Elements, Progression, Sensory Carriers, Placement Cap
  // ============================================================================
  const ignitionFlatIdx = flat.findIndex(({ scene, beat }) =>
    /\b(?:ignite\s+(?:the\s+)?beam|turn(?:ed|s)?\s+on\s+(?:the\s+)?beam|lit\s+(?:the\s+)?beam|light\s+up\s+the\s+beam)\b/i.test(
      `${beat.textSpan || ''} ${scene.narratorLine || ''}`
    )
  );
  const fullStoryTextLow = scenes.map((sc) => sc.narratorLine || '').join(' ').toLowerCase();
  const usesCrankAndLeverStory =
    /\b(?:crank(?:ed|s|ing)?|handle)\b/i.test(fullStoryTextLow) && /\blever\b/i.test(fullStoryTextLow);
  if (usesCrankAndLeverStory) {
    const hasCrankProp = props.some((p) => /\b(?:crank|handle)\b/i.test(p.name) && !/\blever\b/i.test(p.name));
    const hasLeverProp = props.some((p) => /\blever\b/i.test(p.name));
    if (!hasCrankProp || !hasLeverProp) {
      issues.push({
        sceneIndex: scenes[0]?.index || 1,
        beatIndex: 1,
        code: 'unlisted_fixed_element',
        message: 'Story mentions both a crank/handle and a lever; give Crank Handle and Beam Lever separate prop entries',
      });
    }
  }

  // Reveal phrase verification ("he saw X rising from Y")
  for (const scene of scenes) {
    const narr = scene.narratorLine || '';
    const revealMatch = narr.match(/\b(?:saw|spotted|beheld|revealed|glimpsed)\b[^.!?\n]*\b(?:rising\s+from|emerging\s+from|not\s+a\s+ship)/i);
    if (!revealMatch || !scene.beats || scene.beats.length === 0) continue;
    const isEyesWaterReveal = /\beyes?\b/i.test(narr) && /\b(?:water|sea|waves|ocean)\b/i.test(narr);
    if (!isEyesWaterReveal) continue;

    const revealBeats = scene.beats.filter((b) =>
      /\b(?:massive|glowing|eyes?|rising|churning|water|not\s+a)\b/i.test(b.textSpan || '')
    );
    const targetBeats = revealBeats.length > 0 ? revealBeats : scene.beats.slice(-2);
    for (const tb of targetBeats) {
      const act = ((tb.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').toLowerCase();
      const spanLow = (tb.textSpan || '').toLowerCase();
      const expectsEyes = /\b(?:massive|glowing|eyes?|rising)\b/.test(spanLow);
      const expectsWater = /\b(?:water|churning|rising)\b/.test(spanLow);
      const showsOnlyObserverReflection =
        /\breflection\s+of\b[^.]*\biris/i.test(act) || (/\brecoiling\b/i.test(act) && !/\bpair\s+of\b[^.]*\beyes\b/i.test(act));

      if (showsOnlyObserverReflection || (expectsEyes && !/\beyes?\b/.test(act)) || (expectsWater && !/\b(?:water|waves?|surf|ocean|sea)\b/.test(act))) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: tb.beatIndex,
          code: 'missing_reveal_subject',
          message: `Reveal beat "${tb.textSpan}" must show the glowing eyes and churning water directly at growing scale, not only the observer reaction`,
        });
      }
    }
  }

  // Scene inside/outside consistency check (allowing unpeopled exterior vehicle cutaways AND dynamic multi-location cutaways)
  if (!isDynamicContinuityStory) {
    for (const scene of scenes) {
      const beats = scene.beats || [];
      if (beats.length < 2) continue;
      const hasInterior = beats.some((b) => b.view === 'interior');
      const peopledExterior = beats.some(
        (b) => b.view === 'exterior' && Array.isArray(b.castIds) && b.castIds.length > 0
      );
      const hasInsideToOutsideShift =
        /\b(?:outside|stepped\s+out|step\s+outside|walk\s+outside|left\s+the\s+room|escaped\s+into|came\s+out|dissolv(?:e|es|ed|ing)\s+into|walls?\s+began\s+to\s+dissolve|do\s+not\s+return\s+to\s+(?:your\s+|the\s+)?(?:home|house|apartment|room|building))\b|\b(?:leave|leaves|leaving|left|flee|flees|fled|walked\s+out|ran\s+out|exit|abandon)\s+(?:your\s+|the\s+)?(?:property|house|home|building|apartment|yard|door)\b/i.test(
          scene.narratorLine || ''
        );
      if (hasInterior && peopledExterior && !hasInsideToOutsideShift) {
        const firstExt = beats.find((b) => b.view === 'exterior')!;
        issues.push({
          sceneIndex: scene.index,
          beatIndex: firstExt.beatIndex,
          code: 'whereabouts_mismatch',
          message: `Scene ${scene.index} mixes interior and peopled exterior beats inconsistently`,
        });
      }
    }
  }

  let prevPlacementGlobal = '';
  let midgroundCenterCount = 0;

  for (let i = 0; i < flat.length; i++) {
    const { scene, beat } = flat[i];
    const prev = i > 0 ? flat[i - 1] : null;
    const prompt = beat.imagePrompt || '';
    const matchedLocLoop2 = beat.locationId
      ? bible.locations.find((l) => l.id === beat.locationId)
      : bible.locations.find((l) => new RegExp(`\\b${escapeRegExp(l.name)}\\b`, 'i').test(prompt)) || bible.locations[0];
    const loop2StyleInfo = resolveStyleTagForLocation(bible, matchedLocLoop2, {
      hasVisibleCast: (beat.castIds?.length ?? 0) > 0,
      lighting: beat.lighting,
      view: beat.view,
    });
    const loop2TagBase = loop2StyleInfo.styleTag.replace(/[.]+$/, '').trim();
    const body = stripStyleTagAndTailForChecks(prompt, loop2TagBase);
    const actionPartOnly = body.split(/\bDetails:\s*/i)[0] || body;
    const pureActionBody = actionPartOnly
      .replace(
        /^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*/i,
        ''
      )
      .trim();
    const detailsMatch = body.match(/\bDetails:\s*(.*)$/i);
    const detailsSegment = detailsMatch ? `Details: ${detailsMatch[1]}` : '';

    // 1. CamelCase leaks & "Interior of" & embedded duplicate shot labels & repeated sentences/clauses
    const camelTokens = body.match(/\b([a-z]{2,}[A-Z][a-zA-Z0-9]*)\b/g) || [];
    const badCamel = camelTokens.filter((tok) => !CAMEL_CASE_ALLOWLIST.has(tok));
    if (badCamel.length > 0) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'camel_case_leak',
        message: `Contains raw internal camelCase token(s): ${badCamel.join(', ')}`,
      });
    }
    if (/\b(?:Interior|Exterior)\s+of\b/i.test(pureActionBody)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'interior_of_phrase',
        message: 'Prompt body contains "Interior of ..." or "Exterior of ..." phrase',
      });
    }
    if (
      /\b(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)[\s,]+(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\b/i.test(
        pureActionBody
      )
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'repeated_sentence',
        message: 'Shot label is repeated inside the prompt body',
      });
    }

    const dedupCheck = deduplicatePromptSentences(pureActionBody);
    const rawClausesCount = pureActionBody.split(/(?<=[.!?])\s+/).filter(Boolean).length;
    const dedupSentencesCount = dedupCheck.split(/(?<=[.!?])\s+/).filter(Boolean).length;
    if (dedupCheck.length + 14 < pureActionBody.length || dedupSentencesCount < rawClausesCount) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'repeated_sentence',
        message: 'Prompt repeats a sentence or high-overlap clause (>70% word overlap)',
      });
    }

    // 2. Location preposition (from Bible locationType / exterior suffix), cabin-at-surface check, & overcast conflict
    const matchedLocIsInterior = Boolean(
      matchedLocLoop2 &&
        (matchedLocLoop2.locationType === 'interior' ||
          inferLocationType(matchedLocLoop2, bible) === 'interior' ||
          (beat.view === 'interior' && !ALWAYS_EXTERIOR_LOC_NAME_RE.test(matchedLocLoop2.name)))
    );
    const hasInsideExtLoc =
      (!matchedLocIsInterior &&
        /\bInside\s+(?:[A-Z][a-z0-9'-]+\s+){0,4}(?:Exterior|Outside|Surface|Courtyard|Fields?|Streets?|Plazas?|Shore|Station(?:\s+Platform)?|Platform|Depot|Quay|Pier|Dock|Garden|Meadow|Park|Forest|Cliffs?|Ocean|Sea|Bay|Harbor|Beach)\b/.test(
          pureActionBody
        )) ||
      bible.locations.some(
        (l) =>
          l.locationType !== 'interior' &&
          inferLocationType(l, bible) !== 'interior' &&
          isExteriorLocationOrView(l, beat.view) &&
          new RegExp(`\\bInside\\s+${escapeRegExp(l.name)}\\b`, 'i').test(pureActionBody)
      );
    const hasAtIntLoc = bible.locations.some(
      (l) =>
        !ALWAYS_EXTERIOR_LOC_NAME_RE.test(l.name) &&
        (l.locationType === 'interior' || /\b(?:interior|workshop|attic|cabin|cockpit|room|carriage|compartment|chamber|study|vault)\b/i.test(l.name)) &&
        new RegExp(`\\bAt\\s+${escapeRegExp(l.name)}\\b`, 'i').test(pureActionBody)
    );
    if (hasInsideExtLoc || hasAtIntLoc) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'wrong_location_preposition',
        message: hasAtIntLoc
          ? 'Uses "At <Interior>" instead of "Inside <Interior>"'
          : 'Uses "Inside <Exterior>" instead of "At <Exterior>"',
      });
    }
    if (
      isCabinOrInteriorActionText(pureActionBody) &&
      matchedLocLoop2 &&
      inferLocationType(matchedLocLoop2, bible) === 'exterior'
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'whereabouts_mismatch',
        message: `Cabin or cockpit interior shot uses exterior location "${matchedLocLoop2.name}" instead of an interior cabin location`,
      });
    }
    // 7b. Duplicate "light" word check ("moonlight light", "warning lights light"), exempting time-of-day "twilight light"
    if (/\b([a-z]*lights?)\s+light\b/i.test(body.replace(/\btwilight\s+light\b/gi, 'twilight glow'))) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'duplicate_light_word',
        message: 'Lighting phrase repeats "light" after a word ending in "light" or "lights"',
      });
    }
    // 7c. Location phrase presence & fixed field order (<Shot>, <angle>, <At|Inside> <Location> under <lighting>, <placement>, ...)
    if (bible.locations.length > 0 && matchedLocLoop2) {
      const escapedLocNames = bible.locations.map((l) => escapeRegExp(l.name)).join('|');
      const locAtStartRe = new RegExp(`^(?:At|Inside)\\s+(?:${escapedLocNames})\\s+under\\s+[^,]+`, 'i');
      const locAnywhereRe = new RegExp(`\\b(?:At|Inside)\\s+(?:${escapedLocNames})\\b`, 'i');
      const pMatchPos = pureActionBody.match(PLACEMENT_PHRASE_RE);
      const locMatchPos = pureActionBody.match(locAnywhereRe);
      const placementBeforeLoc = Boolean(
        pMatchPos &&
          locMatchPos &&
          pMatchPos.index !== undefined &&
          locMatchPos.index !== undefined &&
          pMatchPos.index < locMatchPos.index
      );
      if (placementBeforeLoc || (!locAtStartRe.test(pureActionBody) && (Boolean(beat.locationId) || Boolean(locMatchPos)))) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'broken_field_order',
          message: 'Field order must be <Shot>, <angle>, <At|Inside> <Location> under <lighting>, <placement>, <gaze>, <body>',
        });
      }
    }
    if (
      isShopInteriorActionText(pureActionBody) &&
      ((matchedLocLoop2 && /\bexterior\b/i.test(matchedLocLoop2.name) && /\b(?:shop|store|antique)\b/i.test(matchedLocLoop2.name)) ||
        /\b(?:At|Inside)\s+Antique\s+Shop\s+Exterior\b/i.test(pureActionBody))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'whereabouts_mismatch',
        message: 'Interior shop action (shelves/aisle/counter/music box) uses Antique Shop Exterior location',
      });
    }
    if (
      matchedLocLoop2 &&
      /\binterior\b/i.test(matchedLocLoop2.name) &&
      /\b(?:flat\s+gr[ae]y\s+light|muted\s+shadows|damp\s+brick(?:\s+textures?)?)\b/i.test(body)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'wrong_view_lock',
        message: 'Interior beat injects exterior-only lighting/surface lock (flat gray light, damp brick)',
      });
    }
    const isInteriorLocOrView =
      beat.view === 'interior' || Boolean(matchedLocLoop2 && /\binterior\b/i.test(matchedLocLoop2.name));
    const normBeatLightBase = (beat.lighting || '')
      .trim()
      .replace(/\s+(?:light|lighting|illumination)\s*$/i, '')
      .trim();
    if (
      (isInteriorLocOrView &&
        ((beat.lighting || '').toLowerCase() === 'overcast' || /\bovercast\b/i.test(pureActionBody))) ||
      (/\bovercast\s+light\b/i.test(pureActionBody) &&
        (/\b(?:amber|blue|abyssal|golden|bioluminescent|beam|kerosene|lantern|moonlight|cyan)\b[^.]{0,35}\b(?:light|glow|flash|hue|flicker|illumination)\b|\b(?:amber|blue|abyssal|golden|bioluminescent|kerosene|cyan)\s+light\b/i.test(
          pureActionBody
        ) ||
          (beat.lighting && beat.lighting.toLowerCase() !== 'overcast'))) ||
      (beat.lighting &&
        /\bunder\s+(?:[a-z-]+\s+){0,6}([a-z]+)\s+light\b/i.test(pureActionBody) &&
        !(
          new RegExp(`\\bunder\\s+${escapeRegExp(beat.lighting.trim())}\\b`, 'i').test(pureActionBody) ||
          (normBeatLightBase &&
            new RegExp(
              `\\bunder\\s+(?:[a-z-]+\\s+){0,4}${escapeRegExp(normBeatLightBase)}(?:\\s+[a-z-]+){0,4}\\s+(?:light|lighting|illumination)\\b`,
              'i'
            ).test(pureActionBody))
        ))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'overcast_light_conflict',
        message: isInteriorLocOrView && ((beat.lighting || '').toLowerCase() === 'overcast' || /\bovercast\b/i.test(pureActionBody))
          ? 'Interior beat cannot use overcast exterior light; use interior amber or directional natural light'
          : 'Lighting phrase in body conflicts with beat lighting field or alternates overcast with another light',
      });
    }

    const dupActionAdj = pureActionBody.match(
      /\b(small|large|tiny|huge|red|blue|yellow|green|white|black|dark|light|bright|blocky|plastic|neutral|glossy|smooth|flat|rigid|wooden|clear)\s+\1\b/i
    );
    if (dupActionAdj) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'broken_lock_or_sentence',
        message: `Action body contains consecutive duplicate word "${dupActionAdj[1]} ${dupActionAdj[1]}"`,
      });
    }
    if (/\bunder\s+beat[-\s]?specific\s+light(?:ing)?\b/i.test(pureActionBody) || /\b[a-z]{3,}_[a-z0-9_]{2,}\b/.test(pureActionBody)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'placeholder_wording',
        message: 'Action body contains an unresolved placeholder or snake_case lighting token',
      });
    }

    const blockyStyleCombined = `${bible.worldStyle || ''} ${(bible.cast || []).map((c) => `${c.visualLock || ''} ${c.handsLock || ''} ${c.faceLock || ''}`).join(' ')}`;
    const isBlockyToyStyle = /\b(?:roblox|r6|stud\s+head|c-shaped\s+(?:plastic\s+)?claw\s+hands?|2d\s+printed)\b/i.test(
      blockyStyleCombined
    );
    if (isBlockyToyStyle) {
      if (/\bC-shaped\s+(?:plastic\s+)?mouth\b/i.test(pureActionBody)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'cast_trait_contradiction',
          message: 'Describes a "C-shaped mouth" instead of a flat 2D decal mouth (confusing claw hands with mouth)',
        });
      }
      if (
        /\b(?:2d\s+printed|decal\s+face)\b/i.test(blockyStyleCombined) &&
        /\b(?:plastic\s+jaw\s+moves|jaw\s+dropped\s+open|moving\s+jaw)\b/i.test(pureActionBody)
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'cast_trait_contradiction',
          message: 'Describes a moving hinged jaw on a 2D decal blocky face',
        });
      }
      if (
        /\bC-shaped\s+(?:plastic\s+)?claw\s+hands?\b/i.test(blockyStyleCombined) &&
        /\bpointing\s+(?:an?\s+)?accusatory\s+finger\b/i.test(pureActionBody)
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'cast_trait_contradiction',
          message: 'Describes an individual pointing finger on a character with C-shaped claw hands',
        });
      }
    }

    if (
      detailsMatch &&
      detailsMatch[1] &&
      /\b(?:clean|white|stay(?:s|ing)?\s+at|remains?\s+at|ticks?\s+(?:up\s+)?to)\s+zero\b|\bzero\s+floats?\b/i.test(
        `${pureActionBody} ${beat.textSpan || ''}`
      ) &&
      !/\bred\s+(?:plastic\s+)?(?:number|digit)\b/i.test(pureActionBody) &&
      (/\bGlowing\s+Number:\s*[^.]*\bred\b/i.test(detailsMatch[1]) || /\bred\s+(?:plastic\s+)?number\b/i.test(detailsMatch[1]))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'state_variant_mismatch',
        message: 'Details lock includes a glowing red number on a clean white zero beat',
      });
    }

    // Part 14 Rule 6 & Part 20 Rules 4-5: Location material, state-aware lock, and harness-only posture checks
    if (matchedLocLoop2) {
      const locAllText = `${matchedLocLoop2.visualLock} ${matchedLocLoop2.exteriorLock || ''} ${matchedLocLoop2.interiorLock || ''} ${(matchedLocLoop2.fixedElements || []).join(' ')}`.toLowerCase();
      if (
        /\bgranite\b/.test(locAllText) &&
        /\b(?:iron|slate|brick|wooden)\s+(?:tower|walls?|masonry|facade|structure|spire)\b/i.test(pureActionBody)
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'material_contradiction',
          message: `Body describes iron/slate/brick structure contradicting "${matchedLocLoop2.name}" granite lock`,
        });
      }
      if (
        /\b(?:marble|stone|limestone|granite|sandstone)\s+(?:columns?|pillars?|arches?|archways?|walls?)\b/.test(locAllText) &&
        !/\b(?:wood|wooden|timber)\s+(?:high\s+)?arch(?:es|ways?)?\b/.test(locAllText) &&
        /\b(?:wooden|wood|timber)\s+(?:high\s+)?(?:arches?|archways?)\b/i.test(body)
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'material_contradiction',
          message: `Uses "wooden arches" contradicting "${matchedLocLoop2.name}" stone/marble architecture`,
        });
      }
      const hasHarnessesNoSeats =
        /\brestraint\s+harness(?:es)?\b/.test(locAllText) &&
        !/\b(?:seats?|seated|chairs?|benches?|stools?|couches?|couch)\b/.test(locAllText);
      if (hasHarnessesNoSeats && /\b(?:sit|sits|sitting|seated)\b/i.test(pureActionBody)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'wrong_view_lock',
          message: `Characters are seated inside "${matchedLocLoop2.name}" which lists only restraint harnesses and no seats; keep them strapped standing`,
        });
      }
      if (
        /\b(?:pristine|untouched|spotless|unblemished)\b/i.test(pureActionBody) &&
        !/\b(?:cracked|decayed|ruined|shattered|crumbling|charred)\b/i.test(pureActionBody) &&
        /\b(?:cracked\s+base|cracked|decayed|ruined|shattered|crumbling)\b/i.test(detailsSegment)
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'state_variant_mismatch',
          message: 'Details lock uses damaged/cracked traits inside a pristine beat',
        });
      }
    }

    // Part 14 Rule 7: Mental-state or narrator-commentary words in prompt body (styleTag already stripped)
    const mentalHits = detectMentalStateWords(body);
    if (mentalHits.length > 0) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'mental_state_in_prompt',
        message: `Prompt body contains banned mental-state word(s) (${mentalHits.join(', ')}); rewrite into visible posture, gesture, or facial detail`,
      });
    }

    // Space launch story timeline & whereabouts validation
    const isSpaceLaunchStoryVal = scenes.some((s) =>
      /\b(?:NASA|[A-Z]{2,})\s+launch(?:ed|es)?\b/i.test(s.narratorLine || '')
    );
    if (isSpaceLaunchStoryVal) {
      const launchSceneIdx = scenes.find((s) => /\bNASA\s+launch(?:ed|es)?\b/i.test(s.narratorLine || ''))?.index || 1;
      const interstellarIdx = scenes.find((s) => /\b(?:beyond\s+the\s+influence\s+of\s+the\s+sun|into\s+interstellar\s+space)\b/i.test(s.narratorLine || ''))?.index;
      if (scene.index === launchSceneIdx && /\b(?:orbit|interstellar\s+space)\b/i.test(matchedLocLoop2?.name || '')) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'missing_cause_or_agent',
          message: 'Scene 1 launch origin must take place at the NASA Launch Pad, not in orbit or interstellar space',
        });
      }
      if (interstellarIdx !== undefined && scene.index < interstellarIdx && /\binterstellar\s+space\b/i.test(matchedLocLoop2?.name || '')) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'whereabouts_mismatch',
          message: `Scene ${scene.index} cannot reach Interstellar Space before Scene ${interstellarIdx} crosses beyond the sun`,
        });
      }
    }

    // 3. Organ lock on hand/lever/object crop & lighting words inside location locks
    if (
      (beat.view === 'detail' || /\bclose[-\s]?up\b/i.test(beat.shotType || '')) &&
      isHandsLeverObjectCrop(pureActionBody) &&
      /\b(?:heart\s+chambers?|internal\s+organs?|chest\s+skin|milky\s+white\s+eyeballs?|ribcage)\b/i.test(
        detailsSegment
      )
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'organ_lock_on_hand_crop',
        message: 'Hand/lever/object detail crop uses an internal organ or eyeball lock instead of the hands lock',
      });
    }
    if (detailsMatch && detailsMatch[1]) {
      const entries = detailsMatch[1].split(/\.\s+(?=[A-Z0-9])/).filter(Boolean);
      for (const entryStr of entries) {
        const colonIdx = entryStr.indexOf(':');
        if (colonIdx <= 0) continue;
        const label = entryStr.slice(0, colonIdx).trim();
        const lock = entryStr.slice(colonIdx + 1).trim();
        const matchedLoc = bible.locations.find((l) => l.name.toLowerCase() === label.toLowerCase());
        const isCosmicVoidLoc = /\b(?:void|singularity|event\s+horizon|cosmos|nebula|space)\b/i.test(label);
        const lockForLightingCheck = isCosmicVoidLoc
          ? lock.replace(/\blight\s+(?:patterns?|streaks?)\b/gi, 'energy bands')
          : lock;
        if (matchedLoc && LOC_LIGHTING_BAN_RE.test(lockForLightingCheck)) {
          LOC_LIGHTING_BAN_RE.lastIndex = 0;
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'lighting_in_location_lock',
            message: `Location lock for "${label}" contains lighting words ("${lock}")`,
          });
          break;
        }
        LOC_LIGHTING_BAN_RE.lastIndex = 0;
      }
    }

    // 4. Final payoff consequence (avoid repeating window-stare on inviting arrival line)
    if (
      i === flat.length - 1 &&
      /\b(?:finally\s+inviting|inviting\s+the\s+deep\s+ocean)\b/i.test(
        `${beat.textSpan || ''} ${scene.narratorLine || ''}`
      )
    ) {
      const showsOutcome = /\b(?:enter|enters|entering|answers?|answering|flood|floods|flooding|surge|surges|surging|spills?|spilling|rushing\s+in|looming\s+just\s+outside|water\s+pouring)\b/i.test(
        pureActionBody
      );
      if (!showsOutcome) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'missing_reveal_subject',
          message: 'Final payoff beat must show the result (the presence answering or the ocean entering), not repeat staring out a window',
        });
      }
    }

    // 5. Beam state ledger & unlisted fixed elements
    if (ignitionFlatIdx !== -1 && i < ignitionFlatIdx) {
      const hasGroundedNonBeamBody = pureActionBody.toLowerCase();
      if (
        beat.beamState === 'on' ||
        beat.beamState === 'pulsing' ||
        /\b(?:lighthouse\s+beam|beam\s+sweeps?|massive\s+beam|white\s+beam|pulsing\s+beam|pulse\s+of\s+the\s+lighthouse\s+beam|beam\s+frequency|rotating\s+beam)\b/i.test(
          hasGroundedNonBeamBody
        )
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'ungrounded_beam_on',
          message: 'Lighthouse beam appears active/pulsing before the beam ignition beat',
        });
      }
    }

    const matchedLocForBeat = beat.locationId
      ? bible.locations.find((l) => l.id === beat.locationId)
      : bible.locations[0];
    if (matchedLocForBeat) {
      const approvedElementText = [
        matchedLocForBeat.name || '',
        ...(matchedLocForBeat.fixedElements || []),
        matchedLocForBeat.visualLock || '',
        matchedLocForBeat.interiorLock || '',
        matchedLocForBeat.exteriorLock || '',
        ...props.map((p) => p.name),
        beat.textSpan || '',
        scene.narratorLine || '',
      ]
        .join(' ')
        .toLowerCase();
      const fixedFixturesToCheck = ['stool', 'pillar', 'railing', 'bench', 'ladder', 'staircase'];
      for (const fixture of fixedFixturesToCheck) {
        if (
          fixture === 'bench' &&
          (/\b(?:seats?|seating|pews?|benches)\b/i.test(approvedElementText) ||
            /\b(?:subway|train|carriage|platform|station|park|plaza|street|sidewalk|skyline|courtyard|lobby|waiting\s+room)\b/i.test(
              matchedLocForBeat.name || ''
            ))
        ) {
          continue;
        }
        const fixRx = /(?:ch|sh|s|x|z)$/i.test(fixture)
          ? new RegExp(`\\b${fixture}(?:es)?\\b`, 'i')
          : new RegExp(`\\b${fixture}s?\\b`, 'i');
        if (fixRx.test(pureActionBody) && !fixRx.test(approvedElementText)) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'unlisted_fixed_element',
            message: `Fixed element "${fixture}" is not listed in "${matchedLocForBeat.name}" location sheet or Story Bible props`,
          });
          break;
        }
      }
    }

    // 6. Progression: same primary action verb + same shot label on consecutive beats in same scene
    if (prev && prev.scene.index === scene.index && bible.era !== 'July 1969 Apollo 11 era' && !bible.worldStyle?.includes('Low-polygon PS1-era 3D')) {
      const prevPure = ((prev.beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '')
        .replace(
          /^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*/i,
          ''
        )
        .trim();
      const prevVerb = extractPrimaryActionVerbLemma(prevPure);
      const currVerb = extractPrimaryActionVerbLemma(pureActionBody);
      const prevWords = new Set(prevPure.toLowerCase().split(/\s+/).filter(Boolean));
      const currWords = new Set(pureActionBody.toLowerCase().split(/\s+/).filter(Boolean));
      const intersection = [...currWords].filter((w) => prevWords.has(w)).length;
      const union = new Set([...prevWords, ...currWords]).size;
      const overlapRatio = union > 0 ? intersection / union : 0;

      const stripPlaceForOverlap = (s: string): Set<string> =>
        new Set(
          s
            .toLowerCase()
            .replace(/\b(?:foreground|midground|background)\s+(?:left|center|right)\b/g, ' ')
            .replace(/[^a-z0-9\s]/g, ' ')
            .split(/\s+/)
            .filter(Boolean)
        );
      const prevNoPlace = stripPlaceForOverlap(prevPure);
      const currNoPlace = stripPlaceForOverlap(pureActionBody);
      const interNoPlace = [...currNoPlace].filter((w) => prevNoPlace.has(w)).length;
      const unionNoPlace = new Set([...prevNoPlace, ...currNoPlace]).size;
      const overlapNoPlace = unionNoPlace > 0 ? interNoPlace / unionNoPlace : 0;

      const prevPlaceLoop = extractCanonicalPlacement(prev.beat.imagePrompt || '');
      const currPlaceLoop = extractCanonicalPlacement(prompt);
      if (
        prevVerb &&
        currVerb &&
        prevVerb === currVerb &&
        (prev.beat.shotType || '').toLowerCase() === (beat.shotType || '').toLowerCase() &&
        ((overlapRatio > 0.94 && (!prevPlaceLoop || !currPlaceLoop || prevPlaceLoop === currPlaceLoop)) ||
          overlapNoPlace >= 0.95)
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'repetitive_action_stage',
          message: `Repeats previous beat action verb "${currVerb}" and shotType "${beat.shotType}"`,
        });
      }
    }

    // 7. Sensory lines need concrete physical carrier objects
    const spanForSense = `${beat.textSpan || ''} ${scene.beats.length === 1 ? scene.narratorLine || '' : ''}`
      .toLowerCase()
      .replace(
        /\b(?:cold\s+(?:cuts?|shoulder|turkey|brew|sweat|pizza|feet|case|war|storage|medicine|sore|drink|coffee|tea|soup|food|sandwiches?|plate|lunch|dinner|breakfast|meat|water))\b/g,
        ' '
      );
    const isSensoryBeat =
      /\b(?:smell(?:ed|s|ing)?|scent|odor|stench|aroma|silence|groan(?:ed|ing)?|thunder|roar(?:ed|ing)?|screech|cold(?:ness)?|freezing|frigid|icy|chilled?)\b/i.test(
        spanForSense
      );
    if (isSensoryBeat) {
      const isSilenceOnlyBeat =
        /\bsilence\b/i.test(spanForSense) &&
        !/\b(?:smell(?:ed|s|ing)?|scent|odor|stench|aroma|groan(?:ed|ing)?|thunder|roar(?:ed|ing)?|screech|cold(?:ness)?|freezing|frigid|icy|chilled?)\b/i.test(
          spanForSense
        );
      const showsQuietStillness =
        isSilenceOnlyBeat &&
        /\b(?:closed\s+mouth|mouth\s+is\s+closed|lips?\s+(?:closed|sealed|steady)|serene|stillness|quiet|calm|empty\s+room|clean\s+(?:wood|floor|room))\b/i.test(
          pureActionBody
        );
      const hasCarrierObject =
        showsQuietStillness ||
        /\b(?:rag|cloth|kerosene|lamp|lantern|brine|salt|water|spray|window|glass|pane|gears?|clockwork|lever|handle|crank|metal|iron|brass|stone|frost|condensation|breath|coat|sweater|rain|waves?|smoke|shells?|muzzle|howitzer|cannon|trench|duckboards|tent|soil|sandbags?|rivets?|snow|snowdrifts?|ice|icy|frozen|socks?|mittens?|gloves?|boots?|parkas?|scarf|scarves|jacket|wind|blizzard)\b/i.test(
          pureActionBody
        );
      if (!hasCarrierObject) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'missing_sensory_carrier',
          message: `Sensory beat "${beat.textSpan}" must show concrete carrier objects (e.g. rag, kerosene lamp, rattling window, condensation)`,
        });
      }
    }

    // 8. Part 13 Rules 5, 6, 8, 10 checks
    const isDetailCropLoop2 =
      beat.view === 'detail' || /\b(?:close[-\s]?up|extreme\s+close[-\s]?up)\b/i.test(beat.shotType || '');

    // Rule 5: Object status ledger gating
    for (const prop of props) {
      const phase = getObjectPhaseWindow(objectLedger, prop.id);
      if (!phase.soughtScene && !phase.foundScene && !phase.woundScene && !phase.openedScene) continue;
      const propRx = buildPropNameRegex(prop.name, props);
      const maskedActionForProp = /^bricks?$/i.test(prop.name.trim())
        ? pureActionBody.replace(/\b(?:cobblestone|paving|street|stone|sidewalk|courtyard)\s+bricks?\b/gi, 'paving stones')
        : pureActionBody;
      const hasPropMention = propRx.test(maskedActionForProp) || propRx.test(detailsSegment);

      if (phase.foundScene !== undefined && scene.index < phase.foundScene) {
        const hasPrematureHoldOrWind =
          /\b(?:lifts?|lifting|grips?|gripping|holds?|holding|grabs?|grabbing|turns?\s+(?:the\s+)?(?:rusted\s+)?key|winds?|winding|cradles?|picks?\s+up|touches?|touching)\b/i.test(
            pureActionBody
          );
        const hasPropCloseDetail =
          isDetailCropLoop2 &&
          /\b(?:cracked\s+lid|rusted\s+(?:oxidized\s+)?key|music\s+box)\b/i.test(`${pureActionBody} ${detailsSegment}`);
        const inPrimarySoughtScene = phase.soughtScene !== undefined && scene.index === phase.soughtScene;
        const holdsTargetedTerms =
          hasPrematureHoldOrWind &&
          (inPrimarySoughtScene || /\b(?:box|key|lid|object|case)\b/i.test(pureActionBody));
        if (hasPropMention || hasPropCloseDetail || holdsTargetedTerms) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'premature_object_status',
            message: `"${prop.name}" is only sought in Scene ${scene.index} (found in Scene ${phase.foundScene}); show the search without holding, winding, or showing the found object`,
          });
        }
      } else if (
        phase.woundScene !== undefined &&
        scene.index < phase.woundScene &&
        /\b(?:winds?|winding|turns?\s+(?:the\s+)?(?:rusted\s+)?key)\b/i.test(pureActionBody)
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'premature_object_status',
          message: `Cannot show winding "${prop.name}" in Scene ${scene.index} before narration reaches winding in Scene ${phase.woundScene}`,
        });
      }
    }

    // Rule 6: Destination setup for pointed places (e.g. Velvet-Lined Shelf)
    for (const dest of pointedDests) {
      const destProp = props.find(
        (p) => p.id === dest.propId || dest.matchTerms.some((t) => p.name.toLowerCase().includes(t))
      );
      const hasMaterialAndColor = Boolean(
        destProp && /\b(?:wood|wooden|walnut|oak|velvet|crimson|red|brass|stone|brick|iron)\b/i.test(destProp.shortLock)
      );
      const mentionsDestInFrame = dest.matchTerms.some((t) => pureActionBody.toLowerCase().includes(t));
      const hasDestInDetails = destProp
        ? new RegExp(`\\b${escapeRegExp(destProp.name)}\\s*:`, 'i').test(detailsSegment)
        : false;
      if (scene.index === dest.firstSceneIndex) {
        if (!hasMaterialAndColor || !mentionsDestInFrame || !hasDestInDetails) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'missing_destination_setup',
            message: `Pointing beat must show "${dest.propName}" in frame and include its material/color prop entry in Details`,
          });
        }
      } else if (scene.index > dest.firstSceneIndex && destProp && mentionsDestInFrame && !hasDestInDetails) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'missing_destination_setup',
          message: `Beat shows "${dest.propName}" and must include its prop lock in Details`,
        });
      }
    }

    // Rule 8: Split verb->object picture lag check
    if (prev && prev.scene.index === scene.index) {
      const splitGap = detectSplitVerbObjectGap(prev.beat.textSpan || '', beat.textSpan || '', bible);
      if (splitGap) {
        const prevHasTarget = splitGap.targetTerms.some((t) =>
          (prev.beat.imagePrompt || '').toLowerCase().includes(t)
        );
        const blockedByLedger = splitGap.propId
          ? (() => {
              const ph = getObjectPhaseWindow(objectLedger, splitGap.propId);
              return ph.foundScene !== undefined && scene.index < ph.foundScene;
            })()
          : false;
        if (!blockedByLedger && !prevHasTarget) {
          issues.push({
            sceneIndex: prev.scene.index,
            beatIndex: prev.beat.beatIndex,
            code: 'split_object_lag',
            message: `Split verb/object cut ("${prev.beat.textSpan}" -> "${beat.textSpan}") must already depict ${splitGap.targetLabel} in the verb beat`,
          });
        }
      }
    }

    // Rule 10: Sound words & Era anachronisms
    const allowSpectralForBible = /\b(?:ghost|ghosts|ghostly|spectral|spirit|spirits|phantom|phantoms|apparition|ethereal|haunted|poltergeist|wraith|specter|spectre)\b/i.test(
      `${bible.worldStyle || ''} ${bible.styleTag || ''} ${bible.colorPalette || ''} ${(bible.paletteAccents || []).map((a) => a.element).join(' ')} ${bible.cast.map((c) => c.name).join(' ')} ${fullNarrationForContinuity}`
    );
    const allowMaterializedSoundForBible = isMaterializedSoundContext(
      `${bible.era || ''} ${bible.colorPalette || ''} ${(bible.paletteAccents || []).map((a) => a.element).join(' ')} ${(bible.props || []).map((p) => p.name).join(' ')} ${fullNarrationForContinuity}`
    );
    const soundHits = detectSoundWordsInImagePrompt(body, allowSpectralForBible, allowMaterializedSoundForBible);
    if (soundHits.length > 0) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'sound_word_in_prompt',
        message: `Image prompt uses banned sound word(s) (${soundHits.join(', ')}); replace with visible effects (e.g. pendulum frozen mid-swing, dust hanging still)`,
      });
    }
    const eraHits = detectEraAnachronisms(bible.era, `${pureActionBody} ${detailsSegment}`);
    if (eraHits.length > 0) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'era_anachronism',
        message: `Anachronism for era "${bible.era}": ${eraHits.join(', ')}`,
      });
    }

    // 9. Placement variety (no consecutive identical placement, midground center <= 20%)
    const canonicalPlacement = extractCanonicalPlacement(prompt);
    if (canonicalPlacement) {
      if (prevPlacementGlobal && canonicalPlacement === prevPlacementGlobal) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'repeated_placement',
          message: `Repeats previous beat's placement "${canonicalPlacement}"`,
        });
      }
      if (canonicalPlacement === 'midground center') {
        midgroundCenterCount++;
      }
      prevPlacementGlobal = canonicalPlacement;
    }
  }

  // Rule 10: Per-scene location sheet specifics & palette flower specifics
  for (const scene of scenes) {
    if (!scene.beats || scene.beats.length === 0) continue;
    const sceneTextLow = scene.beats.map((b) => b.imagePrompt || '').join(' ').toLowerCase();

    const shopIntLoc = bible.locations.find((l) => /\bantique\s+shop\s+interior\b/i.test(l.name));
    const usesShopInt = Boolean(
      shopIntLoc &&
        scene.beats.some((b) => b.locationId === shopIntLoc.id || /\bInside\s+Antique\s+Shop\s+Interior\b/i.test(b.imagePrompt || ''))
    );
    if (
      usesShopInt &&
      shopIntLoc &&
      /\bclocks?\b/i.test(`${shopIntLoc.visualLock} ${shopIntLoc.interiorLock || ''} ${(shopIntLoc.fixedElements || []).join(' ')}`) &&
      !/\b(?:clocks?|pendulum|clock\s+faces?)\b/i.test(sceneTextLow)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: scene.beats[0].beatIndex,
        code: 'missing_sheet_specific',
        message: `Scene ${scene.index} at "${shopIntLoc.name}" must depict its sheet specifics (clocks) in at least one beat`,
      });
    }

    const gardenLoc = bible.locations.find((l) => /\bmemory\s+garden\b/i.test(l.name));
    const usesGarden = Boolean(
      gardenLoc &&
        scene.beats.some((b) => b.locationId === gardenLoc.id || /\bAt\s+Memory\s+Garden\b|\bInside\s+Memory\s+Garden\b/i.test(b.imagePrompt || ''))
    );
    if (
      usesGarden &&
      gardenLoc &&
      /\btrees?\b/i.test(`${gardenLoc.visualLock} ${gardenLoc.exteriorLock || ''} ${(gardenLoc.fixedElements || []).join(' ')}`) &&
      !(/\btwisted|gnarled\b/i.test(sceneTextLow) && /\btrees?\b/i.test(sceneTextLow))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: scene.beats[0].beatIndex,
        code: 'missing_sheet_specific',
        message: `Scene ${scene.index} at "${gardenLoc.name}" must depict its sheet specifics (twisted trees) in at least one beat`,
      });
    }

    const hasFlowerPalette = (bible.paletteAccents || []).some(
      (a) => /muted\s+rose/i.test(a.colors) && /dried\s+lavender/i.test(a.colors)
    );
    if (hasFlowerPalette && usesGarden && /\bflowers?|petals?\b/i.test(sceneTextLow)) {
      if (!(/muted\s+rose/i.test(sceneTextLow) && /dried\s+lavender/i.test(sceneTextLow))) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: scene.beats[scene.beats.length - 1].beatIndex,
          code: 'missing_sheet_specific',
          message: `Scene ${scene.index} garden flowers must use the Story Bible accents ("muted rose" and "dried lavender")`,
        });
      }
    }
  }

  // Rule 11: Final scene ending payoff & non-repetitive final beats
  const lastScene = scenes[scenes.length - 1];
  if (
    lastScene &&
    lastScene.beats &&
    lastScene.beats.length > 0 &&
    scenes.length >= 3 &&
    bible.era !== 'July 1969 Apollo 11 era' &&
    !bible.worldStyle?.includes('Low-polygon PS1-era 3D')
  ) {
    for (let k = 1; k < lastScene.beats.length; k++) {
      const prevB = lastScene.beats[k - 1];
      const currB = lastScene.beats[k];
      const actPrev = ((prevB.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').toLowerCase();
      const actCurr = ((currB.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').toLowerCase();
      const bothReachFlower =
        /\b(?:reach(?:es|ing)?|extend(?:s|ing)?|touch(?:es|ing)?)\b/.test(actPrev) &&
        /\b(?:reach(?:es|ing)?|extend(?:s|ing)?|touch(?:es|ing)?)\b/.test(actCurr) &&
        /\b(?:flower|flowers|petal|petals)\b/.test(actPrev) &&
        /\b(?:flower|flowers|petal|petals)\b/.test(actCurr);
      if (bothReachFlower) {
        issues.push({
          sceneIndex: lastScene.index,
          beatIndex: currB.beatIndex,
          code: 'repetitive_action_stage',
          message: `Final scene Beat ${currB.beatIndex} repeats Beat ${prevB.beatIndex}'s flower-reaching action; show a distinct concrete climax action`,
        });
      }
    }

    const lastSceneText = lastScene.beats.map((b) => b.imagePrompt || '').join(' ').toLowerCase();
    const narrNeedsObjectEcho = /\bmistake\s+she\s+had\s+made\s+as\s+a\s+child\b/i.test(lastScene.narratorLine || '');
    const hasEarlierObjectEcho = /\b(?:key|cracked\s+lid|music\s+box|brass\s+key|brass\s+hinge|velvet)\b/i.test(lastSceneText);
    if (narrNeedsObjectEcho && !hasEarlierObjectEcho) {
      issues.push({
        sceneIndex: lastScene.index,
        beatIndex: lastScene.beats[lastScene.beats.length - 1].beatIndex,
        code: 'missing_payoff_image',
        message: 'Final scene must echo an earlier story object (key, cracked lid, or music box) for the childhood mistake',
      });
    } else if (
      bible.payoffImage &&
      bible.payoffImage.trim().length > 10 &&
      !/\battic\b/i.test(bible.locations[0]?.name || '')
    ) {
      const payoffKeywords = bible.payoffImage
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !STOPWORDS_RESTATEMENT.has(w));
      if (payoffKeywords.length >= 2 && !payoffKeywords.some((kw) => lastSceneText.includes(kw))) {
        issues.push({
          sceneIndex: lastScene.index,
          beatIndex: lastScene.beats[lastScene.beats.length - 1].beatIndex,
          code: 'missing_payoff_image',
          message: `Final scene must depict concrete visual imagery tied to payoffImage ("${bible.payoffImage}")`,
        });
      }
    }
  }

  if (flat.length >= 5 && midgroundCenterCount > Math.floor(flat.length * 0.2)) {
    issues.push({
      sceneIndex: flat[flat.length - 1].scene.index,
      beatIndex: flat[flat.length - 1].beat.beatIndex,
      code: 'placement_cap_exceeded',
      message: `"midground center" appears in ${midgroundCenterCount}/${flat.length} beats (max ${Math.floor(flat.length * 0.2)}, 20% cap)`,
    });
  }

  // ============================================================================
  // PART 14 VALIDATORS: Moment Insets, Key Object Presence & Lock Consistency,
  // Out-of-Place Contrast, Visual Punchlines, Scene Lighting Lock, Theme Ending,
  // & Consecutive Subject/Placement/State Limit
  // ============================================================================
  const watchProp = props.find((p) => p.outOfPlace || /\b(?:pocket\s+)?watch\b/i.test(p.name));
  const storyMentionsOutOfPlaceCentury = /\bdid\s+not\s+belong\s+to\s+this\s+century\b/i.test(fullStoryTextLow);

  if (storyMentionsOutOfPlaceCentury && !watchProp?.outOfPlace) {
    issues.push({
      sceneIndex: scenes[0]?.index || 1,
      beatIndex: 1,
      code: 'out_of_place_mismatch',
      message: 'Narration states the pocket watch did not belong to this century; set outOfPlace: true with machined-steel/clear-crystal contrast',
    });
  }

  // Check watch lock consistency across non-detail views + strip/forbid runic motifs on out-of-place watch
  if (watchProp) {
    const watchNonDetailLocks = new Map<string, Array<{ sceneIndex: number; beatIndex: number }>>();
    for (const { scene, beat } of flat) {
      const pText = beat.imagePrompt || '';
      const dMatch = pText.match(/\bDetails:\s*(.*?)(?=\s+[A-Z][^.]*\.\s*(?:Vertical|Cinematic)\s+|\s*$)/is);
      const dBody = dMatch ? dMatch[1] : '';
      const wLockMatch = dBody.match(new RegExp(`\\b${escapeRegExp(watchProp.name)}:\\s*([^.]+)`, 'i'));
      const watchLockStr = wLockMatch ? wLockMatch[1].trim() : '';

      if (watchProp.outOfPlace) {
        const actionPart = pText.split(/\bDetails:\s*/i)[0] || '';
        const hasWatchInAction = /\b(?:pocket\s+watch|watch\s+(?:casing|crystal|rim|gears?|dial)|timepiece|broken\s+watch)\b/i.test(actionPart);
        const actionAppliesRunicToWatch =
          hasWatchInAction &&
          /\b(?:watch|bronze\s+rim|casing|crystal|gears?|mechanical\s+design)\b[^.]{0,60}\b(?:runic|runes|archaic)\b|\b(?:runic|archaic)\b[^.]{0,40}\b(?:watch|engravings?|mechanical\s+design)\b/i.test(
            actionPart
          );
        if (actionAppliesRunicToWatch || (watchLockStr && /\b(?:runic|runes|archaic)\b/i.test(watchLockStr))) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'out_of_place_mismatch',
            message: `Out-of-place "${watchProp.name}" cannot carry runic or archaic setting motifs; describe precision machined steel and clear crystal`,
          });
        }
      }

      if (beat.view !== 'detail' && watchLockStr) {
        const normLock = watchLockStr.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
        const arr = watchNonDetailLocks.get(normLock) || [];
        arr.push({ sceneIndex: scene.index, beatIndex: beat.beatIndex });
        watchNonDetailLocks.set(normLock, arr);
      }
    }

    if (watchNonDetailLocks.size > 1) {
      const sortedEntries = Array.from(watchNonDetailLocks.entries()).sort((a, b) => b[1].length - a[1].length);
      for (const [, refs] of sortedEntries.slice(1)) {
        for (const ref of refs) {
          issues.push({
            sceneIndex: ref.sceneIndex,
            beatIndex: ref.beatIndex,
            code: 'inconsistent_prop_lock',
            message: `"${watchProp.name}" uses inconsistent feature descriptions across non-detail views`,
          });
        }
      }
    }
  }

  for (const scene of scenes) {
    if (!scene.beats || scene.beats.length === 0) continue;
    const narr = scene.narratorLine || '';
    const sceneLow = narr.toLowerCase();

    // Rule 6: Single lighting state per scene unless narration shifts lighting or cross-threshold location switches
    if (scene.beats.length >= 2) {
      const distinctLocIdsForCheck = new Set(scene.beats.map((b) => b.locationId).filter(Boolean));
      const hasLocSideSwitch =
        distinctLocIdsForCheck.size > 1 ||
        (scene.beats.some((b) => b.view === 'interior') && scene.beats.some((b) => b.view === 'exterior'));
      const narrShiftsLight =
        /\b(?:ignit(?:e|es|ed|ing)|switch(?:ed)?\s+on|flare[sd]?|glow(?:s|ed|ing)?|flicker(?:s|ed|ing)?|dissolv(?:e|es|ed|ing)|brighten(?:s|ed)?|sunlight\s+broke|shelling\s+stopped|rescued|clearing|dawn(?:ed)?|dusk|sunset|artillery|opened\s+fire|gunfire|shrapnel|launched|liftoff)\b/i.test(
          sceneLow
        ) || Boolean(bible.colorScript?.find((c) => c.sceneIndex === scene.index && /\bflashes?\b/i.test(c.lightHue || '')));
      if (!hasLocSideSwitch && !narrShiftsLight) {
        const lightStates = scene.beats.map((b) => {
          const promptText = b.imagePrompt || '';
          const headerOnly = promptText.split(/\bDetails:\s*/i)[0].split(/(?<=\.)\s+/)[0] || '';
          const headerUnderM = headerOnly.match(
            /\bunder\s+([a-z]+(?:\s+[a-z]+){0,4}\s+(?:lights?|lighting|glow|illumination))\b/i
          );
          const candidate = (headerUnderM?.[1] || b.lighting || '').trim().toLowerCase();
          const normalized = candidate.replace(/\s+(?:lights?|lighting|glow|illumination)$/i, '').trim();
          if (!normalized || /^(?:the|a|an|this|that|its|his|her|their)$/i.test(normalized)) {
            return '';
          }
          return normalized;
        });
        const nonEmptyLights = lightStates.filter(Boolean);
        const uniqueLights = new Set(nonEmptyLights);
        if (uniqueLights.size > 1) {
          const sceneHasInterior = scene.beats.some((b) => b.view === 'interior');
          const primaryLight =
            (sceneHasInterior ? nonEmptyLights.find((l) => l !== 'overcast') : undefined) || nonEmptyLights[0];
          scene.beats.forEach((b, idx) => {
            if (lightStates[idx] && lightStates[idx] !== primaryLight) {
              issues.push({
                sceneIndex: scene.index,
                beatIndex: b.beatIndex,
                code: 'scene_lighting_flip',
                message: `Scene ${scene.index} Beat ${b.beatIndex} switches lighting to "${lightStates[idx]}" mid-scene (expected "${primaryLight}")`,
              });
            }
          });
        }
      }
    }

    // Rule 1: Enumerated moments/memories must be shown as insets inside trapping object (not workshop chores)
    const momentInsets = extractMomentInsetsFromNarration(narr);
    if (momentInsets.length > 0) {
      for (const beat of scene.beats) {
        const actOnly = ((beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').toLowerCase();
        const spanInMoment = /\b(?:rain|pavement|newborn|laugh|hesitation|kiss)\b/i.test(beat.textSpan || '');
        const isWorkshopChore = /\b(?:wip(?:e|es|ing)|brush(?:es|ing)?|sweep(?:s|ing)?)\b[^.]{0,45}\b(?:shavings|wood\s+shavings|dust|ink)\b/i.test(
          actOnly
        );
        if (spanInMoment && isWorkshopChore) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'missing_moment_inset',
            message: `Moment beat "${beat.textSpan}" shows a workshop chore instead of a visual scene trapped inside the watch crystal`,
          });
        }
      }

      for (const reqInset of momentInsets) {
        const satisfied = scene.beats.some((b) => {
          const act = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
          const insideObj = /\b(?:inside|within|beneath|behind|across|reflected\s+in|through|framed\s+within)\b[^.]{0,55}\b(?:watch|crystal|glass|lens|housing|casing|dial|timepiece)\b/i.test(
            act
          );
          return reqInset.visualPattern.test(act) && insideObj;
        });
        if (!satisfied) {
          const targetBeat =
            scene.beats.find((b) =>
              reqInset.phrase.includes('rain')
                ? /\b(?:pavement|rain)\b/i.test(b.textSpan || '')
                : reqInset.phrase.includes('newborn')
                  ? /\b(?:newborn|laugh)\b/i.test(b.textSpan || '')
                  : /\b(?:kiss|hesitation)\b/i.test(b.textSpan || '')
            ) || scene.beats[scene.beats.length - 1];
          issues.push({
            sceneIndex: scene.index,
            beatIndex: targetBeat.beatIndex,
            code: 'missing_moment_inset',
            message: `Scene ${scene.index} must show "${reqInset.phrase}" as a small inset visible inside the watch crystal/glass (${reqInset.label})`,
          });
        }
      }
    }

    // Rule 2: Key object presence in every naming scene (watch) & every S7-style "that watch" scene
    const narrNamesWatch = /\b(?:pocket\s+watch|that\s+watch|broken\s+watch|repair\s+it|returned\s+it)\b/i.test(sceneLow) && Boolean(watchProp || /\bwatch\b/i.test(fullStoryTextLow));
    const watchPhase = watchProp ? getObjectPhaseWindow(objectLedger, watchProp.id) : {};
    const watchLockedOut = watchPhase.foundScene !== undefined && scene.index < watchPhase.foundScene;
    if (narrNamesWatch && !watchLockedOut) {
      const anyBeatShowsWatchVisually = scene.beats.some((b) => {
        const promptParts = (b.imagePrompt || '').split(/\bDetails:\s*/i);
        const actPart = promptParts[0] || '';
        const detPart = promptParts[1] || '';
        const visibleInBody = /\b(?:pocket\s+watch|cracked\s+watch|broken\s+watch|watch\s+(?:casing|crystal|dial|rim)|watch\s+in\s+(?:her|his)\s+hands?|holding\s+the\s+watch|accepts?\s+the\s+watch|watch\s+held|peers?\s+closely\s+at\s+the\s+broken\s+pocket\s+watch|glanc(?:e|es|ing)\s+at\s+the\s+(?:broken\s+)?(?:pocket\s+)?watch|focus(?:es|ing)?\s+on\s+the\s+(?:broken\s+)?(?:pocket\s+)?watch|returns?\s+the\s+(?:broken\s+)?(?:pocket\s+)?watch|resting\s+on\s+the\s+workbench)\b/i.test(
          actPart
        ) || (/\bthat\s+watch\b/i.test(sceneLow) && /\b(?:pocket\s+watch|broken\s+watch|tarnished\s+bronze\s+watch|watch\s+resting|watch\s+beside)\b/i.test(actPart));
        const hasDetailsEntry = watchProp ? new RegExp(`\\b${escapeRegExp(watchProp.name)}:`, 'i').test(detPart) : true;
        return visibleInBody && hasDetailsEntry;
      });
      if (!anyBeatShowsWatchVisually) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: scene.beats[0].beatIndex,
          code: 'missing_key_object',
          message: `Scene ${scene.index} narration refers to the watch and must visually depict ${watchProp?.name || 'the Broken Pocket Watch'} (and include its lock in Details)`,
        });
      }
    }

    // Rule 5: Visual punchlines (slight leftward lean against vertical frame, zoning notice, grain of sand)
    const punchlines = detectVisualPunchlines(narr);
    const sceneActionJoined = scene.beats
      .map((b) => (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '')
      .join(' ');
    for (const pl of punchlines) {
      if (pl.kind === 'lean_left') {
        const sharpBeat = scene.beats.find((b) => {
          const act = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
          return /\b(?:angle(?:s|d)?|angling|lean|leans|leaning|tilt|tilts|tilting)\s+(?:sharply|steeply|dramatically)\b|\bsteep(?:ly)?\s+(?:leaning|angled|tilted)\b/i.test(
            act
          );
        });
        if (sharpBeat) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: sharpBeat.beatIndex,
            code: 'lean_mismatch',
            message: 'Narration says "leaned slightly to the left"; never exaggerate to sharply/steeply',
          });
        }
        const hasSlightLeftLean = /\bleft\b/i.test(sceneActionJoined) && /\b(?:slight(?:ly)?|gently|subtle)\b/i.test(sceneActionJoined);
        const hasVerticalProxy = /\b(?:vertical\s+door\s*frame|upright\s+door\s*frame|plumb\s*line|mason'?s?\s*line|vertical\s+(?:post|line|frame|reference))\b/i.test(
          sceneActionJoined
        );
        if (!hasSlightLeftLean || !hasVerticalProxy) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: scene.beats[0].beatIndex,
            code: 'missing_visual_proxy',
            message: 'Narration "leaned slightly to the left" must show the tower leaning slightly left against a vertical door frame or plumb line',
          });
        }
      } else if (pl.kind === 'zoning_laws') {
        const hasNoticeProxy = /\b(?:zoning\s+notice|official\s+(?:notice|placard|decree|parchment)|parchment\s+notice|nailed\s+(?:to|onto)\s+the\s+(?:door|post|frame)|tacked\s+(?:to|onto)\s+the\s+(?:door|post|frame))\b/i.test(
          sceneActionJoined
        );
        if (!hasNoticeProxy) {
          const targetB = scene.beats.find((b) => /\bzoning\b/i.test(b.textSpan || '')) || scene.beats[scene.beats.length - 1];
          issues.push({
            sceneIndex: scene.index,
            beatIndex: targetB.beatIndex,
            code: 'missing_visual_proxy',
            message: 'Narration "local zoning laws" must include an official notice nailed to the door or post',
          });
        }
      } else if (pl.kind === 'grain_of_sand') {
        const hasSandProxy = /\bgrain\s+of\s+sand\b/i.test(sceneActionJoined);
        if (!hasSandProxy) {
          const targetB = scene.beats.find((b) => /\bgrain\s+of\s+sand\b/i.test(b.textSpan || '')) || scene.beats[scene.beats.length - 1];
          issues.push({
            sceneIndex: scene.index,
            beatIndex: targetB.beatIndex,
            code: 'missing_visual_proxy',
            message: 'Narration "smaller than a grain of sand" must show a tiny gear next to a grain of sand on a fingertip or tweezers',
          });
        }
      }
    }
  }

  // Rule 4: Theme ending motif (>=2 clock/pendulum/shelf beats) & no >2 consecutive same (subject, placement, state)
  if (lastScene && lastScene.beats && lastScene.beats.length > 0 && /\b(?:life'?s?\s+work|meant\s+to\s+be\s+fleeting|not\s+preserved)\b/i.test(lastScene.narratorLine || '')) {
    const motifBeats = lastScene.beats.filter((b) => {
      const act = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
      return /\b(?:clocks?|pendulums?|timepieces?|shelves|shelf)\b/i.test(act);
    });
    if (motifBeats.length < 2) {
      issues.push({
        sceneIndex: lastScene.index,
        beatIndex: lastScene.beats[lastScene.beats.length - 1].beatIndex,
        code: 'missing_theme_motif',
        message: 'Theme closing line ("life\'s work was meant to be fleeting") must depict story clock/pendulum/shelf motifs in at least two beats',
      });
    }
  }

  for (let idx = 2; idx < flat.length; idx++) {
    const b0 = flat[idx - 2];
    const b1 = flat[idx - 1];
    const b2 = flat[idx];
    if (b0.scene.index !== b2.scene.index || b1.scene.index !== b2.scene.index) continue;
    const info = (item: { beat: Beat }) => {
      const act = ((item.beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').replace(
        /^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*/i,
        ''
      );
      return {
        subj: (item.beat.focusId || item.beat.castIds?.[0] || '').toLowerCase(),
        place: extractCanonicalPlacement(item.beat.imagePrompt || ''),
        verb: extractPrimaryActionVerbLemma(act),
        loc: (item.beat.locationId || '').toLowerCase(),
      };
    };
    const i0 = info(b0);
    const i1 = info(b1);
    const i2 = info(b2);
    const isThemeClosingScene = Boolean(
      lastScene &&
        b2.scene.index === lastScene.index &&
        /\b(?:life'?s?\s+work|meant\s+to\s+be\s+fleeting|not\s+preserved)\b/i.test(b2.scene.narratorLine || '')
    );
    const sameSubjectAndState = Boolean(i2.subj && i2.subj === i1.subj && i1.subj === i0.subj && i2.verb && i2.verb === i1.verb && i1.verb === i0.verb);
    const samePlacement = Boolean(i2.place && i2.place === i1.place && i1.place === i0.place);
    const sameLocationTheme = Boolean(isThemeClosingScene && i2.loc && i2.loc === i1.loc && i1.loc === i0.loc);
    if (sameSubjectAndState && (samePlacement || sameLocationTheme)) {
      issues.push({
        sceneIndex: b2.scene.index,
        beatIndex: b2.beat.beatIndex,
        code: 'consecutive_duplicate_state',
        message: `More than 2 consecutive beats share the same subject ("${i2.subj}"), placement/location, and state ("${i2.verb}")`,
      });
    }
  }

  // ============================================================================
  // PART 15 VALIDATORS: Hero Object, Arrival-Before-Boarding, Prop State,
  // Reveal Beats, Alternate Life, Motion Cues, Style Vocabulary & Palette Light
  // ============================================================================
  const styleVocab = deriveStyleVocabulary(bible.styleFamily, bible.worldStyle, bible.styleVocabulary);
  const rawHeroObjects =
    Array.isArray(bible.heroObjects) && bible.heroObjects.length > 0
      ? bible.heroObjects
      : extractHeroObjectsFromNarration(plannedForLedger);
  const heroObjects = rawHeroObjects.filter((h) => isNarratedHeroObjectWarranted(h, fullStoryTextLow));
  const arrivalExteriorSceneIndices = new Set<number>();
  const boardingSceneIdx = scenes.find((s) => /\b(?:he|she|they)\s+boarded\b|\bboarded\s+(?:the\s+)?(?:engine|train|ship|carriage)\b/i.test(s.narratorLine || ''))?.index;
  for (const s of scenes) {
    if (
      /\b(?:engine|train|locomotive|ship)\b[^.!?\n]*\b(?:finally\s+)?(?:appeared|arrived|pulled\s+in|rolled\s+in)\b/i.test(
        s.narratorLine || ''
      ) &&
      (!boardingSceneIdx || s.index < boardingSceneIdx)
    ) {
      arrivalExteriorSceneIndices.add(s.index);
    }
  }

  for (const { scene, beat } of flat) {
    const prompt = beat.imagePrompt || '';
    const matchedLocP15 = beat.locationId
      ? bible.locations.find((l) => l.id === beat.locationId)
      : bible.locations.find((l) => new RegExp(`\\b${escapeRegExp(l.name)}\\b`, 'i').test(prompt)) || bible.locations[0];
    const p15StyleInfo = resolveStyleTagForLocation(bible, matchedLocP15, {
      hasVisibleCast: (beat.castIds?.length ?? 0) > 0,
      lighting: beat.lighting,
      view: beat.view,
    });
    const p15TagBase = p15StyleInfo.styleTag.replace(/[.]+$/, '').trim();
    const body = stripStyleTagAndTailForChecks(prompt, p15TagBase);
    const actOnly = (body.split(/\bDetails:\s*/i)[0] || '').trim();
    const detOnly = (body.match(/\bDetails:\s*(.*)$/i) || ['', ''])[1] || '';

    // Req 3: Standing prop holding clause ("bears silver key in hand")
    if (
      /\bbears\b[^.]{0,40}\bin\s+hand\b/i.test(body) ||
      /\bsilver\s+key\s+in\s+hand\b/i.test(detOnly)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'standing_prop_clause',
        message: 'Remove standing "bears ... in hand" clause; state prop holding via object ledger/Details state lock',
      });
    }

    // Req 8: Banned style vocabulary & non-allowed light words ("bioluminescent")
    for (const bannedTerm of styleVocab.banned) {
      if (new RegExp(`\\b${escapeRegExp(bannedTerm)}\\b`, 'i').test(body)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'banned_style_vocabulary',
          message: `Prompt uses banned style vocabulary "${bannedTerm}" for ${bible.worldStyle}`,
        });
        break;
      }
    }
    const p15SceneColor = bible.colorScript?.find((cs) => cs.sceneIndex === scene.index);
    if (
      /\bbioluminescent\b/i.test(body) &&
      !isLightWordAllowedInPalette('bioluminescent', bible, p15SceneColor, fullStoryTextLow)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'palette_out_of_bounds',
        message: 'Uses "bioluminescent" outside declared palette and narration light vocabulary',
      });
    }

    // Req 1: Never transfer hero object translucent steel onto door locks or cabin walls
    if (
      heroObjects.length > 0 &&
      /\btranslucent\s+steel\b[^.]{0,60}\b(?:lock|door\s*lock|wall|walls|mirror)\b|\b(?:lock|door\s*lock|wall|walls|mirror)\b[^.]{0,60}\btranslucent\s+steel\b/i.test(
        actOnly
      )
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'hero_object_missing_or_transferred',
        message: 'Do not transfer translucent steel onto cabin door locks or walls; keep it on the engine hero object',
      });
    }

    // Req 2: Arrival-before-boarding exterior enforcement
    if (arrivalExteriorSceneIndices.has(scene.index)) {
      if (
        beat.view === 'interior' ||
        /\b(?:Inside\s+Train\s+Cabin|cabin\s+window|cabin\s+door\s+lock)\b/i.test(actOnly)
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'whereabouts_mismatch',
          message: `Character must remain outside on the station platform during Scene ${scene.index} engine arrival (before boarding)`,
        });
      }
    }

    // Req 3: Unintroduced prop-to-object interactions (key at door lock before lock scene; key pressed to mirror)
    const lockRevealScene = scenes.find((s) => /\block\s+that\s+appeared\b/i.test(s.narratorLine || ''))?.index;
    if (
      lockRevealScene !== undefined &&
      scene.index < lockRevealScene &&
      /\b(?:door\s*lock|cabin\s+door\s+lock|brass\s+lock|keyhole)\b/i.test(actOnly) &&
      /\bkey\b/i.test(actOnly)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'unintroduced_interaction',
        message: `Key cannot interact with a cabin door lock in Scene ${scene.index} before the lock appears in Scene ${lockRevealScene}`,
      });
    }
    const narrationLinksKeyToMirror = /\bkey\b[^.!?\n]{0,50}\b(?:mirror|glass)\b|\b(?:mirror|glass)\b[^.!?\n]{0,50}\bkey\b/i.test(fullStoryTextLow);
    if (
      !narrationLinksKeyToMirror &&
      (/\b(?:key)\b[^.]{0,55}\b(?:against|onto|pressed\s+to|toward)\b[^.]{0,45}\b(?:mirror|glass)\b/i.test(actOnly) ||
        /\b(?:presses?|pressing|touches?|touching|holds?|holding)\s+(?:the\s+)?(?:silver\s+)?key\s+(?:against|onto|to|toward)\s+(?:the\s+)?(?:mirror|reflective\s+glass|glass)\b/i.test(
          actOnly
        ))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'unintroduced_interaction',
        message: 'Do not press or hold the key against the mirror unless narration describes that interaction',
      });
    }
  }

  // Req 1: Hero object must appear as subject in >=2 beats of its scene with its declared features visible
  for (const hero of heroObjects) {
    const heroScene = scenes.find((s) => s.index === hero.sceneIndex);
    if (!heroScene || !heroScene.beats || heroScene.beats.length === 0) continue;
    const heroReqs = Array.isArray(hero.requiredFeatures) ? hero.requiredFeatures : [];
    const heroNameWords = hero.name
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 4);
    const heroHeadNoun = heroNameWords[heroNameWords.length - 1] || '';
    const heroSubjectBeats = heroScene.beats.filter((b) => {
      const act = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
      const actLow = act.toLowerCase();
      return (
        b.focusId === hero.id ||
        Boolean(hero.id && (b.visibleIds || []).includes(hero.id)) ||
        actLow.includes(hero.name.toLowerCase()) ||
        (heroNameWords.length >= 2 && heroNameWords.every((w) => actLow.includes(w))) ||
        (heroHeadNoun.length >= 4 &&
          new RegExp(`\\b${escapeRegExp(heroHeadNoun)}\\b`, 'i').test(actLow) &&
          heroReqs.some((rf) =>
            rf
              .toLowerCase()
              .split(/\s+/)
              .filter((w) => w.length >= 4)
              .some((tok) => actLow.includes(tok))
          )) ||
        /\b(?:engine|locomotive|translucent\s+steel\s+train)\b/i.test(act)
      );
    });
    const combinedHeroAct = heroSubjectBeats
      .map((b) => (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '')
      .join(' ');
    const requiresTranslucentSteel = heroReqs.some((rf) => /\btranslucent\s+steel\b/i.test(rf));
    const requiresPaleBlue = heroReqs.some((rf) => /\bpale\s+blue\b/i.test(rf));
    const hasSteelAndParts =
      !requiresTranslucentSteel ||
      (/\btranslucent\s+steel\b/i.test(combinedHeroAct) &&
        /\b(?:inner|internal|inside|visible)\b[^.]{0,35}\b(?:parts?|gears?|pistons?|rods?|boiler|pipes?|workings|mechanisms?|mechanics|frame)\b/i.test(
          combinedHeroAct
        ));
    const hasPaleBlueGlow =
      !requiresPaleBlue ||
      /\bpale\s+blue\b[^.]{0,25}\b(?:light|glow|radiance|halo|aura)\b/i.test(combinedHeroAct);
    const hasShadowProxy =
      !hero.shadowProxyRequired ||
      /\b(?:shadows?\s+(?:vanish|disappear|fade|dissolv|erase)|lose\s+(?:their\s+)?shadows?|shadowless\s+platform)\b/i.test(
        combinedHeroAct
      );
    const missingDeclaredFeature =
      !requiresTranslucentSteel &&
      heroReqs.length > 0 &&
      !heroReqs.some((rf) => {
        const toks = rf
          .toLowerCase()
          .split(/\s+/)
          .filter((w) => w.length >= 4);
        return toks.length === 0 || toks.some((t) => combinedHeroAct.toLowerCase().includes(t));
      });
    if (heroSubjectBeats.length < 2 || !hasSteelAndParts || !hasPaleBlueGlow || !hasShadowProxy || missingDeclaredFeature) {
      const targetHeroBeat =
        heroScene.beats.find((b) => {
          const a = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
          return b.focusId !== hero.id || (hero.shadowProxyRequired && !/\blose\b[^.]{0,20}\bshadows?|shadows?\s+(?:vanish|disappear)/i.test(a));
        }) || heroScene.beats[0];
      const featureSummary = heroReqs.length > 0 ? heroReqs.join(', ') : 'key visual features';
      issues.push({
        sceneIndex: heroScene.index,
        beatIndex: targetHeroBeat.beatIndex,
        code: 'hero_object_missing_or_transferred',
        message: `Scene ${heroScene.index} must show "${hero.name}" as main subject in >=2 beats with ${featureSummary}`,
      });
    }
  }

  // Req 4: Global <= 2 consecutive beats with the same primary action verb (excluding location/gaze filler)
  if (bible.era !== 'July 1969 Apollo 11 era' && !bible.worldStyle?.includes('Low-polygon PS1-era 3D')) {
    const extractBodyActionVerb = (promptStr: string): string => {
      const pure = ((promptStr || '').split(/\bDetails:\s*/i)[0] || '')
        .replace(
          /^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*/i,
          ''
        )
        .replace(/^(?:At|Inside)\s+[^,]+(?:,\s*)?/i, '')
        .replace(PLACEMENT_PHRASE_RE, '')
        .replace(/^[,\s]+/, '')
        .replace(/^(?:gazing|looking|facing|staring|glancing|watching|peering)[^,]*,\s*/i, '')
        .trim();
      const finiteMatch = pure.match(
        /\b(?:(?:[A-Z][a-z]+(?:\s+(?:[A-Z][a-z]+|the))?)|[Hh]e|[Ss]he)\s+(stands?|sits?|lowers?|raises?|rests?|approaches?|holds?|steps?|leans?|hunches?|steadies?|tilts?|turns?|extends?|presses?|inserts?|places?|pulls?|pushes?|grips?|clutches?|boards?|crosses?|opens?|glances?|stares?|scans?|notices?|checks?|walks?|points?|winds?|writes?|lifts?|pinches?|cradles?|inspects?|folds?|takes?|returns?|emerges?|appears?|materializes?|rushes?|braces?|slides?|guides?)\b/
      );
      if (finiteMatch) {
        const raw = finiteMatch[1].toLowerCase();
        const matchStart = finiteMatch.index || 0;
        const matchedSpan = finiteMatch[0];
        if (
          raw.startsWith('guide') &&
          /\b(?:tour|field|trail|museum|park|travel|expedition|audio|museum|local|city)\s+guides?$/i.test(
            matchedSpan
          )
        ) {
          const afterNoun = pure.slice(matchStart + matchedSpan.length).trim();
          return extractPrimaryActionVerbLemma(afterNoun.replace(/\b(?:gazing|looking|staring|peering|watching)\b/gi, ''));
        }
        if (raw.startsWith('steady') || raw.startsWith('steadie')) return 'steady';
        const baseVerb = raw.replace(/(?:es|s)$/, '');
        if (baseVerb === 'stand' || baseVerb === 'sit') {
          const afterMatch = pure.slice((finiteMatch.index || 0) + finiteMatch[0].length);
          const activeParticiple = afterMatch.match(
            /\b(pressing|pushing|pulling|reaching|gripping|inserting|winding|folding|tapping|typing|tracing|vibrating|plucking|lifting|inspecting|examining|writing|reading|adjusting|kneeling|tilting|tilted|extending|outstretched|displaying|projecting|projects|incrementing|increments|smoothing|pointing|fixing|aligning|anchoring|sliding|bracing|watching|observing|nodding|pivoting|striding|charging|swiping|clapping|waving|offering)\b/i
          );
          if (activeParticiple) {
            const pLow = activeParticiple[1].toLowerCase();
            if (pLow === 'tilted') return 'tilt';
            if (pLow === 'outstretched') return 'extend';
            return extractPrimaryActionVerbLemma(activeParticiple[1]);
          }
        }
        return baseVerb;
      }
      const noGazeParticiple = pure.replace(/\b(?:gazing|looking|staring|peering|watching)\b/gi, '');
      return extractPrimaryActionVerbLemma(noGazeParticiple);
    };
    for (let idx = 2; idx < flat.length; idx++) {
      const v0 = extractBodyActionVerb(flat[idx - 2].beat.imagePrompt || '');
      const v1 = extractBodyActionVerb(flat[idx - 1].beat.imagePrompt || '');
      const v2 = extractBodyActionVerb(flat[idx].beat.imagePrompt || '');
      if (v0 && v0 === v1 && v1 === v2 && !['gaze', 'gaz', 'look', 'watch'].includes(v2)) {
        issues.push({
          sceneIndex: flat[idx].scene.index,
          beatIndex: flat[idx].beat.beatIndex,
          code: 'duplicate_action_run',
          message: `More than 2 consecutive beats share the same primary action ("${v2}")`,
        });
      }
    }
  }

  // Req 4, 5, 6: Scene-level Reveal Sequence, Alternate Life Mirror, and Motion Cues
  for (const scene of scenes) {
    if (!scene.beats || scene.beats.length === 0) continue;
    const narr = scene.narratorLine || '';
    const sceneActionBeats = scene.beats.map((b) => (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '');
    const sceneJoinedAct = sceneActionBeats.join(' ');

    // Req 4: Lock reveal sequence & "across time" visual motif
    if (/\block\s+that\s+appeared\s+on\s+the\s+cabin\s+door\b/i.test(narr)) {
      const plainDoorIdx = scene.beats.findIndex((_, idx) => {
        const a = sceneActionBeats[idx];
        return /\b(?:plain|unbroken|smooth|blank)\b[^.]{0,30}\b(?:wood|wooden)\b[^.]{0,20}\bdoor\b/i.test(a) &&
          !/\b(?:brass\s+lock|lock\s+plate|keyhole|inserts?|places?)\b/i.test(a);
      });
      const lockAppearIdx = scene.beats.findIndex((_, idx) => {
        const a = sceneActionBeats[idx];
        return /\b(?:brass\s+lock(?:\s+plate)?|circular\s+brass\s+lock)\b/i.test(a) &&
          /\b(?:emerg|appear|materializ|form|manifest|gleam|surface)/i.test(a);
      });
      const keyInsertIdx = scene.beats.findIndex((b, idx) => {
        const a = sceneActionBeats[idx];
        return /\b(?:inserts?|slides?|places?|turns?|guides?)\b[^.]{0,40}\bkey\b/i.test(a) ||
          Boolean(b.states?.some((st) => st.includes('inserted')));
      });
      if (plainDoorIdx === -1 || lockAppearIdx === -1 || keyInsertIdx === -1 || !(plainDoorIdx < lockAppearIdx && lockAppearIdx <= keyInsertIdx)) {
        const targetRevealBeat =
          plainDoorIdx === -1
            ? (scene.beats.find((b) => /\b(?:placed|cabin\s+door|lock)\b/i.test(b.textSpan)) ||
                (lockAppearIdx > 0 ? scene.beats[lockAppearIdx - 1] : undefined) ||
                scene.beats[Math.min(2, scene.beats.length - 1)])
            : lockAppearIdx === -1
              ? (scene.beats.find((b) => /\bappeared\b|\block\b/i.test(b.textSpan)) || scene.beats[scene.beats.length - 1])
              : scene.beats[scene.beats.length - 1];
        issues.push({
          sceneIndex: scene.index,
          beatIndex: targetRevealBeat.beatIndex,
          code: 'reveal_sequence_error',
          message: `Scene ${scene.index} must show plain wood door BEFORE brass lock appears, then key inserted into the lock`,
        });
      }
    }
    if (/\bacross\s+time\b/i.test(narr)) {
      const hasTimeMotif = /\b(?:clock\s+hands?\s+(?:spin|whirl|blur|racing)|spinning\s+clock\s+hands?|day\s+and\s+night\s+flicker|night\s+and\s+day\s+flicker|seasons?\s+blur|sunlight\s+and\s+moonlight\s+alternat)\b/i.test(
        sceneJoinedAct
      );
      if (!hasTimeMotif) {
        const timeBeat =
          scene.beats.find((b) => /\b(?:across\s+time|time|moving\s+across\s+land)\b/i.test(b.textSpan)) ||
          scene.beats[Math.min(1, scene.beats.length - 1)];
        issues.push({
          sceneIndex: scene.index,
          beatIndex: timeBeat.beatIndex,
          code: 'reveal_sequence_error',
          message: `Scene ${scene.index} ("across time") must show a concrete story time visual (spinning clock hands or day-and-night flicker outside the window)`,
        });
      }
    }

    // Req 5: Alternate Life in mirror (no generic city, concrete people/objects, growing scale & composition variety)
    if (/\blife\b[^.!?\n]{0,40}\bchosen\s+not\s+to\s+live\b|\bsaw\s+not\s+his\s+reflection\b/i.test(narr)) {
      if (bible.alternateLife !== undefined && !isConcreteAlternateLife(bible.alternateLife)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: scene.beats[0].beatIndex,
          code: 'generic_alternate_life',
          message: 'Story Bible alternateLife must be 20-30 words depicting concrete people, room, and objects (never a generic city)',
        });
      }
      const mirrorGenericBeat = scene.beats.find((_, idx) => GENERIC_ALT_LIFE_RE.test(sceneActionBeats[idx]));
      const mirrorPeopleBeats = sceneActionBeats.filter(
        (a) =>
          /\b(?:mirror|glass|reflection)\b/i.test(a) &&
          /\b(?:woman|daughter|wife|husband|son|child|people|family|mother|father|kitchen|table|kettle|cup|bowl)\b/i.test(a)
      );
      const anglesUsed = new Set(scene.beats.map((b) => `${b.shotType}:${b.cameraAngle}`.toLowerCase()));
      if (mirrorGenericBeat || mirrorPeopleBeats.length < 2 || anglesUsed.size < 2) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: (mirrorGenericBeat || scene.beats[0]).beatIndex,
          code: 'generic_alternate_life',
          message: `Scene ${scene.index} mirror beats must depict concrete people and room details from alternateLife at growing scale across varied compositions (never a generic city)`,
        });
      }
    }

    // Req 6: Speed / motion visual cue
    if (/\b(?:gathered\s+speed|picked\s+up\s+speed|sped\s+up|accelerated)\b/i.test(narr)) {
      const hasMotionCue = /\b(?:streaking\s+lights?|streaks?\s+of\s+light|blurred\s+(?:platform\s+)?lights?|swaying\s+(?:overhead\s+)?lamps?|swinging\s+lamp|trailing\s+(?:charcoal\s+)?scarf|billowing\s+coat)\b/i.test(
        sceneJoinedAct
      );
      if (!hasMotionCue) {
        const motionBeat =
          scene.beats.find((b) => /\b(?:speed|gathered)\b/i.test(b.textSpan)) || scene.beats[0];
        issues.push({
          sceneIndex: scene.index,
          beatIndex: motionBeat.beatIndex,
          code: 'missing_motion_cue',
          message: `Scene ${scene.index} ("gathered speed") must depict a concrete visual motion effect (streaking lights, swaying lamp, trailing scarf, or blurred platform lights)`,
        });
      }
    }
  }

  // ============================================================================
  // PART 16 & PART 21 VALIDATORS: Year Stamp & Opening Place Shot, Prop Consistency,
  // Cleanup, Show the Actors, Chronological Order, Cast/Gag Gate, Hero Variety Cap
  // ============================================================================

  const bibleCastTextLow = bible.cast
    .map((c) =>
      [
        c.name,
        c.visualLock,
        c.shortLock || '',
        c.exteriorLock || '',
        c.interiorLock || '',
        c.detailLock || '',
      ].join(' ')
    )
    .join(' ')
    .toLowerCase();
  const biblePropsTextLow = props
    .map((p) => [p.name, p.shortLock, p.exteriorLock || '', p.interiorLock || '', p.detailLock || ''].join(' '))
    .join(' ')
    .toLowerCase();
  const castSheetHasGloves =
    /\b(?:gloves?|gloved)\b/i.test(bibleCastTextLow) || /\b(?:gloves?|gloved)\b/i.test(fullStoryTextLow);
  const castSheetHasWatch =
    /\b(?:wrist\s*watch|pocket\s*watch|watch\s+on|timepiece)\b/i.test(bibleCastTextLow) ||
    props.some((p) => /\bwatch\b/i.test(p.name)) ||
    /\b(?:wrist\s*watch|pocket\s*watch|watch)\b/i.test(fullStoryTextLow);
  const castSheetHasHat =
    /\b(?:hat|hats|fedora|beret|beanie|bonnet|slouch\s+hat|wide-brimmed\s+hat|peaked\s+cap|wool\s+cap|flat\s+cap|newsboy\s+cap|brodie\s+helmet|space\s+helmet|helmet|stahlhelm)\b/i.test(
      bibleCastTextLow
    ) || /\b(?:hat|fedora|beret|helmet|cap)\b/i.test(fullStoryTextLow);
  const colorScriptTextLow = (bible.colorScript || [])
    .map((cs) => `${cs.palette || ''} ${cs.lightHue || ''}`)
    .join(' ')
    .toLowerCase();
  const storyHasEtherealTranslucent = /\b(?:translucent\s+steel|ethereal\s+glow|pale\s+blue\s+(?:glow|radiance))\b/i.test(
    `${fullStoryTextLow} ${biblePropsTextLow} ${colorScriptTextLow}`
  );
  const storyUsesArtillery = /\b(?:artillery|howitzer|cannon|mortar|shelling|bombardment)\b/i.test(fullStoryTextLow);
  const storyUsesSmallArms = /\b(?:machine\s+gun|lewis\s+gun|automatic\s+gun|rifle|rounds\s+of\s+ammunition)\b/i.test(
    fullStoryTextLow
  );
  const baseIsMidday = /\b(?:noon|high[-\s]?noon|midday)\b/i.test(bible.lighting || '');
  const fullNarrationShiftsTime =
    /\b(?:night|evening|dusk|sunset|dawn|twilight|midnight|next\s+morning|hours?\s+later)\b/i.test(fullStoryTextLow);

  // Global non-state prop lock consistency across non-detail beats + appearance-only check
  for (const prop of props) {
    if (watchProp && prop.id === watchProp.id) continue;
    const hasDistinctInteriorLock = Boolean(prop.interiorLock && prop.interiorLock.trim());
    const propLockBucketsByView = new Map<string, Map<string, Array<{ sceneIndex: number; beatIndex: number }>>>();
    for (const { scene, beat } of flat) {
      const pText = beat.imagePrompt || '';
      const dBody = (pText.match(/\bDetails:\s*(.*)$/i) || ['', ''])[1] || '';
      const lockMatch = dBody.match(new RegExp(`\\b${escapeRegExp(prop.name)}:\\s*([^.]+)`, 'i'));
      const lockStr = lockMatch ? lockMatch[1].trim() : '';
      if (!lockStr) continue;

      if (/\b(?:barrel\s+forward|aimed\s+at|firing|shooting|pointed\s+at|pointing\s+toward|standing\s+on)\b/i.test(lockStr)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'pose_or_verb_in_lock',
          message: `Prop "${prop.name}" lock must describe appearance only (no pose/orientation words like "barrel forward")`,
        });
      }

      if (beat.view !== 'detail' && (!prop.stateVariants || prop.stateVariants.length === 0)) {
        const viewKey = hasDistinctInteriorLock ? (beat.view === 'interior' ? 'interior' : 'exterior') : 'all';
        const buckets = propLockBucketsByView.get(viewKey) || new Map<string, Array<{ sceneIndex: number; beatIndex: number }>>();
        const normLock = lockStr.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
        const arr = buckets.get(normLock) || [];
        arr.push({ sceneIndex: scene.index, beatIndex: beat.beatIndex });
        buckets.set(normLock, arr);
        propLockBucketsByView.set(viewKey, buckets);
      }
    }
    for (const propLockBuckets of propLockBucketsByView.values()) {
      if (propLockBuckets.size > 1) {
        const sorted = Array.from(propLockBuckets.entries()).sort((a, b) => b[1].length - a[1].length);
        for (const [, refs] of sorted.slice(1)) {
          for (const ref of refs) {
            issues.push({
              sceneIndex: ref.sceneIndex,
              beatIndex: ref.beatIndex,
              code: 'inconsistent_prop_lock',
              message: `"${prop.name}" must use the same complete appearance lock in every non-detail beat`,
            });
          }
        }
      }
    }
  }

  // Bird/animal cast canonical beak color & grin check
  const birdMemberP16 = bible.cast.find((c) => isAnimalOrBirdEntity(c));
  const birdAllTextP16 = birdMemberP16
    ? [
        birdMemberP16.visualLock,
        birdMemberP16.shortLock || '',
        birdMemberP16.faceLock || '',
        birdMemberP16.exteriorLock || '',
        birdMemberP16.detailLock || '',
        ...(birdMemberP16.signature || []),
      ].join(' ')
    : '';
  const canonBeakMatchP16 = birdAllTextP16.match(
    /\b(orange|yellow|amber|golden|tan|red|black|dark|brown|grey|gray)\s+beak\b/i
  );
  const birdExpectsGrin = Boolean(birdMemberP16 && /\b(?:cunning\s+grin|grin)\b/i.test(birdAllTextP16));

  // Chronological withdrawal index & comic hat-on-animal gag tracking (strictly gated to military/war stories)
  const isMilitaryStoryContext =
    /\b(?:military|army|soldiers?|troops?|gunners?|regiment|battalion|platoon|cavalry|navy|artillery|machine\s+guns?|emu|emus|trench(?:es)?|world\s+war)\b/i.test(
      fullStoryTextLow
    );
  const withdrawalFlatIdx = isMilitaryStoryContext
    ? flat.findIndex(({ scene, beat }) =>
        /\b(?:withdrew|(?<!wellness\s|spa\s|yoga\s|mountain\s|quiet\s|peaceful\s|luxury\s|spiritual\s|company\s|corporate\s|weekend\s)retreat(?:ed)?|pulled\s+out|lost\s+(?:a\s+)?war|emus?\s+(?:won|prevailed)|military\s+left)\b/i.test(
          `${beat.textSpan || ''} ${scene.narratorLine || ''}`
        )
      )
    : -1;
  const narrationMentionsAnimalHat = /\b(?:emu|emus|bird|ostrich)\b[^.!?\n]{0,45}\b(?:hat|slouch\s+hat|cap)\b/i.test(
    fullStoryTextLow
  );
  const hatOnAnimalFlatIndices: number[] = [];
  const compositionBuckets = new Map<string, Array<{ sceneIndex: number; beatIndex: number }>>();

  for (let idx = 0; idx < flat.length; idx++) {
    const { scene, beat } = flat[idx];
    const prompt = beat.imagePrompt || '';
    const matchedLocP16 = beat.locationId
      ? bible.locations.find((l) => l.id === beat.locationId)
      : bible.locations.find((l) => new RegExp(`\\b${escapeRegExp(l.name)}\\b`, 'i').test(prompt)) || bible.locations[0];
    const p16StyleInfo = resolveStyleTagForLocation(bible, matchedLocP16, {
      hasVisibleCast: (beat.castIds?.length ?? 0) > 0,
      lighting: beat.lighting,
      view: beat.view,
    });
    const p16TagBase = p16StyleInfo.styleTag.replace(/[.]+$/, '').trim();
    const body = stripStyleTagAndTailForChecks(prompt, p16TagBase);
    const actOnly = (body.split(/\bDetails:\s*/i)[0] || '').trim();
    const actLow = actOnly.toLowerCase();
    const spanLow = (beat.textSpan || '').toLowerCase();

    // 1. Part 21 Year Stamp & Opening Place Shot validation
    const expectedYearForBeat = yearTargetMap.get(`${scene.index}:${beat.beatIndex}`);
    const cardReadsMatch = actOnly.match(/\bAn\s+upper-third\s+title\s+card\s+reads\s+"([^"]+)"/i);
    const anyCardMatch = /\btitle\s+card\b/i.test(actOnly);
    if (options?.yearStampEnabled === false) {
      if (beat.yearStamp || anyCardMatch) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'invalid_label_or_style',
          message: 'Year Stamp is Off; remove title card year stamp overlay',
        });
      }
    } else if (expectedYearForBeat) {
      const cardMatchesYear = Boolean(
        cardReadsMatch && cardReadsMatch[1].trim().toLowerCase() === expectedYearForBeat.toLowerCase()
      );
      if (!cardMatchesYear || beat.yearStamp !== expectedYearForBeat) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'missing_year_stamp',
          message: `Scene ${scene.index} Beat ${beat.beatIndex} must include An upper-third title card reading "${expectedYearForBeat}"`,
        });
      }
      if (
        beat.shotType !== 'Wide Establishing' ||
        beat.view !== 'exterior' ||
        (Array.isArray(beat.castIds) && beat.castIds.length > 0)
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'missing_location',
          message: `Stamp beat Scene ${scene.index} Beat ${beat.beatIndex} must be a Wide Establishing exterior openingPlace shot with no characters`,
        });
      }
    } else if (beat.yearStamp || anyCardMatch) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'invalid_label_or_style',
        message: `Scene ${scene.index} Beat ${beat.beatIndex} repeats or adds an unrequested year stamp card`,
      });
    }

    // 2. Small-arms caliber accuracy & unlisted gloves/watches/fantasy glow
    if (storyUsesSmallArms && !storyUsesArtillery && /\b(?:artillery\s+shells?|howitzer\s+shells?)\b/i.test(body)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'unapproved_invented_prop',
        message: 'Machine guns and small arms eject small brass cartridge cases, not artillery shells',
      });
    }
    if (!castSheetHasGloves && /\b(?:gloved?\s+hands?|leather\s+gloves?|rubber\s+gloves?|gloved)\b/i.test(body)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'unapproved_invented_prop',
        message: 'Remove unlisted gloves absent from the Story Bible cast sheet and narration',
      });
    }
    if (!castSheetHasWatch && /\b(?:military\s+watch|wrist\s*watch|watch\s+on\s+(?:his|her|the)\s+wrist)\b/i.test(body)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'unapproved_invented_prop',
        message: 'Remove unlisted watch absent from the Story Bible cast sheet and narration',
      });
    }
    if (
      !castSheetHasHat &&
      /\b(?:wearing|wears?|in)\s+(?:a|an|the)?\s*(?:[a-z-]+\s+){0,2}(?:hat|slouch\s+hat|fedora|beret|beanie|bonnet|(?:wool|flat|newsboy|peaked|baseball|knit|field)\s+cap|(?:space\s+|brodie\s+|steel\s+)?helmet)\b/i.test(
        body
      )
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'unapproved_invented_prop',
        message: 'Remove unlisted hat/helmet absent from the Story Bible cast sheet and narration',
      });
    }
    const bodyWithoutLightHeader = body.replace(
      /\bunder\s+[^,.;]{1,60}(?:light|lights|lighting|glow)\b/gi,
      ' '
    );
    if (
      !storyHasEtherealTranslucent &&
      /\b(?:translucent\s+steel|translucent\s+gears?|ethereal\s+glow|pale\s+blue\s+ethereal)\b/i.test(
        bodyWithoutLightHeader
      )
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'unapproved_invented_prop',
        message: 'Remove ungrounded translucent/ethereal machine-part details absent from narration and Story Bible',
      });
    }

    // 3. Repeated lighting phrase, "sun light", "firelight light", "lights light", midday consistency, and palette-as-scenery leaks
    const bodyForRepeatedLight = body.replace(/\btwilight\s+light\b/gi, 'twilight glow');
    if (
      /\bsun\s+light\b|\blighting\s+light\b|\b([a-z]*(?:firelight|daylight|sunlight|moonlight|candlelight|starlight|torchlight|lamplight|lighting|lights?))\s+light\b/i.test(bodyForRepeatedLight) ||
      /\b((?:[a-z-]+,\s+)?([a-z-]+\s+(?:lights?|lighting|sunlight|daylight|moonlight|firelight|candlelight|illumination|glow)))\s*,\s*\2\b/i.test(
        bodyForRepeatedLight
      ) ||
      /\b([^,.;]{6,45}\b(?:lights?|lighting|sunlight|daylight|moonlight|firelight))\s*,\s*\1\b/i.test(bodyForRepeatedLight)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'repeated_lighting_phrase',
        message: 'Never write "sun light", "firelight light", "lights light", or repeat a lighting phrase in one prompt',
      });
    }

    // Part 22 Rules 4 & 6 checks: Style tail mood/cast gating & Place contrast visual links
    const hasVisibleCastP22 = Array.isArray(beat.castIds) && beat.castIds.length > 0;
    const detOnlyP22 = (body.match(/\bDetails:\s*(.*)$/i) || ['', ''])[1] || '';
    const tailZoneP22 = prompt.slice(Math.max(0, prompt.length - 200));
    if (!hasVisibleCastP22 && p16StyleInfo.castTraitClauses.some((c) => tailZoneP22.toLowerCase().includes(c.toLowerCase()))) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'invalid_label_or_style',
        message: 'Remove cast-defining style phrase when no cast member is in frame',
      });
    }
    if (!p16StyleInfo.isFirelightLocation && /\bwarm\s+(?:amber\s+)?firelight\b/i.test(tailZoneP22)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'invalid_label_or_style',
        message: `Remove "warm firelight" from style tail at non-firelight location "${matchedLocP16?.name || 'current location'}"`,
      });
    }
    for (const member of bible.cast) {
      const lockMatch = detOnlyP22.match(new RegExp(`\\b${escapeRegExp(member.name)}:\\s*([^.]+)`, 'i'));
      if (!lockMatch) continue;
      const sheetLow = `${member.visualLock} ${member.shortLock || ''}`.toLowerCase();
      const beatLockLow = lockMatch[1].toLowerCase();
      if (/\b(?:tunic|dress|vest)\b/.test(sheetLow) && !/\b(?:cloak|cape|wrap|mantle|shawl|poncho)\b/.test(`${sheetLow} ${fullStoryTextLow}`)) {
        if (/\b(?:cloak|cape|wrap|mantle|shawl|poncho)\b/.test(beatLockLow)) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'cast_trait_contradiction',
            message: `Cast "${member.name}" lock uses undeclared outer garment instead of Bible clothing`,
          });
        }
      }
    }
    const prevP22 = idx > 0 ? flat[idx - 1] : null;
    if (prevP22 && isPlaceContrastBeatText(beat.textSpan)) {
      const prevLocP22 = prevP22.beat.locationId
        ? bible.locations.find((l) => l.id === prevP22.beat.locationId)
        : undefined;
      if (prevLocP22 && matchedLocP16 && prevLocP22.id !== matchedLocP16.id && !hasVisiblePlaceContrastLink(actOnly, prevLocP22)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'missing_location',
          message: `Place contrast beat "${beat.textSpan}" must keep one visible link to "${prevLocP22.name}" in frame`,
        });
      }
    }
    if (
      baseIsMidday &&
      !fullNarrationShiftsTime &&
      (beat.lighting === 'golden' ||
        /\b(?:under|in)\s+(?:warm\s+)?(?:golden|evening|dusk|sunset)\s+(?:sunlight|light)\b/i.test(actOnly))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'scene_lighting_flip',
        message: `Keep lighting consistent with base "${bible.lighting}" instead of shifting to golden/evening without a narration time shift`,
      });
    }
    if (Array.isArray(bible.paletteAccents)) {
      for (const acc of bible.paletteAccents) {
        const colorsText = (acc.colors || '').trim();
        if (!colorsText || colorsText.split(/\s+/).length < 2) continue;
        if (new RegExp(`\\b(?:against|across|under|in|amidst?)\\s+the\\s+${escapeRegExp(colorsText)}\\b`, 'i').test(actOnly)) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'palette_out_of_bounds',
            message: `Do not insert palette swatch label "${colorsText}" directly as backdrop scenery`,
          });
          break;
        }
      }
    }

    // 4. Show the Actors & Military/Humanity/Action verb payoff
    const hasHumanActorOrGear =
      /\b(?:soldiers?|gunners?|major|commander|troops?|men|humans?|crew|people|uniform|helmet|machine\s+gun|lewis\s+gun|gun|truck|vehicle|convoy|tent|camp|tripod|bipod)\b/i.test(
        actLow
      ) ||
      Boolean(
        beat.castIds?.some((cid) => {
          const m = bible.cast.find((c) => c.id === cid);
          return m && !isAnimalOrBirdEntity(m);
        })
      );
    if (/\b(?:australian\s+military|military|soldiers?|troops?|humanity)\b/i.test(spanLow) && !hasHumanActorOrGear) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'missing_verb_payoff',
        message: `Beat "${beat.textSpan}" names military/humanity and must depict soldiers or military gear (not empty scenery or lone wildlife)`,
      });
    }
    if (
      isMilitaryStoryContext &&
      /\bdeployed\b/i.test(spanLow) &&
      (!/\b(?:soldiers?|troops?|gunners?|men)\b/i.test(actLow) ||
        !/\b(?:arriv|standing|line|column|unloading|step|march|field|paddock|truck)\b/i.test(actLow))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'missing_verb_payoff',
        message: `Beat "${beat.textSpan}" ("deployed") must show soldiers arriving or standing in a line in the field`,
      });
    }
    if (
      /\bcull\b/i.test(spanLow) &&
      (!/\b(?:aim|aims|aiming|fir(?:e|es|ing)|shoot)\b/i.test(actLow) || !/\b(?:emu|emus|birds?|flock)\b/i.test(actLow))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'missing_verb_payoff',
        message: `Beat "${beat.textSpan}" ("cull") must show soldiers aiming and firing toward emus`,
      });
    }
    const isAftermathRoundsSpan = /\b(?:expended|spent|empty\s+casings?|after\s+weeks|remaining)\b/i.test(spanLow);
    if (
      /\bthousands?\s+of\s+rounds?\b/i.test(spanLow) &&
      !isAftermathRoundsSpan &&
      (!/\b(?:muzzle\s+flash|flash(?:es)?|dust\s+(?:burst|plume|cloud)|tracers?|smoke|brass\s+cartridge|firing)\b/i.test(
        actLow
      ) ||
        !/\b(?:dodg|sprint|dart|zigzag|run|flee|scatter|emus?|birds?)\b/i.test(actLow))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'missing_quantity_proxy',
        message: `Beat "${beat.textSpan}" ("thousands of rounds") must show muzzle flashes and dust bursts around dodging targets`,
      });
    }
    if (
      /\bscatter(?:ed)?\s+into\s+small\s+groups?\b/i.test(spanLow) &&
      (!/\b(?:three|four|3|4|separate|different\s+directions?|dispers)\b/i.test(actLow) || !/\bgroups?\b/i.test(actLow))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'missing_quantity_proxy',
        message: `Beat "${beat.textSpan}" ("scattered into small groups") must show 3 or 4 separate groups running in different directions`,
      });
    }
    if (
      isMilitaryStoryContext &&
      /\b(?:military\s+withdrew|withdrew|(?<!wellness\s|spa\s|yoga\s|mountain\s|quiet\s|peaceful\s|luxury\s|spiritual\s|company\s|corporate\s|weekend\s)retreat(?:ed)?)\b/i.test(
        spanLow
      ) &&
      (!/\b(?:truck|vehicle|convoy|soldiers?|troops?)\b/i.test(actLow) ||
        !/\b(?:pull(?:s|ing)?\s+away|leav(?:e|es|ing)|load(?:s|ing)?|depart|driv(?:e|es|ing)\s+away|retreat|dust\s+trail)\b/i.test(
          actLow
        ))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'missing_verb_payoff',
        message: `Beat "${beat.textSpan}" ("withdrew") must show the military leaving (truck pulling away or soldiers loading)`,
      });
    }

    // 5. Chronological event order & hat-on-animal gag detection
    const showsAnimalHatGag = /\b(?:emu|emus|bird|ostrich)\b[^.]{0,55}\b(?:wear(?:s|ing)?|perched\s+atop|tilted\s+on\s+(?:his|its)\s+head|donning|sporting)\b[^.]{0,35}\b(?:hat|slouch\s+hat|cap|helmet)\b/i.test(
      actLow
    );
    if (showsAnimalHatGag) {
      hatOnAnimalFlatIndices.push(idx);
    }
    if (withdrawalFlatIdx >= 0 && idx < withdrawalFlatIdx) {
      if (
        /\b(?:truck|lorry|vehicle)\b[^.]{0,45}\b(?:pull(?:s|ing)?\s+away|driv(?:e|es|ing)\s+(?:off|away)|leav(?:e|es|ing)|depart(?:s|ing)?|retreat(?:s|ing)?)\b|\bretreating\s+(?:army\s+)?truck\b/i.test(
          actLow
        )
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'chronological_order_error',
          message: 'Departing/retreating truck cannot appear before the military withdrawal narration',
        });
      }
      if (showsAnimalHatGag && !narrationMentionsAnimalHat) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'chronological_order_error',
          message: 'Victory hat pose cannot appear before withdrawal/victory narration',
        });
      }
    }

    // 6. Cast beak consistency & close-up grin check
    if (birdMemberP16 && canonBeakMatchP16) {
      const canonBeak = canonBeakMatchP16[1].toLowerCase();
      const beakMatches = body.match(
        /\b(orange|yellow|amber|golden|tan|red|black|dark|brown|grey|gray)\s+beak\b/gi
      ) || [];
      for (const bm of beakMatches) {
        const foundColor = bm.split(/\s+/)[0].toLowerCase();
        if (foundColor !== canonBeak) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'cast_trait_contradiction',
            message: `Cast "${birdMemberP16.name}" locks "${canonBeak} beak"; remove contradicting "${bm}"`,
          });
          break;
        }
      }
    }
    if (
      birdMemberP16 &&
      birdExpectsGrin &&
      /\bclose[-\s]?up\b/i.test(beat.shotType || '') &&
      (beat.focusId === birdMemberP16.id ||
        (beat.castIds?.includes(birdMemberP16.id) &&
          new RegExp(`\\b${escapeRegExp(birdMemberP16.name)}\\b|\\b(?:emu|bird)\\b`, 'i').test(actLow) &&
          !isBootsOnlyCrop(actOnly) &&
          !isHandsLeverObjectCrop(actOnly))) &&
      !/\b(?:grin|grinning|smirk|smile)\b/i.test(actLow)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'missing_signature_feature',
        message: `Close-up of "${birdMemberP16.name}" must show its locked grin from the cast sheet`,
      });
    }

    // 7. Hero composition repetition cap (<= 2 per story)
    const shotLow = (beat.shotType || 'Medium Shot').toLowerCase();
    const shotGroup = shotLow.includes('wide') ? 'wide' : shotLow.includes('close') ? 'close' : 'medium';
    const subjKey = (beat.focusId || beat.castIds?.[0] || 'scene').toLowerCase();
    const poseKey = showsAnimalHatGag
      ? 'animal-hat-victory'
      : `${extractPrimaryActionVerbLemma(actOnly)}:${(beat.cameraAngle || 'eye-level').toLowerCase()}`;
    const placeKeyP16 = extractCanonicalPlacement(actOnly) || 'none';
    const compSig = `${subjKey}:${shotGroup}:${poseKey}:${placeKeyP16}`;
    const compRefs = compositionBuckets.get(compSig) || [];
    compRefs.push({ sceneIndex: scene.index, beatIndex: beat.beatIndex });
    compositionBuckets.set(compSig, compRefs);
  }

  // Hat-on-animal gag count cap (max 1) and prior setup check
  if (!narrationMentionsAnimalHat && hatOnAnimalFlatIndices.length > 0) {
    const firstGagIdx = hatOnAnimalFlatIndices[0];
    const hasSetupBeat = flat.slice(0, firstGagIdx).some(({ beat }) => {
      const a = ((beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').toLowerCase();
      return (
        (/\b(?:hat|slouch\s+hat|cap)\b[^.]{0,55}\b(?:falls?|fell|drops?|dropped|blown|knocks?|slips?|lies?\s+on|picks?\s+up|snatches?|grabs?|scoops?)\b/i.test(
          a
        ) ||
          /\b(?:loses?|drops?|knocks?\s+off)\b[^.]{0,35}\b(?:hat|slouch\s+hat|cap)\b/i.test(a)) &&
        !/\bwear(?:s|ing)?\b[^.]{0,30}\bhat\b/i.test(a)
      );
    });
    if (!hasSetupBeat) {
      const target = flat[firstGagIdx];
      issues.push({
        sceneIndex: target.scene.index,
        beatIndex: target.beat.beatIndex,
        code: 'ungrounded_gag_prop',
        message:
          'Unnarrated hat-on-animal gag requires an earlier setup beat showing the owner losing the hat and the animal picking it up',
      });
    }
    for (const extraIdx of hatOnAnimalFlatIndices.slice(1)) {
      const target = flat[extraIdx];
      issues.push({
        sceneIndex: target.scene.index,
        beatIndex: target.beat.beatIndex,
        code: 'ungrounded_gag_prop',
        message: 'Unnarrated hat-on-animal gag may appear at most once in the story',
      });
    }
  }

  // Repeated composition (> 2 uses across story)
  if (bible.era !== 'July 1969 Apollo 11 era') {
    for (const [compSig, refs] of compositionBuckets.entries()) {
      if (refs.length > 2) {
        for (const ref of refs.slice(2)) {
          issues.push({
            sceneIndex: ref.sceneIndex,
            beatIndex: ref.beatIndex,
            code: 'repeated_composition',
            message: `Hero composition (${compSig}) appears ${refs.length} times (max 2); vary subject, angle, or distance`,
          });
        }
      }
    }
  }

  // PART 18: Cast-sheet leaks, argument wording, text-in-image/date-prop leaks, cut-off tails, time-span shifts, & state ledger transitions
  const transitionsList = Array.isArray(bible.claimStateTransitions) ? bible.claimStateTransitions : [];
  const allowCalendarOrNewspaperStory = /\b(?:calendar|date\s+stamp|newspaper|almanac)\b/i.test(fullStoryTextLow);

  for (const scene of scenes) {
    const beats = scene.beats || [];
    if (beats.length === 0) continue;

    for (const beat of beats) {
      const promptText = beat.imagePrompt || '';
      const actOnly = (promptText.split(/\bDetails:\s*/i)[0] || '').trim();
      const actLow = actOnly.toLowerCase();

      if (/\bcast\s+sheet\b/i.test(promptText) || /\bacts\s+within\s+the\s+setting\b/i.test(promptText)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'placeholder_wording',
          message: 'Never write "cast sheet" or filler wording inside prompts or details locks',
        });
      }

      if (hasArgumentWording(actOnly)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'text_or_argument_leak',
          message: 'Remove argument/commentary wording (proving, confirming, showing that, demonstrating, signifies, highlights, emphasizing) and state visible action instead',
        });
      }

      const allowedSignQuotesInStory = extractNarratedSignQuotes(fullStoryTextLow);
      let actWithoutYearCard = actOnly.replace(TITLE_CARD_SENTENCE_RE, '');
      for (const aq of allowedSignQuotesInStory) {
        const bareAq = aq.replace(/[.!?]+$/, '').trim();
        if (bareAq) {
          actWithoutYearCard = actWithoutYearCard.replace(
            new RegExp(
              `\\b(?:displaying|showing|bearing)\\s+the\\s+text\\s*:?\\s*["“]?${escapeRegExp(bareAq)}[.!?]?["”]?`,
              'gi'
            ),
            ''
          );
        }
      }
      if (
        /\b(?:displaying|showing|bearing)\s+the\s+text\b|\bsuperimposed\s+graphic\b/i.test(actWithoutYearCard) ||
        (!allowCalendarOrNewspaperStory && /\b(?:date\s+stamp|wall\s+calendar|calendar\s+page|dated\s+paper)\b/i.test(actWithoutYearCard))
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'text_or_argument_leak',
          message: 'Do not draw calendars, dated paper, or extra text/graphics in the image (year appears only on the Year Stamp title card)',
        });
      }

      const bodySansPeriod = actWithoutYearCard.replace(/[.]+$/, '').trim();
      const lastSegment = (bodySansPeriod.split(',').pop() || '').trim();
      const lastSegTokens = lastSegment.split(/\s+/).filter(Boolean);
      const lastWord = lastSegTokens[lastSegTokens.length - 1] || '';
      if (
        (lastSegTokens.length > 0 && lastSegTokens.length <= 5 && CUTOFF_TAIL_WORDS_RE.test(lastWord)) ||
        TRAILING_DANGLING_PREP_ADJ_RE.test(bodySansPeriod) ||
        /\b(?:and|or|in|on|at|with|of|to|from|by)\s*,/i.test(bodySansPeriod)
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'cutoff_fragment',
          message: 'Remove trailing cut-off fragment or dangling "and," / "in," clause',
        });
      }

      const strippedBodyForVerbCheck = bodySansPeriod
        .replace(/^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*/i, '')
        .replace(/^(?:At|Inside)\s+[^,]+(?:,\s*)?/i, '')
        .replace(PLACEMENT_PHRASE_RE, '')
        .replace(/^[,\s]+/, '')
        .trim();
      if (!yearTargetMap.has(`${scene.index}:${beat.beatIndex}`) && !hasFiniteOrActionVerb(strippedBodyForVerbCheck)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'broken_lock_or_sentence',
          message: 'Beat body must state who or what acts with a concrete finite verb and object (not placement-only)',
        });
      }

      // State ledger transitions check
      for (const tr of transitionsList) {
        const isStrictlyAfter =
          scene.index > tr.sceneIndex ||
          (scene.index === tr.sceneIndex && beat.beatIndex > tr.beatIndex);
        if (!isStrictlyAfter) continue;

        const itemARx = new RegExp(`\\b${escapeRegExp(tr.itemA)}\\b`, 'i');
        if (tr.kind === 'separate' && tr.itemB) {
          const itemBRx = new RegExp(`\\b${escapeRegExp(tr.itemB)}\\b`, 'i');
          if (
            itemARx.test(actOnly) &&
            itemBRx.test(actOnly) &&
            /\b(?:still\s+inside|hung\s+in|mounted\s+in|mounted\s+on|fitted\s+inside|secured\s+inside|in\s+its\s+original)\b/i.test(
              actOnly
            )
          ) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: beat.beatIndex,
              code: 'state_ledger_violation',
              message: `State ledger: "${tr.itemA}" was separated from "${tr.itemB}" at Scene ${tr.sceneIndex} Beat ${tr.beatIndex} and must remain physically separate`,
            });
          }
        }

        if (tr.kind === 'hide' || tr.kind === 'absent') {
          if (/\b(?:bulge\s+under|concealed\s+under|tucked\s+under)\b/i.test(actLow)) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: beat.beatIndex,
              code: 'state_ledger_violation',
              message: `State ledger: remove carried/bulge clause for "${tr.itemA}" after Scene ${tr.sceneIndex} Beat ${tr.beatIndex}`,
            });
          }
          if (tr.kind === 'hide' && itemARx.test(actOnly)) {
            const locObj = beat.locationId ? bible.locations.find((l) => l.id === beat.locationId) : undefined;
            const locText = `${locObj?.name || ''} ${actOnly}`.toLowerCase();
            const isInPrivateHidingPlace = tr.locationHint
              ? locText.includes(tr.locationHint.toLowerCase())
              : /\b(?:trunk|chest|closet|cupboard|bedroom|apartment|subterranean|underground|under\s+(?:the\s+)?(?:bed|floorboard|table))\b/i.test(
                  locText
                );
            const isExplicitEmptyReference = /\b(?:empty\s+(?:wall|space|hook|frame|spot)|missing|absent)\b/i.test(actLow);
            if (!isInPrivateHidingPlace && !isExplicitEmptyReference) {
              issues.push({
                sceneIndex: scene.index,
                beatIndex: beat.beatIndex,
                code: 'state_ledger_violation',
                message: `State ledger: "${tr.itemA}" is hidden since Scene ${tr.sceneIndex} Beat ${tr.beatIndex} and may not appear in public view`,
              });
            }
          }
        }
      }
    }

    // Time-span scenes require a visible difference between first and last beat without repeating the same composition
    const hasTimeSpanPhrase = /\b(?:for\s+\d+\s+(?:days?|weeks?|months?|years?)|for\s+(?:days|weeks|months|years)|until\s+[a-z]+)/i.test(
      scene.narratorLine || ''
    );
    if (hasTimeSpanPhrase && beats.length >= 2) {
      const firstB = beats[0];
      const lastB = beats[beats.length - 1];
      const sameComposition =
        (firstB.shotType || '').toLowerCase() === (lastB.shotType || '').toLowerCase() &&
        (firstB.cameraAngle || '').toLowerCase() === (lastB.cameraAngle || '').toLowerCase() &&
        (firstB.lighting || '').toLowerCase() === (lastB.lighting || '').toLowerCase();
      const lastAct = ((lastB.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').toLowerCase();
      const hasTemporalShiftCue =
        /\b(?:shadow|shadows|candle|wax|dust|sunset|sunrise|dawn|dusk|evening|night|later|pile|stack|ash|ashes|frost|leaves|season|shifted|lower|dimmer|faded|emptier|smoke|melted|worn|darkening|further|closer|progress)\b/i.test(
          lastAct
        );
      if (sameComposition && !hasTemporalShiftCue) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: lastB.beatIndex,
          code: 'repeated_composition',
          message: `Time-span scene needs a visible shift (light, distance, dust, object position) and different composition between first and last beat`,
        });
      }
    }

    // PART 20 Rules 1, 2, 3 checks per beat
    for (const beat of beats) {
      const spanLow = (beat.textSpan || '').toLowerCase();
      const actLow = ((beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').toLowerCase();

      // Rule 1: Time phrases ("in the <N>th century", "centuries of ...", "<N> minutes before ...") show a visible time cue
      if (
        /\b(?:in\s+the\s+(?:\d+(?:st|nd|rd|th)|[a-z]+)\s+century|centuries\s+of|\b(?:one|two|three|four|five|ten|\d+)\s+minutes?\s+before)\b/i.test(
          spanLow
        ) &&
        !/\b(?:clock|dial|stopwatch|countdown|gauge|timers?|sundial|hourglass|candle|tallow|oil\s+lamp|lantern|torch|dust|cobwebs?|faded|yellowed|worn|rusted|weathered|tunic|toga|robe|robes|scroll|quill|parchment|shadows?|sunset|sunrise|twilight|century|medieval|ancient|renaissance|console|panel|alarm|warning\s+light)\b/i.test(
          actLow
        )
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'missing_visual_proxy',
          message: `Beat "${beat.textSpan}" contains a time phrase and must include a visible period/time cue`,
        });
      }

      // Rule 1: Budget / funding claims show a visible institutional consequence
      if (
        /\b(?:budget\s+cuts?|lack\s+of\s+funding|reduced\s+funding|funding\s+cut)\b/i.test(spanLow) &&
        !/\b(?:empty|bare|locked|padlocked|idle|unattended|stacks?|dusty|cobwebs?|closed|shuttered|strongbox|chest|ledger|coins?|crates?|crumbling|boarded|peeling)\b/i.test(
          actLow
        )
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'missing_visual_proxy',
          message: `Beat "${beat.textSpan}" ("budget cuts"/"funding") must show a concrete visible result (empty strongbox, locked chest, idle workers, unattended stacks)`,
        });
      }

      // Rule 1: "world's greatest <experts>" shows diverse crowd, never just 3 identical figures
      if (
        /\bworld['’]?s\s+greatest\s+(?:minds|scholars|scientists|thinkers|experts)\b/i.test(spanLow) &&
        (/\bthree\b[^.]{0,30}\b(?:scholars|figures|men|people|experts|minds)\b/i.test(actLow) ||
          !/\b(?:dozens|several|many|crowd|crowded|cluster|groups?|tables?|rows?|different|varied|diverse|scholars|astronomers|scribes|philosophers)\b/i.test(
            actLow
          ))
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'missing_quantity_proxy',
          message: `"${beat.textSpan}" must show many scholars from diverse backgrounds, not three matching figures`,
        });
      }

      // Rule 2: Decline & undeciphered claims never inverted
      if (
        /\b(?:shadow\s+of\s+itself|in\s+ruins|gradual\s+decline|crumbled\s+away)\b/i.test(spanLow) &&
        (/\b(?:pristine|spotless|grand\s+intact|gleaming)\b/i.test(actLow) ||
          !/\b(?:crack|cracks|closed|shut|empty|dust|overgrowth|weeds|moss|rubble|broken|crumbling|faded|peeling|stained|abandoned|eroded|chipped|tilted|worn)\b/i.test(
            actLow
          ))
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'state_variant_mismatch',
          message: `Beat "${beat.textSpan}" describes decline/ruins and must show visible wear, cracks, empty steps, or dust (never intact grandeur)`,
        });
      }
      if (
        /\b(?:undeciphered|unsolved|unexplained|no\s+one\s+has\s+(?:decoded|deciphered|read|solved))\b/i.test(spanLow) &&
        (/\bclosed\b[^.]{0,25}\b(?:book|manuscript|codex|tome|volume)\b/i.test(actLow) ||
          !/\b(?:open|page|pages|diagram|scribbl|notes?|crumpled|scattered|magnifying|ink|symbols|handwriting|script)\b/i.test(
            actLow
          ))
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'state_variant_mismatch',
          message: `Beat "${beat.textSpan}" ("unsolved"/"undeciphered") must show open pages, notes, or failed decipherment (never a closed book)`,
        });
      }

      // Rule 3: Later-time scenes must not depict earlier-era robes/togas
      if (
        scene.timeFrame === 'later time' &&
        /\b(?:togas?|papyrus\s+robes?|ancient\s+(?:tunics?|robes?|sandals)|roman\s+armor)\b/i.test(actLow)
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'era_anachronism',
          message: 'Later-time analysis scene shows earlier-era robes or costumes instead of later-era scholars',
        });
      }

      // PART 21 Rule 6b & 6c checks per beat
      const actRawForBeat = (beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
      if (/\b(left|center|right)-\1\b/i.test(actRawForBeat)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'broken_field_order',
          message: 'Remove duplicated placement side token (e.g. "right-right")',
        });
      }

      if (!yearTargetMap.has(`${scene.index}:${beat.beatIndex}`)) {
        if (
          /\btrial\s+by\s+jury\b/i.test(spanLow) &&
          !(
            /\b(?:seated|row\s+of)\b[^.]{0,45}\b(?:citizens?|jurors?|townspeople|commoners?)\b/i.test(actLow) &&
            /\b(?:bench|magistrate|official)\b/i.test(actLow)
          )
        ) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'missing_visual_proxy',
            message: 'Depict "trial by jury" as a row of seated ordinary citizens facing an official\'s wooden bench',
          });
        }
        if (
          /\b(?:king|queen|ruler|monarch)\s+must\s+obey\s+(?:the\s+)?law\b/i.test(
            `${spanLow} ${(scene.narratorLine || '').toLowerCase()}`
          ) &&
          /\b(?:law|obey|king|ruler|monarch)\b/i.test(spanLow) &&
          !(
            /\b(?:bow(?:s|ing|ed)?|kneel(?:s|ing|ed)?|stand(?:s|ing)?\s+lower)\b/i.test(actLow) &&
            /\b(?:raised|elevated|held\s+(?:up|above|high))\b[^.]{0,45}\b(?:charter|law|scroll|parchment)\b/i.test(actLow)
          )
        ) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'missing_visual_proxy',
            message: 'Depict "<ruler> must obey the law" with the ruler standing lower / bowed head beneath a raised written charter held overhead by officials',
          });
        }
      }
    }

    // PART 21 Rule 6a: Lock one location per scene unless narration explicitly moves (skipped for dynamic multi-location cutaways)
    const nonStampSceneBeats = beats.filter((b) => !yearTargetMap.has(`${scene.index}:${b.beatIndex}`));
    const sceneNarrMovesLoc =
      /\b(?:leaving|left|entered|enters|stepped\s+(?:into|out\s+of)|step\s+outside|walk\s+outside|arrived\s+at|moved\s+to|returned\s+to|do\s+not\s+return\s+to\s+(?:your\s+|the\s+)?(?:home|house|apartment|room|building)|inside\s+the|tripp?(?:ed|ing|s)?\s+into|fell\s+into|falls?\s+into|falling\s+into|plung(?:e|es|ed|ing)\s+into|tumbl(?:e|es|ed|ing)\s+into|sank\s+into|sinks?\s+into|sinking\s+into|div(?:e|es|ed|ing)\s+into|jump(?:s|ed|ing)?\s+into|dropp?(?:ed|ing|s)?\s+(?:into|from)|plummet(?:s|ed|ing)?\s+(?:from|into|down)|dissolv(?:e|es|ed|ing)\s+into|swallowed\s+(?:whole\s+)?by|pulled\s+into|walked?\s+into|crossed?\s+into|emerged?\s+(?:from|into))\b|\b(?:leave|leaves|flee|flees|fled|walked\s+out|ran\s+out|exit|abandon)\s+(?:your\s+|the\s+)?(?:property|house|home|building|apartment|yard|door)\b/i.test(
        scene.narratorLine || ''
      );
    if (!isDynamicContinuityStory && nonStampSceneBeats.length >= 2 && !sceneNarrMovesLoc) {
      const locCounts = new Map<string, number>();
      for (const b of nonStampSceneBeats) {
        if (b.locationId) {
          locCounts.set(b.locationId, (locCounts.get(b.locationId) || 0) + 1);
        }
      }
      if (locCounts.size > 1) {
        const scenePos = scenes.indexOf(scene);
        const prevScene = scenePos > 0 ? scenes[scenePos - 1] : undefined;
        const prevSceneLastLocId = prevScene
          ? [...(prevScene.beats || [])]
              .reverse()
              .find((pb) => !yearTargetMap.has(`${prevScene.index}:${pb.beatIndex}`) && pb.locationId)?.locationId
          : undefined;
        const maxCount = Math.max(...Array.from(locCounts.values()));
        const topLocs = Array.from(locCounts.entries())
          .filter(([, count]) => count === maxCount)
          .map(([id]) => id);
        const anchorLocId =
          topLocs.length === 1
            ? topLocs[0]
            : prevSceneLastLocId && topLocs.includes(prevSceneLastLocId)
              ? prevSceneLastLocId
              : nonStampSceneBeats[0].locationId;
        const anchorBeat =
          nonStampSceneBeats.find((b) => b.locationId === anchorLocId) || nonStampSceneBeats[0];
        const anchorCast = Array.isArray(anchorBeat.castIds) ? anchorBeat.castIds : [];
        const anchorFocus = anchorBeat.focusId || '';
        for (const b of nonStampSceneBeats) {
          if (anchorLocId && b.locationId && b.locationId !== anchorLocId) {
            const castB = Array.isArray(b.castIds) ? b.castIds : [];
            const isDisjointCutaway =
              (anchorCast.length > 0 && castB.length > 0 && !anchorCast.some((id) => castB.includes(id))) ||
              (anchorCast.length !== castB.length &&
                Boolean(b.focusId && anchorFocus && b.focusId !== anchorFocus) &&
                !anchorCast.some((id) => castB.includes(id)));
            if (!isDisjointCutaway) {
              issues.push({
                sceneIndex: scene.index,
                beatIndex: b.beatIndex,
                code: 'whereabouts_mismatch',
                message: `Scene ${scene.index} Beat ${b.beatIndex} switches location mid-scene without narration movement cues`,
              });
            }
          }
        }
      }
    }

    // Physical-state continuity: flag UI-overlay locations and standing-on-ledge during active freefall
    const sceneTextLow = `${scene.narratorLine || ''}`.toLowerCase();
    const storyIsActiveFreefall =
      /\b(?:free[-\s]?fall(?:ing)?|plummet(?:s|ed|ing)?)\b/i.test(fullStoryTextLow) &&
      !/\b(?:landed|caught\s+(?:on|by)|climbed\s+onto|ledge|parachuted\s+safely|stepped\s+onto|reached\s+the\s+bottom)\b/i.test(
        sceneTextLow
      );
    for (const b of beats) {
      const bLoc = b.locationId ? bible.locations.find((l) => l.id === b.locationId) : undefined;
      if (bLoc && /\b(?:interface\s+overlay|ui\s+overlay|screen\s+overlay|menu\s+overlay)\b/i.test(bLoc.name || '')) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: b.beatIndex,
          code: 'whereabouts_mismatch',
          message: `Location "${bLoc.name}" is an abstract UI overlay rather than a physical setting`,
        });
      }
      if (storyIsActiveFreefall && scene.index >= 2) {
        const bAct = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
        if (
          /\b(?:stands?|standing|stood|planted)\s+(?:centered\s+|firmly\s+)?(?:on|upon|atop)\s+(?:a|an|the)\s+(?:[a-z-]+\s+){0,2}(?:ledge|ground|floor|rock|platform|pier|sidewalk|cliff\s+edge|shelf)\b/i.test(
            bAct
          )
        ) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: b.beatIndex,
            code: 'whereabouts_mismatch',
            message: 'Subject is shown standing on a solid surface while narration keeps them in continuous freefall',
          });
        }
      }
    }

    // PART 21 Rule 6d: Consistent group counts across consecutive beats in a scene
    if (beats.length >= 2 && !SCENE_GROUP_GROWTH_RE.test(scene.narratorLine || '')) {
      const sceneCounts = new Map<string, number>();
      for (const b of beats) {
        const bAct = (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
        GROUP_PHRASE_RE.lastIndex = 0;
        let gm: RegExpExecArray | null;
        while ((gm = GROUP_PHRASE_RE.exec(bAct)) !== null) {
          const val = parseGroupCountVal(gm[1]);
          const nounKey = gm[3].toLowerCase();
          if (val <= 0) continue;
          const prevVal = sceneCounts.get(nounKey);
          if (prevVal === undefined) {
            sceneCounts.set(nounKey, val);
          } else if (prevVal !== val) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: b.beatIndex,
              code: 'cast_trait_contradiction',
              message: `Group count for "${nounKey}" changed mid-scene without narration growth`,
            });
            break;
          }
        }
      }
    }
  }

  // PART 20 Rule 6: Object/angle max 2, solo inanimate subject <= half of story beats (for >= 6 beats)
  const objectAngleBuckets = new Map<string, Array<{ sceneIndex: number; beatIndex: number }>>();
  const soloInanimateBeats: Array<{ sceneIndex: number; beatIndex: number }> = [];
  const namedShortCodesGlobal = extractNamedShortCodes(fullStoryTextLow);
  const codeHitBeats = new Map<string, Array<{ sceneIndex: number; beatIndex: number; isCloseUp: boolean }>>();

  for (const { scene, beat } of flat) {
    const actOnly = (beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
    const actSansCard = actOnly.replace(TITLE_CARD_SENTENCE_RE, '');
    const actLow = actOnly.toLowerCase();
    const headerAngleMatch = (beat.imagePrompt || '').match(
      /^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\b/i
    );
    const angleKey = (headerAngleMatch ? headerAngleMatch[1] : beat.cameraAngle || 'eye-level').toLowerCase();
    const focusPropObj = beat.focusId ? props.find((p) => p.id === beat.focusId) : undefined;
    const isEnvironmentalNetworkProp = Boolean(
      focusPropObj && /\b(?:network|web|system|forest|ocean|atmosphere|sky)\b/i.test(focusPropObj.name)
    );
    const objKey = (focusPropObj && !isEnvironmentalNetworkProp ? focusPropObj.id : '') ||
      (/\b(?:manuscript|codex|book)\b/i.test(actLow)
        ? 'manuscript'
        : /\b(?:computer|monitor|(?:digital|glass|lit|glowing|wall|kiosk|holo(?:graphic)?)\s+display|screen|console|panel)\b/i.test(actLow)
          ? 'console'
          : /\b(?:lunar\s+module|spacecraft|eagle|capsule|probe)\b/i.test(actLow)
            ? 'craft'
            : '');
    if (objKey) {
      const k = `${objKey}:${angleKey}`;
      const list = objectAngleBuckets.get(k) || [];
      list.push({ sceneIndex: scene.index, beatIndex: beat.beatIndex });
      objectAngleBuckets.set(k, list);
    }

    const hasPersonOrHands =
      (Array.isArray(beat.castIds) && beat.castIds.some((cid) => {
        const m = bible.cast.find((c) => c.id === cid);
        return m && !/\b(?:spacecraft|probe|voyager|ship|train|car)\b/i.test(`${m.name} ${m.role}`);
      })) ||
      /\b(?:astronaut|commander|pilot|scholar|scribe|monk|soldier|worker|person|people|crowd|men|women|man|woman|hands?|fingers?|figures?|armstrong|aldrin|collins|whittlesey|maya)\b/i.test(
        actLow
      );
    const visiblePropCount = Array.isArray(beat.visibleIds)
      ? props.filter((p) => beat.visibleIds!.includes(p.id)).length
      : 0;
    const hasLivingOrganismOrMultipleObjects =
      visiblePropCount >= 2 ||
      /\b(?:insects?|bees?|honeybees?|fungi|mushrooms?|tardigrades?|flytraps?|plants?|birds?|animals?|creatures?|organisms?|spores?|swarms?)\b/i.test(
        actLow
      );
    if (!hasPersonOrHands && !hasLivingOrganismOrMultipleObjects && objKey) {
      soloInanimateBeats.push({ sceneIndex: scene.index, beatIndex: beat.beatIndex });
    }

    for (const codeTok of namedShortCodesGlobal) {
      if (new RegExp(`\\b${escapeRegExp(codeTok)}\\b`, 'i').test(actSansCard)) {
        const arr = codeHitBeats.get(codeTok) || [];
        arr.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          isCloseUp: /\b(?:close-up|extreme\s+close-up)\b/i.test(beat.shotType || ''),
        });
        codeHitBeats.set(codeTok, arr);
      }
    }
  }

  for (const [objAngle, refs] of objectAngleBuckets.entries()) {
    if (refs.length > 2) {
      for (const ref of refs.slice(2)) {
        issues.push({
          sceneIndex: ref.sceneIndex,
          beatIndex: ref.beatIndex,
          code: 'repeated_composition',
          message: `Same object and angle (${objAngle}) repeats ${refs.length} times (max 2); show a different angle, hand action, indicator light, reflection, or reaction`,
        });
      }
    }
  }
  if (flat.length >= 6 && soloInanimateBeats.length > Math.floor(flat.length / 2)) {
    for (const ref of soloInanimateBeats.slice(Math.floor(flat.length / 2))) {
      issues.push({
        sceneIndex: ref.sceneIndex,
        beatIndex: ref.beatIndex,
        code: 'repeated_composition',
        message: 'A single inanimate subject appears alone in more than half the story beats; bring people, hands, or other objects into this shot',
      });
    }
  }
  for (const [codeTok, hits] of codeHitBeats.entries()) {
    let closeUpUsed = false;
    for (const hit of hits) {
      if (!hit.isCloseUp || closeUpUsed) {
        issues.push({
          sceneIndex: hit.sceneIndex,
          beatIndex: hit.beatIndex,
          code: 'text_or_argument_leak',
          message: `Short code "${codeTok}" may appear as digits in at most one large Close-Up/Extreme Close-Up beat; show warning lights or reflections here instead`,
        });
      } else {
        closeUpUsed = true;
      }
    }
  }

  // ============================================================================
  // PART 23 VALIDATORS: Occasion Cues, Opposing Sides, Abstract States,
  // Time Cues, Opening Variety, Scale, Repeated Verb+Object, Cutoff Text & Locks
  // ============================================================================
  const storyHasOccasion = OCCASION_NAME_RE.test(fullStoryTextLow);
  if (storyHasOccasion) {
    let totalOccasionCueBeats = 0;
    for (const scene of scenes) {
      const beats = scene.beats || [];
      if (beats.length === 0) continue;
      const sceneJoined = beats.map((b) => (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').join(' ');
      const sceneMatches = beats.filter((b) =>
        OCCASION_VISUAL_CUE_RE.test(`${b.imagePrompt || ''}`)
      ).length;
      totalOccasionCueBeats += sceneMatches;
      if (OCCASION_NAME_RE.test(scene.narratorLine || '') && !OCCASION_VISUAL_CUE_RE.test(sceneJoined)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beats[0].beatIndex,
          code: 'missing_theme_motif',
          message: `Scene ${scene.index} names an occasion/holiday/ceremony and must depict at least one period-natural visual cue (candles, lanterns, evergreen sprigs, or ribbons)`,
        });
      }
    }
    if (flat.length >= 2 && totalOccasionCueBeats < 2) {
      issues.push({
        sceneIndex: scenes[0]?.index || 1,
        beatIndex: scenes[0]?.beats?.[0]?.beatIndex || 1,
        code: 'missing_theme_motif',
        message: 'Story names an occasion/holiday/ceremony and must show visual occasion cues in at least 2 beats',
      });
    }
  }

  const p23PlannedForSides: PlannedClipScene[] = scenes.map((sc) => ({
    index: sc.index,
    narratorLine: sc.narratorLine || '',
    estimatedSeconds: sc.estimatedSeconds || 3,
    beats: (sc.beats || []).map((b) => ({
      beatIndex: b.beatIndex,
      textSpan: b.textSpan || '',
      estimatedSeconds: b.estimatedSeconds || 3,
    })),
  }));
  const oppositeSidesCheck = analyzeOppositeSidesNarrative(p23PlannedForSides);

  const normalizePoseFamily = (verbLemma: string): string => {
    if (['sit', 'huddle', 'peer', 'crouch', 'slump', 'hunch', 'gaze', 'stare', 'look', 'watch'].includes(verbLemma)) {
      return 'static_huddle_peer';
    }
    return verbLemma;
  };
  const IGNITABLE_OBJ_RE =
    /^(?:match(?:es)?|candles?|lamps?|lanterns?|torches?|fire|flame|cigarettes?|cigars?|pipes?|fuses?|stoves?|burners?|incense|beacons?|flares?|wicks?|hearth|bonfire|campfire)$/;
  const extractVerbObjectPair = (actionRaw: string): { pair: string; isParticiple: boolean } | null => {
    const clean = (actionRaw || '')
      .replace(/^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*/i, '')
      .replace(/^(?:At|Inside)\s+[^,]+(?:,\s*)?/i, '')
      .replace(PLACEMENT_PHRASE_RE, '')
      .toLowerCase();
    const rx =
      /\b(hold(?:s|ing)?|kick(?:s|ing)?|lift(?:s|ing)?|pass(?:es|ing)?|shar(?:e|es|ing)|rais(?:e|es|ing)|carri(?:es|ed)|carry(?:ing)?|light(?:s|ing)?|grip(?:s|ping)?|clutch(?:es|ing)?|(?<!\b(?:a|an|the|his|her|their|its|wide|half)\s+)(?:opens|opening|(?<!\b(?:at|in|on|into|onto|from|over|through|across|toward|towards|beside|near|with|of|past|by|upon|beneath|under|inside|outside|for|behind|beyond|around|between|against)\s+)open))\s+(?:(?:the|a|an|his|her|their)\s+)?(?:(?:grey|gray|black|white|red|yellow|blue|green|gold|golden|silver|brown|plastic|wooden|metal|metallic|brass|iron|steel|marble|stone|small|tiny|large|big|massive|enormous|giant|shiny|jagged|blocky|low-poly|rectangular|round|flat|old|worn|heavy|folded|clean|cursed|glossy|damaged|rusted|cracked|tan|redacted|frosted|wet|damp|dark|pale|torn|crumpled|broken|burnt|charred|smoldering|antique|ancient|sacred|mysterious|delicate|ornate|plush|velvet|sleek|thick|thin|glowing|flickering|curved|blurred|tattered|faded|weathered|polished|dusty|leather-bound|translucent|spectral|ethereal)\s+){0,3}([a-z-]{3,})\b/gi;
    for (const m of clean.matchAll(rx)) {
      const rawVerb = m[1].toLowerCase();
      const isParticiple = rawVerb.endsWith('ing');
      const verb = isParticiple
        ? rawVerb.replace(/ing$/, '').replace(/([bdfgmnprt])\1$/, '$1')
        : rawVerb.replace(/(?:es|s)$/, '');
      if (verb === 'light' && !IGNITABLE_OBJ_RE.test(m[2])) {
        continue;
      }
      return { pair: `${verb}:${m[2].replace(/s$/, '')}`, isParticiple };
    }
    return null;
  };

  const coveredPropIds = new Set<string>();
  const seenCrossBeatBodies: Array<{ sceneIndex: number; beatIndex: number; words: string[]; contentTokens: string[] }> = [];
  const crossBeatStop = new Set([
    'the', 'and', 'for', 'with', 'from', 'into', 'onto', 'over', 'under', 'beneath', 'across', 'through',
    'near', 'beside', 'behind', 'above', 'below', 'that', 'this', 'these', 'those', 'his', 'her', 'their',
    'its', 'toward', 'towards', 'while', 'where', 'when', 'against', 'around', 'between',
  ]);
  for (let idx = 0; idx < flat.length; idx++) {
    const { scene, beat } = flat[idx];
    const promptText = beat.imagePrompt || '';
    const isStampBeat = yearTargetMap.has(`${scene.index}:${beat.beatIndex}`);
    const matchedLocP23 = beat.locationId
      ? bible.locations.find((l) => l.id === beat.locationId)
      : bible.locations.find((l) => new RegExp(`\\b${escapeRegExp(l.name)}\\b`, 'i').test(promptText)) || bible.locations[0];
    const p23StyleInfo = resolveStyleTagForLocation(bible, matchedLocP23, {
      hasVisibleCast: (beat.castIds?.length ?? 0) > 0,
      lighting: beat.lighting,
      view: beat.view,
    });
    const p23TagBase = p23StyleInfo.styleTag.replace(/[.]+$/, '').trim();
    const body = stripStyleTagAndTailForChecks(promptText, p23TagBase);
    const actOnly = (body.split(/\bDetails:\s*/i)[0] || '').trim();
    const detOnly = (body.match(/\bDetails:\s*(.*)$/i) || ['', ''])[1] || '';
    const actLow = actOnly.toLowerCase();
    const spanLow = (beat.textSpan || '').toLowerCase();
    const sceneLow = (scene.narratorLine || '').toLowerCase();

    // Rule 8: Silent sentence cutoff & broken place name / apostrophe check + Rule 10 lock grammar check
    const actWithoutCard = actOnly.replace(TITLE_CARD_SENTENCE_RE, '').trim();
    for (const sent of actWithoutCard.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean)) {
      if (isSentenceBrokenOrCutoff(sent)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'cutoff_fragment',
          message: `Broken or cut-off sentence detected ("${sent.slice(0, 60)}")`,
        });
        break;
      }
    }
    if (
      /\bunder\s+(?:sunny|bright\s+daylight|afternoon|morning\s+sun|natural\s+daylight)\b/i.test(actOnly) &&
      /\b(?:deep\s+black\s+sky|midnight\s+sky|starlit\s+(?:horizon|expanse|sky)|sharp\s+starlight\s+points|constellation[^.]{0,40}black\s+sky)\b/i.test(
        actOnly
      )
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'overcast_light_conflict',
        message: 'Daylight lighting header conflicts with black/starry night sky in beat description',
      });
    }
    if (/\bno-man-s-land\b/i.test(promptText)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'broken_lock_or_sentence',
        message: 'Preserve apostrophes in place names (write "No Man\'s Land", never "no-man-s-land")',
      });
    }
    for (const seg of splitDetailEntriesPreservingAbbreviations(detOnly)) {
      const colonIdx = seg.indexOf(':');
      const lockVal = colonIdx >= 0 ? seg.slice(colonIdx + 1).trim() : seg;
      if (lockVal && hasMalformedLockFragment(lockVal)) {
        const alreadyLoggedMalformed = issues.some(
          (x) =>
            x.sceneIndex === scene.index &&
            x.beatIndex === beat.beatIndex &&
            x.code === 'broken_lock_or_sentence' &&
            x.message.includes('malformed fragment')
        );
        if (!alreadyLoggedMalformed) {
          const preview = lockVal.length > 60 ? `${lockVal.slice(0, 60).trimEnd()}...` : lockVal;
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'broken_lock_or_sentence',
            message: `Details lock has broken comma fragment ("${preview}")`,
          });
        }
        break;
      }
    }

    if (isStampBeat) continue;

    // Rule 2: Opposite sides stay separated pre-meeting; distance signal shows visible source breath + listener faces
    if (oppositeSidesCheck.hasOppositeSides && scene.index < oppositeSidesCheck.firstMeetingSceneIndex) {
      const namesBothSidesTogether =
        /\b(?:british|allied)\b/i.test(actLow) &&
        /\bgerman\b/i.test(actLow) &&
        !/\b(?:opposite|across|separate|their\s+own\s+trench|between\s+the\s+lines|facing\s+each\s+other\s+across)\b/i.test(actLow);
      if (namesBothSidesTogether) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'chronological_order_error',
          message: `Keep opposing sides in separate trenches/locations before Scene ${oppositeSidesCheck.firstMeetingSceneIndex} when they first meet`,
        });
      }
    }
    if (/\b(?:sang|sing|singing|carols?|hymns?|called\s+across|shouted\s+across)\b/i.test(`${spanLow} ${sceneLow}`)) {
      const hasVisibleSourceOrListener =
        /\b(?:parted\s+mouth|open\s+mouth|visible\s+breath|breath\s+mist|vapor|raised\s+face|head\s+turned|heads?\s+turned|tilted\s+toward)\b/i.test(
          actLow
        );
      if (!hasVisibleSourceOrListener) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'missing_sensory_carrier',
          message: `Crossing-distance vocal cue ("${beat.textSpan}") must show visible parted mouths/breath or listeners with raised faces turned toward the source (no sound words)`,
        });
      }
    }

    // Rule 3: Abstract states get concrete visible signs (combat weapon rule gated strictly to armed/military narratives)
    const isArmedCombatNarrative =
      /\b(?:war(?:fare)?|battle(?:field)?|trench(?:es)?|frontline|soldiers?|troops?|rifles?|guns?|weapons?|artillery|firing|shelling|gunfire|combat|military|infantry|bayonet)\b/i.test(
        fullNarrationForContinuity
      );
    if (
      isArmedCombatNarrative &&
      /\b(?:peace|calm|quiet\s+fell|fell\s+silent|truce)\b/i.test(spanLow) &&
      !/\b(?:lowered|propped|resting|aside|relaxed|above\s+cover|raised\s+head|heads?\s+raised|still\s+smoke|dust\s+hanging\s+still|open\s+palm|open\s+hand)\b/i.test(
        actLow
      )
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'missing_visual_proxy',
        message: `Beat "${beat.textSpan}" ("peace"/"calm") must show lowered or propped weapons, relaxed hands, raised heads, or still smoke`,
      });
    }
    if (
      /\bunarmed\b/i.test(spanLow) &&
      (!/\b(?:empty\s+(?:open\s+)?hands?|open\s+(?:empty\s+)?hands?|open\s+palms?|hands?\s+empty)\b/i.test(actLow) ||
        /\b(?:holds?|holding|grips?|aims?|aiming|carries?)\b[^.]{0,25}\b(?:rifle|gun|weapon|bayonet)\b/i.test(actLow))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'state_variant_mismatch',
        message: `Beat "${beat.textSpan}" ("unarmed") must show empty open hands with weapons left behind`,
      });
    }
    if (
      /\b(?:shared|sharing|exchanged)\s+(?:food|bread|rations?|chocolate|meals?)\b/i.test(spanLow) &&
      !/\b(?:bread|loaf|tin|ration|chocolate|biscuit|cup|canteen|cheese|food)\b/i.test(actLow)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'missing_visual_proxy',
        message: `Beat "${beat.textSpan}" ("shared food") must show actual food (bread, tin, ration, chocolate) passing between people, never only a handshake`,
      });
    }
    if (
      /\bbecame\s+(?:friends|comrades)\b/i.test(spanLow) &&
      (/\b(?:retreat(?:s|ing|ed)?|walk(?:s|ing)?\s+away|climb(?:s|ing)?\s+back|turn(?:s|ing)?\s+away|separat)\b/i.test(actLow) ||
        !/\b(?:laugh|smil|arm\s+over|shoulder|shared?\s+(?:smoke|cigarette|drink|tin|bread)|leaning\s+together|clapping|huddled\s+warmly)\b/i.test(
          actLow
        ))
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'state_variant_mismatch',
        message: `Beat "${beat.textSpan}" ("became friends") must show shared warmth (arm over shoulder, shared smoke, laughter, leaning together), never separation`,
      });
    }

    // Rule 7: Prop state allows shown action & no consecutive beat repeating exact verb+object
    if (
      /\b(?:ball|football|soccer\s+ball)\b/i.test(body) &&
      /\b(?:kick|kicks|kicked|kicking|play|match|pass|bounc)\b/i.test(actLow) &&
      /\b(?:deflated|flat|punctured|collapsed)\b/i.test(body)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'state_variant_mismatch',
        message: 'A ball being kicked must be inflated and scuffed, never deflated or flat',
      });
    }
    for (const prop of bible.props || []) {
      const propKey = prop.name.toLowerCase().split(/\s+/).pop() || prop.id.toLowerCase();
      if (propKey.length < 3) continue;
      const propNameEsc = escapeRegExp(prop.name);
      const propKeyEsc = escapeRegExp(propKey);
      const propRe = new RegExp(`\\b(?:${propNameEsc}|${propKeyEsc})\\b`, 'i');
      if (!propRe.test(`${actLow} ${detOnly.toLowerCase()}`)) continue;
      const coversThisProp = new RegExp(
        `\\b(?:drap(?:e[sd]?|ing)|cover(?:s|ed|ing)?|smother(?:s|ed|ing)?|hid(?:e[sd]?|den|ing)|conceal(?:s|ed|ing)?)\\s+(?:over\\s+|the\\s+|with\\s+|by\\s+){0,2}(?:a\\s+|an\\s+|the\\s+)?(?:[a-z-]+\\s+){0,2}(?:${propNameEsc}|${propKeyEsc})\\b|\\b(?:${propNameEsc}|${propKeyEsc})\\b[^.;]{0,30}\\b(?:completely\\s+hidden|hidden\\s+(?:under|beneath)|covered\\s+(?:by|under|with)|draped\\s+(?:in|with)|concealed\\s+(?:beneath|under))\\b`,
        'i'
      ).test(actOnly);
      const uncoversThisProp = new RegExp(
        `\\b(?:uncover(?:s|ed|ing)?|pull(?:s|ed|ing)?\\s+(?:off|back)|lift(?:s|ed|ing)?\\s+(?:off|the\\s+(?:cloth|blanket|towel|sheet))|remov(?:e[sd]?|ing)\\s+the\\s+(?:cloth|blanket|towel|sheet)|peel(?:s|ed|ing)?\\s+back)\\b[^.;]{0,40}\\b(?:${propNameEsc}|${propKeyEsc})\\b|\\b(?:${propNameEsc}|${propKeyEsc})\\b[^.;]{0,25}\\b(?:uncovered|exposed)\\b`,
        'i'
      ).test(actOnly);
      if (uncoversThisProp) {
        coveredPropIds.delete(prop.id);
      } else if (coveredPropIds.has(prop.id)) {
        const glintsCoveredPart = new RegExp(
          `\\b(?:glint(?:s|ing)?|gleam(?:s|ing)?|shimmer(?:s|ing)?|reflect(?:s|ing)?)\\s+(?:off|on|across)\\s+(?:the\\s+)?(?:[a-z-]+\\s+){0,2}(?:${propNameEsc}|${propKeyEsc})\\b`,
          'i'
        ).test(actOnly);
        const hiddenVariant = (prop.stateVariants || []).find((sv) =>
          /\b(?:hidden|covered|draped|concealed|smothered)\b/i.test(sv.state)
        );
        const propDetMatch = detOnly.match(new RegExp(`\\b${propNameEsc}:\\s*([^.]+)`, 'i'));
        const usesUncoveredLock =
          Boolean(hiddenVariant && propDetMatch && propDetMatch[1]) &&
          !/\b(?:hidden|covered|draped|concealed|beneath|under\s+(?:a|the)?\s*(?:blanket|cloth|towel|sheet))\b/i.test(
            propDetMatch![1]
          );
        if (glintsCoveredPart || usesUncoveredLock) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'state_variant_mismatch',
            message: `Covered prop "${prop.name}" must keep its covered state until uncovered (no glinting off covered parts or reverting Details lock)`,
          });
        }
      }
      if (coversThisProp) {
        coveredPropIds.add(prop.id);
      }
    }
    if (idx > 0 && bible.era !== 'July 1969 Apollo 11 era' && !bible.worldStyle?.includes('Low-polygon PS1-era 3D')) {
      const prevActOnly = (flat[idx - 1].beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
      const currVO = extractVerbObjectPair(actOnly);
      const prevVO = extractVerbObjectPair(prevActOnly);
      if (currVO && prevVO && currVO.pair === prevVO.pair) {
        const prevPrimaryVerb = extractPrimaryActionVerbLemma(prevActOnly);
        const currPrimaryVerb = extractPrimaryActionVerbLemma(actOnly);
        const isSecondaryParticipleCarryOver =
          currVO.isParticiple &&
          prevVO.isParticiple &&
          Boolean(prevPrimaryVerb && currPrimaryVerb && prevPrimaryVerb !== currPrimaryVerb);
        if (!isSecondaryParticipleCarryOver) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'duplicate_action_run',
            message: `Repeats previous beat's object and action ("${currVO.pair.replace(':', ' ')}")`,
          });
        }
      }
    }
    // Cross-scene duplicate body check (catches a later beat's resolution copied verbatim into an earlier scene's beat, or vice versa)
    if (bible.era !== 'July 1969 Apollo 11 era' && !bible.worldStyle?.includes('Low-polygon PS1-era 3D')) {
      const strippedHeaderForCrossDup = actOnly
        .replace(/^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\s*,\s*/i, '');
      const placeMatchCross = strippedHeaderForCrossDup.match(PLACEMENT_PHRASE_RE);
      const afterPlaceCross =
        placeMatchCross && placeMatchCross.index !== undefined && placeMatchCross.index < 120
          ? strippedHeaderForCrossDup.slice(placeMatchCross.index + placeMatchCross[0].length)
          : strippedHeaderForCrossDup.replace(/^(?:At|Inside)\s+[^,]+(?:,\s*)?/i, '');
      const strippedForCrossDup = afterPlaceCross
        .replace(/^[,\s]+/, '')
        .replace(/^(?:gaze|gazing|facing|looking|staring|peering|watching|angled)\s+[^,.]+,?\s*/i, '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim();
      const crossWords = strippedForCrossDup.split(' ').filter(Boolean);
      const crossContentTokens = crossWords.filter((w) => w.length >= 3 && !crossBeatStop.has(w));
      if (crossWords.length >= 15) {
        const joinedCurr = ` ${crossWords.join(' ')} `;
        const dupMatch = seenCrossBeatBodies.find((earlier) => {
          if (earlier.sceneIndex === scene.index) return false;
          if (earlier.words.length >= 15) {
            for (let wi = 0; wi <= earlier.words.length - 15; wi++) {
              const sub = ` ${earlier.words.slice(wi, wi + 15).join(' ')} `;
              if (joinedCurr.includes(sub)) return true;
            }
          }
          return (
            earlier.contentTokens.length >= 12 &&
            crossContentTokens.length >= 12 &&
            computeTokenOverlapRatio(earlier.contentTokens, crossContentTokens) > 0.88
          );
        });
        if (dupMatch) {
          issues.push({
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
            code: 'duplicate_action_run',
            message: `Action body copies or heavily duplicates Scene ${dupMatch.sceneIndex} Beat ${dupMatch.beatIndex}`,
          });
        }
        seenCrossBeatBodies.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          words: crossWords,
          contentTokens: crossContentTokens,
        });
      }
    }

    // Rule 5: Max 2 consecutive same single subject + location + pose family + scene-boundary pose continuation check
    if (idx >= 2 && bible.era !== 'July 1969 Apollo 11 era') {
      const s0 = flat[idx - 2];
      const s1 = flat[idx - 1];
      const s2 = flat[idx];
      const subj0 = (s0.beat.focusId || s0.beat.castIds?.[0] || '').toLowerCase();
      const subj1 = (s1.beat.focusId || s1.beat.castIds?.[0] || '').toLowerCase();
      const subj2 = (s2.beat.focusId || s2.beat.castIds?.[0] || '').toLowerCase();
      const resolveSubjectPose = (beatItem: Beat, bodyStr: string): string => {
        const fid = (beatItem.focusId || '').toLowerCase();
        const isPropFocus =
          Boolean(fid) &&
          props.some((p) => p.id.toLowerCase() === fid) &&
          !bible.cast.some((c) => c.id.toLowerCase() === fid);
        if (isPropFocus) {
          const propAction = bodyStr.match(
            /\b(hover|hovers|hovering|sink|sinks|sinking|rise|rises|rising|rotate|rotates|rotating|glow|glows|glowing|pulse|pulses|pulsing|display|displays|displaying|project|projects|projecting|increment|increments|incrementing|set|sets|setting)\b/i
          );
          if (propAction) {
            return normalizePoseFamily(extractPrimaryActionVerbLemma(propAction[1]));
          }
        }
        return normalizePoseFamily(extractPrimaryActionVerbLemma(bodyStr));
      };
      const pose0 = resolveSubjectPose(s0.beat, (s0.beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '');
      const pose1 = resolveSubjectPose(s1.beat, (s1.beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '');
      const pose2 = resolveSubjectPose(s2.beat, actOnly);
      const loc0 = (s0.beat.locationId || '').toLowerCase();
      const loc1 = (s1.beat.locationId || '').toLowerCase();
      const loc2 = (s2.beat.locationId || '').toLowerCase();
      const place0 = extractCanonicalPlacement(s0.beat.imagePrompt || '');
      const place1 = extractCanonicalPlacement(s1.beat.imagePrompt || '');
      const place2 = extractCanonicalPlacement(s2.beat.imagePrompt || '');
      const shot0 = (s0.beat.shotType || '').toLowerCase();
      const shot1 = (s1.beat.shotType || '').toLowerCase();
      const shot2 = (s2.beat.shotType || '').toLowerCase();
      if (
        subj0 &&
        subj0 === subj1 &&
        subj1 === subj2 &&
        loc0 &&
        loc0 === loc1 &&
        loc1 === loc2 &&
        pose0 &&
        pose0 === pose1 &&
        pose1 === pose2 &&
        ((place0 && place0 === place1 && place1 === place2) || (shot0 && shot0 === shot1 && shot1 === shot2))
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'consecutive_duplicate_state',
          message: `More than 2 consecutive beats show "${subj2}" in the same location with the same pose family ("${pose2}"); vary subject, distance, or action`,
        });
      }
    }
    if (
      idx > 0 &&
      flat[idx - 1].scene.index !== scene.index &&
      beat.beatIndex === (scene.beats?.[0]?.beatIndex || 1)
    ) {
      const prevB = flat[idx - 1].beat;
      const prevSubj = (prevB.focusId || prevB.castIds?.[0] || '').toLowerCase();
      const currSubj = (beat.focusId || beat.castIds?.[0] || '').toLowerCase();
      const prevPose = normalizePoseFamily(extractPrimaryActionVerbLemma((prevB.imagePrompt || '').split(/\bDetails:\s*/i)[0] || ''));
      const currPose = normalizePoseFamily(extractPrimaryActionVerbLemma(actOnly));
      const narrContinues = /\b(?:still|kept|continued|remained)\b/i.test(sceneLow);
      if (!narrContinues && prevSubj && currSubj === prevSubj && prevPose === 'static_huddle_peer' && currPose === prevPose) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'repeated_composition',
          message: `Scene ${scene.index} Beat ${beat.beatIndex} reuses previous scene's static subject and pose; vary subject, distance, or action`,
        });
      }
    }
  }

  // Rule 4 (Time Cues) & Rule 6 (Scale: >=1 group beat of 4+ figures) per scene
  for (let sPos = 0; sPos < scenes.length; sPos++) {
    const scene = scenes[sPos];
    const beats = scene.beats || [];
    if (beats.length === 0) continue;
    const narr = scene.narratorLine || '';
    const sceneJoinedAct = beats.map((b) => (b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').join(' ');

    const timeShift = detectTimePhraseShift(narr);
    if (timeShift) {
      const hasVisibleTimeCue =
        /\b(?:morning|dawn|rising\s+sun|sunrise|mist|fog|long\s+shadows?|dusk|sunset|twilight|moonlight|night|lantern|candle|pale\s+sky|amber\s+sky|low\s+sun|frost)\b/i.test(
          sceneJoinedAct
        );
      const prevScene = sPos > 0 ? scenes[sPos - 1] : null;
      const prevLight = (prevScene?.beats?.[prevScene.beats.length - 1]?.lighting || '').toLowerCase();
      const currLight = (beats[0]?.lighting || '').toLowerCase();
      if (!hasVisibleTimeCue || (prevLight && currLight && prevLight === currLight)) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beats[0].beatIndex,
          code: 'scene_lighting_flip',
          message: `Scene ${scene.index} shifts time ("${timeShift}") and must show a visible time cue and differ in lighting from Scene ${prevScene?.index ?? sPos}`,
        });
      }
    }

    const narrWithoutFigurativeArmy = narr.replace(
      /\barmy\s+of\s+(?:[a-z-]+\s+){0,2}(?:squirrels?|crows?|birds?|pigeons?|geese|ducks?|cats?|mice|rats?|ants?|bees?|insects?|bugs?|dogs?|wolves?|emus?|animals?|creatures?|robots?|drones?|toys?|dolls?|books?|plants?|clouds?|shadows?)\b/gi,
      ' '
    );
    if (
      /\b(?:thousands|hundreds|in\s+some\s+areas|crowds?|battalion|regiment|army)\b|\b(?:soldiers|men|troops)\s+(?:marched|charged|advanced|gathered|lined|stood\s+in\s+ranks|fired|waited|flooded|crowded)\b/i.test(
        narrWithoutFigurativeArmy
      )
    ) {
      const hasGroupBeat = beats.some((b) => {
        const a = ((b.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').toLowerCase();
        return (
          /\b(?:crowd|line\s+of|rows?\s+of|ranks|group\s+of|dozens|hundreds|thousands|many\s+(?:small\s+)?figures|several\s+(?:soldiers|people|figures|animals|birds|squirrels|crows)|cluster|flock|herd|pack|swarm|scattered\s+groups|(?:four|five|six|seven|eight|nine|ten|twelve|\d{1,3})\s+(?:soldiers|men|figures|troops|squirrels|crows|birds|geese|animals))\b/i.test(
            a
          ) ||
          Boolean(
            b.castIds?.some((cid) => {
              const m = bible.cast.find((c) => c.id === cid);
              return m && /\b(?:soldiers|troops|group|crowd|flock|herd|pack|swarm)\b/i.test(`${m.name} ${m.role}`);
            })
          )
        );
      });
      if (!hasGroupBeat) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beats[0].beatIndex,
          code: 'missing_quantity_proxy',
          message: `Scene ${scene.index} names plural soldiers/men/thousands and must show at least one group of 4 or more figures`,
        });
      }
    }
  }

  // Phase 4 continuity checks: ECU foreground placement, boots-only Medium Shot, anatomy external cast leak, double color modifiers, multi-clause lighting headers, single-protagonist mechanism drop
  const humanCastMembersForContinuity = (bible.cast || []).filter(
    (c) =>
      !PROP_ONLY_ROLE_RE.test(c.role || '') &&
      !isAnimalOrBirdEntity(c) &&
      !/\b(?:whale|dolphin|shark|octopus|squid|elephant|bear|lion|tiger|bee)\b/i.test(`${c.name} ${c.role}`)
  );
  const soleHumanProtagonist =
    humanCastMembersForContinuity.length === 1
      ? humanCastMembersForContinuity[0]
      : undefined;

  for (let idx = 0; idx < flat.length; idx++) {
    const { scene, beat } = flat[idx];
    const promptText = beat.imagePrompt || '';
    const isStampBeat = yearTargetMap.has(`${scene.index}:${beat.beatIndex}`);
    if (isStampBeat || !promptText) continue;

    const body = stripStyleTagAndTailForChecks(promptText, bible.styleTag);
    const actOnly = (body.split(/\bDetails:\s*/i)[0] || '').trim();
    const detOnly = (body.match(/\bDetails:\s*(.*)$/i) || ['', ''])[1] || '';

    if (
      /^Extreme\s+Close-Up\b/i.test(promptText) &&
      /\bbackground\s+(?:left|right|center)\b/i.test(
        actOnly.replace(/\bin\s+(?:the\s+)?(?:blurred|soft|out-of-focus)\s+background\b[^.,]*/gi, '')
      )
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'broken_field_order',
        message: 'Extreme Close-Up placement must be foreground (left/right/center), not background',
      });
    } else if (/^Close-Up\b/i.test(promptText)) {
      const cuPlacement = extractCanonicalPlacement(actOnly);
      if (cuPlacement && !cuPlacement.startsWith('foreground')) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          severity: 'warning',
          code: 'broken_field_order',
          message: `Close-Up placement ("${cuPlacement}") should be foreground (left/right/center), not midground or background`,
        });
      }
    }

    if (
      /^Close-Up\b/i.test(promptText) &&
      /\bhigh-angle\b/i.test(beat.cameraAngle || promptText) &&
      /\b(?:looking|facing|gazing|staring)\s+(?:slightly\s+)?down(?:ward|wards)?\b/i.test(actOnly) &&
      /\b(?:wide\s+eyes|eyes?|pupils?|face|cheek|brow|expression|mouth|lips)\b/i.test(actOnly) &&
      !/\b(?:from\s+(?:high\s+)?above|bird'?s[-\s]?eye|top[-\s]?down|directly\s+above|overhead)\b/i.test(actOnly)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        severity: 'warning',
        code: 'repeated_composition',
        message: 'Close-Up facial/eye reaction looking downward should use eye-level instead of high-angle so eyes remain visible',
      });
    }

    if (
      /\b(?:tight,?\s*dark,?\s*claustrophobic\s+frame|deep,?\s*muted\s+(?:color\s+)?tones?)\b/i.test(actOnly)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'banned_style_vocabulary',
        message: 'Inline framing/tone phrase ("tight, dark, claustrophobic frame" / "deep, muted tones") leaked into action body before Details:',
      });
    }

    if (
      /\b(?:kneels?|kneeling)\s+(?:before|beside|by|at|near)\s+(?:the\s+)?(?:[a-z-]+\s+){0,3}(?:potting\s+bench|workbench|work\s+bench|worktable|counter(?:top)?|table|desk)\b/i.test(
        actOnly
      ) &&
      !/\b(?:on\s+(?:the\s+)?floor|on\s+(?:the\s+)?ground|floorboards?|cobbles|cobblestones|rug|mat|carpet|dropped\s+(?:to|on|beside)|base\s+of|legs?\s+of|(?:under(?:neath)?|beneath)\s+(?:the\s+)?(?:[a-z-]+\s+){0,2}(?:potting\s+bench|workbench|work\s+bench|worktable|counter(?:top)?|table|desk)|petals?\s+on)\b/i.test(
        actOnly
      )
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        severity: 'warning',
        code: 'repeated_composition',
        message: 'Character kneels beside a waist-high bench/table without floor-level target; use standing or leaning forward posture',
      });
    }

    if (idx > 0 && flat[idx - 1].scene.index === scene.index) {
      const prevBeatSameScene = flat[idx - 1].beat;
      const prevCast = (prevBeatSameScene.castIds || []).filter(Boolean);
      const currCast = (beat.castIds || []).filter(Boolean);
      if (prevCast.length === 1 && currCast.length === 1 && prevCast[0] === currCast[0]) {
        const prevActSameScene = (prevBeatSameScene.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '';
        const hasTurnCue =
          /\b(?:turns?\s+(?:around|back|away|toward)|spins?\s+around|pivots?|revers(?:es?|ing)|opposite\s+(?:side|angle)|over-the-shoulder|facing\s+away)\b/i.test(
            actOnly
          ) || /over-the-shoulder/i.test(beat.cameraAngle || '');
        if (!hasTurnCue) {
          const prevP = extractCanonicalPlacement(prevActSameScene);
          const currP = extractCanonicalPlacement(actOnly);
          const prevSide = prevP.endsWith(' left') ? 'left' : prevP.endsWith(' right') ? 'right' : '';
          const currSide = currP.endsWith(' left') ? 'left' : currP.endsWith(' right') ? 'right' : '';
          const prevFace = prevActSameScene.match(/\b(?:facing|gazing|looking|staring)\s+(?:slightly\s+|toward(?:s)?\s+(?:the\s+)?)?(left|right)\b/i)?.[1]?.toLowerCase() || '';
          const currFace = actOnly.match(/\b(?:facing|gazing|looking|staring)\s+(?:slightly\s+|toward(?:s)?\s+(?:the\s+)?)?(left|right)\b/i)?.[1]?.toLowerCase() || '';
          if ((prevSide && currSide && prevSide !== currSide) || (prevFace && currFace && prevFace !== currFace)) {
            issues.push({
              sceneIndex: scene.index,
              beatIndex: beat.beatIndex,
              severity: 'warning',
              code: 'repeated_composition',
              message: `Same-scene solo character flipped screen direction (${prevSide || prevFace} -> ${currSide || currFace}) without a narrated turn`,
            });
          }
        }
      }
    }

    if (
      /^Medium\s+Shot\b/i.test(promptText) &&
      isBootsOnlyCrop(actOnly) &&
      !/\b(?:waist|torso|chest|shoulders|arms?|hands?|jacket|coat|vest|tunic|stands?\s+(?:tall|upright)|full[-\s]body|walks?|strides?|waits?)\b/i.test(
        actOnly
      )
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'wrong_view_lock',
        message: 'Pure boots-only crop must use Close-Up/Extreme Close-Up with bootsLock instead of Medium Shot',
      });
    }

    const locObj = beat.locationId ? bible.locations.find((l) => l.id === beat.locationId) : undefined;
    const isAnatomyOrIsolatedOrganAudit =
      (/\b(?:anatomy|cross[-\s]?section|cutaway|vascular|bloodstream|artery|arteries|aorta|ventricle|atrium|heart\s+chamber|internal\s+organs?)\b/i.test(
        `${locObj?.name || ''} ${actOnly}`
      ) ||
        (/\b(?:whale|blue\s+whale|shark|elephant|octopus|bee)(?:'s)?\s+(?:massive\s+|giant\s+)?(?:tongue|heart)\b|\b(?:tongue|heart)\s+of\s+(?:a|an|the)\s+(?:blue\s+whale|whale|shark|elephant)\b/i.test(
          actOnly
        ) &&
          !/\b(?:whole\s+whale|entire\s+whale|whale\s+(?:swimming|diving|breaching|floats))\b/i.test(actOnly))) &&
      !/\b(?:swimming|breaching|full\s+body|exterior\s+silhouette|open\s+ocean)\b/i.test(actOnly);
    if (
      isAnatomyOrIsolatedOrganAudit &&
      /\b(?:tail\s+flukes?|baleen|barnacles?|blowhole|dorsal\s+fin|streamlined\s+(?:massive\s+)?body)\b/i.test(detOnly)
    ) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'wrong_entity_detail_lock',
        message: 'Internal anatomy or isolated organ comparison beat must not leak full external animal body/fluke Details lock',
      });
    }

    const doubleColorRx = new RegExp(
      `\\b(?:glowing|luminous|radiant|vivid|vibrant|bright|brilliant|electric|neon|soft|warm|cool|cold|deep|dark|dim|faint|icy|stark|muted)\\s+(${DOUBLE_COLOR_MODIFIER_COLOR_RE})\\s+(?:pale|soft|faint|muted|light|dim)\\s+\\1\\b|\\b(?:pale|soft|faint|muted|light|dim)\\s+(${DOUBLE_COLOR_MODIFIER_COLOR_RE})\\s+(?:glowing|luminous|radiant|vivid|vibrant|bright|brilliant|electric|neon|deep|dark|icy)\\s+\\2\\b`,
      'i'
    );
    if (doubleColorRx.test(body)) {
      issues.push({
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        code: 'palette_out_of_bounds',
        message: 'Contains redundant double color modifier (e.g., glowing blue pale blue); collapse to a single color descriptor',
      });
    }

    const multiLightHdrMatch = actOnly.match(
      /^(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*[^,]+\s*,\s*(?:At|Inside)\s+[^,]+?\s+under\s+([^,]+,\s*[^,]+?)(?=,\s*(?:foreground|midground|background)\b)/i
    );
    if (multiLightHdrMatch) {
      const hdrParts = multiLightHdrMatch[1].split(/\s*,\s*/).map((p) => p.trim()).filter(Boolean);
      if (
        hdrParts.length >= 2 &&
        hdrParts[0].split(/\s+/).filter(Boolean).length >= 6 &&
        `${hdrParts[0]} ${hdrParts[1]}`.split(/\s+/).filter(Boolean).length >= 10
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          severity: 'warning',
          code: 'repeated_lighting_phrase',
          message: `Lighting header is overly verbose multi-clause ("${multiLightHdrMatch[1]}"); keep primary lighting clause concise`,
        });
      }
    }

    if (soleHumanProtagonist && idx > 0 && idx < flat.length) {
      const prevEntry = flat[idx - 1];
      const prevAct = ((prevEntry.beat.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').toLowerCase();
      const currActLow = actOnly.toLowerCase();
      const protToks = soleHumanProtagonist.name
        .toLowerCase()
        .split(/\s+/)
        .filter((t) => t.length >= 4 && !GENERIC_CAST_NAME_TOKENS.has(t));
      const protPresentPrev =
        prevEntry.beat.castIds?.includes(soleHumanProtagonist.id) ||
        protToks.some((t) => new RegExp(`\\b${escapeRegExp(t)}\\b`, 'i').test(prevAct));
      const prevPulledMech = /\b(?:pulls?|pulling|pulled|pushes?|pushing|turns?|turning|cranks?|cranking|yanks?|operat(?:e|es|ing))\b[^.]{0,35}\b(?:lever|handle|crank|valve|switch|wheel|mechanism)\b/i.test(
        prevAct
      );
      const currShowsMech = /\b(?:gears?|cogs?|mechanism|lever|latch|compartment|springs?|axles?)\b/i.test(currActLow);
      const currHasProtagonistCue =
        (beat.castIds || []).includes(soleHumanProtagonist.id) ||
        protToks.some((t) => new RegExp(`\\b${escapeRegExp(t)}\\b`, 'i').test(currActLow)) ||
        /\b(?:her|his|their|she|he|hand|hands|fingers?|arm|arms|figure|botanist|keeper|traveler|explorer|woman|man|girl|boy|protagonist)\b/i.test(
          currActLow
        );
      const currNarrVanish = /\b(?:vanish|disappear|gone|alone|meanwhile|elsewhere|empty\s+room)\b/i.test(
        `${beat.textSpan || ''} ${scene.narratorLine || ''}`
      );
      if (
        prevEntry.scene.index === scene.index &&
        prevPulledMech &&
        protPresentPrev &&
        currShowsMech &&
        !currHasProtagonistCue &&
        !currNarrVanish
      ) {
        issues.push({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          code: 'whereabouts_mismatch',
          message: `Causal mechanism follow-up dropped sole protagonist "${soleHumanProtagonist.name}"; keep their hand/grip or silhouette visibly interacting with or beside the mechanism`,
        });
      }
    }
  }

  return issues.map((iss) => ({
    ...iss,
    severity: iss.severity ?? (ADVISORY_WARNING_ISSUE_CODES.has(iss.code) ? 'warning' : 'error'),
  }));
}
