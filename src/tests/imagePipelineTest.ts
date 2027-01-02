import assert from 'node:assert/strict';
import {
  hasInvalidSplitEnding,
  splitSentenceIntoPhraseBeats,
  verifySceneBeatsJoinToNarration,
} from '../services/beatSplitting';
import {
  collapseConsecutiveDuplicateWords,
  sanitizeStoryTitle,
  stripLeakedSheetTagsAndParentheticalEchoes,
  stripLeakedYearStampOverlay,
  stripSolidBackdropPhrases,
  userExplicitlyRequestsSolidBackdrop,
} from '../services/textSanitizers';
import {
  buildCheckpointKey,
  clearGroundedCheckpoint,
  saveGroundedCheckpoint,
} from '../services/groundedCheckpoint';
import {
  clearGroundedProgressForRequest,
  getGroundedProgressForRequest,
} from '../services/groundedProgress';
import {
  addHistoryItem,
  clearAllHistory,
} from '../services/historyStorage';
import {
  buildBatchPromptsRequest,
  buildCompactBiblePrompt,
  buildImageBatchSystemInstruction,
  buildStyleNativeSurfaceGuidance,
  buildSubtitleStyleSpec,
  buildTargetedPolishPrompt,
  cleanStyleDescription,
  COMPACT_BIBLE_SCHEMA,
  extractExplicitYearStamp,
  findImageContinuityIssues,
  findMissingCharacterAppearanceMessages,
  findOmittedStateLockIssues,
  isTransientActionState,
  mergePolishedBeats,
  normalizeCompactBible,
  polishFlaggedImageScenes,
  polishStoryboardProse,
  stripPhotorealContamination,
  stripPromptBuzzwords,
  stripPromptMetaLeaksAndIds,
  splitScenesIntoBatches,
  DIRECT_BATCH_SCHEMA,
  validateAndPolishImageScenes,
} from '../services/imageStoryboardPipeline';
import {
  buildFallbackShotPlan,
  buildShotPlanPrompt,
  enforceShotPlanDiversity,
  syncEyeLevelOpeningToPlannedAngle,
  parseAndValidateShotPlan,
  STORY_SHOT_PLAN_RESPONSE_SCHEMA,
} from '../services/pipeline/shotPlanner';
import { buildSceneStateGraph } from '../services/pipeline/sceneStateGraph';
import {
  buildMasterReferenceSheets,
  ensureExactReferenceNames,
  findExactReferenceNameIssues,
  formatAttachReferencesLine,
  resolveBeatReferences,
} from '../services/storyReferences';
import {
  buildSingleBeatRewritePrompt,
  normalizeRewrittenBeat,
  validateRewrittenBeatContinuity,
} from '../services/beatRewriteService';
import { buildBeatPatternDirective } from '../services/pipeline/activeHelpers';
import { generateProductionMarkdown } from '../services/markdownExport';
import {
  detectTailRepetitionLoop,
  getGeminiExecutionChain,
  getGeminiModelDisplayName,
  readGeminiSseStream,
  resolveGeminiModelId,
  resolveThinkingLevelForStage,
} from '../services/geminiApi';
import {
  MAX_STORYBOARD_FEEDBACK_BYTES,
  STORYBOARD_HEADER_MARKER,
  validateFeedbackMessage,
  validateStoryboardMarkdownFile,
} from '../utils/feedbackValidation';
import { GenerateStoryRequest, Scene, StoryBible } from '../types';

function runTest(name: string, fn: () => void) {
  fn();
  console.log(`PASS: ${name}`);
}

// 1. Phrase-aware beat splitting protects transitive verbs, determiners, and material adjectives
runTest('Does not split mid-object on "Clara pushed the brass door open slowly."', () => {
  const sentence = 'Clara pushed the brass door open slowly and peered down the dark stairwell.';
  const beats = splitSentenceIntoPhraseBeats(sentence);

  assert.ok(verifySceneBeatsJoinToNarration(sentence, beats).valid, 'Beats must join to exact narration');
  for (let i = 0; i < beats.length - 1; i++) {
    const check = hasInvalidSplitEnding(beats[i], beats[i + 1]);
    assert.equal(
      check.invalid,
      false,
      `Beat ${i + 1} ("${beats[i]}") should not split before "${beats[i + 1]}" (${check.reason})`
    );
    assert.ok(
      !/\b(?:the brass|pushed the|pushed)$/i.test(beats[i].trim()),
      `Beat ${i + 1} ended awkwardly: "${beats[i]}"`
    );
  }
});

// 2. Material modifier protection on newly added materials (copper, mahogany, granite)
runTest('Protects material modifiers like copper, mahogany, and granite', () => {
  const sentence = 'He lifted the copper lantern beside the mahogany desk and crossed the granite courtyard.';
  const beats = splitSentenceIntoPhraseBeats(sentence);
  assert.ok(verifySceneBeatsJoinToNarration(sentence, beats).valid, 'Exact words preserved');
  for (let i = 0; i < beats.length - 1; i++) {
    assert.ok(
      !/\b(?:copper|mahogany|granite)$/i.test(beats[i].trim()),
      `Beat "${beats[i]}" should not strand material adjective`
    );
  }
});

// 3. Compact Story Bible respects requested style and explicit Interior/Exterior location tags
runTest('normalizeCompactBible locks user style and explicit locationType', () => {
  const req: GenerateStoryRequest = {
    story: 'In 1919, a wave of molasses swept through Boston Harbor.',
    characterStyle: '90s anime cel animation',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible, styleProfile, archetype } = normalizeCompactBible(
    {
      title: 'The 1919 Molasses Flood',
      archetype: 'historical_documentary',
      artStyle: 'photorealistic cinema', // should NOT override user's requested style
      colorPalette: 'warm amber and slate blue',
      lighting: 'overcast winter daylight',
      era: '1919',
      setting: 'Boston Harbor',
      worldStyle: 'historical 1919',
      cast: [{ id: 'c1', name: 'Clara (Jr.)', role: 'Witness', visualLock: 'Woman in brown wool coat.' }],
      locations: [
        { id: 'l1', name: 'Boston Harbor [Pier 4]', locationType: 'exterior', visualLock: 'Wooden dock and steel tanks.' },
        { id: 'l2', name: 'Brick Bakery Kitchen', locationType: 'interior', visualLock: 'Warm brick oven room.' },
      ],
    },
    req
  );

  assert.equal(styleProfile.artStyle, '90s anime cel animation');
  assert.equal(styleProfile.styleFamily, 'illustration_2d');
  assert.equal(archetype, 'historical_documentary');
  assert.equal(bible.locations[0].locationType, 'exterior');
  assert.equal(bible.locations[1].locationType, 'interior');
  assert.ok(bible.yearStampTypography?.fontStyle);
});

// 4. Lightweight validation pass: motion strip, --ar normalization, Interior/Exterior guard, deduplication, Year Stamp, regex-safe names
runTest('validateAndPolishImageScenes cleans prompts without mangling special characters', () => {
  const req: GenerateStoryRequest = {
    story: 'In 1919, waves struck Boston Harbor [Pier 4].',
    characterStyle: '90s anime cel animation',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'Test',
      archetype: 'historical_documentary',
      artStyle: '90s anime cel animation',
      colorPalette: 'amber and slate',
      lighting: 'overcast daylight',
      era: '1919',
      setting: 'Boston Harbor [Pier 4]',
      worldStyle: 'anime',
      cast: [],
      locations: [
        { id: 'l1', name: 'Boston Harbor [Pier 4]', locationType: 'exterior', visualLock: 'Wooden dock.' },
      ],
    },
    req
  );

  const polished = validateAndPolishImageScenes(
    [
      {
        index: 1,
        narratorLine: 'In 1919, waves struck Boston Harbor [Pier 4].',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: '',
            estimatedSeconds: 0,
            locationId: 'l1',
            shotType: 'Wide Establishing',
            imagePrompt:
              'Wide shot inside Boston Harbor [Pier 4] under heavy clouds. Camera slowly pans across the dock. Audio: roaring wave. Wide shot outside at Boston Harbor [Pier 4] under heavy clouds. --ar 16:9 --ar 9:16',
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'In 1919, waves struck Boston Harbor [Pier 4].',
        estimatedSeconds: 3,
        beats: [{ beatIndex: 1, textSpan: 'In 1919, waves struck Boston Harbor [Pier 4].', estimatedSeconds: 3 }],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16'
  );

  const beat = polished[0].beats[0];
  assert.equal(beat.textSpan, 'In 1919, waves struck Boston Harbor [Pier 4].');
  assert.equal(beat.yearStamp, '1919');
  assert.ok(beat.imagePrompt.includes('1919'), 'Embedded year stamp must appear in imagePrompt');
  assert.ok(!/\binside Boston Harbor \[Pier 4\]/i.test(beat.imagePrompt), 'Should fix Inside <Exterior>');
  assert.ok(/outside at Boston Harbor \[Pier 4\]/i.test(beat.imagePrompt), 'Should rewrite cleanly to outside at');
  assert.ok(!/\bAudio:/i.test(beat.imagePrompt), 'Should strip Audio cue');
  assert.ok(!/\bCamera slowly pans/i.test(beat.imagePrompt), 'Should strip camera motion');
  assert.ok(beat.imagePrompt.endsWith('--ar 9:16'), 'Should end with valid aspect flag');
  assert.equal((beat.imagePrompt.match(/--ar\s+\d+:\d+/g) || []).length, 1, 'Should contain exactly one --ar flag');
  assert.equal(
    (beat.imagePrompt.match(/Wide shot outside at Boston Harbor \[Pier 4\] under heavy clouds/gi) || []).length,
    1,
    'Should deduplicate exact repeated sentence'
  );
});

// 5. Checkpoint key stays unified across modelQuality and quotaSaverMode so 429 switches can resume
runTest('buildCheckpointKey unifies modelQuality and quotaSaverMode for resume', () => {
  const kNormal = buildCheckpointKey('Hello world.', undefined, 'short', 'image', 'standard', '', undefined, undefined, undefined, {
    quotaSaverMode: false,
  });
  const kLowCall = buildCheckpointKey('Hello world.', undefined, 'short', 'image', 'lite', '', undefined, undefined, undefined, {
    quotaSaverMode: true,
  });
  assert.equal(kNormal, kLowCall, 'Checkpoint keys must match across modelQuality and quotaSaverMode switches');

  const kSub = buildCheckpointKey('Hello world.', undefined, 'short', 'image', 'standard', '', undefined, undefined, undefined, {
    autoSubtitles: true,
  });
  assert.notEqual(kNormal, kSub, 'Checkpoint keys must still differ when autoSubtitles is toggled');
});

// 6. Regression: exact split issues from Sole Survivor & 1925 Serum Run scripts
runTest('Does not produce broken splits on Sole Survivor and 1925 Serum Run lines', () => {
  const cases = [
    'On Christmas Eve in 1971, a teenager named Juliane Koepcke boarded a flight in Peru, only for the plane to be struck by lightning mid-air.',
    'Alone in the dense, snake-infested jungle with nothing but a bag of Christmas sweets, Juliane remembered her zoologist father\'s vital survival advice: following water eventually leads to civilization.',
    'She was the sole survivor of the 92 people on board.',
    'Their only hope to deliver the life-saving antitoxin was a 674-mile relay by dogsled.',
    'Twenty mushers and roughly 150 sled dogs braved temperatures below fifty below zero.',
    'The sled arrived in Nome after just five and a half days.',
    'The town celebrated after its delivery—an event still commemorated today by the annual Iditarod Trail Sled Dog Race.',
  ];

  for (const sentence of cases) {
    const beats = splitSentenceIntoPhraseBeats(sentence);
    assert.ok(verifySceneBeatsJoinToNarration(sentence, beats).valid, `Exact narration lost on: ${sentence}`);
    for (let i = 0; i < beats.length - 1; i++) {
      const check = hasInvalidSplitEnding(beats[i], beats[i + 1]);
      assert.equal(
        check.invalid,
        false,
        `Bad split in "${sentence}" between "${beats[i]}" | "${beats[i + 1]}" (${check.reason})`
      );
    }
  }
});

// 7. Regression: shortLock, firstSceneIndex, and findImageContinuityIssues detect spoilers & ping-pong
runTest('normalizeCompactBible preserves shortLock/firstSceneIndex and findImageContinuityIssues flags spoilers & ping-pong', () => {
  const req: GenerateStoryRequest = {
    story: 'A girl fell in the jungle. Later she reached a lumberjack shelter.',
    characterStyle: 'PS1 low-poly 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible } = normalizeCompactBible(
    {
      title: 'Test Continuity',
      archetype: 'character_narrative',
      artStyle: 'PS1 low-poly 3D',
      colorPalette: 'emerald and slate',
      lighting: 'overcast daylight',
      era: '1971',
      setting: 'Amazon jungle',
      worldStyle: 'PS1 retro 3D',
      cast: [
        {
          id: 'juliane',
          name: 'Juliane Koepcke',
          role: 'Survivor',
          visualLock: 'Teenage girl in light blue sleeveless dress and dark brown hair.',
          shortLock: 'Teenage girl in light blue dress.',
          firstSceneIndex: 1,
        },
        {
          id: 'lumberjack',
          name: 'Peruvian Lumberjack',
          role: 'Rescuer',
          visualLock: 'Man in red plaid shirt and worn boots.',
          shortLock: 'Man in plaid shirt.',
          firstSceneIndex: 6,
        },
      ],
      locations: [
        {
          id: 'jungle',
          name: 'Jungle Floor',
          locationType: 'exterior',
          visualLock: 'Dense muddy foliage.',
          shortLock: 'Dense jungle.',
          firstSceneIndex: 1,
        },
        {
          id: 'shelter',
          name: 'Lumberjack Shelter',
          locationType: 'exterior',
          visualLock: 'Wooden shack beside a river.',
          shortLock: 'Wooden river shack.',
          firstSceneIndex: 6,
        },
      ],
    },
    req
  );

  assert.equal(bible.cast[1].firstSceneIndex, 6);
  assert.equal(bible.cast[0].shortLock, 'Teenage girl in light blue dress.');
  assert.equal(bible.locations[1].firstSceneIndex, 6);

  const issues = findImageContinuityIssues(
    [
      {
        index: 4,
        narratorLine: 'Following water leads to civilization.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Following water',
            imagePrompt: 'Wide shot of the stream in Jungle Floor. --ar 9:16',
            estimatedSeconds: 1.5,
            locationId: 'jungle',
            castIds: ['juliane'],
          },
          {
            beatIndex: 2,
            textSpan: 'leads to civilization.',
            imagePrompt: 'Wide shot of Peruvian Lumberjack standing by Lumberjack Shelter. --ar 9:16',
            estimatedSeconds: 1.5,
            locationId: 'shelter',
            castIds: ['lumberjack'],
          },
          {
            beatIndex: 3,
            textSpan: 'downhill.',
            imagePrompt: 'Wide shot back at Jungle Floor. --ar 9:16',
            estimatedSeconds: 1,
            locationId: 'jungle',
            castIds: ['juliane'],
          },
          {
            beatIndex: 4,
            textSpan: 'then back to shelter.',
            imagePrompt: 'Wide shot back at Lumberjack Shelter. --ar 9:16',
            estimatedSeconds: 1,
            locationId: 'shelter',
            castIds: ['lumberjack'],
          },
        ],
      },
    ],
    bible
  );

  assert.ok(issues.some((i) => i.code === 'early_cast_spoiler' && i.sceneIndex === 4 && i.beatIndex === 2));
  assert.ok(issues.some((i) => i.code === 'early_location_spoiler' && i.sceneIndex === 4 && i.beatIndex === 2));
  assert.ok(issues.some((i) => i.code === 'location_whiplash' && i.sceneIndex === 4 && i.beatIndex === 3));
});

// 8. Style typo normalization, stateChanges -> stateTimeline, and keyLightDirection -> moodTag
runTest('normalizeCompactBible cleans style phrasing, maps stateChanges, and stores keyLightDirection', () => {
  const req: GenerateStoryRequest = {
    story: 'A girl crosses a forest after a storm.',
    characterStyle: 'low poly retro like ps1',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'Forest Storm',
      archetype: 'character_narrative',
      artStyle: 'realistic cinema',
      colorPalette: 'cool slate and moss green',
      lighting: 'dim overcast sky',
      era: '1971',
      setting: 'Amazon jungle',
      worldStyle: 'retro 3D',
      cast: [
        {
          id: 'juliane',
          name: 'Juliane',
          role: 'Survivor',
          visualLock: 'Teenage girl in light blue dress.',
          shortLock: 'Girl in blue dress.',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'river',
          name: 'Jungle River',
          locationType: 'exterior',
          visualLock: 'Muddy brown stream between roots.',
          shortLock: 'Muddy jungle river.',
          keyLightDirection: 'pale overcast daylight from upper-left',
          firstSceneIndex: 1,
        },
      ],
      stateChanges: [
        {
          castId: 'juliane',
          fromSceneIndex: 3,
          visibleChange: 'mud-splattered dress hem and scraped forearm',
        },
      ],
    },
    req
  );

  assert.equal(cleanStyleDescription('low poly retro like ps1'), 'PS1 retro low-poly 3D');
  assert.equal(styleProfile.artStyle, 'PS1 retro low-poly 3D');
  assert.equal(styleProfile.styleFamily, 'stylized_3d');
  assert.equal(bible.locations[0].moodTag, 'pale overcast daylight from upper-left');
  assert.ok(bible.stateTimeline && bible.stateTimeline.length === 1);
  assert.equal(bible.stateTimeline[0].castId, 'juliane');
  assert.equal(bible.stateTimeline[0].fromSceneIndex, 3);
  assert.equal(bible.stateTimeline[0].condition, 'mud-splattered dress hem and scraped forearm');
});

// 9. Buzzword stripping and visualFocus -> visualJob preservation
runTest('validateAndPolishImageScenes strips buzzwords and preserves visualFocus', () => {
  const req: GenerateStoryRequest = {
    story: 'In 1925, sled dogs raced through ice.',
    characterStyle: 'PS1 retro low-poly 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'Serum Run',
      archetype: 'historical_documentary',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'ice blue and warm amber',
      lighting: 'cold moonlight from camera left',
      era: '1925',
      setting: 'Alaskan trail',
      worldStyle: 'PS1 retro 3D',
      cast: [],
      locations: [
        { id: 'trail', name: 'Snow Trail', locationType: 'exterior', visualLock: 'Packed snow track.', firstSceneIndex: 1 },
      ],
    },
    req
  );

  const stripped = stripPromptBuzzwords(
    'Close-up of wooden sled runners, 8K, 4K, masterpiece, ultra-detailed, hyperrealistic, trending on artstation, carved in frost.',
    'stylized_3d'
  );
  assert.ok(!/\b(?:8K|4K|masterpiece|ultra-detailed|hyperrealistic|trending on artstation)\b/i.test(stripped));
  assert.ok(stripped.includes('wooden sled runners') && stripped.includes('carved in frost'));

  const polished = validateAndPolishImageScenes(
    [
      {
        index: 1,
        narratorLine: 'In 1925, sled dogs raced through ice.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: '',
            estimatedSeconds: 0,
            locationId: 'trail',
            shotType: 'Wide Establishing',
            visualJob: 'Sled team lunging left-to-right across moonlit snow ridge',
            imagePrompt:
              'Wide establishing shot of a sled team on Snow Trail, 8K, masterpiece, hyperrealistic, ultra-detailed. --ar 9:16',
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'In 1925, sled dogs raced through ice.',
        estimatedSeconds: 3,
        beats: [{ beatIndex: 1, textSpan: 'In 1925, sled dogs raced through ice.', estimatedSeconds: 3 }],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16'
  );

  const b = polished[0].beats[0];
  assert.equal(b.visualJob, 'Sled team lunging left-to-right across moonlit snow ridge');
  assert.ok(!/\b(?:8K|masterpiece|hyperrealistic|ultra-detailed)\b/i.test(b.imagePrompt));
  assert.ok(b.imagePrompt.includes('1925'));
});

// 10. findImageContinuityIssues catches duplicate_consecutive_beat and style_contamination
runTest('findImageContinuityIssues detects duplicate consecutive beats and style contamination', () => {
  const req: GenerateStoryRequest = {
    story: 'A girl held a brass compass in the rain.',
    characterStyle: 'PS1 retro low-poly 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible } = normalizeCompactBible(
    {
      title: 'Compass Test',
      archetype: 'character_narrative',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'teal and amber',
      lighting: 'blue moonlight from upper-left',
      era: '1971',
      setting: 'Jungle edge',
      worldStyle: 'PS1 low-poly',
      cast: [],
      locations: [
        { id: 'edge', name: 'Jungle Edge', locationType: 'exterior', visualLock: 'Wet ferns and mud.', firstSceneIndex: 1 },
      ],
    },
    req
  );

  const issues = findImageContinuityIssues(
    [
      {
        index: 1,
        narratorLine: 'A girl held a brass compass in the rain.',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'A girl held a brass compass',
            imagePrompt: 'Close-Up of trembling wet hand holding a tarnished brass compass above green ferns in heavy rain. --ar 9:16',
            estimatedSeconds: 2,
            locationId: 'edge',
            shotType: 'Close-Up',
          },
          {
            beatIndex: 2,
            textSpan: 'in the rain.',
            imagePrompt: 'Close-Up of trembling wet hand holding a tarnished brass compass above green ferns in heavy rain, shot on 85mm lens with shallow bokeh and visible skin pores. --ar 9:16',
            estimatedSeconds: 2,
            locationId: 'edge',
            shotType: 'Close-Up',
          },
        ],
      },
    ],
    bible
  );

  assert.ok(issues.some((i) => i.code === 'duplicate_consecutive_beat' && i.sceneIndex === 1 && i.beatIndex === 2));
  assert.ok(issues.some((i) => i.code === 'style_contamination' && i.sceneIndex === 1 && i.beatIndex === 2));
});

// 11. Quick Rewrite normalizer also strips empty AI buzzwords in Text-to-Image mode
runTest('normalizeRewrittenBeat strips empty buzzwords in Text-to-Image mode', () => {
  const result = {
    title: 'Test',
    format: 'short' as const,
    platform: 'TikTok',
    generationMode: 'image' as const,
    yearStamp: true,
    storyBible: {
      storyGist: 'Test',
      cast: [],
      locations: [],
      events: [],
      withheld: [],
      forbidden: [],
      worldStyle: 'PS1 retro low-poly 3D',
      styleFamily: 'stylized_3d' as const,
      colorPalette: 'teal and slate',
      lighting: 'cold moonlight',
      assumptions: [],
    },
    styleProfile: {
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'teal and slate',
      lighting: 'cold moonlight',
      eraAndSetting: '1971 jungle',
      styleFamily: 'stylized_3d' as const,
    },
    characterSheet: {},
    locationSheet: {},
    scenes: [],
    totalDurationSeconds: 3,
    timingSource: 'estimated' as const,
  };

  const updated = normalizeRewrittenBeat({
    rawPrompt: 'Wide shot of foggy mountain pass at dusk, 8K, masterpiece, ultra-detailed, hyperrealistic. --ar 9:16',
    originalBeat: {
      beatIndex: 1,
      textSpan: 'The pass waited ahead.',
      imagePrompt: 'Old prompt. --ar 9:16',
      estimatedSeconds: 3,
      shotType: 'Wide Shot',
    },
    result,
    format: 'short',
  });

  assert.ok(!/\b(?:8K|masterpiece|ultra-detailed|hyperrealistic)\b/i.test(updated.imagePrompt));
  assert.ok(updated.imagePrompt.includes('foggy mountain pass'));
  assert.ok(updated.imagePrompt.endsWith('--ar 9:16'));
});

// 12. Regression: stripPromptMetaLeaksAndIds cleans Wide:/Close:/Palette:/Base Lighting:/instruction leaks & snake_case IDs
runTest('validateAndPolishImageScenes strips meta labels and replaces leaked snake_case IDs', () => {
  const req: GenerateStoryRequest = {
    story: 'In 1942, Poon Lim was torpedoed and survived on a wooden raft.',
    characterStyle: 'PS1 retro low-poly 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'Poon Lim',
      archetype: 'historical_documentary',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'teal ocean and faded beige',
      lighting: 'bright midday sun',
      era: '1942',
      setting: 'South Atlantic Ocean',
      worldStyle: 'PS1 retro 3D',
      cast: [
        {
          id: 'poon_lim',
          name: 'Poon Lim',
          role: 'Survivor',
          visualLock: 'Young Chinese man in frayed white shirt.',
          shortLock: 'Man in white shirt.',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'wooden_raft',
          name: 'Wooden Raft',
          locationType: 'exterior',
          visualLock: 'Square weathered wooden raft.',
          shortLock: 'Wooden raft.',
          keyLightDirection: 'bright midday sun from upper-right',
          firstSceneIndex: 1,
        },
      ],
      props: [
        {
          id: 'diving_bell',
          name: 'diving bell',
          shortLock: 'heavy steel diving bell',
          firstSceneIndex: 1,
        },
      ],
      stateChanges: [
        {
          castId: 'poon_lim',
          fromSceneIndex: 3,
          untilSceneIndex: 5,
          visibleChange: 'sunburned shoulders and salt-crusted shirt',
        },
      ],
    },
    req
  );

  assert.equal(bible.stateTimeline?.[0].untilSceneIndex, 5);

  const cleanedDirect = stripPromptMetaLeaksAndIds(
    'Wide: poon_lim clings to wooden_raft beside the diving_bell. Palette: teal ocean and faded beige. Base Lighting: harsh midday sun and dim moonlight. Close: Title-card lettering reads 1942 directly inside the imagePrompt.',
    bible
  );
  assert.ok(!/\b(?:Wide|Close|Palette|Base Lighting):/i.test(cleanedDirect));
  assert.ok(!/directly inside the imagePrompt/i.test(cleanedDirect));
  assert.ok(!/\b(?:poon_lim|wooden_raft|diving_bell)\b/i.test(cleanedDirect));
  assert.ok(cleanedDirect.includes('Poon Lim'));
  assert.ok(cleanedDirect.includes('Wooden Raft'));
  assert.ok(cleanedDirect.includes('diving bell'));

  const polished = validateAndPolishImageScenes(
    [
      {
        index: 1,
        narratorLine: 'In 1942, Poon Lim was torpedoed.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: '',
            estimatedSeconds: 0,
            locationId: 'wooden_raft',
            shotType: 'Wide Shot',
            imagePrompt:
              'Wide: poon_lim sits on wooden_raft. Palette: teal ocean. Base Lighting: sun and moonlight. Title-card 1942 directly inside the imagePrompt. --ar 9:16',
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'In 1942, Poon Lim was torpedoed.',
        estimatedSeconds: 3,
        beats: [{ beatIndex: 1, textSpan: 'In 1942, Poon Lim was torpedoed.', estimatedSeconds: 3 }],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16'
  );
  const p = polished[0].beats[0].imagePrompt;
  assert.ok(p.includes('Poon Lim') && !p.includes('poon_lim'));
  assert.ok(!/\b(?:Wide|Palette|Base Lighting):/i.test(p));
  assert.ok(!/directly inside the imagePrompt/i.test(p));
});

// 13. Regression: style-aware duplicate detection avoids false positives & flags snake_case_leak
runTest('findImageContinuityIssues ignores shared style boilerplate on duplicate check and flags snake_case_leak', () => {
  const req: GenerateStoryRequest = {
    story: 'He opened a tin and caught rainwater.',
    characterStyle: 'PS1 retro low-poly 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible } = normalizeCompactBible(
    {
      title: 'Survival Tools',
      archetype: 'historical_documentary',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'teal Atlantic ocean faded beige canvas rusty orange',
      lighting: 'bright harsh overcast midday daylight shadows',
      era: '1942',
      setting: 'Wooden raft',
      worldStyle: 'PS1 retro low-poly 3D faceted textures vertex shading',
      cast: [],
      locations: [
        {
          id: 'raft',
          name: 'Wooden Raft',
          locationType: 'exterior',
          visualLock: 'Weathered timber raft on rolling sea.',
          keyLightDirection: 'bright overcast daylight from upper-right',
          firstSceneIndex: 1,
        },
      ],
    },
    req
  );

  const issues = findImageContinuityIssues(
    [
      {
        index: 3,
        narratorLine: 'He carved a hook from a tin and caught rainwater with canvas.',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'from a tin,',
            imagePrompt:
              'Close-Up of hands bending a rusty metal biscuit tin lid into a fishhook. PS1 retro low-poly 3D faceted textures vertex shading, teal Atlantic ocean faded beige canvas rusty orange, bright harsh overcast midday daylight shadows. --ar 9:16',
            estimatedSeconds: 2,
            locationId: 'raft',
            shotType: 'Close-Up',
          },
          {
            beatIndex: 2,
            textSpan: 'catching rainwater with canvas.',
            imagePrompt:
              'Close-Up of raindrops pooling inside a stretched fabric tarp funnel into a canteen. PS1 retro low-poly 3D faceted textures vertex shading, teal Atlantic ocean faded beige canvas rusty orange, bright harsh overcast midday daylight shadows. --ar 9:16',
            estimatedSeconds: 2,
            locationId: 'raft',
            shotType: 'Close-Up',
          },
          {
            beatIndex: 3,
            textSpan: 'watching the horizon.',
            imagePrompt:
              'Medium shot of edwin_coward staring past the wet wooden railing across flat waves. --ar 9:16',
            estimatedSeconds: 2,
            locationId: 'raft',
            shotType: 'Medium Shot',
          },
        ],
      },
    ],
    bible
  );

  assert.equal(
    issues.some((i) => i.code === 'duplicate_consecutive_beat' && i.beatIndex === 2),
    false,
    'Distinct subjects sharing art style boilerplate should NOT be flagged as duplicate'
  );
  assert.ok(
    issues.some((i) => i.code === 'snake_case_leak' && i.beatIndex === 3),
    'Unresolved snake_case ID must be flagged'
  );
});

// 14. Regression: Poon Lim & Byford Dolphin beat split fixes
runTest('Does not produce broken adjective/noun or verb splits on Poon Lim and Byford Dolphin lines', () => {
  const cases = [
    'A German submarine torpedoed a British cargo ship in the South Atlantic.',
    'A 24-year-old Chinese mess steward survived alone on a wooden life raft for 133 days.',
    'Commercial divers finished underwater welding inside a pressurized chamber connected to a diving bell.',
    'An explosive decompression blast knocked one survivor unconscious inside the living chamber.',
    'He made a near-complete recovery after the initial blast.',
  ];

  for (const sentence of cases) {
    const beats = splitSentenceIntoPhraseBeats(sentence);
    assert.ok(verifySceneBeatsJoinToNarration(sentence, beats).valid, `Exact narration lost on: ${sentence}`);
    for (let i = 0; i < beats.length - 1; i++) {
      const check = hasInvalidSplitEnding(beats[i], beats[i + 1]);
      assert.equal(
        check.invalid,
        false,
        `Bad split in "${sentence}" between "${beats[i]}" | "${beats[i + 1]}" (${check.reason})`
      );
    }
  }
});

// 15. Regression: pure keyLightDirection (no semicolon mood suffixes), 13yo expansion, and exterior open-patch guard
runTest('Strips semicolon mood-tag leaks, expands 13yo shorthand, and fixes "inside an open patch" on exteriors', () => {
  const req: GenerateStoryRequest = {
    story: 'A 13-year-old girl led her siblings through the jungle.',
    characterStyle: 'low poly retro like ps1',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'Amazon Jungle',
      archetype: 'character_narrative',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'deep green and muddy brown',
      lighting: 'diffuse overhead daylight',
      era: '2023',
      setting: 'Amazon jungle',
      worldStyle: 'PS1 retro low-poly 3D',
      cast: [
        {
          id: 'lesly',
          name: 'Lesly',
          role: 'Elder sister',
          visualLock: '13yo indigenous girl wearing a faded red t-shirt.',
          shortLock: '13yo girl in red t-shirt.',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'clearing',
          name: 'Jungle Clearing',
          locationType: 'exterior',
          visualLock: 'Muddy patch under tall canopy.',
          keyLightDirection: 'diffuse overhead daylight from above; mysterious',
          moodTag: 'mysterious',
          firstSceneIndex: 1,
        },
      ],
      stateChanges: [
        {
          castId: 'lesly',
          fromSceneIndex: 6,
          untilSceneIndex: 7,
          visibleChange: 'covered in dirt and torn clothes',
        },
      ],
    },
    req
  );

  assert.equal(bible.cast[0].shortLock, '13-year-old girl in red t-shirt.');
  assert.equal(bible.locations[0].moodTag, 'diffuse overhead daylight from above');
  assert.ok(!bible.locations[0].moodTag?.includes(';'));

  const polished = validateAndPolishImageScenes(
    [
      {
        index: 7,
        narratorLine: 'They rested inside a small clearing.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: '',
            estimatedSeconds: 0,
            locationId: 'clearing',
            shotType: 'Wide Shot',
            imagePrompt:
              'Wide shot of a 13yo girl sitting inside an open patch of dirt under diffuse overhead daylight from above; mysterious showing her torn shirt; relief. --ar 9:16',
          },
        ],
      },
    ],
    [
      {
        index: 7,
        narratorLine: 'They rested inside a small clearing.',
        estimatedSeconds: 3,
        beats: [{ beatIndex: 1, textSpan: 'They rested inside a small clearing.', estimatedSeconds: 3 }],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16'
  );

  const p = polished[0].beats[0].imagePrompt;
  assert.ok(!/\b13yo\b/i.test(p) && p.includes('13-year-old'));
  assert.ok(!/;\s*(?:mysterious|relief)\b/i.test(p));
  assert.ok(p.includes('in an open patch of dirt'));
  assert.ok(!p.includes('inside an open patch'));
});

// 16. Regression: markdown export prints human name and avoids duplicated stateTimeline condition
runTest('generateProductionMarkdown displays cast name and deduplicates stateTimeline marker text', () => {
  const md = generateProductionMarkdown(
    {
      title: 'Amazon Jungle Survival',
      totalDurationSeconds: 3,
      generationMode: 'image',
      yearStamp: true,
      styleProfile: {
        artStyle: 'PS1 retro low-poly 3D',
        colorPalette: 'deep green and muddy brown',
        lighting: 'diffuse daylight',
        eraAndSetting: '2023 Amazon',
        styleFamily: 'stylized_3d',
      },
      characterSheet: { Lesly: 'Elder sister: 13-year-old girl.' },
      locationSheet: { 'Jungle Clearing': '[Exterior] Muddy patch.' },
      storyBible: {
        cast: [{ id: 'lesly', name: 'Lesly', role: 'Elder sister', visualLock: '13-year-old girl.' }],
        locations: [{ id: 'clearing', name: 'Jungle Clearing', locationType: 'exterior', visualLock: 'Muddy patch.' }],
        stateTimeline: [
          {
            castId: 'lesly',
            fromSceneIndex: 6,
            untilSceneIndex: 7,
            condition: 'covered in dirt and torn clothes',
            visibleMarkers: ['covered in dirt and torn clothes'],
          },
        ],
        events: [],
        withheld: [],
        forbidden: [],
        worldStyle: 'PS1 retro low-poly 3D',
        colorPalette: 'deep green and muddy brown',
        lighting: 'diffuse daylight',
        styleFamily: 'stylized_3d',
        assumptions: [],
      },
      scenes: [
        {
          index: 1,
          narratorLine: 'They survived.',
          estimatedSeconds: 3,
          beats: [
            {
              beatIndex: 1,
              textSpan: 'They survived.',
              imagePrompt: 'Wide shot of Lesly. --ar 9:16',
              estimatedSeconds: 3,
              shotType: 'Wide Shot',
            },
          ],
        },
      ],
      timingSource: 'estimated',
    },
    'short',
    'TikTok'
  );

  assert.ok(md.includes('**Lesly (Scenes 6-7):** covered in dirt and torn clothes'));
  assert.ok(!md.includes('**lesly (Scenes'));
  assert.ok(!md.includes('covered in dirt and torn clothes - covered in dirt and torn clothes'));
});

// 17. Regression: Amazon Jungle & Deep Air Pocket beat split fixes
runTest('Does not produce broken splits on Amazon Jungle and Deep Air Pocket lines', () => {
  const cases = [
    'More than 1,600 miles away, searchers scanned the forest floor.',
    'The children survived in the bush—before crews finally tracked them down.',
    'A cook survived for sixty hours inside an air pocket aboard a capsized tugboat.',
    'Freezing seawater rose up to his neck in the pitch dark.',
    'Divers stumbled onto his outstretched hand inside the hull.',
  ];

  for (const sentence of cases) {
    const beats = splitSentenceIntoPhraseBeats(sentence);
    assert.ok(verifySceneBeatsJoinToNarration(sentence, beats).valid, `Exact narration lost on: ${sentence}`);
    for (let i = 0; i < beats.length - 1; i++) {
      const check = hasInvalidSplitEnding(beats[i], beats[i + 1]);
      assert.equal(
        check.invalid,
        false,
        `Bad split in "${sentence}" between "${beats[i]}" | "${beats[i + 1]}" (${check.reason})`
      );
    }
  }
});

// 18. Regression: Scene 1 clamping prevents false spoiler flags on "Open Pacific Ocean"
runTest('normalizeCompactBible clamps firstSceneIndex to 1 when Scene 1 mentions the entity', () => {
  const req: GenerateStoryRequest = {
    story: 'In 2012, José Salvador Alvarenga survived 438 days adrift in the Pacific Ocean.',
    characterStyle: 'PS1 retro low-poly 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible } = normalizeCompactBible(
    {
      title: '438 Days Adrift',
      archetype: 'historical_documentary',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'deep blue and faded white',
      lighting: 'bright overhead daylight',
      era: '2012',
      setting: 'Pacific Ocean',
      worldStyle: 'PS1 retro low-poly 3D',
      cast: [
        {
          id: 'jose',
          name: 'José Salvador Alvarenga',
          role: 'Fisherman',
          visualLock: 'Weathered man in faded blue shirt.',
          shortLock: 'Man in blue shirt.',
          firstSceneIndex: 2,
        },
      ],
      locations: [
        {
          id: 'open_pacific_ocean',
          name: 'Open Pacific Ocean',
          locationType: 'exterior',
          visualLock: 'Rolling dark blue ocean swells.',
          shortLock: 'Open sea.',
          keyLightDirection: 'bright overhead daylight from upper-right',
          firstSceneIndex: 2,
        },
      ],
    },
    req,
    'In 2012, José Salvador Alvarenga survived 438 days adrift in the Pacific Ocean.'
  );

  assert.equal(bible.cast[0].firstSceneIndex, 1);
  assert.equal(bible.locations[0].firstSceneIndex, 1);
});

// 19. Regression: cleans spliced lock periods, doubled "under ... under ...", and "tracking left-to-right"
runTest('validateAndPolishImageScenes cleans spliced periods, doubled under prepositions, and tracking verbs', () => {
  const req: GenerateStoryRequest = {
    story: 'He stood on the boat under a bright sky.',
    characterStyle: 'PS1 retro low-poly 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'Clean Prose Test',
      archetype: 'character_narrative',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'blue and orange',
      lighting: 'bright daylight',
      era: '2012',
      setting: 'Pacific Ocean',
      worldStyle: 'PS1 retro low-poly 3D',
      cast: [],
      locations: [
        { id: 'sea', name: 'Pacific Ocean', locationType: 'exterior', visualLock: 'Rolling sea.', firstSceneIndex: 1 },
      ],
    },
    req
  );

  const polished = validateAndPolishImageScenes(
    [
      {
        index: 1,
        narratorLine: 'He stood on the boat under a bright sky.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: '',
            estimatedSeconds: 0,
            locationId: 'sea',
            shotType: 'Wide Shot',
            imagePrompt:
              'Wide shot of a fisherman wearing a faded blue shirt. standing on the deck tracking left-to-right under a bright morning sky under bright overhead daylight from upper-right. --ar 9:16',
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'He stood on the boat under a bright sky.',
        estimatedSeconds: 3,
        beats: [{ beatIndex: 1, textSpan: 'He stood on the boat under a bright sky.', estimatedSeconds: 3 }],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16'
  );

  const p = polished[0].beats[0].imagePrompt;
  assert.ok(p.includes('shirt, standing on'), `Expected spliced period fixed, got: ${p}`);
  assert.ok(p.includes('moving left-to-right') && !p.includes('tracking left-to-right'));
  assert.ok(p.includes('under a bright morning sky lit by bright overhead daylight'));
});

// 20. Regression: Mauro Prosperi & 438 Days Adrift beat splitting
runTest('Does not produce broken splits on Mauro Prosperi and 438 Days Adrift lines', () => {
  const cases = [
    'He licked morning dew off desert stones to stay alive.',
    'He hid from the lethal midday sun—and kept walking at night.',
    'By the time he was found, he had lost about 35 pounds.',
    'They stored fresh rainwater in plastic jugs beneath the bench.',
    'After 438 days, he spotted a tiny palm-covered islet ahead.',
  ];

  for (const sentence of cases) {
    const beats = splitSentenceIntoPhraseBeats(sentence);
    assert.ok(verifySceneBeatsJoinToNarration(sentence, beats).valid, `Exact narration lost on: ${sentence}`);
    for (let i = 0; i < beats.length - 1; i++) {
      const check = hasInvalidSplitEnding(beats[i], beats[i + 1]);
      assert.equal(
        check.invalid,
        false,
        `Bad split in "${sentence}" between "${beats[i]}" | "${beats[i + 1]}" (${check.reason})`
      );
    }
  }
});

// 21. Regression: stray Title-card year stamp removal, static cameraAngle cleanup, and Aron Ralston / Steven Callahan splits
runTest('Strips stray Title-card stamp on non-year beats, removes tracking from cameraAngle, and protects Aron Ralston / Steven Callahan splits', () => {
  const req: GenerateStoryRequest = {
    story: 'On April 21, 1982, fishermen spotted him. Later they pulled him aboard.',
    characterStyle: 'PS1 retro low-poly 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'Final Polish Test',
      archetype: 'historical_documentary',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'blue and orange',
      lighting: 'bright daylight',
      era: '1982',
      setting: 'Atlantic Ocean',
      worldStyle: 'PS1 retro low-poly 3D',
      cast: [],
      locations: [
        { id: 'sea', name: 'Atlantic Ocean', locationType: 'exterior', visualLock: 'An open expanse of rolling blue sea.', firstSceneIndex: 1 },
      ],
    },
    req
  );

  const polished = validateAndPolishImageScenes(
    [
      {
        index: 1,
        narratorLine: 'On April 21, 1982, fishermen spotted him.',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 1,
            textSpan: '',
            estimatedSeconds: 0,
            locationId: 'sea',
            shotType: 'Wide Shot',
            cameraAngle: 'Wide tracking angle',
            imagePrompt:
              'Wide eye-level shot of a wooden fishing boat crossing rolling swells. Title-card lettering reads 1982 in clean bold ivory serif. PS1 retro low-poly 3D. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: '',
            estimatedSeconds: 0,
            locationId: 'sea',
            shotType: 'Medium Shot',
            cameraAngle: 'Tracking',
            imagePrompt:
              'Medium shot of fishermen peering over the railing at the raft. Title-card lettering reads 1982 in clean bold ivory serif. PS1 retro low-poly 3D. --ar 9:16',
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'On April 21, 1982, fishermen spotted him.',
        estimatedSeconds: 4,
        beats: [
          { beatIndex: 1, textSpan: 'On April 21, 1982,', estimatedSeconds: 2 },
          { beatIndex: 2, textSpan: 'fishermen spotted him.', estimatedSeconds: 2 },
        ],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16'
  );

  const b1 = polished[0].beats[0];
  const b2 = polished[0].beats[1];
  assert.equal(b1.yearStamp, '1982');
  assert.ok(b1.imagePrompt.includes('1982'), 'Beat with year must keep year stamp');
  assert.equal(b1.cameraAngle, 'Wide angle');

  assert.equal(b2.yearStamp, undefined);
  assert.ok(!/title[-\s]card\s+lettering/i.test(b2.imagePrompt), `Stray year stamp should be stripped, got: ${b2.imagePrompt}`);
  assert.ok(!b2.imagePrompt.includes('1982'), `Non-year beat should not keep stray 1982 stamp, got: ${b2.imagePrompt}`);
  assert.equal(b2.cameraAngle, 'Eye-Level');

  const splitCases = [
    'On April 21, 1982—after drifting roughly 1,800 miles—fishermen spotted him.',
    'He survived for seventy-six days on a six-foot inflatable life raft.',
    'He got trapped in a slot canyon in Utah.',
    'He worked slowly with the dull blade of his multitool.',
    'He settled into a strict daily routine to conserve fresh water.',
  ];
  for (const sentence of splitCases) {
    const beats = splitSentenceIntoPhraseBeats(sentence);
    assert.ok(verifySceneBeatsJoinToNarration(sentence, beats).valid, `Exact narration lost on: ${sentence}`);
    for (let i = 0; i < beats.length - 1; i++) {
      const check = hasInvalidSplitEnding(beats[i], beats[i + 1]);
      assert.equal(
        check.invalid,
        false,
        `Bad split in "${sentence}" between "${beats[i]}" | "${beats[i + 1]}" (${check.reason})`
      );
    }
  }
});

// 22. Regression: Ada Blackjack inline Title-card truncation bug + Ada Blackjack / Touching the Void splits
runTest('Strips inline Title-card clause without truncating art style and protects Ada Blackjack / Touching the Void splits', () => {
  const req: GenerateStoryRequest = {
    story: 'After Knight died in June 1923, Ada had only Vic for company.',
    characterStyle: 'PS1 retro low-poly 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'Ada Blackjack Truncation Test',
      archetype: 'historical_documentary',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'desaturated arctic blues and icy whites',
      lighting: 'dim ambient light from entrance',
      era: '1923',
      setting: 'Expedition Tent Interior',
      worldStyle: 'PS1 retro low-poly 3D',
      cast: [],
      locations: [
        {
          id: 'tent',
          name: 'Expedition Tent Interior',
          locationType: 'interior',
          visualLock: 'a cramped canvas tent interior filled with supplies',
          firstSceneIndex: 1,
        },
      ],
    },
    req
  );

  const polished = validateAndPolishImageScenes(
    [
      {
        index: 5,
        narratorLine: 'After Knight died in June 1923, Ada had only Vic for company.',
        estimatedSeconds: 5.2,
        beats: [
          {
            beatIndex: 1,
            textSpan: '',
            estimatedSeconds: 0,
            locationId: 'tent',
            shotType: 'Wide Establishing',
            cameraAngle: 'eye-level',
            imagePrompt:
              'Wide eye-level shot of a cramped canvas tent interior illuminated by dim ambient light from entrance, featuring a small title-card lettering reading 1923 in blocky pixelated monospace font, amber yellow text on a dark grey rectangular box, rendered in PS1 retro low-poly 3D. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: '',
            estimatedSeconds: 0,
            locationId: 'tent',
            shotType: 'Medium Shot',
            cameraAngle: 'eye-level',
            imagePrompt:
              'Medium eye-level shot of a cramped canvas tent interior, featuring a small title-card lettering reading 1923 in PS1 retro low-poly 3D. --ar 9:16',
          },
          {
            beatIndex: 3,
            textSpan: '',
            estimatedSeconds: 0,
            locationId: 'tent',
            shotType: 'Wide Shot',
            cameraAngle: 'eye-level',
            imagePrompt:
              'Wide eye-level shot of the tent interior. Title-card lettering reads 1923 in ivory serif. PS1 retro low-poly 3D. --ar 9:16',
          },
        ],
      },
    ],
    [
      {
        index: 5,
        narratorLine: 'After Knight died in June 1923, Ada had only Vic for company.',
        estimatedSeconds: 5.2,
        beats: [
          { beatIndex: 1, textSpan: 'After Knight died', estimatedSeconds: 1.3 },
          { beatIndex: 2, textSpan: 'Ada stayed quiet.', estimatedSeconds: 1.8 },
          { beatIndex: 3, textSpan: 'Vic sat nearby.', estimatedSeconds: 2.1 },
        ],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16'
  );

  const p1 = polished[0].beats[0].imagePrompt;
  assert.equal(
    p1,
    'Wide eye-level shot of a cramped canvas tent interior illuminated by dim ambient light from entrance, inside Expedition Tent Interior, rendered in PS1 retro low-poly 3D. --ar 9:16'
  );

  const p2 = polished[0].beats[1].imagePrompt;
  assert.ok(!/featuring a small\b/i.test(p2), `Lead-in should be removed, got: ${p2}`);
  assert.ok(!/title[-\s]card\s+lettering/i.test(p2), `Stray clause should be removed, got: ${p2}`);
  assert.ok(p2.includes('PS1 retro low-poly 3D'), `Art style should be preserved/restored, got: ${p2}`);

  const p3 = polished[0].beats[2].imagePrompt;
  assert.ok(!p3.includes('..'), `Should not leave double periods, got: ${p3}`);
  assert.ok(!p3.includes('1923') && p3.includes('PS1 retro low-poly 3D'), `Standalone stamp removed cleanly, got: ${p3}`);

  const splitCases = [
    'He reached base camp late on the third night.',
    'She stayed behind to care for the fourth man, Lorne Knight.',
    'Hired at age 23 as a cook and seamstress to earn money.',
    'Joe Simpson survived a 150-foot fall into a glacial crevasse.',
    'He spent three days crawling with a shattered leg across the ice.',
    'With his own snow anchor collapsing, Yates made the agonizing choice to cut the rope.',
    'On the second day, the blizzard finally cleared.',
  ];
  for (const sentence of splitCases) {
    const beats = splitSentenceIntoPhraseBeats(sentence);
    assert.ok(verifySceneBeatsJoinToNarration(sentence, beats).valid, `Exact narration lost on: ${sentence}`);
    for (let i = 0; i < beats.length - 1; i++) {
      const check = hasInvalidSplitEnding(beats[i], beats[i + 1]);
      assert.equal(
        check.invalid,
        false,
        `Bad split in "${sentence}" between "${beats[i]}" | "${beats[i + 1]}" (${check.reason})`
      );
    }
  }
  const realVoidSentence =
    "Unable to see or hear Simpson over the howling storm—and with his own snow anchor collapsing after more than an hour of holding Simpson's full weight—Yates made the agonizing choice to cut the rope so he wouldn't be dragged to his death.";
  const realVoidBeats = splitSentenceIntoPhraseBeats(realVoidSentence);
  assert.ok(verifySceneBeatsJoinToNarration(realVoidSentence, realVoidBeats).valid);
  assert.ok(
    realVoidBeats.some((b) => /\bsnow anchor\b/i.test(b)),
    `Expected "snow anchor" kept together, got: ${JSON.stringify(realVoidBeats)}`
  );
  assert.ok(
    !realVoidBeats.some((b) => /\bmore$/i.test(b.trim())),
    `Expected "more | than" not split, got: ${JSON.stringify(realVoidBeats)}`
  );
});

// 23. Regression: Tham Luang stub rebuild, polish location_whiplash snap, location-lock-aware duplicate check, and Apollo 13 / Tham Luang splits
runTest('Rebuilds stub after stripping non-year title-card, snaps location_whiplash, ignores location locks in duplicate check, and fixes Apollo 13 / Tham Luang splits', () => {
  // A. Tham Luang Scene 4 Beat 1 ("On July 2,") empty-stub rebuild
  const caveReq: GenerateStoryRequest = {
    story: 'On July 2, two British cave divers emerged from the murky water.',
    characterStyle: 'PS1 retro low-poly 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible: caveBible, styleProfile: caveStyle } = normalizeCompactBible(
    {
      title: 'Tham Luang Cave Rescue',
      archetype: 'historical_documentary',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'muted earth tones, dark blues, and muddy greens',
      lighting: 'harsh flashlight beams from above',
      era: '2018',
      setting: 'Pattaya Beach Rock Shelf',
      worldStyle: 'PS1 retro low-poly 3D',
      cast: [],
      locations: [
        {
          id: 'rock_shelf',
          name: 'Pattaya Beach Rock Shelf',
          locationType: 'interior',
          visualLock: 'a narrow dark underground limestone ledge surrounded by water',
          keyLightDirection: 'harsh flashlight beams from above',
          firstSceneIndex: 1,
        },
      ],
    },
    caveReq
  );

  const cavePolished = validateAndPolishImageScenes(
    [
      {
        index: 4,
        narratorLine: 'On July 2, two British cave divers emerged from the murky water.',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 1,
            textSpan: '',
            estimatedSeconds: 0,
            locationId: 'rock_shelf',
            shotType: 'Wide Establishing',
            cameraAngle: 'eye-level',
            imagePrompt:
              'Wide eye-level shot of title-card lettering reading July 2 in amber yellow text on a dark box, rendered in PS1 retro low-poly 3D. --ar 9:16',
          },
        ],
      },
    ],
    [
      {
        index: 4,
        narratorLine: 'On July 2, two British cave divers emerged from the murky water.',
        estimatedSeconds: 4,
        beats: [{ beatIndex: 1, textSpan: 'On July 2,', estimatedSeconds: 1.3 }],
      },
    ],
    caveBible,
    caveStyle,
    '--ar 9:16'
  );
  const stubFixed = cavePolished[0].beats[0].imagePrompt;
  assert.ok(!/shot of,\s*rendered/i.test(stubFixed), `Stub should be rebuilt, got: ${stubFixed}`);
  assert.ok(stubFixed.includes('limestone ledge'), `Rebuilt prompt should include locked location, got: ${stubFixed}`);
  assert.ok(stubFixed.includes('PS1 retro low-poly 3D'), `Rebuilt prompt should include art style, got: ${stubFixed}`);

  // B. Location-lock-aware duplicate check: distinct divers on same rock shelf should NOT falsely flag
  const caveIssues = findImageContinuityIssues(
    [
      {
        index: 4,
        narratorLine: 'John Volanthen and Rick Stanton emerged from the murky water.',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'John Volanthen',
            locationId: 'rock_shelf',
            shotType: 'Medium Shot',
            imagePrompt:
              'Medium eye-level shot of a middle-aged man with short brown hair wearing a diving wetsuit emerging from water, inside a narrow dark underground limestone ledge surrounded by water under harsh flashlight beams from above, featuring muted earth tones, dark blues, and muddy greens, rendered in PS1 retro low-poly 3D. --ar 9:16',
            estimatedSeconds: 2,
          },
          {
            beatIndex: 2,
            textSpan: 'and Rick Stanton',
            locationId: 'rock_shelf',
            shotType: 'Medium Shot',
            imagePrompt:
              'Medium eye-level shot of a middle-aged man with receding hair wearing a wetsuit standing beside water, inside a narrow dark underground limestone ledge surrounded by water under harsh flashlight beams from above, utilizing muted earth tones, dark blues, and muddy greens, built in PS1 retro low-poly 3D. --ar 9:16',
            estimatedSeconds: 2,
          },
        ],
      },
    ],
    caveBible
  );
  assert.equal(
    caveIssues.some((i) => i.code === 'duplicate_consecutive_beat'),
    false,
    'Distinct subjects sharing mandatory location lock must not falsely flag duplicate_consecutive_beat'
  );

  // C. Polish prompt names required locationId & mergePolishedBeats snaps bounced location_whiplash
  const apolloReq: GenerateStoryRequest = {
    story: 'Engineers designed a makeshift adapter inside the lunar module.',
    characterStyle: 'PS1 retro low-poly 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible: apolloBible, styleProfile: apolloStyle } = normalizeCompactBible(
    {
      title: 'Apollo 13',
      archetype: 'historical_documentary',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'muted space grays and stark blues',
      lighting: 'dim overhead utility lights',
      era: '1970',
      setting: 'Lunar Module Interior',
      worldStyle: 'PS1 retro low-poly 3D',
      cast: [],
      locations: [
        { id: 'command_module_interior', name: 'Command Module Interior', locationType: 'interior', visualLock: 'a cramped cockpit', firstSceneIndex: 1 },
        { id: 'lunar_module_interior', name: 'Lunar Module Interior', locationType: 'interior', visualLock: 'a cramped lunar module cabin with gold foil walls', firstSceneIndex: 1 },
      ],
    },
    apolloReq
  );
  const apolloScenes = [
    {
      index: 7,
      narratorLine: 'Engineers designed a makeshift adapter.',
      estimatedSeconds: 4.3,
      beats: [
        { beatIndex: 3, textSpan: 'fit round sockets,', locationId: 'lunar_module_interior', shotType: 'Medium Shot', imagePrompt: 'Medium shot inside Lunar Module Interior. --ar 9:16', estimatedSeconds: 1.5 },
        { beatIndex: 4, textSpan: 'engineers in Houston', locationId: 'unregistered_houston_room', shotType: 'Wide Shot', imagePrompt: 'Wide shot inside command module. --ar 9:16', estimatedSeconds: 1.3 },
        { beatIndex: 5, textSpan: 'designed a makeshift adapter.', locationId: 'lunar_module_interior', shotType: 'Close-Up', imagePrompt: 'Close-up inside lunar module. --ar 9:16', estimatedSeconds: 1.5 },
      ],
    },
  ];
  const whiplashIssues = findImageContinuityIssues(apolloScenes, apolloBible);
  assert.ok(whiplashIssues.some((i) => i.code === 'location_whiplash' && i.beatIndex === 4));
  const polishPrompt = buildTargetedPolishPrompt(whiplashIssues, apolloScenes, apolloBible, apolloStyle, '--ar 9:16');
  assert.ok(polishPrompt.includes('Required locationId to fix whiplash: lunar_module_interior'));

  const merged = mergePolishedBeats(
    apolloScenes,
    {
      scenes: [
        {
          sceneIndex: 7,
          beats: [
            {
              beatIndex: 4,
              shotType: 'Wide Shot',
              locationId: 'unregistered_houston_room', // model forgot to switch locationId back
              visualFocus: 'Astronaut assembling cardboard adapter',
              imagePrompt: 'Wide high-angle shot inside Lunar Module Interior, a cramped lunar module cabin with gold foil walls, rendered in PS1 retro low-poly 3D. --ar 9:16',
            },
          ],
        },
      ],
    },
    [
      {
        index: 7,
        narratorLine: 'Engineers designed a makeshift adapter.',
        estimatedSeconds: 4.3,
        beats: [
          { beatIndex: 3, textSpan: 'fit round sockets,', estimatedSeconds: 1.5 },
          { beatIndex: 4, textSpan: 'engineers in Houston', estimatedSeconds: 1.3 },
          { beatIndex: 5, textSpan: 'designed a makeshift adapter.', estimatedSeconds: 1.5 },
        ],
      },
    ],
    apolloBible,
    apolloStyle,
    '--ar 9:16',
    whiplashIssues
  );
  assert.equal(merged[0].beats[1].locationId, 'lunar_module_interior');
  assert.equal(findImageContinuityIssues(merged, apolloBible).length, 0);

  // D. Apollo 13 & Tham Luang beat-split fixes
  const splitCases = [
    "Odyssey's square air-scrubber canisters wouldn't fit the round sockets.",
    'Built to sustain two men for two days rather than three men for four.',
    'Engineers in Houston designed a makeshift adapter mid-flight.',
    "Completing what NASA's Apollo 13 mission overview calls a success.",
    'Two British cave divers emerged from the murky water.',
    'The group scrambled onto a small dark rock shelf underground.',
    'When sudden monsoon rains flooded the tunnels and cut off their exit.',
    'Each boy was fitted with a positive-pressure full-face breathing mask.',
  ];
  for (const sentence of splitCases) {
    const beats = splitSentenceIntoPhraseBeats(sentence);
    assert.ok(verifySceneBeatsJoinToNarration(sentence, beats).valid, `Exact narration lost on: ${sentence}`);
    for (let i = 0; i < beats.length - 1; i++) {
      const check = hasInvalidSplitEnding(beats[i], beats[i + 1]);
      assert.equal(
        check.invalid,
        false,
        `Bad split in "${sentence}" between "${beats[i]}" | "${beats[i + 1]}" (${check.reason})`
      );
    }
  }
});

// 24. Regression: Gemini 3.1 Flash Lite tier, targeted polish Subject-First + lighting, and final 7 beat splits
runTest('Registers Gemini 3.1 Flash Lite, syncs polish prompt lighting/framing, and protects final 7 splits', () => {
  assert.equal(resolveGeminiModelId('flash31lite'), 'gemini-3.1-flash-lite-preview');
  assert.deepEqual(getGeminiExecutionChain('flash31lite'), ['gemini-3.1-flash-lite-preview']);
  assert.equal(getGeminiModelDisplayName('gemini-3.1-flash-lite-preview'), 'Gemini 3.1 Flash Lite');

  const yachtReq: GenerateStoryRequest = {
    story: 'Then 23 years old, she woke inside the dark cabin.',
    characterStyle: 'PS1 retro low-poly 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible: yachtBible, styleProfile: yachtStyle } = normalizeCompactBible(
    {
      title: 'Tami Oldham Ashcraft',
      archetype: 'character_narrative',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'stormy blues and weathered wood',
      lighting: 'dim cabin lantern glow',
      era: '1983',
      setting: 'Yacht Cabin',
      worldStyle: 'PS1 retro low-poly 3D',
      cast: [],
      locations: [
        {
          id: 'yacht_cabin',
          name: 'Yacht Cabin',
          locationType: 'interior',
          visualLock: 'a flooded wooden yacht cabin',
          keyLightDirection: 'dim amber lantern glow from below',
          firstSceneIndex: 1,
        },
      ],
    },
    yachtReq
  );
  const yachtScenes = [
    {
      index: 4,
      narratorLine: 'Then 23 years old, she woke inside the dark cabin.',
      estimatedSeconds: 3.5,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Then 23 years old,',
          locationId: 'yacht_cabin',
          shotType: 'Medium Shot',
          imagePrompt: 'Low-poly 3D interior of a cabin under harsh overhead daylight. --ar 9:16',
          estimatedSeconds: 1.7,
        },
      ],
    },
  ];
  const polishPrompt = buildTargetedPolishPrompt(
    [
      {
        sceneIndex: 4,
        beatIndex: 1,
        code: 'duplicate_consecutive_beat',
        message: 'Contrast framing.',
      },
    ],
    yachtScenes,
    yachtBible,
    yachtStyle,
    '--ar 9:16'
  );
  assert.ok(polishPrompt.includes('SUBJECT-FIRST WITH EXPLICIT FRAMING'));
  assert.ok(polishPrompt.includes('[lighting: dim amber lantern glow from below]'));
  assert.ok(polishPrompt.includes('never invent outdoor daylight inside an interior'));

  const splitCases = [
    'Then 23 years old, she regained consciousness inside the dark cabin.',
    'Suffering from a severe head injury, she climbed up on deck.',
    'They rationed small spoonfuls of canned tuna every two days.',
    'Rescuers lowered an industrial water pump down the shaft.',
    'Shift foreman Luis Urzua kept all thirty-three men calm.',
    'They lifted the trapped men one by one to the surface.',
    'Engineers built a custom metal capsule narrow enough for the hole.',
  ];
  for (const sentence of splitCases) {
    const beats = splitSentenceIntoPhraseBeats(sentence);
    assert.ok(verifySceneBeatsJoinToNarration(sentence, beats).valid, `Exact narration lost on: ${sentence}`);
    for (let i = 0; i < beats.length - 1; i++) {
      const check = hasInvalidSplitEnding(beats[i], beats[i + 1]);
      assert.equal(
        check.invalid,
        false,
        `Bad split in "${sentence}" between "${beats[i]}" | "${beats[i + 1]}" (${check.reason})`
      );
    }
  }
});

// 25. Regression: random-story flag prevention + feedback validation helpers
runTest('Clamps firstSceneIndex across all scenes, strips photoreal/title-card leaks, ignores overhead sunlight contradiction, and validates feedback', () => {
  const req: GenerateStoryRequest = {
    story: 'A crew sailed south. Later Dr. Patel checked the radio in the cabin.',
    characterStyle: 'PS1 retro low-poly 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'Random Story Hardening',
      archetype: 'character_narrative',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'cold blue and steel gray',
      lighting: 'bright midday sunlight from directly above',
      era: '1972',
      setting: 'Antarctic Ice',
      worldStyle: 'PS1 retro low-poly 3D',
      cast: [
        {
          id: 'patel',
          name: 'Dr. Patel',
          role: 'Radio Officer',
          visualLock: 'Woman in a navy parka.',
          firstSceneIndex: 4,
        },
      ],
      locations: [
        {
          id: 'radio_cabin',
          name: 'Radio Cabin',
          locationType: 'interior',
          visualLock: 'a cramped wooden radio cabin',
          firstSceneIndex: 5,
        },
      ],
    },
    req,
    'A crew sailed south.',
    ['A crew sailed south.', 'Later Dr. Patel checked the radio cabin.', 'The storm cleared.']
  );

  // A. Multi-scene firstSceneIndex clamping
  assert.equal(bible.cast[0].firstSceneIndex, 2);
  assert.equal(bible.locations[0].firstSceneIndex, 2);

  // B. Auto-strip photoreal contamination on stylized styles
  const cleanedStylized = stripPhotorealContamination(
    'Close-up shot of a sailor, shot on 85mm with creamy bokeh, skin pores, and film grain, rendered in PS1 retro low-poly 3D.',
    'stylized_3d'
  );
  assert.ok(!/\b(?:85mm|bokeh|skin pores|film grain)\b/i.test(cleanedStylized), cleanedStylized);
  assert.ok(cleanedStylized.includes('PS1 retro low-poly 3D'));

  // C. Non-year space-separated "digital title card reads 1972" stripped cleanly
  const polished = validateAndPolishImageScenes(
    [
      {
        index: 1,
        narratorLine: 'On December 12, they set out.',
        estimatedSeconds: 2.5,
        beats: [
          {
            beatIndex: 1,
            textSpan: '',
            estimatedSeconds: 0,
            locationId: 'radio_cabin',
            shotType: 'Wide Shot',
            imagePrompt:
              'Wide eye-level shot of a wooden radio desk inside a cramped wooden radio cabin. A clean digital title card reads "1972". Rendered in PS1 retro low-poly 3D. --ar 9:16',
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'On December 12, they set out.',
        estimatedSeconds: 2.5,
        beats: [{ beatIndex: 1, textSpan: 'On December 12,', estimatedSeconds: 1.5 }],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16'
  );
  assert.ok(!/title card/i.test(polished[0].beats[0].imagePrompt), polished[0].beats[0].imagePrompt);

  // D. Overhead sunlight phrase must NOT falsely trigger camera_contradiction with low-angle
  const graph = buildSceneStateGraph({
    title: 'Endurance Test',
    totalDurationSeconds: 3,
    generationMode: 'image',
    styleProfile,
    characterSheet: {},
    locationSheet: {},
    storyBible: bible,
    scenes: [
      {
        index: 1,
        narratorLine: 'The ship sat trapped in pack ice.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'The ship sat trapped in pack ice.',
            locationId: 'radio_cabin',
            shotType: 'Wide Shot',
            cameraAngle: 'Low-Angle',
            imagePrompt:
              'Wide low-angle shot of the wooden hull trapped in sea ice under bright midday sunlight from directly above, rendered in PS1 retro low-poly 3D. --ar 9:16',
            estimatedSeconds: 3,
          },
        ],
      },
    ],
  });
  assert.equal(
    graph.anomalies.some((a) => a.code === 'camera_contradiction'),
    false,
    'Sunlight from directly above must not falsely flag camera_contradiction'
  );

  // E. Feedback message profanity filter and strict *-storyboard.md file validator
  assert.equal(validateFeedbackMessage('Scene 4 had a minor framing issue.').valid, true);
  assert.equal(validateFeedbackMessage('This app is total f*cking garbage.').valid, false);
  assert.equal(validateFeedbackMessage('Too short').valid, false);

  assert.equal(
    validateStoryboardMarkdownFile(
      { name: 'the-endurance-tiktok-image-storyboard.md', size: 1024 },
      `${STORYBOARD_HEADER_MARKER}\n## Scene 1`
    ).valid,
    true
  );
  assert.equal(
    validateStoryboardMarkdownFile(
      { name: 'random-notes.md', size: 512 },
      `${STORYBOARD_HEADER_MARKER}\n## Scene 1`
    ).valid,
    false
  );
  assert.equal(
    validateStoryboardMarkdownFile(
      { name: 'fake-storyboard.md', size: 512 },
      '# Totally unrelated markdown file'
    ).valid,
    false
  );
  assert.equal(
    validateStoryboardMarkdownFile(
      { name: 'huge-storyboard.md', size: MAX_STORYBOARD_FEEDBACK_BYTES + 1 },
      `${STORYBOARD_HEADER_MARKER}\n## Scene 1`
    ).valid,
    false
  );
});

// 26. Regression: dangling corner placement after non-year title-card strip + Penicillin / Microwave splits
runTest('Strips dangling corner phrase left after non-year title card and protects science splits', () => {
  const req: GenerateStoryRequest = {
    story: 'In 1945, Percy Spencer stood beside bulky electronic equipment.',
    characterStyle: 'PS1 retro low-poly 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'Microwave Accident',
      archetype: 'science_mechanism',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'industrial gray and warm amber',
      lighting: 'overhead fluorescent laboratory lighting',
      era: '1945',
      setting: 'Radar Lab',
      worldStyle: 'PS1 retro low-poly 3D',
      cast: [],
      locations: [
        { id: 'radar_lab', name: 'Radar Lab', locationType: 'interior', visualLock: 'a cluttered radar laboratory bench', firstSceneIndex: 1 },
      ],
    },
    req
  );

  const polished = validateAndPolishImageScenes(
    [
      {
        index: 2,
        narratorLine: 'During World War II, he worked beside bulky electronic equipment.',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 4,
            textSpan: '',
            estimatedSeconds: 0,
            locationId: 'radar_lab',
            shotType: 'Wide Shot',
            imagePrompt:
              'Wide eye-level shot of a cluttered radar laboratory bench with bulky electronic equipment. In the bottom corner, title-card lettering reads World War II. PS1 retro low-poly 3D. --ar 9:16',
          },
        ],
      },
    ],
    [
      {
        index: 2,
        narratorLine: 'During World War II, he worked beside bulky electronic equipment.',
        estimatedSeconds: 4,
        beats: [{ beatIndex: 4, textSpan: 'beside bulky electronic equipment.', estimatedSeconds: 2 }],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16'
  );
  const p = polished[0].beats[0].imagePrompt;
  assert.ok(!/bottom corner/i.test(p), `Dangling corner phrase should be stripped, got: ${p}`);
  assert.ok(p.includes('equipment, inside Radar Lab. PS1 retro low-poly 3D'), `Expected clean punctuation before style, got: ${p}`);

  const splitCases = [
    'The mold was secreting a chemical defense against bacteria.',
    'He reached for a peanut cluster bar inside his coat pocket.',
    'He stood right beside an active radar vacuum tube.',
    'The stray microwave radiation gently warmed the chocolate.',
  ];
  for (const sentence of splitCases) {
    const beats = splitSentenceIntoPhraseBeats(sentence);
    assert.ok(verifySceneBeatsJoinToNarration(sentence, beats).valid, `Exact narration lost on: ${sentence}`);
    for (let i = 0; i < beats.length - 1; i++) {
      const check = hasInvalidSplitEnding(beats[i], beats[i + 1]);
      assert.equal(
        check.invalid,
        false,
        `Bad split in "${sentence}" between "${beats[i]}" | "${beats[i + 1]}" (${check.reason})`
      );
    }
  }
});

// 27. Locked auto-embedded subtitles in Text-to-Image mode (9:16 & 16:9)
runTest('Embeds locked per-beat subtitle style before aspect flag when autoSubtitles is enabled', () => {
  const req: GenerateStoryRequest = {
    story: 'In 1842, a clockmaker adjusted the brass gear.',
    characterStyle: 'painterly oil illustration',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    autoSubtitles: true,
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'Subtitle Check',
      archetype: 'historical_documentary',
      artStyle: 'painterly oil illustration',
      colorPalette: 'warm brass and slate blue',
      lighting: 'soft harbor window light',
      era: '1842',
      setting: 'Clock Shop',
      worldStyle: 'painterly oil illustration',
      cast: [],
      locations: [{ id: 'shop', name: 'Clock Shop', locationType: 'interior', visualLock: 'a wooden workshop', firstSceneIndex: 1 }],
    },
    req
  );
  const sub916 = buildSubtitleStyleSpec('TikTok', '--ar 9:16');
  const sub169 = buildSubtitleStyleSpec('YouTube', '--ar 16:9');
  const planned = [
    {
      index: 1,
      narratorLine: 'A clockmaker adjusted the brass gear.',
      estimatedSeconds: 4,
      beats: [
        { beatIndex: 1, textSpan: 'A clockmaker adjusted', estimatedSeconds: 2 },
        { beatIndex: 2, textSpan: 'the brass gear.', estimatedSeconds: 2 },
      ],
    },
  ];
  const raw = [
    {
      index: 1,
      narratorLine: 'A clockmaker adjusted the brass gear.',
      estimatedSeconds: 4,
      beats: [
        { beatIndex: 1, textSpan: '', estimatedSeconds: 0, locationId: 'shop', shotType: 'Medium Shot', imagePrompt: 'Medium eye-level shot inside a wooden workshop, painterly oil illustration. --ar 9:16' },
        { beatIndex: 2, textSpan: '', estimatedSeconds: 0, locationId: 'shop', shotType: 'Close-Up', imagePrompt: 'Close-up high-angle shot of brass gears inside a wooden workshop, painterly oil illustration. --ar 9:16' },
      ],
    },
  ];

  const withSub916 = validateAndPolishImageScenes(raw, planned, bible, styleProfile, '--ar 9:16', sub916);
  const p1 = withSub916[0].beats[0].imagePrompt;
  const p2 = withSub916[0].beats[1].imagePrompt;
  assert.ok(p1.includes('Embedded subtitle overlay reading "A clockmaker adjusted"') && p1.includes('lower-middle safe zone') && p1.endsWith(' --ar 9:16'), p1);
  assert.ok(p2.includes('Embedded subtitle overlay reading "the brass gear."') && p2.includes('lower-middle safe zone') && p2.endsWith(' --ar 9:16'), p2);

  // Exact same locked style string across beats
  const style1 = p1.slice(p1.indexOf('" in ') + 5, p1.indexOf(' --ar 9:16'));
  const style2 = p2.slice(p2.indexOf('" in ') + 5, p2.indexOf(' --ar 9:16'));
  assert.equal(style1, style2);

  const withSub169 = validateAndPolishImageScenes(raw, planned, bible, styleProfile, '--ar 16:9', sub169);
  assert.ok(withSub169[0].beats[0].imagePrompt.includes('lower bottom third') && withSub169[0].beats[0].imagePrompt.endsWith(' --ar 16:9'));

  // Without subtitleSpec, prompts must NOT contain subtitle overlay text
  const withoutSub = validateAndPolishImageScenes(raw, planned, bible, styleProfile, '--ar 9:16');
  assert.ok(!/Embedded subtitle overlay/i.test(withoutSub[0].beats[0].imagePrompt));
});

// 28. Doubled article collapse & moral-analogy vignette locations rule
runTest('Collapses doubled articles cleanly and instructs Story Bible to add vignette locations for modern analogies', () => {
  const req: GenerateStoryRequest = {
    story: 'A fable ends with a modern analogy about a boss giving a day off.',
    characterStyle: 'hand-sculpted claymation',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
  };
  const { bible } = normalizeCompactBible(
    {
      title: 'The Egg Seller',
      archetype: 'moral_fable',
      artStyle: 'hand-sculpted claymation',
      colorPalette: 'warm ochre and slate',
      lighting: 'soft daylight',
      era: 'timeless fable',
      setting: 'Market Stall',
      worldStyle: 'hand-sculpted claymation',
      cast: [
        {
          id: 'egg_seller',
          name: 'The Egg Seller',
          role: 'Merchant',
          visualLock: 'Clay merchant in brown apron.',
          shortLock: 'Clay merchant.',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'market_stall',
          name: 'Market Stall',
          locationType: 'exterior',
          visualLock: 'a wooden stall',
          firstSceneIndex: 1,
        },
      ],
    },
    req
  );

  assert.equal(
    stripPromptMetaLeaksAndIds('The The Egg Seller pointed at the egg_seller stall and a a basket.', bible),
    'The Egg Seller pointed at the Egg Seller stall and a basket.'
  );
  // Preserves normal prose that does not double articles
  assert.equal(
    stripPromptMetaLeaksAndIds('The merchant handed the traveler an egg and a coin.', bible),
    'The merchant handed the traveler an egg and a coin.'
  );

  const biblePrompt = buildCompactBiblePrompt(req, [
    {
      index: 1,
      narratorLine: 'A boss gives you one day off.',
      estimatedSeconds: 3,
      beats: [{ beatIndex: 1, textSpan: 'A boss gives you one day off.', estimatedSeconds: 3 }],
    },
  ]);
  assert.ok(biblePrompt.includes('dedicated vignette locations'));
  assert.ok(biblePrompt.includes('modern analogies'));
});

// 29. Regression: Titan's Fall action staging, pregnancy/life-stage states, unfilmable abstractions, clone detection, and angle sync
runTest('Catches missing beat actions, infant adult-trait contradictions, unfilmable phrases, shot-agnostic clones, and syncs framing headers', () => {
  const titanReq: GenerateStoryRequest = {
    story: 'Cronus swallowed his children. Rhea became pregnant again and hid the infant Zeus.',
    characterStyle: 'stylized 3D epic animation',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
  };
  const { bible: titanBible, styleProfile: titanStyle } = normalizeCompactBible(
    {
      title: "The Titan's Fall",
      archetype: 'mythology_epic',
      artStyle: 'stylized 3D epic animation',
      colorPalette: 'cool slate stone, muted gold, and deep shadow',
      lighting: 'harsh overhead white light from above',
      era: 'ancient myth',
      setting: 'Palace Throne Room',
      worldStyle: 'stylized 3D epic animation',
      cast: [
        {
          id: 'cronus',
          name: 'Cronus',
          role: 'Titan King',
          visualLock: 'massive bearded king wearing dark bronze armor',
          shortLock: 'bearded king in dark armor',
          firstSceneIndex: 1,
        },
        {
          id: 'rhea',
          name: 'Rhea',
          role: 'Titan Queen',
          visualLock: 'regal woman wearing a white draped gown',
          shortLock: 'queen in white gown',
          firstSceneIndex: 1,
        },
        {
          id: 'zeus',
          name: 'Zeus',
          role: 'Young God',
          visualLock: 'young man with athletic build wearing a white tunic',
          shortLock: 'athletic young god',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'throne_room',
          name: 'Palace Throne Room',
          locationType: 'interior',
          visualLock: 'a vast stone hall with a jagged throne',
          keyLightDirection: 'harsh overhead white light from above',
          firstSceneIndex: 1,
        },
      ],
    },
    titanReq
  );

  // A. Verify prompt builders contain the upgraded rules
  const biblePrompt = buildCompactBiblePrompt(titanReq, [
    {
      index: 1,
      narratorLine: 'Rhea became pregnant and hid the infant.',
      estimatedSeconds: 3,
      beats: [{ beatIndex: 1, textSpan: 'Rhea became pregnant and hid the infant.', estimatedSeconds: 3 }],
    },
  ]);
  assert.ok(biblePrompt.includes('public vs. private rooms'));
  assert.ok(biblePrompt.includes('rounded belly beneath draped clothing'));
  assert.ok(biblePrompt.includes('named factions/groups'));

  const batchPrompt =
    buildImageBatchSystemInstruction(titanStyle, '--ar 9:16', titanBible) +
    '\n' +
    buildBatchPromptsRequest(
      [
        {
          index: 1,
          narratorLine: 'So Cronus swallowed his children.',
          estimatedSeconds: 3,
          beats: [{ beatIndex: 1, textSpan: 'So Cronus swallowed his children.', estimatedSeconds: 3 }],
        },
      ],
      titanBible,
      titanStyle,
      '--ar 9:16'
    );
  assert.ok(batchPrompt.includes('PG-13 camera-visible physical actions'));
  assert.ok(batchPrompt.includes('never leak adult traits onto infants/children'));

  // B. Verify continuity checker catches idle swallow, missing pregnancy, infant adult trait, abstraction, and shot-agnostic clone
  const flaggedScenes = [
    {
      index: 5,
      narratorLine: 'So Cronus swallowed his children.',
      estimatedSeconds: 3,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'So Cronus swallowed his children.',
          locationId: 'throne_room',
          shotType: 'Low-Angle Wide Shot',
          imagePrompt:
            'Wide low-angle shot of Cronus, a massive bearded king wearing dark bronze armor, in a vast stone hall with a jagged throne under harsh overhead white light from above, rendered in stylized 3D epic animation. --ar 9:16',
          estimatedSeconds: 3,
        },
      ],
    },
    {
      index: 6,
      narratorLine: 'When she became pregnant for the sixth time.',
      estimatedSeconds: 5,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'when she became pregnant',
          locationId: 'throne_room',
          shotType: 'Medium Shot',
          imagePrompt:
            'Medium eye-level shot of Rhea standing in a white draped gown inside a vast stone hall with a jagged throne under harsh overhead white light from above, rendered in stylized 3D epic animation. --ar 9:16',
          estimatedSeconds: 2.5,
        },
        {
          beatIndex: 2,
          textSpan: 'for the sixth time,',
          locationId: 'throne_room',
          shotType: 'Close-Up',
          imagePrompt:
            'Close-up eye-level shot of Rhea standing in a white draped gown inside a vast stone hall with a jagged throne under harsh overhead white light from above, rendered in stylized 3D epic animation. --ar 9:16',
          estimatedSeconds: 2.5,
        },
      ],
    },
    {
      index: 8,
      narratorLine: 'She hid the infant.',
      estimatedSeconds: 3,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'She hid the infant',
          locationId: 'throne_room',
          shotType: 'Medium Shot',
          imagePrompt:
            'Medium shot of Rhea cradling an infant with athletic build in a dim cave under blue moonlight, rendered in stylized 3D epic animation. --ar 9:16',
          estimatedSeconds: 3,
        },
      ],
    },
    {
      index: 10,
      narratorLine: 'As he believes his heir is gone.',
      estimatedSeconds: 3,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'as he believes his heir is gone.',
          locationId: 'throne_room',
          shotType: 'Medium Shot',
          imagePrompt:
            'Medium shot of Cronus sitting alone as he believes his heir is gone inside a vast stone hall, rendered in stylized 3D epic animation. --ar 9:16',
          estimatedSeconds: 3,
        },
      ],
    },
    {
      index: 17,
      narratorLine: 'And freed the Cyclopes.',
      estimatedSeconds: 3,
      beats: [
        {
          beatIndex: 4,
          textSpan: 'and freed the Cyclopes',
          locationId: 'throne_room',
          shotType: 'Wide Shot',
          imagePrompt:
            'Wide shot of Zeus motioning to giant figures chained to stone walls, rendered in stylized 3D epic animation. --ar 9:16',
          estimatedSeconds: 3,
        },
      ],
    },
  ];

  const issues = findImageContinuityIssues(flaggedScenes, titanBible);
  assert.ok(issues.some((i) => i.sceneIndex === 5 && i.code === 'missing_beat_action'), 'Should flag idle swallow beat');
  assert.ok(issues.some((i) => i.sceneIndex === 6 && i.beatIndex === 1 && i.code === 'missing_beat_action'), 'Should flag missing pregnancy visual');
  assert.ok(issues.some((i) => i.sceneIndex === 6 && i.beatIndex === 2 && i.code === 'duplicate_consecutive_beat'), 'Should flag shot-agnostic idle clone');
  assert.ok(issues.some((i) => i.sceneIndex === 8 && i.code === 'age_state_contradiction'), 'Should flag infant with athletic build');
  assert.ok(issues.some((i) => i.sceneIndex === 10 && i.code === 'unfilmable_abstraction'), 'Should flag "as he believes"');
  assert.ok(issues.some((i) => i.sceneIndex === 17 && i.code === 'missing_beat_action'), 'Should flag freeing without broken chains');

  // C. Verify targeted polish prompt addresses the new issue codes
  const polishPrompt = buildTargetedPolishPrompt(issues, flaggedScenes, titanBible, titanStyle, '--ar 9:16');
  assert.ok(polishPrompt.includes('Fix missing_beat_action'));
  assert.ok(polishPrompt.includes('Fix age_state_contradiction'));
  assert.ok(polishPrompt.includes('Fix unfilmable_abstraction'));

  // D. Verify clean staged versions produce zero false positives
  const cleanIssues = findImageContinuityIssues(
    [
      {
        index: 5,
        narratorLine: 'So Cronus swallowed his children.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'So Cronus swallowed his children.',
            locationId: 'throne_room',
            shotType: 'Wide Shot',
            imagePrompt:
              'Wide low-angle shot in Palace Throne Room of Cronus with his head tilted back and jaws wide open, lowering a glowing swaddled silhouette toward his mouth, rendered in stylized 3D epic animation. --ar 9:16',
            estimatedSeconds: 3,
          },
        ],
      },
      {
        index: 6,
        narratorLine: 'When she became pregnant for the sixth time.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'when she became pregnant',
            locationId: 'throne_room',
            shotType: 'Medium Shot',
            imagePrompt:
              'Medium side-profile shot in Palace Throne Room of Rhea visibly pregnant with a rounded belly beneath her draped white gown, cradling her stomach with both hands, rendered in stylized 3D epic animation. --ar 9:16',
            estimatedSeconds: 3,
          },
        ],
      },
      {
        index: 8,
        narratorLine: 'A bearded king holding a newborn.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'holding the newborn',
            locationId: 'throne_room',
            shotType: 'Medium Shot',
            imagePrompt:
              'Medium shot in Palace Throne Room of a bearded king holding a tiny swaddled newborn baby, rendered in stylized 3D epic animation. --ar 9:16',
            estimatedSeconds: 3,
          },
        ],
      },
      {
        index: 17,
        narratorLine: 'And freed the Cyclopes.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 4,
            textSpan: 'and freed the Cyclopes',
            locationId: 'throne_room',
            shotType: 'Wide Shot',
            imagePrompt:
              'Wide shot in Palace Throne Room of Zeus shattering iron chains in sparks as the towering one-eyed Cyclopes rise free, rendered in stylized 3D epic animation. --ar 9:16',
            estimatedSeconds: 3,
          },
        ],
      },
    ],
    titanBible
  );
  assert.equal(cleanIssues.length, 0, `Expected 0 issues on properly staged beats, got: ${JSON.stringify(cleanIssues)}`);

  // E. Verify validateAndPolishImageScenes syncs angle/shotType headers and fixes "sitting on a vast stone hall"
  const synced = validateAndPolishImageScenes(
    [
      {
        index: 14,
        narratorLine: 'Cronus sat in the hall.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Cronus sat in the hall.',
            estimatedSeconds: 3,
            locationId: 'throne_room',
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            imagePrompt:
              'Wide low-angle shot of Cronus sitting on a vast stone hall with a jagged throne, rendered in stylized 3D epic animation. --ar 9:16',
          },
        ],
      },
    ],
    [
      {
        index: 14,
        narratorLine: 'Cronus sat in the hall.',
        estimatedSeconds: 3,
        beats: [{ beatIndex: 1, textSpan: 'Cronus sat in the hall.', estimatedSeconds: 3 }],
      },
    ],
    titanBible,
    titanStyle,
    '--ar 9:16'
  );
  assert.equal(synced[0].beats[0].shotType, 'Wide Shot');
  assert.equal(synced[0].beats[0].cameraAngle, 'Low-Angle');
  assert.ok(synced[0].beats[0].imagePrompt.includes('sitting in a vast stone hall'));
});

// 30. Regression: Lighthouse Keeper's Legacy 7 stress-test fixes
runTest('Fixes hallucinated 1919 letterpress stamp, Harbor Harbor dedupe, windowless+window conflict, missing chains, newborn young-girl leak, legacy abstraction, and lowercase angle casing', () => {
  const lighthouseReq: GenerateStoryRequest = {
    story: 'In 1889, heavily pregnant Clara heard the bell. Three sailors were chained. On November 4, she gave birth to Mina.',
    characterStyle: 'Hand-painted 1990s studio gouache illustration',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
  };

  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: "The Lighthouse Keeper's Legacy",
      archetype: 'character_narrative',
      artStyle: 'Hand-painted 1990s studio gouache illustration',
      colorPalette: 'warm amber and slate shadows',
      lighting: 'soft candlelight',
      era: '1889',
      setting: 'Harbor Harbor Jail Cell',
      worldStyle: 'Hand-painted 1990s studio gouache illustration',
      cast: [
        {
          id: 'clara',
          name: 'Clara Clara',
          role: 'Lighthouse Keeper',
          visualLock: 'woman in a wool skirt',
          shortLock: 'woman in skirt',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'jail_cell',
          name: 'Harbor Harbor Jail Cell',
          locationType: 'interior',
          visualLock: 'a damp, windowless stone chamber with rusted iron bars',
          keyLightDirection: 'dull moonlight from a high barred window',
          firstSceneIndex: 1,
        },
      ],
      props: [
        {
          id: 'brass_compass',
          name: 'Brass Brass Compass',
          shortLock: 'an intact brass compass',
          firstSceneIndex: 1,
        },
      ],
    },
    lighthouseReq
  );

  // A. Doubled word dedupe & windowless+window contradiction cleanup
  assert.equal(bible.cast[0].name, 'Clara');
  assert.equal(bible.locations[0].name, 'Harbor Jail Cell');
  assert.equal(bible.props?.[0].name, 'Brass Compass');
  assert.ok(!/windowless/i.test(bible.locations[0].visualLock), `windowless should be removed, got: ${bible.locations[0].visualLock}`);

  // B. Prompt rules contain no copyable 1919/1942 years and include outerwear + heard-from-distance + no-rewind rules
  const biblePrompt = buildCompactBiblePrompt(lighthouseReq, [
    {
      index: 1,
      narratorLine: 'Clara threw on her heavy navy wool coat.',
      estimatedSeconds: 3,
      beats: [{ beatIndex: 1, textSpan: 'Clara threw on her heavy navy wool coat.', estimatedSeconds: 3 }],
    },
  ]);
  assert.ok(biblePrompt.includes('wearing/without headgear or outerwear'));
  assert.ok(biblePrompt.includes('do not mark "windowless" if keyLightDirection uses window light'));

  const batchPrompt =
    buildImageBatchSystemInstruction(styleProfile, '--ar 9:16', bible) +
    '\n' +
    buildBatchPromptsRequest(
      [
        {
          index: 1,
          narratorLine: 'On November 4, Clara gave birth.',
          estimatedSeconds: 3,
          beats: [{ beatIndex: 1, textSpan: 'On November 4,', estimatedSeconds: 3 }],
        },
      ],
      bible,
      styleProfile,
      '--ar 9:16'
    );
  assert.ok(!batchPrompt.includes('1919'), 'Rule 8 must not contain literal example year 1919');
  assert.ok(batchPrompt.includes("primary default, not a rigid lock"));
  assert.ok(batchPrompt.includes('documentary cutaways'));
  assert.ok(batchPrompt.includes('Never rewind an already-completed action'));

  // C. Hallucinated paper rectangle letterpress "1919" stripped & lowercase angle normalized to Title Case
  const polished = validateAndPolishImageScenes(
    [
      {
        index: 8,
        narratorLine: 'On November 4, Clara gave birth inside the cottage.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'On November 4,',
            estimatedSeconds: 3,
            locationId: 'jail_cell',
            shotType: 'Medium Shot',
            cameraAngle: 'low-angle',
            imagePrompt:
              'Medium shot of Clara resting near the warm hearth, featuring a weathered cream paper rectangle with bold serif letterpress lettering that reads 1919, rendered in Hand-painted 1990s studio gouache illustration. --ar 9:16',
          },
        ],
      },
    ],
    [
      {
        index: 8,
        narratorLine: 'On November 4, Clara gave birth inside the cottage.',
        estimatedSeconds: 3,
        beats: [{ beatIndex: 1, textSpan: 'On November 4,', estimatedSeconds: 3 }],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16'
  );
  assert.ok(!polished[0].beats[0].imagePrompt.includes('1919'), `Stray 1919 should be stripped, got: ${polished[0].beats[0].imagePrompt}`);
  assert.equal(polished[0].beats[0].cameraAngle, 'Low-Angle');

  // D. Continuity detectors catch stray_year_stamp, missing chains, newborn young-girl leak, and legacy abstraction
  const issues = findImageContinuityIssues(
    [
      {
        index: 3,
        narratorLine: 'Three trapped sailors were chained inside the cell.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Three trapped sailors were chained',
            locationId: 'jail_cell',
            shotType: 'Wide Shot',
            imagePrompt:
              'Wide shot of three wet sailors huddled behind rusted iron bars inside a damp stone cell, rendered in Hand-painted 1990s studio gouache illustration. --ar 9:16',
            estimatedSeconds: 3,
          },
        ],
      },
      {
        index: 8,
        narratorLine: 'On November 4, she tucked her daughter named Mina beside the compass.',
        estimatedSeconds: 6,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'On November 4,',
            locationId: 'jail_cell',
            shotType: 'Close-Up',
            imagePrompt:
              'Close-up of a weathered cream paper rectangle plaque displaying 1919 beside a hearth, rendered in Hand-painted 1990s studio gouache illustration. --ar 9:16',
            estimatedSeconds: 3,
          },
          {
            beatIndex: 5,
            textSpan: 'daughter named Mina,',
            locationId: 'jail_cell',
            shotType: 'Medium Shot',
            imagePrompt:
              'Medium shot of Clara cradling Mina, a young girl with dark hair wrapped in a soft white woolen blanket in her arms, rendered in Hand-painted 1990s studio gouache illustration. --ar 9:16',
            estimatedSeconds: 3,
          },
        ],
      },
      {
        index: 11,
        narratorLine: 'Her quiet courage still lives on.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 5,
            textSpan: 'still lives on.',
            locationId: 'jail_cell',
            shotType: 'Wide Shot',
            imagePrompt:
              'Wide shot of a wet cobblestone street symbolizing a legacy of courage that continues to persist, rendered in Hand-painted 1990s studio gouache illustration. --ar 9:16',
            estimatedSeconds: 3,
          },
        ],
      },
    ],
    bible
  );
  assert.ok(issues.some((i) => i.sceneIndex === 3 && i.code === 'missing_beat_action'), 'Should flag chained beat with no visible chains');
  assert.ok(issues.some((i) => i.sceneIndex === 8 && i.beatIndex === 1 && i.code === 'stray_year_stamp'), 'Should flag stray hallucinated 1919');
  assert.ok(issues.some((i) => i.sceneIndex === 8 && i.beatIndex === 5 && i.code === 'age_state_contradiction'), 'Should flag young girl wrapped as newborn');
  assert.ok(issues.some((i) => i.sceneIndex === 11 && i.code === 'unfilmable_abstraction'), 'Should flag symbolizing a legacy');

  const polishPrompt = buildTargetedPolishPrompt(issues, [], bible, styleProfile, '--ar 9:16');
  assert.ok(polishPrompt.includes('Fix stray_year_stamp'));
});

// 31. Regression: Archaeologist's Legacy 6 deeper pipeline fixes
runTest('Strips cardboard text 1934, stamps inline active states, flags omitted_state_lock, includes previous beat in polish prompt, auto-appends missing artStyle, and catches meta-time wording', () => {
  const req: GenerateStoryRequest = {
    story: 'In 1924, pregnant Nadia pulled on a leather harness. On March 12, she gave birth. Today, whenever a classmate lends a flashlight during a power outage.',
    characterStyle: 'Tactile stop-motion miniature diorama crafted from hand-sculpted matte clay figures',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
  };

  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: "The Archaeologist's Legacy",
      archetype: 'character_narrative',
      artStyle: 'Tactile stop-motion miniature diorama crafted from hand-sculpted matte clay figures',
      colorPalette: 'dusty ochre, slate stone, and warm lantern amber',
      lighting: 'warm practical lantern light',
      era: '1924',
      setting: 'Canvas Desert Tent',
      worldStyle: 'Tactile stop-motion miniature diorama crafted from hand-sculpted matte clay figures',
      cast: [
        {
          id: 'nadia',
          name: 'Nadia',
          role: 'Archaeologist',
          visualLock: 'woman in a linen shirt and khaki trousers',
          shortLock: 'woman in khaki trousers',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'tent',
          name: 'Canvas Desert Tent',
          locationType: 'interior',
          visualLock: 'a canvas expedition tent with lantern and desk',
          keyLightDirection: 'warm amber lantern light from the left',
          firstSceneIndex: 1,
        },
      ],
      stateChanges: [
        {
          castId: 'nadia',
          fromSceneIndex: 5,
          untilSceneIndex: 7,
          visibleChange: 'wearing a dusty ochre leather harness and brass headlamp',
        },
      ],
    },
    req
  );

  // A. Inline active states stamped directly on Scene header + cross-cut + power-outage rules
  const batchPrompt =
    buildImageBatchSystemInstruction(styleProfile, '--ar 9:16', bible) +
    '\n' +
    buildBatchPromptsRequest(
      [
        {
          index: 7,
          narratorLine: 'For four hours inside the dark tomb, Nadia struck the lock.',
          estimatedSeconds: 3,
          beats: [{ beatIndex: 1, textSpan: 'For four hours', estimatedSeconds: 3 }],
        },
      ],
      bible,
      styleProfile,
      '--ar 9:16'
    );
  assert.ok(batchPrompt.includes('Scene 7 [Active states: Nadia: wearing a dusty ochre leather harness and brass headlamp]'));
  assert.ok(batchPrompt.includes('without rapid alternating ping-pong (A -> B -> A -> B)'));
  assert.ok(batchPrompt.includes('overhead fluorescents and streetlights unlit'));
  assert.ok(!batchPrompt.includes('1934'));

  // B. Recycled cardboard "1934" stripped & missing artStyle auto-appended
  const polished = validateAndPolishImageScenes(
    [
      {
        index: 8,
        narratorLine: 'On March 12, Nadia gave birth inside the infirmary.',
        estimatedSeconds: 6,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'On March 12,',
            estimatedSeconds: 3,
            locationId: 'tent',
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            imagePrompt:
              'Medium shot of Nadia resting beside a glowing lantern on a wooden cot. A piece of recycled cardboard rests on the table, featuring the text 1934 in faded ochre Typewriter Serif font.',
          },
          {
            beatIndex: 2,
            textSpan: 'inside the infirmary,',
            estimatedSeconds: 3,
            locationId: 'tent',
            shotType: 'Wide Shot',
            cameraAngle: 'Eye-Level',
            imagePrompt: 'Wide shot of Nadia holding a tiny swaddled newborn inside the canvas expedition tent.',
          },
        ],
      },
    ],
    [
      {
        index: 8,
        narratorLine: 'On March 12, Nadia gave birth inside the infirmary.',
        estimatedSeconds: 6,
        beats: [
          { beatIndex: 1, textSpan: 'On March 12,', estimatedSeconds: 3 },
          { beatIndex: 2, textSpan: 'inside the infirmary,', estimatedSeconds: 3 },
        ],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16'
  );
  assert.ok(!polished[0].beats[0].imagePrompt.includes('1934'), `1934 should be stripped, got: ${polished[0].beats[0].imagePrompt}`);
  assert.ok(
    polished[0].beats[1].imagePrompt.includes('Tactile stop-motion miniature diorama'),
    `Missing artStyle should be auto-appended, got: ${polished[0].beats[1].imagePrompt}`
  );

  // C. Continuity detectors catch omitted_state_lock, cardboard 1934 stray_year_stamp, and "to represent four hours"
  const testScenes = [
    {
      index: 7,
      narratorLine: 'For four hours inside the tomb, Nadia snapped the chains and freed Tariq.',
      estimatedSeconds: 9,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'For four hours',
          locationId: 'tent',
          shotType: 'Medium Shot',
          imagePrompt:
            'Medium shot of Nadia wiping sweat from her brow to represent four hours of labor inside the tent, rendered in Tactile stop-motion miniature diorama. --ar 9:16',
          estimatedSeconds: 3,
        },
        {
          beatIndex: 5,
          textSpan: 'shattered the chains',
          locationId: 'tent',
          shotType: 'Close-Up',
          imagePrompt:
            'Close-up of Nadia snapping rusted iron chains apart in a burst of sparks, rendered in Tactile stop-motion miniature diorama. --ar 9:16',
          estimatedSeconds: 3,
        },
        {
          beatIndex: 6,
          textSpan: 'and freed Tariq',
          locationId: 'tent',
          shotType: 'Wide Shot',
          imagePrompt:
            'Wide shot of Nadia standing near shackled men inside the tent, rendered in Tactile stop-motion miniature diorama. --ar 9:16',
          estimatedSeconds: 3,
        },
      ],
    },
    {
      index: 8,
      narratorLine: 'On March 12,',
      estimatedSeconds: 3,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'On March 12,',
          locationId: 'tent',
          shotType: 'Close-Up',
          imagePrompt:
            'Close-up of a recycled cardboard scrap featuring the text 1934 in faded ochre font, rendered in Tactile stop-motion miniature diorama. --ar 9:16',
          estimatedSeconds: 3,
        },
      ],
    },
  ];

  const issues = findImageContinuityIssues(testScenes, bible);
  assert.ok(issues.some((i) => i.sceneIndex === 7 && i.beatIndex === 1 && i.code === 'omitted_state_lock'), 'Should flag dropped leather harness/headlamp');
  assert.ok(issues.some((i) => i.sceneIndex === 7 && i.beatIndex === 1 && i.code === 'unfilmable_abstraction'), 'Should flag "to represent four hours"');
  assert.ok(issues.some((i) => i.sceneIndex === 7 && i.beatIndex === 6 && i.code === 'missing_beat_action'), 'Should flag Beat 6 freeing without broken chains');
  assert.ok(issues.some((i) => i.sceneIndex === 8 && i.beatIndex === 1 && i.code === 'stray_year_stamp'), 'Should flag cardboard text 1934');

  // D. Targeted polish prompt includes Previous beat context so Beat 6 won't rewind Beat 5
  const polishPrompt = buildTargetedPolishPrompt(issues, testScenes, bible, styleProfile, '--ar 9:16');
  assert.ok(polishPrompt.includes('Previous beat (Beat 5, "shattered the chains")'));
  assert.ok(polishPrompt.includes('NEVER rewind an already-completed step'));
  assert.ok(polishPrompt.includes('Fix omitted_state_lock'));
});

// 32. Regression: Clockmaker's Hourglass torture-test fixes
runTest('Catches power-outage fluorescent lighting, motion blur/audio abstractions, over-shoulder casing, Overhead vs Eye-Level mismatch, and character-scoped omitted_state_lock', () => {
  const req: GenerateStoryRequest = {
    story: 'In 1889, Elena worked with Otto. Today, during a subway power outage, a commuter checks a watch.',
    characterStyle: 'Hand-painted gothic oil impasto on coarse linen canvas',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: "The Clockmaker's Hourglass",
      archetype: 'historical_mystery',
      artStyle: 'Hand-painted gothic oil impasto on coarse linen canvas',
      colorPalette: 'muted Prussian blue and tarnished brass',
      lighting: 'dramatic chiaroscuro lighting',
      era: '1889',
      setting: 'Prague Brass Workshop',
      worldStyle: 'Hand-painted gothic oil impasto on coarse linen canvas',
      cast: [
        {
          id: 'otto',
          name: 'Otto',
          role: 'Apprentice',
          visualLock: 'Twelve-year-old boy in a worn wool apron.',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'subway',
          name: 'Subway Car',
          locationType: 'interior',
          visualLock: 'a dim modern subway car interior',
          keyLightDirection: 'unlit ceiling tubes and phone glow from below',
          firstSceneIndex: 11,
        },
      ],
      stateChanges: [
        {
          castId: 'otto',
          fromSceneIndex: 8,
          untilSceneIndex: 8,
          visibleChange: 'covered in black coal soot and smudge marks',
        },
      ],
    },
    req
  );

  // A. Bible and batch rules cover power outages, companion animals, mid-scene lighting transitions, exit direction, and no prop teleporting
  const biblePrompt = buildCompactBiblePrompt(req, [
    { index: 1, narratorLine: req.story, estimatedSeconds: 5, beats: [{ beatIndex: 1, textSpan: req.story, estimatedSeconds: 5 }] },
  ]);
  assert.ok(biblePrompt.includes('blackout/outage locations unlit'));
  assert.ok(biblePrompt.includes('perched/held companion animals'));
  assert.ok(biblePrompt.includes('3-6 specific visual mistakes to avoid'));

  const batchPrompt =
    buildImageBatchSystemInstruction(styleProfile, '--ar 9:16', bible) +
    '\n' +
    buildBatchPromptsRequest(
      [{ index: 11, narratorLine: 'During a subway power outage,', estimatedSeconds: 3, beats: [{ beatIndex: 1, textSpan: 'subway power outage,', estimatedSeconds: 3 }] }],
      bible,
      styleProfile,
      '--ar 9:16'
    );
  assert.ok(batchPrompt.includes('keep subsequent scenes dark/unlit'));
  assert.ok(batchPrompt.includes('without teleporting historical props'));
  assert.ok(batchPrompt.includes('180-degree screen direction'));
  assert.ok(batchPrompt.includes('zero motion blur'));

  // B. Angle normalization: over-shoulder -> Over-the-Shoulder, and canonical Overhead synced to Wide eye-level shot
  const polished = validateAndPolishImageScenes(
    [
      {
        index: 11,
        narratorLine: 'Today, during a subway power outage, a commuter checks a wristwatch.',
        estimatedSeconds: 6,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Today,',
            estimatedSeconds: 3,
            locationId: 'subway',
            shotType: 'Medium Shot',
            cameraAngle: 'over-shoulder',
            imagePrompt:
              'Medium over-shoulder shot of a commuter holding a glowing phone inside a dark subway car with unlit overhead fluorescent tubes, rendered in Hand-painted gothic oil impasto on coarse linen canvas.',
          },
          {
            beatIndex: 2,
            textSpan: 'during a subway power outage,',
            estimatedSeconds: 3,
            locationId: 'subway',
            shotType: 'Wide Shot',
            cameraAngle: 'Overhead',
            imagePrompt:
              'Wide eye-level shot of commuters sitting under unlit overhead fluorescent tubes inside a stopped subway car, rendered in Hand-painted gothic oil impasto on coarse linen canvas.',
          },
        ],
      },
    ],
    [
      {
        index: 11,
        narratorLine: 'Today, during a subway power outage, a commuter checks a wristwatch.',
        estimatedSeconds: 6,
        beats: [
          { beatIndex: 1, textSpan: 'Today,', estimatedSeconds: 3 },
          { beatIndex: 2, textSpan: 'during a subway power outage,', estimatedSeconds: 3 },
        ],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16'
  );
  assert.equal(polished[0].beats[0].cameraAngle, 'Over-the-Shoulder');
  assert.equal(polished[0].beats[1].cameraAngle, 'Eye-Level');

  // C. Continuity checks: lighting_contradiction, broadened unfilmable_abstraction, and character-scoped omitted_state_lock
  const testScenes = [
    {
      index: 8,
      narratorLine: 'Hearing heavy boots thunder up the wooden staircase, she shoved Otto into the coal chute.',
      estimatedSeconds: 9,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Hearing heavy boots',
          locationId: 'subway',
          shotType: 'Medium Shot',
          imagePrompt:
            'Medium shot of wooden stairs as vibrations signify movement upward, rendered in Hand-painted gothic oil impasto on coarse linen canvas. --ar 9:16',
          estimatedSeconds: 3,
        },
        {
          beatIndex: 2,
          textSpan: 'thunder up the wooden staircase,',
          locationId: 'subway',
          shotType: 'Close-Up',
          imagePrompt:
            'Close-up of wooden floorboards creaking under an unseen presence on the landing, rendered in Hand-painted gothic oil impasto on coarse linen canvas. --ar 9:16',
          estimatedSeconds: 3,
        },
        {
          beatIndex: 4,
          textSpan: 'she shoved Otto into the coal chute',
          locationId: 'subway',
          shotType: 'Medium Shot',
          castIds: ['otto'],
          imagePrompt:
            'Medium shot of Otto sliding headfirst into a narrow iron chute wearing a clean wool apron, rendered in Hand-painted gothic oil impasto on coarse linen canvas. --ar 9:16',
          estimatedSeconds: 3,
        },
        {
          beatIndex: 6,
          textSpan: 'vanish into the soot.',
          locationId: 'subway',
          shotType: 'Wide Shot',
          imagePrompt:
            'Wide shot of an empty metal chute filled with dark coal soot and dust marks, rendered in Hand-painted gothic oil impasto on coarse linen canvas. --ar 9:16',
          estimatedSeconds: 3,
        },
      ],
    },
    {
      index: 11,
      narratorLine: 'During a subway power outage, a commuter checks a watch.',
      estimatedSeconds: 9,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'During a subway power outage,',
          locationId: 'subway',
          shotType: 'Wide Shot',
          imagePrompt:
            'Wide shot of a commuter standing under flickering overhead fluorescent tubes in a dark car, rendered in Hand-painted gothic oil impasto on coarse linen canvas. --ar 9:16',
          estimatedSeconds: 3,
        },
        {
          beatIndex: 2,
          textSpan: 'a commuter checks a watch.',
          locationId: 'subway',
          shotType: 'Medium Shot',
          imagePrompt:
            'Medium shot of commuters beneath unlit overhead fluorescent tubes lit by a warm phone glow, rendered in Hand-painted gothic oil impasto on coarse linen canvas. --ar 9:16',
          estimatedSeconds: 3,
        },
        {
          beatIndex: 4,
          textSpan: 'outlived an empire.',
          locationId: 'subway',
          shotType: 'Close-Up',
          imagePrompt:
            'Close-up of a wristwatch beside a train window where the train is a blur of motion representing the passage of history, rendered in Hand-painted gothic oil impasto on coarse linen canvas. --ar 9:16',
          estimatedSeconds: 3,
        },
      ],
    },
  ];

  const issues = findImageContinuityIssues(testScenes, bible);
  assert.ok(issues.some((i) => i.sceneIndex === 8 && i.beatIndex === 1 && i.code === 'unfilmable_abstraction'), 'Should flag "vibrations signify"');
  assert.ok(issues.some((i) => i.sceneIndex === 8 && i.beatIndex === 2 && i.code === 'unfilmable_abstraction'), 'Should flag "floorboards creaking" / "unseen presence"');
  assert.ok(issues.some((i) => i.sceneIndex === 8 && i.beatIndex === 4 && i.code === 'omitted_state_lock'), 'Should flag Otto missing coal soot even though Beat 6 empty chute mentions soot');
  assert.ok(issues.some((i) => i.sceneIndex === 11 && i.beatIndex === 1 && i.code === 'lighting_contradiction'), 'Should flag flickering overhead fluorescent tubes during power outage');
  assert.ok(!issues.some((i) => i.sceneIndex === 11 && i.beatIndex === 2 && i.code === 'lighting_contradiction'), 'Should NOT flag unlit overhead fluorescent tubes');
  assert.ok(issues.some((i) => i.sceneIndex === 11 && i.beatIndex === 4 && i.code === 'unfilmable_abstraction'), 'Should flag "blur of motion" / "representing the passage"');

  const polishPrompt = buildTargetedPolishPrompt(issues, testScenes, bible, styleProfile, '--ar 9:16');
  assert.ok(polishPrompt.includes('Fix lighting_contradiction'));
});

// 33. Regression: Live Round 1 Glassblower's Ledger torture-loop fixes
runTest('Replaces partial rendered-in style tails without doubling, dedupes overhead from above, catches teleported_prop, flags sameShot+sameAngle clones, and keeps active wearable states on Wide/Medium beats', () => {
  const req: GenerateStoryRequest = {
    story: 'In 1957, Marta hid a cobalt vial. Today, whenever a student checks notes during a blackout, few suspect what one hidden vial kept safe.',
    characterStyle:
      'Risograph print illustration on warm speckled kraft paper, halftone dot shading, slight ink misregistration, deep teal, vermilion red, and mustard yellow palette',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: "The Glassblower's Ledger",
      archetype: 'historical_mystery',
      artStyle:
        'Risograph print illustration on warm speckled kraft paper, halftone dot shading, slight ink misregistration, deep teal, vermilion red, and mustard yellow palette',
      colorPalette: 'deep teal, vermilion red, and mustard yellow',
      lighting: 'warm natural sunlight from upper-left',
      era: '1957',
      setting: 'Glassworks Workshop',
      worldStyle:
        'Risograph print illustration on warm speckled kraft paper, halftone dot shading, slight ink misregistration, deep teal, vermilion red, and mustard yellow palette',
      cast: [
        {
          id: 'marta',
          name: 'Marta Novak',
          role: 'Glassblower',
          visualLock: 'Young woman in a white linen shirt.',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'annex',
          name: 'Workshop Annex',
          locationType: 'interior',
          visualLock: 'a dark industrial glassworks annex',
          keyLightDirection: 'pulsing red furnace glow from lower-center',
          firstSceneIndex: 4,
        },
        {
          id: 'library',
          name: 'Campus Library',
          locationType: 'interior',
          visualLock: 'a dark modern campus library',
          keyLightDirection: 'unlit ceiling fixtures and phone glow',
          firstSceneIndex: 11,
        },
      ],
      props: [
        {
          id: 'cobalt_vial',
          name: 'Cobalt Vial',
          shortLock: 'A small cobalt blue glass vial sealed with black wax.',
          firstSceneIndex: 2,
        },
      ],
      stateChanges: [
        {
          castId: 'marta',
          fromSceneIndex: 2,
          untilSceneIndex: 9,
          visibleChange: 'wearing a heavy olive wool coat',
        },
      ],
    },
    req
  );

  // A. Partial trailing "rendered in Risograph print illustration..." is replaced cleanly instead of doubled, and "overhead ... from above" is deduped
  const polished = validateAndPolishImageScenes(
    [
      {
        index: 1,
        narratorLine: 'Luca stood nearby.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Luca stood nearby.',
            estimatedSeconds: 3,
            locationId: 'annex',
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            imagePrompt:
              'Medium eye-level shot of a boy standing under cool overhead diffuse light from above, rendered in Risograph print illustration with deep teal shadows and mustard yellow highlights.',
          },
        ],
      },
    ],
    [{ index: 1, narratorLine: 'Luca stood nearby.', estimatedSeconds: 3, beats: [{ beatIndex: 1, textSpan: 'Luca stood nearby.', estimatedSeconds: 3 }] }],
    bible,
    styleProfile,
    '--ar 9:16'
  );
  const outPrompt = polished[0].beats[0].imagePrompt;
  assert.equal((outPrompt.match(/rendered in risograph print/gi) || []).length, 1, `Should not double rendered-in tail: ${outPrompt}`);
  assert.ok(!/overhead\s+diffuse\s+light\s+from\s+above/i.test(outPrompt), `Should dedupe overhead ... from above: ${outPrompt}`);

  // B. Continuity checks: teleported_prop, sameShot+sameAngle clone, and per-beat wearable omitted_state_lock
  const testScenes = [
    {
      index: 3,
      narratorLine: 'Marta slid the glowing ledger sheets into her coat pocket.',
      estimatedSeconds: 6,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'sliding the glowing ledger sheets',
          locationId: 'annex',
          shotType: 'Close-Up',
          cameraAngle: 'Eye-Level',
          imagePrompt: 'Close-up of Marta Novak hands sliding glowing ledger sheets into her olive wool coat pocket. --ar 9:16',
          estimatedSeconds: 3,
        },
        {
          beatIndex: 2,
          textSpan: 'into her coat pocket.',
          locationId: 'annex',
          shotType: 'Close-Up',
          cameraAngle: 'Eye-Level',
          imagePrompt: 'Close-up of glowing ledger sheets tucked neatly inside the olive wool coat pocket of Marta Novak. --ar 9:16',
          estimatedSeconds: 3,
        },
      ],
    },
    {
      index: 7,
      narratorLine: 'Back inside the dark annex, Marta bolted the drain shut.',
      estimatedSeconds: 6,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Back inside the dark annex,',
          locationId: 'annex',
          shotType: 'Wide Shot',
          castIds: ['marta'],
          imagePrompt: 'Wide shot of Marta Novak wearing a heavy olive wool coat crouching on the floor. --ar 9:16',
          estimatedSeconds: 3,
        },
        {
          beatIndex: 2,
          textSpan: 'Marta bolted the drain shut.',
          locationId: 'annex',
          shotType: 'Medium Shot',
          castIds: ['marta'],
          imagePrompt: 'Medium shot of Marta Novak tightening iron bolts with a heavy wrench on the floor. --ar 9:16',
          estimatedSeconds: 3,
        },
      ],
    },
    {
      index: 11,
      narratorLine: 'Today, whenever a student checks notes during a blackout, few suspect what one hidden vial kept safe.',
      estimatedSeconds: 3,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'one hidden vial kept safe.',
          locationId: 'library',
          shotType: 'Close-Up',
          imagePrompt: 'Close-up of a small cobalt blue glass vial tucked into a wooden bookshelf inside the dark library. --ar 9:16',
          estimatedSeconds: 3,
        },
      ],
    },
  ];

  const issues = findImageContinuityIssues(testScenes, bible);
  assert.ok(issues.some((i) => i.sceneIndex === 3 && i.beatIndex === 2 && i.code === 'duplicate_consecutive_beat'), 'Should flag consecutive Close-Up Eye-Level clone');
  assert.ok(issues.some((i) => i.sceneIndex === 7 && i.beatIndex === 2 && i.code === 'omitted_state_lock'), 'Should flag Marta dropping olive wool coat on Medium Shot Beat 2');
  assert.ok(issues.some((i) => i.sceneIndex === 11 && i.beatIndex === 1 && i.code === 'teleported_prop'), 'Should flag 1957 Cobalt Vial teleported into Campus Library');

  const polishPrompt = buildTargetedPolishPrompt(issues, testScenes, bible, styleProfile, '--ar 9:16');
  assert.ok(polishPrompt.includes('Fix teleported_prop'));
});

// 34. Regression: 5-script 550-word live Gemini 3.1 Flash Lite torture suite fixes
runTest('Strips block-letters 2058 stray year, normalizes close-up/macro cameraAngle, clears chains-around-wrists false positive, and flags unnamed_aged_character', () => {
  const req: GenerateStoryRequest = {
    story: 'In 1648, Mireille Laurent worked at her loom. Thirty-four years later, graying Mireille returned.',
    characterStyle:
      'Gilded Byzantine mosaic icon painting with cracked gold-leaf tesserae, lapis lazuli, crimson cinnabar, and soot-black grout lines',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: "The Silk Weaver's Cipher",
      archetype: 'historical_mystery',
      artStyle: req.characterStyle,
      colorPalette: 'gold-leaf yellow, lapis lazuli, crimson cinnabar',
      lighting: 'warm sunlight from upper-left',
      era: '1648',
      setting: 'Stone Tapestry Hall',
      worldStyle: req.characterStyle,
      cast: [
        {
          id: 'mireille',
          name: 'Mireille Laurent',
          role: 'Master Weaver',
          visualLock: 'Woman in a saffron linen apron.',
          firstSceneIndex: 1,
        },
        {
          id: 'astrid',
          name: 'Astrid',
          role: 'Smith',
          visualLock: 'Woman in a wolf-pelt mantle.',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'hall',
          name: 'Tapestry Hall',
          locationType: 'interior',
          visualLock: 'a sunlit stone tapestry hall',
          keyLightDirection: 'warm sunlight from upper-left',
          firstSceneIndex: 1,
        },
      ],
    },
    req
  );

  const biblePrompt = buildCompactBiblePrompt(req, [
    { index: 1, narratorLine: req.story, estimatedSeconds: 4, beats: [{ beatIndex: 1, textSpan: req.story, estimatedSeconds: 4 }] },
  ]);
  assert.ok(biblePrompt.includes('set untilSceneIndex before time jumps or modern vignettes'));

  // A. Strips hallucinated "imperial block letters reading 2058" and replaces non-angle cameraAngle "close-up"/"macro"
  const polished = validateAndPolishImageScenes(
    [
      {
        index: 18,
        narratorLine: 'Thirty-four years later, sunlight bathed the long oak table.',
        estimatedSeconds: 6,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'long oak table',
            estimatedSeconds: 3,
            locationId: 'hall',
            shotType: 'Wide Shot',
            cameraAngle: 'close-up',
            imagePrompt:
              'Wide eye-level shot of a long oak table resting in the center of the archive hall as sunlight falls across its surface, revealing a set of imperial block letters reading 2058 in gold-leaf yellow on a black grout border, Gilded Byzantine mosaic icon painting with cracked gold-leaf tesserae, lapis lazuli, crimson cinnabar, and soot-black grout lines.',
          },
          {
            beatIndex: 2,
            textSpan: 'sunlight bathed',
            estimatedSeconds: 3,
            locationId: 'hall',
            shotType: 'Extreme Close-Up',
            cameraAngle: 'macro',
            imagePrompt:
              'Extreme close-up of woven golden silk knots on the oak table, Gilded Byzantine mosaic icon painting with cracked gold-leaf tesserae, lapis lazuli, crimson cinnabar, and soot-black grout lines.',
          },
        ],
      },
    ],
    [
      {
        index: 18,
        narratorLine: 'Thirty-four years later, sunlight bathed the long oak table.',
        estimatedSeconds: 6,
        beats: [
          { beatIndex: 1, textSpan: 'long oak table', estimatedSeconds: 3 },
          { beatIndex: 2, textSpan: 'sunlight bathed', estimatedSeconds: 3 },
        ],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16'
  );
  assert.ok(!polished[0].beats[0].imagePrompt.includes('2058'), `Should strip 2058, got: ${polished[0].beats[0].imagePrompt}`);
  assert.equal(polished[0].beats[0].cameraAngle, 'Eye-Level');
  assert.equal(polished[0].beats[1].cameraAngle, 'Eye-Level');

  // B. Detects unnamed_aged_character and stray block-letters 2058; does NOT falsely flag "chains around their wrists snap"
  const testScenes = [
    {
      index: 8,
      narratorLine: 'Freed from their shattered shackles, the sisters dug beneath the hearth.',
      estimatedSeconds: 3,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Freed from their shattered shackles,',
          locationId: 'hall',
          shotType: 'Wide Shot',
          imagePrompt: 'Wide eye-level shot of Astrid standing as the iron chains around their wrists snap and fall in jagged, broken fragments onto the floor. --ar 9:16',
          estimatedSeconds: 3,
        },
      ],
    },
    {
      index: 11,
      narratorLine: 'Thirty-four years later, a graying Mireille returned to the sunlit hall.',
      estimatedSeconds: 6,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'a graying Mireille returned',
          locationId: 'hall',
          shotType: 'Medium Shot',
          imagePrompt: 'Medium shot of a 64-year-old woman with silver-streaked hair wearing a dark wool gown inside the sunlit hall. --ar 9:16',
          estimatedSeconds: 3,
        },
        {
          beatIndex: 2,
          textSpan: 'to the sunlit hall.',
          locationId: 'hall',
          shotType: 'Wide Shot',
          imagePrompt: 'Wide eye-level shot of a table revealing imperial block letters reading 2058 in gold-leaf yellow. --ar 9:16',
          estimatedSeconds: 3,
        },
      ],
    },
  ];
  const issues = findImageContinuityIssues(testScenes, bible);
  assert.ok(!issues.some((i) => i.sceneIndex === 8 && i.code === 'missing_beat_action'), 'Should NOT falsely flag chains snapping around wrists');
  assert.ok(issues.some((i) => i.sceneIndex === 11 && i.beatIndex === 1 && i.code === 'unnamed_aged_character'), 'Should flag unnamed 64-year-old woman when narrator names Mireille');
  assert.ok(issues.some((i) => i.sceneIndex === 11 && i.beatIndex === 2 && i.code === 'stray_year_stamp'), 'Should flag imperial block letters reading 2058');

  const polishPrompt = buildTargetedPolishPrompt(issues, testScenes, bible, styleProfile, '--ar 9:16');
  assert.ok(polishPrompt.includes('Fix unnamed_aged_character'));
});

// Viral still-frame cinematography upgrade: mid-action pose, silhouette clarity, anchored eye gaze, foreground depth, and Story Adapter cues
runTest('Image batch, polish, Story Adapter, and rewrite prompts enforce mid-action staging, anchored gaze, and foreground depth without camera motion leaks', () => {
  const req: GenerateStoryRequest = {
    story: 'What if gravity reversed for ten seconds across the city?',
    characterStyle: 'Crisp editorial 3D illustration',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'Reverse Gravity',
      archetype: 'what_if_speculative',
      artStyle: 'Crisp editorial 3D illustration',
      colorPalette: 'steel blue and warm sunlit concrete',
      lighting: 'bright crisp daylight from upper-right',
      era: 'Contemporary',
      setting: 'Downtown Crosswalk',
      worldStyle: 'Crisp editorial 3D illustration',
      cast: [],
      locations: [
        {
          id: 'crosswalk',
          name: 'Downtown Crosswalk',
          locationType: 'exterior',
          visualLock: 'Wide city crosswalk framed by glass towers and streetlamps',
          firstSceneIndex: 1,
        },
      ],
    },
    req
  );

  const batchPrompt =
    buildImageBatchSystemInstruction(styleProfile, '--ar 9:16', bible) +
    '\n' +
    buildBatchPromptsRequest(
      [
        {
          index: 1,
          narratorLine: req.story,
          estimatedSeconds: 4,
          beats: [{ beatIndex: 1, textSpan: req.story, estimatedSeconds: 4 }],
        },
      ],
      bible,
      styleProfile,
      '--ar 9:16'
    );
  assert.ok(batchPrompt.includes('EXPRESSIVE FACIAL MICRO-CUES & GROUNDED GESTURES'));
  assert.ok(batchPrompt.includes('shoulder/torso lean'));
  assert.ok(batchPrompt.includes('explicit eye-gaze target'));
  assert.ok(batchPrompt.includes('subtle foreground depth'));
  assert.ok(batchPrompt.includes('zero camera motion verbs'));

  const coldOpenDir = buildBeatPatternDirective({
    sceneIndex: 1,
    beatIndex: 1,
    pattern: 'cold_open_anomaly',
    scaleTier: 'environment_wide',
    preferCutawayLocation: false,
  });
  const reactionDir = buildBeatPatternDirective({
    sceneIndex: 1,
    beatIndex: 2,
    pattern: 'everyman_reaction',
    scaleTier: 'everyman_reaction',
    preferCutawayLocation: false,
  });
  assert.ok(coldOpenDir.includes('mid-action') && coldOpenDir.includes('foreground depth'));
  assert.ok(reactionDir.includes('micro-expression') && reactionDir.includes('anchored eye gaze'));

  const rewritePrompt = buildSingleBeatRewritePrompt({
    result: {
      title: 'Reverse Gravity',
      totalDurationSeconds: 4,
      styleProfile,
      characterSheet: {},
      locationSheet: {},
      scenes: [],
      generationMode: 'image',
      storyBible: bible,
      timingSource: 'estimated',
    },
    scene: {
      index: 1,
      narratorLine: req.story,
      estimatedSeconds: 4,
      beats: [],
    },
    beat: {
      beatIndex: 1,
      textSpan: req.story,
      imagePrompt: 'Wide shot of crosswalk. --ar 9:16',
      estimatedSeconds: 4,
      shotType: 'Wide Shot',
      cameraAngle: 'Eye-Level',
    },
    prevBeat: null,
    nextBeat: null,
    format: 'short',
    instruction: 'Make it more dramatic',
  });
  assert.ok(rewritePrompt.includes('caught mid-action'));
  assert.ok(rewritePrompt.includes('anchored eye gaze'));
  assert.ok(rewritePrompt.includes('ZERO camera motion verbs'));
});

runTest('Round 1 Snyder torture fixes: strips trailing year from cast names, protects compound/verb/pronoun splits, polishes duplicate framing & articles, and enforces angle variety + peak poses', () => {
  const req: GenerateStoryRequest = {
    story: 'In 1918, Diana stood inside the shrine.',
    format: 'short',
    platform: 'tiktok',
    characterStyle: 'Gritty high-contrast cinematic still',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'The Hidden Shrine',
      archetype: 'mystery_thriller',
      artStyle: 'Gritty high-contrast cinematic still',
      colorPalette: 'slate blue and antique gold',
      lighting: 'cold torchlight from upper-left',
      era: '1918',
      setting: 'Ancient Shrine Interior',
      worldStyle: 'Gritty high-contrast cinematic still',
      cast: [
        {
          id: 'diana_1918',
          name: 'Diana 1918',
          role: 'Warrior',
          visualLock: 'Woman in bronze armor',
          shortLock: 'woman in bronze armor',
          firstSceneIndex: 1,
        },
        {
          id: 'agent_007',
          name: 'Agent 007',
          role: 'Spy',
          visualLock: 'Man in dark coat',
          shortLock: 'man in dark coat',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'shrine',
          name: 'Ancient Shrine Interior',
          locationType: 'interior',
          visualLock: 'a damp vaulted stone shrine',
          firstSceneIndex: 1,
        },
      ],
    },
    req
  );
  assert.equal(bible.cast[0].name, 'Diana');
  assert.equal(bible.cast[1].name, 'Agent 007');

  // Split guards caught in Round 1
  assert.equal(hasInvalidSplitEnding('Today, few visitors inside a sleek science', 'museum ever imagine').invalid, true);
  assert.equal(hasInvalidSplitEnding('Emergency amber lamps pulsed softly off dead', 'overhead ceiling tubes').invalid, true);
  assert.equal(hasInvalidSplitEnding('She brushed cobwebs off a hidden bronze relief etched', 'with a warning glyph').invalid, true);
  assert.equal(hasInvalidSplitEnding('behind thousands of silent parademon', 'silhouettes stretching far').invalid, true);
  assert.equal(hasInvalidSplitEnding('and she tightened', 'her grip on the golden Lasso').invalid, true);
  assert.equal(hasInvalidSplitEnding('Sparks exploded outward as it', 'crashed across the roof').invalid, true);
  // Valid sentence ending on "dead." still allowed
  assert.equal(hasInvalidSplitEnding('The lights went dead.', 'Then smoke drifted upward.').invalid, false);

  // Prose normalization on Image Mode
  const polished = validateAndPolishImageScenes(
    [
      {
        index: 1,
        narratorLine: 'Diana raised a shield.',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Diana raised a shield.',
            estimatedSeconds: 4,
            locationId: 'shrine',
            shotType: 'Wide Shot',
            cameraAngle: 'High-Angle',
            imagePrompt:
              'Wide Shot, High-Angle shot of Diana wearing a armored shield inside Ancient Shrine Interior interior under cold torchlight, Gritty high-contrast cinematic still.',
          },
        ],
      },
    ],
    [{ index: 1, narratorLine: 'Diana raised a shield.', estimatedSeconds: 4, beats: [{ beatIndex: 1, textSpan: 'Diana raised a shield.', estimatedSeconds: 4 }] }],
    bible,
    styleProfile,
    '--ar 9:16'
  );
  const p = polished[0].beats[0].imagePrompt;
  assert.ok(p.startsWith('Wide high-angle shot of'), `Got: ${p}`);
  assert.ok(p.includes('an armored shield'), `Got: ${p}`);
  assert.ok(!/Interior\s+interior/i.test(p), `Got: ${p}`);

  // Angle variety + peak pose directive in batch system instruction
  const batchPrompt =
    buildImageBatchSystemInstruction(styleProfile, '--ar 9:16', bible) +
    '\n' +
    buildBatchPromptsRequest(
      [{ index: 1, narratorLine: 'Diana stepped forward.', estimatedSeconds: 4, beats: [{ beatIndex: 1, textSpan: 'Diana stepped forward.', estimatedSeconds: 4 }] }],
      bible,
      styleProfile,
      '--ar 9:16'
    );
  assert.ok(batchPrompt.includes('never run 3+ Eye-Level shots in a row'));
  assert.ok(batchPrompt.includes('passive warm-up wording'));

  // Figurative "swallowed the horizon" must not trigger open-jaw missing_beat_action warning
  const figurativeIssues = findImageContinuityIssues(
    [
      {
        index: 1,
        narratorLine: 'Outside the cave, cold storm clouds swallowed the horizon.',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'swallowed the horizon',
            estimatedSeconds: 4,
            locationId: 'shrine',
            shotType: 'Wide Shot',
            cameraAngle: 'Low-Angle',
            imagePrompt:
              'Wide low-angle shot of dark storm clouds rolling across the distant ridge under cold moonlight, Gritty high-contrast cinematic still. --ar 9:16',
          },
        ],
      },
    ],
    bible
  );
  assert.equal(
    figurativeIssues.some((i) => i.code === 'missing_beat_action'),
    false,
    `Figurative "swallowed the horizon" should not flag open-jaw: ${JSON.stringify(figurativeIssues)}`
  );

  // Viral torture split guards: spongy, loose, shredded, hear
  assert.equal(hasInvalidSplitEnding('Months later, bone-building cells replace that spongy', 'collar with dense mineral tissue').invalid, true);
  assert.equal(hasInvalidSplitEnding('Parked cars, loose', 'glass, and vast walls of seawater').invalid, true);
  assert.equal(hasInvalidSplitEnding('while roaring winds shredded', 'steel bridges overhead.').invalid, true);
  assert.equal(hasInvalidSplitEnding('Keep walking straight until you hear', 'your own front door latch click open.').invalid, true);
  assert.ok(batchPrompt.includes('never carved or displayed on physical screens/walls/props'));
});

runTest('500-word torture regressions: subtitle directives never double on re-validation and unanchored/high-above stay joined', () => {
  const subtitleSpec = buildSubtitleStyleSpec('TikTok', '--ar 9:16');
  const req: GenerateStoryRequest = {
    story: 'What if gravity vanished for five seconds? Dry leaves lift above the streetlights.',
    format: 'short',
    platform: 'tiktok',
    characterStyle: 'Glossy 3D educational animation',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'Zero Gravity',
      archetype: 'what_if_speculative',
      artStyle: 'Glossy 3D educational animation',
      colorPalette: 'Vibrant blues and warm amber',
      lighting: 'Crisp daylight',
      era: '2026',
      setting: 'Sunny city avenue',
      worldStyle: 'Glossy 3D educational animation',
      locations: [
        {
          id: 'street',
          name: 'City Street',
          locationType: 'exterior',
          visualLock: 'wide asphalt avenue lined with glass towers and trees',
          moodTag: 'Crisp daylight',
        },
      ],
      cast: [],
      props: [],
    },
    req
  );
  const planned = [
    {
      index: 1,
      narratorLine: 'Dry leaves lift above the streetlights.',
      estimatedSeconds: 4,
      beats: [{ beatIndex: 1, textSpan: 'Dry leaves lift above the streetlights.', estimatedSeconds: 4 }],
    },
  ];
  const initialScenes = [
    {
      index: 1,
      narratorLine: 'Dry leaves lift above the streetlights.',
      estimatedSeconds: 4,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Dry leaves lift above the streetlights.',
          estimatedSeconds: 4,
          locationId: 'street',
          shotType: 'Low-Angle Wide Shot',
          cameraAngle: 'Low-Angle',
          imagePrompt:
            'Low-angle wide shot of dry maple leaves lifting into crisp blue air above tall streetlights, Glossy 3D educational animation.',
        },
      ],
    },
  ];

  const pass1 = validateAndPolishImageScenes(initialScenes, planned, bible, styleProfile, '--ar 9:16', subtitleSpec);
  const pass2 = validateAndPolishImageScenes(pass1, planned, bible, styleProfile, '--ar 9:16', subtitleSpec);
  const finalPrompt = pass2[0].beats[0].imagePrompt;
  const occurrences = (finalPrompt.match(/Embedded subtitle overlay reading/g) || []).length;
  assert.equal(occurrences, 1, `Expected exactly 1 subtitle directive after re-validation, got ${occurrences}: ${finalPrompt}`);

  assert.equal(hasInvalidSplitEnding('leaving unanchored', 'rainwater and topsoil').invalid, true);
  assert.equal(hasInvalidSplitEnding('and dry leaves high', 'above the streetlights.').invalid, true);
  assert.equal(hasInvalidSplitEnding('The paper kite flew high.', 'Then wind shifted east.').invalid, false);
});

runTest('Debt of Shadows audit regressions: style dedupe, framing normalization, concrete bible rules, lighting/spatial/sound/eye-run checks, and phrasal-verb splits', () => {
  // 1. Style word deduplication
  assert.equal(
    cleanStyleDescription('Retro low polygon pixelated graphics PS1-inspired graphics'),
    'Retro low polygon pixelated PS1-inspired graphics'
  );

  // 2. Story Bible & Batch Prompt concrete specificity + dynamic lighting + style-native surface rules
  const req: GenerateStoryRequest = {
    story:
      'In this town, every shadow belongs to the bank. By sunset, nobody leaves their house. The poor wear white paint and walk hunched over, praying the clouds stay thick. Then the bank locked its doors, turned off the streetlights, and started selling candles.',
    format: 'short',
    platform: 'tiktok',
    characterStyle: 'Retro low polygon pixelated graphics PS1-inspired graphics',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const biblePrompt = buildCompactBiblePrompt(req, [
    { index: 1, narratorLine: 'In this town, every shadow belongs to the bank.', estimatedSeconds: 3, beats: [{ beatIndex: 1, textSpan: 'In this town, every shadow belongs to the bank.', estimatedSeconds: 3 }] },
    { index: 2, narratorLine: 'By sunset, nobody leaves their house.', estimatedSeconds: 3, beats: [{ beatIndex: 1, textSpan: 'By sunset, nobody leaves their house.', estimatedSeconds: 3 }] },
  ]);
  assert.ok(/specific top\/bottom garments with exact colors/i.test(biblePrompt), 'Bible prompt must require concrete garment pieces/colors');
  assert.ok(/NO BAKED-IN POSES/i.test(biblePrompt), 'Bible prompt must ban baking temporary poses into cast visualLock');
  assert.ok(/recurring named factions or groups/i.test(biblePrompt), 'Bible prompt must require recurring faction cast entries');
  assert.ok(/Lock concrete physical hardware in each prop shortLock/i.test(biblePrompt), 'Bible prompt must require concrete prop hardware/material/display');

  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'The Debt of Shadows',
      archetype: 'what_if_speculative',
      artStyle: 'Retro low polygon pixelated graphics PS1-inspired graphics',
      colorPalette: 'Charcoal grey, amber lamp glow, chalk white',
      lighting: 'Neutral overcast town daylight',
      era: 'Timeless stylized town',
      setting: 'Shadow Debt Town Square',
      worldStyle: 'Retro low polygon pixelated PS1-inspired graphics',
      cast: [
        {
          id: 'townsfolk',
          name: 'Townsfolk',
          role: 'Residents',
          visualLock: 'Blocky low-poly figures wearing faded charcoal coats, brown canvas trousers, leather boots, and brass chest meters.',
          shortLock: 'blocky townsfolk in faded charcoal coats and brown trousers',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'town_square',
          name: 'Town Square',
          locationType: 'exterior',
          visualLock: 'Faceted low-poly cobblestone square with tall dark-iron streetlights and a stone bank facade.',
          shortLock: 'faceted cobblestone town square with dark-iron streetlights',
          keyLightDirection: 'Neutral overcast town daylight',
          firstSceneIndex: 1,
        },
        {
          id: 'glass_dome_int',
          name: 'Glass Dome Interior',
          locationType: 'interior',
          visualLock: 'Faceted marble floor beneath arched low-poly glass roof ribs.',
          shortLock: 'faceted marble hall under arched glass ribs',
          keyLightDirection: 'Soft omnidirectional diffused skylight',
          firstSceneIndex: 2,
        },
      ],
    },
    req
  );

  const batchPrompt =
    buildImageBatchSystemInstruction(styleProfile, '--ar 9:16', bible) +
    '\n' +
    buildBatchPromptsRequest(
      [
        {
          index: 1,
          narratorLine: 'By sunset, nobody leaves their house.',
          estimatedSeconds: 3,
          beats: [{ beatIndex: 1, textSpan: 'By sunset, nobody leaves their house.', estimatedSeconds: 3 }],
        },
      ],
      bible,
      styleProfile,
      '--ar 9:16'
    );
  assert.ok(/let explicit narration shifts .* override it cleanly/i.test(batchPrompt), 'Batch system instruction must include dynamic lighting override rule');
  assert.ok(/tactile surface cues native to/i.test(batchPrompt), 'Batch system instruction must include style-native surface rule');
  assert.ok(/sharp pattern-interrupt Close-Ups or Low-Angles on short pivot beats/i.test(batchPrompt), 'Batch system instruction must include short pivot pattern interrupt rule');

  // 3. Deterministic framing opener normalization in validateAndPolishImageScenes
  const polished = validateAndPolishImageScenes(
    [
      {
        index: 1,
        narratorLine: 'By sunset, nobody leaves their house.',
        estimatedSeconds: 6,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'By sunset,',
            estimatedSeconds: 2,
            locationId: 'town_square',
            shotType: 'Wide Shot',
            cameraAngle: 'Low-Angle',
            imagePrompt:
              'Wide shot from a low-angle of the dark-iron bank steps under warm amber sunset light, Retro low polygon pixelated PS1-inspired graphics. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'nobody leaves their house.',
            estimatedSeconds: 2,
            locationId: 'town_square',
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            imagePrompt:
              'Medium shot from an eye-level angle of a blocky citizen peeking past a wooden curtain, Retro low polygon pixelated PS1-inspired graphics. --ar 9:16',
          },
          {
            beatIndex: 3,
            textSpan: 'until dark.',
            estimatedSeconds: 2,
            locationId: 'town_square',
            shotType: 'Close-Up',
            cameraAngle: 'High-Angle',
            imagePrompt:
              'Close-Up from a high-angle of a brass chest meter dial glowing red, Retro low polygon pixelated PS1-inspired graphics. --ar 9:16',
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'By sunset, nobody leaves their house.',
        estimatedSeconds: 6,
        beats: [
          { beatIndex: 1, textSpan: 'By sunset,', estimatedSeconds: 2 },
          { beatIndex: 2, textSpan: 'nobody leaves their house.', estimatedSeconds: 2 },
          { beatIndex: 3, textSpan: 'until dark.', estimatedSeconds: 2 },
        ],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16'
  );
  assert.ok(/^Wide low-angle shot of /i.test(polished[0].beats[0].imagePrompt), polished[0].beats[0].imagePrompt);
  assert.ok(/^Medium eye-level shot of /i.test(polished[0].beats[1].imagePrompt), polished[0].beats[1].imagePrompt);
  assert.ok(/^Close-Up high-angle shot of /i.test(polished[0].beats[2].imagePrompt), polished[0].beats[2].imagePrompt);

  // 4. Continuity auditor detects streetlight shutoff lighting contradiction, sunset artificial overhead, spatial lock-paste, sound/meta/multi-step leaks, and 3x Eye-Level run
  const auditIssues = findImageContinuityIssues(
    [
      {
        index: 1,
        narratorLine: 'By sunset, nobody leaves their house.',
        estimatedSeconds: 6,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'By sunset,',
            estimatedSeconds: 2,
            locationId: 'town_square',
            shotType: 'Wide Shot',
            cameraAngle: 'Eye-Level',
            imagePrompt:
              'Wide eye-level shot of the cobblestone street under harsh artificial overhead lighting as gears are clicking into motion. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'nobody leaves their house',
            estimatedSeconds: 2,
            locationId: 'glass_dome_int',
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            imagePrompt:
              'Medium eye-level shot of a resident stepping firmly onto a pristine, smooth-surfaced interior room where time stands still. --ar 9:16',
          },
          {
            beatIndex: 3,
            textSpan: 'in the quiet square.',
            estimatedSeconds: 2,
            locationId: 'town_square',
            shotType: 'Close-Up',
            cameraAngle: 'Eye-Level',
            imagePrompt:
              'Close-Up eye-level shot of a brass meter dial with a loud crashing sound as bulbs flicker out one by one. --ar 9:16',
          },
        ],
      },
      {
        index: 2,
        narratorLine: 'Then the bank locked its doors, turned off the streetlights, and started selling candles.',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'turned off the streetlights,',
            estimatedSeconds: 4,
            locationId: 'town_square',
            shotType: 'Wide Shot',
            cameraAngle: 'High-Angle',
            imagePrompt:
              'Wide high-angle shot of the dark bank facade under harsh artificial overhead lighting. --ar 9:16',
          },
        ],
      },
    ],
    bible
  );

  assert.ok(
    auditIssues.some((i) => i.sceneIndex === 1 && i.beatIndex === 1 && i.code === 'lighting_contradiction'),
    `Expected sunset overhead lighting contradiction: ${JSON.stringify(auditIssues)}`
  );
  assert.ok(
    auditIssues.some((i) => i.sceneIndex === 2 && i.beatIndex === 1 && i.code === 'lighting_contradiction'),
    `Expected streetlight-shutoff overhead lighting contradiction: ${JSON.stringify(auditIssues)}`
  );
  assert.ok(
    auditIssues.some((i) => i.sceneIndex === 1 && i.beatIndex === 2 && i.code === 'spatial_grammar_glitch'),
    `Expected spatial_grammar_glitch: ${JSON.stringify(auditIssues)}`
  );
  assert.ok(
    auditIssues.some((i) => i.sceneIndex === 1 && i.beatIndex === 1 && i.code === 'unfilmable_abstraction'),
    `Expected sound leak "clicking into motion" flagged: ${JSON.stringify(auditIssues)}`
  );
  assert.ok(
    auditIssues.some((i) => i.sceneIndex === 1 && i.beatIndex === 2 && i.code === 'unfilmable_abstraction'),
    `Expected essay leak "time stands still" flagged: ${JSON.stringify(auditIssues)}`
  );
  assert.ok(
    auditIssues.some((i) => i.sceneIndex === 1 && i.beatIndex === 3 && i.code === 'unfilmable_abstraction'),
    `Expected sound/multi-step leak flagged: ${JSON.stringify(auditIssues)}`
  );
  assert.ok(
    auditIssues.some((i) => i.sceneIndex === 1 && i.beatIndex === 3 && i.code === 'repeated_angle_run'),
    `Expected 3 consecutive Eye-Level beats flagged: ${JSON.stringify(auditIssues)}`
  );

  // 5. Phrasal-verb split guards ("hunched over", "turned off")
  assert.equal(hasInvalidSplitEnding('The poor wear white paint and walk hunched', 'over, praying the clouds stay thick.').invalid, true);
  assert.equal(hasInvalidSplitEnding('Then the bank locked its doors, turned', 'off the streetlights, and started selling candles.').invalid, true);
  const shadowBeats = splitSentenceIntoPhraseBeats('The poor wear white paint and walk hunched over, praying the clouds stay thick.');
  assert.ok(
    shadowBeats.every((b) => !/\bhunched$/i.test(b.trim())),
    `Must not split "hunched || over", got: ${JSON.stringify(shadowBeats)}`
  );
});

runTest('Mina Choice 191-word torture regressions: IBM 1401 non-year, no double style tail, facial CU lower-body skip, ongoing-night/morning lighting checks, introspection leak, and 5 splits', () => {
  const req: GenerateStoryRequest = {
    story: 'In 1927, Mina guarded an IBM 1401 brass ledger.',
    format: 'short',
    platform: 'tiktok',
    characterStyle: 'Retro low-poly PS1 pixelated graphics style with hand-painted dithering graphics',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: "Mina's Choice",
      archetype: 'character_narrative',
      artStyle: 'Retro low-poly PS1 pixelated graphics style with hand-painted dithering graphics',
      colorPalette: 'Muted slate and yellow',
      lighting: 'Neutral daylight',
      era: '1927',
      setting: 'Observatory town',
      worldStyle: 'Retro low-poly PS1 pixelated style with hand-painted dithering graphics',
      cast: [
        {
          id: 'mina_14',
          name: 'Mina (age 14)',
          role: 'Protagonist',
          visualLock: 'Fourteen-year-old Mina in a grey linen dress.',
          shortLock: 'fourteen-year-old Mina in a grey linen dress',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        { id: 'vault', name: 'Iron Vault', locationType: 'interior', visualLock: 'cramped iron chamber', firstSceneIndex: 1 },
        { id: 'dome', name: 'Glass Dome', locationType: 'interior', visualLock: 'faceted glass dome interior', firstSceneIndex: 1 },
      ],
      stateChanges: [
        {
          castId: 'mina_14',
          fromSceneIndex: 5,
          untilSceneIndex: 9,
          visibleChange: 'red cloth bandage wrapped around right ankle',
        },
      ],
    },
    req
  );

  // 1 & 2. IBM 1401 must NOT become yearStamp 1401, and partial "in a retro low-poly PS1 pixelated style" tail must NOT double
  const polished = validateAndPolishImageScenes(
    [
      {
        index: 3,
        narratorLine: 'Tall Glass Wardens recorded every debt beside an IBM 1401 brass ledger.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'beside an IBM 1401 brass ledger.',
            estimatedSeconds: 3,
            locationId: 'vault',
            shotType: 'Medium Shot',
            cameraAngle: 'Over-the-Shoulder',
            imagePrompt:
              'Medium over-the-shoulder shot of a Warden opening a brass ledger in a retro low-poly PS1 pixelated style. --ar 9:16',
          },
        ],
      },
    ],
    [
      {
        index: 3,
        narratorLine: 'Tall Glass Wardens recorded every debt beside an IBM 1401 brass ledger.',
        estimatedSeconds: 3,
        beats: [{ beatIndex: 1, textSpan: 'beside an IBM 1401 brass ledger.', estimatedSeconds: 3 }],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16'
  );
  const p = polished[0].beats[0];
  assert.equal(p.yearStamp, undefined, `IBM 1401 must not emit yearStamp 1401`);
  assert.ok(!/Title-card lettering reads "1401"/i.test(p.imagePrompt), `Must not stamp 1401: ${p.imagePrompt}`);
  const ps1Matches = p.imagePrompt.match(/retro low-poly ps1 pixelated style/gi) || [];
  assert.equal(ps1Matches.length, 1, `Expected single non-doubled style tail, got ${ps1Matches.length}: ${p.imagePrompt}`);

  // 3, 4, 5 & 7. Facial CU skips ankle bandage check; midnight->candle sunlight reversion caught; morning-vs-afternoon caught; introspection leak caught
  const issues = findImageContinuityIssues(
    [
      {
        index: 7,
        narratorLine: 'From inside her timber cottage, she heard a loud crashing sound as the Wardens turned off the streetlights.',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'From inside her timber cottage,',
            estimatedSeconds: 2,
            locationId: 'vault',
            shotType: 'Medium Shot',
            cameraAngle: 'High-Angle',
            imagePrompt: 'Medium high-angle shot of fourteen-year-old Mina in her grey dress with a red cloth bandage on her ankle in candlelight. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'she heard a loud crashing sound',
            estimatedSeconds: 2,
            locationId: 'vault',
            shotType: 'Close-Up',
            cameraAngle: 'Low-Angle',
            castIds: ['mina_14'],
            imagePrompt: 'Close-up low-angle shot of fourteen-year-old Mina with dark hair, eyes widened and cheekbones lit by soft candlelight. --ar 9:16',
          },
        ],
      },
      {
        index: 9,
        narratorLine: 'Then Mina stepped inside the glass observatory dome and lit one tallow candle.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'stepped inside the glass observatory dome,',
            estimatedSeconds: 3,
            locationId: 'dome',
            shotType: 'Wide Shot',
            cameraAngle: 'Eye-Level',
            castIds: ['mina_14'],
            imagePrompt: 'Wide eye-level shot of fourteen-year-old Mina with her red ankle bandage as the sun casts long amber beams across the dome in the late sun. --ar 9:16',
          },
        ],
      },
      {
        index: 10,
        narratorLine: 'Forty years later, elderly Mina stood in the bright morning sun.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'in the bright morning sun.',
            estimatedSeconds: 3,
            locationId: 'dome',
            shotType: 'Medium Shot',
            cameraAngle: 'Low-Angle',
            imagePrompt: 'Medium low-angle shot of fifty-four-year-old Mina gazing toward the bright afternoon sun, reflecting on a deep, hidden memory. --ar 9:16',
          },
        ],
      },
    ],
    bible
  );

  assert.equal(
    issues.some((i) => i.sceneIndex === 7 && i.code === 'omitted_state_lock'),
    false,
    `Face Close-Up must not falsely require ankle bandage when Medium shot shows it: ${JSON.stringify(issues)}`
  );
  assert.ok(
    issues.some((i) => i.sceneIndex === 9 && i.beatIndex === 1 && i.code === 'lighting_contradiction'),
    `Ongoing-night Scene 9 reverting to late sun must be flagged: ${JSON.stringify(issues)}`
  );
  assert.ok(
    issues.some((i) => i.sceneIndex === 10 && i.beatIndex === 1 && i.code === 'lighting_contradiction'),
    `Morning-sun Scene 10 using afternoon sun must be flagged: ${JSON.stringify(issues)}`
  );
  assert.ok(
    issues.some((i) => i.sceneIndex === 10 && i.beatIndex === 1 && i.code === 'unfilmable_abstraction'),
    `Introspection/hidden memory leak must be flagged: ${JSON.stringify(issues)}`
  );

  // 6. All 5 newly uncovered beat-split guards
  assert.equal(hasInvalidSplitEnding('pulled on a heavy yellow oilskin', 'raincoat as a black crow perched').invalid, true);
  assert.equal(hasInvalidSplitEnding('she heard a loud', 'crashing sound outside').invalid, true);
  assert.equal(hasInvalidSplitEnding('a wave of collective', 'unease gripped the crowd').invalid, true);
  assert.equal(hasInvalidSplitEnding('as time stood', 'still in the pitch dark.').invalid, true);
  assert.equal(hasInvalidSplitEnding('and she tore', 'her ankle on jagged stone').invalid, true);
});

runTest('Harbor Keeper 500-word 2D cel-animation torture test fixes (style guidance, month/day card, audio leak, forearm CU, 9 splits)', () => {
  const req: GenerateStoryRequest = {
    story: 'In 1938, Tomas tended the lantern.',
    format: 'short',
    platform: 'tiktok',
    characterStyle: '1990s hand-drawn cel animation with muted watercolor backgrounds',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
    modelQuality: 'flash31lite',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'The Harbor Keeper',
      artStyle: '1990s hand-drawn cel animation with muted watercolor backgrounds',
      colorPalette: 'slate blue, muted ochre, weathered granite',
      lighting: 'overcast coastal light',
      cast: [
        {
          id: 'tomas',
          name: 'Tomas',
          role: 'Protagonist',
          visualLock: 'Thirty-eight-year-old Tomas in a heavy olive waxed parka.',
          shortLock: 'Tomas in a heavy olive waxed parka',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'harbor',
          name: 'Granite Harbor',
          locationType: 'exterior',
          visualLock: 'wet granite seawall beside mist-shrouded waters',
          firstSceneIndex: 1,
        },
      ],
      stateChanges: [
        {
          castId: 'tomas',
          fromSceneIndex: 8,
          untilSceneIndex: 17,
          visibleChange: 'white linen cloth bandage wrapped around his left forearm',
        },
      ],
    },
    req
  );

  // 1. Style-native surface guidance for 2D cel animation forbids PS1 jargon; PS1 still gets PS1 jargon
  const celGuidance = buildStyleNativeSurfaceGuidance(styleProfile.artStyle, styleProfile.styleFamily);
  assert.ok(/hand-inked|cel-shaded|watercolor/i.test(celGuidance), `Expected 2D cel guidance: ${celGuidance}`);
  const ps1Guidance = buildStyleNativeSurfaceGuidance('retro low-poly PS1 pixelated style', 'stylized_3d');
  assert.ok(/faceted polygon edges/i.test(ps1Guidance), `Expected PS1 guidance: ${ps1Guidance}`);

  const batchPrompt =
    buildImageBatchSystemInstruction(styleProfile, '--ar 9:16', bible) +
    '\n' +
    buildBatchPromptsRequest(
      [
        {
          index: 1,
          narratorLine: 'In 1938, Tomas tended the lantern.',
          estimatedSeconds: 3,
          beats: [{ beatIndex: 1, textSpan: 'In 1938, Tomas tended the lantern.', estimatedSeconds: 3 }],
        },
      ],
      bible,
      styleProfile,
      '--ar 9:16'
    );
  assert.ok(batchPrompt.includes('tactile surface cues native to'), 'Batch system instruction must inject style-native surface cues');
  assert.ok(
    batchPrompt.includes('clean hand-inked outlines'),
    '2D cel animation batch system instruction must inject 2D cel-shaded surface guidance'
  );

  // 2. Month/day title-card overlay on "On March 14," is stripped deterministically
  const polished = validateAndPolishImageScenes(
    [
      {
        index: 4,
        narratorLine: 'On March 14, Tomas pulled on a heavy olive waxed parka.',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'On March 14,',
            estimatedSeconds: 2,
            locationId: 'harbor',
            shotType: 'Wide Shot',
            cameraAngle: 'Eye-Level',
            imagePrompt:
              'Wide eye-level shot of the wet granite seawall under overcast skies as a crisp foreground graphic title-card overlay lettering reads March 14 in Typewriter serif font on a transparent black ink plate, rendered in 1990s hand-drawn cel animation with muted watercolor backgrounds style. --ar 9:16',
          },
        ],
      },
    ],
    [
      {
        index: 4,
        narratorLine: 'On March 14, Tomas pulled on a heavy olive waxed parka.',
        estimatedSeconds: 4,
        beats: [{ beatIndex: 1, textSpan: 'On March 14,', estimatedSeconds: 2 }],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16'
  );
  assert.equal(polished[0].beats[0].yearStamp, undefined, 'March 14 must not emit a yearStamp');
  assert.ok(
    !/title[-\s]card|March 14/i.test(polished[0].beats[0].imagePrompt),
    `Expected March 14 title-card overlay to be stripped: ${polished[0].beats[0].imagePrompt}`
  );

  // 3, 4 & 5. Auditor flags retro-3D bleed on 2D cel, month/day title card, audio leak, and skips forearm bandage on face-only CU
  const issues = findImageContinuityIssues(
    [
      {
        index: 4,
        narratorLine: 'On March 14, Tomas listened inside the lighthouse.',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'On March 14,',
            estimatedSeconds: 2,
            locationId: 'harbor',
            shotType: 'Wide Shot',
            cameraAngle: 'High-Angle',
            imagePrompt:
              'Wide high-angle shot of the wet granite pier with pixelated textures and dithered shadows as title-card overlay lettering reads "March 14" in 1990s hand-drawn cel animation style. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'Tomas listened inside the lighthouse.',
            estimatedSeconds: 2,
            locationId: 'harbor',
            shotType: 'Medium Shot',
            cameraAngle: 'Low-Angle',
            imagePrompt:
              'Medium low-angle shot of Tomas as he listens to the sound of heavy iron boots climbing the stone stairwell in 1990s hand-drawn cel animation style. --ar 9:16',
          },
        ],
      },
      {
        index: 10,
        narratorLine: 'Then silence.',
        estimatedSeconds: 2,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Then silence.',
            estimatedSeconds: 2,
            locationId: 'harbor',
            shotType: 'Close-Up',
            cameraAngle: 'Eye-Level',
            castIds: ['tomas'],
            imagePrompt:
              'Close-up eye-level shot of Tomas with furrowed eyebrows, tight jaw, and darting eyes beside a speckled barn owl perched on his right shoulder in 1990s hand-drawn cel animation style. --ar 9:16',
          },
        ],
      },
    ],
    bible
  );

  assert.ok(
    issues.some((i) => i.sceneIndex === 4 && i.beatIndex === 1 && i.code === 'style_contamination'),
    `Expected retro-3D style_contamination on 2D cel animation: ${JSON.stringify(issues)}`
  );
  assert.ok(
    issues.some((i) => i.sceneIndex === 4 && i.beatIndex === 1 && i.code === 'stray_year_stamp'),
    `Expected stray_year_stamp on March 14 title-card overlay: ${JSON.stringify(issues)}`
  );
  assert.ok(
    issues.some((i) => i.sceneIndex === 4 && i.beatIndex === 2 && i.code === 'unfilmable_abstraction'),
    `Expected unfilmable_abstraction on "listens to the sound of": ${JSON.stringify(issues)}`
  );
  assert.equal(
    issues.some((i) => i.sceneIndex === 10 && i.beatIndex === 1 && i.code === 'omitted_state_lock'),
    false,
    `Face-only Close-Up must not falsely require left forearm bandage: ${JSON.stringify(issues)}`
  );

  const polishPrompt = buildTargetedPolishPrompt(issues, [], bible, styleProfile, '--ar 9:16');
  assert.ok(
    polishPrompt.includes('Fix repeated_angle_run'),
    'Targeted polish prompt must include explicit repeated_angle_run instructions'
  );

  // 6. All 9 newly uncovered beat-split guards from the 500-word Harbor Keeper script
  assert.equal(hasInvalidSplitEnding('pulled on a heavy olive', 'waxed parka before stepping outside').invalid, true);
  assert.equal(hasInvalidSplitEnding('as a speckled', 'barn owl landed on his shoulder').invalid, true);
  assert.equal(hasInvalidSplitEnding('as she bolted', 'the heavy oak hatch shut.').invalid, true);
  assert.equal(hasInvalidSplitEnding('Tomas walked bent over along', 'the wet granite seawall').invalid, true);
  assert.equal(hasInvalidSplitEnding('a massive storm', 'wave cracked the seawall').invalid, true);
  assert.equal(hasInvalidSplitEnding('on the rebuilt', 'dry granite pier at dawn').invalid, true);
  assert.equal(hasInvalidSplitEnding('wearing a clean', 'grey surveyor coat,').invalid, true);
  assert.equal(hasInvalidSplitEnding('inside a locked', 'museum glass case.').invalid, true);
  assert.equal(hasInvalidSplitEnding('they carry the same', 'steady resolve down the aisle.').invalid, true);
  assert.equal(hasInvalidSplitEnding('pulled on a heavy olive waxed', 'parka as a speckled barn owl').invalid, true);
  assert.equal(hasInvalidSplitEnding('At noon under thick grey overcast', 'clouds, Tomas walked').invalid, true);
  assert.equal(hasInvalidSplitEnding('the speckled barn', 'owl burst upward').invalid, true);
});

runTest('Stop-Motion dual-mode torture fixes: Leica 1932 non-year, Nora Young fake-surname cleanup, older woman flag, sense of authority, and 10 splits', () => {
  const req: GenerateStoryRequest = {
    story: 'In 1946, twelve-year-old Nora tucked a Leica 1932 rangefinder inside her satchel.',
    format: 'short',
    platform: 'tiktok',
    characterStyle: 'Stop-motion miniature claymation with hand-sculpted felt textures and tactile matte props style',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
    modelQuality: 'flash31lite',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: "The Night Switchman's Signal",
      artStyle: 'Stop-motion miniature claymation with hand-sculpted felt textures and tactile matte props style',
      colorPalette: 'ochre, cobalt, charcoal',
      lighting: 'soft practical lamp light',
      cast: [
        {
          id: 'nora_young',
          name: 'Nora (Youth)',
          role: 'Protagonist',
          visualLock: 'Twelve-year-old Nora in a faded ochre wool cape.',
          shortLock: 'twelve-year-old Nora in an ochre cape',
          firstSceneIndex: 1,
        },
        {
          id: 'nora_senior',
          name: 'Nora (Senior)',
          role: 'Protagonist',
          visualLock: 'Fifty-eight-year-old Nora with silver-streaked hair and a brass monocle.',
          shortLock: 'fifty-eight-year-old Nora with brass monocle',
          firstSceneIndex: 16,
        },
      ],
      locations: [
        {
          id: 'tower',
          name: 'Brick Signal Tower',
          locationType: 'exterior',
          visualLock: 'weathered red brick signal tower beside railway tracks',
          firstSceneIndex: 1,
        },
      ],
    },
    req
  );

  // 1 & 2. Leica 1932 must NOT become yearStamp 1932, and "Nora Young" / "nora_young" must clean cleanly to "Nora"
  const polished = validateAndPolishImageScenes(
    [
      {
        index: 2,
        narratorLine: 'At bright morning sunrise, Nora tucked a Leica 1932 rangefinder inside her satchel.',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'beside a Leica 1932 rangefinder',
            estimatedSeconds: 2,
            locationId: 'tower',
            shotType: 'Close-Up',
            cameraAngle: 'Eye-Level',
            imagePrompt:
              'Close-up eye-level shot of twelve-year-old Nora Young placing a Leica 1932 rangefinder beside nora_young satchel, Stop-motion miniature claymation with hand-sculpted felt textures and tactile matte props style. --ar 9:16',
          },
        ],
      },
    ],
    [
      {
        index: 2,
        narratorLine: 'At bright morning sunrise, Nora tucked a Leica 1932 rangefinder inside her satchel.',
        estimatedSeconds: 4,
        beats: [{ beatIndex: 1, textSpan: 'beside a Leica 1932 rangefinder', estimatedSeconds: 2 }],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16'
  );
  assert.equal(polished[0].beats[0].yearStamp, undefined, 'Leica 1932 must not emit yearStamp 1932');
  assert.ok(!/\bNora\s+Young\b|\bnora_young\b/i.test(polished[0].beats[0].imagePrompt), `Fake surname leaked: ${polished[0].beats[0].imagePrompt}`);

  // 3 & 4. "an older woman" in Scene 16 flagged as unnamed_aged_character; "sense of authority" flagged as unfilmable_abstraction
  const issues = findImageContinuityIssues(
    [
      {
        index: 16,
        narratorLine: 'Thirty years later, fifty-eight-year-old Nora with silver-streaked hair stood outside the brick signal tower.',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'with silver-streaked hair',
            estimatedSeconds: 2,
            locationId: 'tower',
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            imagePrompt:
              'Medium eye-level shot of an older woman with silver-streaked hair demonstrating a sense of authority outside the brick signal tower, Stop-motion miniature claymation style. --ar 9:16',
          },
        ],
      },
    ],
    bible
  );
  assert.ok(
    issues.some((i) => i.code === 'unnamed_aged_character'),
    `Expected "an older woman" to be flagged as unnamed_aged_character: ${JSON.stringify(issues)}`
  );
  assert.ok(
    issues.some((i) => i.code === 'unfilmable_abstraction'),
    `Expected "sense of authority" to be flagged as unfilmable_abstraction: ${JSON.stringify(issues)}`
  );

  // 5. All 10 new split boundaries protected for both Image and Video pipelines
  assert.equal(hasInvalidSplitEnding('polished a cracked cobalt', 'glass lantern outside').invalid, true);
  assert.equal(hasInvalidSplitEnding('pulled on a faded ochre', 'wool cape as a cat perched').invalid, true);
  assert.equal(hasInvalidSplitEnding('as a copper-collared', 'tabby cat perched lightly').invalid, true);
  assert.equal(hasInvalidSplitEnding('holding her steaming boiled', 'chestnuts close to her chest.').invalid, true);
  assert.equal(hasInvalidSplitEnding('a heavy iron switch', 'gate slammed shut').invalid, true);
  assert.equal(hasInvalidSplitEnding('tied a dark blue wool', 'sling tightly around her arm').invalid, true);
  assert.equal(hasInvalidSplitEnding('climbed into the dim loft lit', 'only by one flickering match').invalid, true);
  assert.equal(hasInvalidSplitEnding('on the rebuilt railway', 'platform wearing a jacket').invalid, true);
  assert.equal(hasInvalidSplitEnding('wearing a neat', 'navy inspector jacket').invalid, true);
  assert.equal(hasInvalidSplitEnding('whenever a sleepy', 'commuter checks a watch').invalid, true);
});

runTest('Minimalist Flat 16:9 Round 3 torture fixes: Patent/Room non-year, stub rebuild with standalone style, bare partial style dedupe, groaning beams, and 9 splits', () => {
  const style = 'Minimalist flat geometric vector illustration with bold mid-century block silhouettes and crisp negative space style';
  const req: GenerateStoryRequest = {
    story: 'In 1884, Ivo checked Patent 1889 inside Room 1892.',
    format: 'long',
    platform: 'youtube',
    characterStyle: style,
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    autoSubtitles: true,
    loopEndingToHook: true,
    storyMode: 'auto',
    modelQuality: 'flash31lite',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: "The Glassmaker's Pact",
      artStyle: style,
      colorPalette: 'slate, amber, cobalt',
      lighting: 'crisp directional light',
      cast: [
        { id: 'mara', name: 'Mara', role: 'Protagonist', visualLock: 'Sixteen-year-old Mara in a burgundy vest.', firstSceneIndex: 1 },
      ],
      locations: [
        { id: 'courtyard', name: 'Stone Courtyard', locationType: 'exterior', visualLock: 'stone-paved open courtyard with guild stalls', firstSceneIndex: 1 },
      ],
    },
    req
  );

  // 1, 2 & 3. Patent 1889 & Room 1892 are NOT yearStamps; stripping November 2 title-card before standalone style sentence triggers stub rebuild; bare partial style tail does NOT double
  const polished = validateAndPolishImageScenes(
    [
      {
        index: 1,
        narratorLine: 'Master Ivo checked Patent 1889 inside Room 1892.',
        estimatedSeconds: 6,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'checked Patent 1889',
            estimatedSeconds: 2,
            locationId: 'courtyard',
            shotType: 'Close-Up',
            cameraAngle: 'High-Angle',
            imagePrompt: `Close-up high-angle shot of Master Ivo inspecting Patent 1889 on a brass ledger. Minimalist flat geometric vector illustration. --ar 16:9`,
          },
          {
            beatIndex: 2,
            textSpan: 'inside Room 1892.',
            estimatedSeconds: 2,
            locationId: 'courtyard',
            shotType: 'Wide Shot',
            cameraAngle: 'Low-Angle',
            imagePrompt: `Wide low-angle shot of Mara stepping into Room 1892, ${style}. --ar 16:9`,
          },
          {
            beatIndex: 3,
            textSpan: 'On November 2,',
            estimatedSeconds: 2,
            locationId: 'courtyard',
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            imagePrompt: `Medium eye-level shot of a crisp foreground graphic title-card overlay reading November 2. ${style}. --ar 16:9`,
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'Master Ivo checked Patent 1889 inside Room 1892.',
        estimatedSeconds: 6,
        beats: [
          { beatIndex: 1, textSpan: 'checked Patent 1889', estimatedSeconds: 2 },
          { beatIndex: 2, textSpan: 'inside Room 1892.', estimatedSeconds: 2 },
          { beatIndex: 3, textSpan: 'On November 2,', estimatedSeconds: 2 },
        ],
      },
    ],
    bible,
    styleProfile,
    '--ar 16:9'
  );

  assert.equal(polished[0].beats[0].yearStamp, undefined, 'Patent 1889 must not emit yearStamp 1889');
  assert.equal(polished[0].beats[1].yearStamp, undefined, 'Room 1892 must not emit yearStamp 1892');
  const styleHits = polished[0].beats[0].imagePrompt.match(/Minimalist flat geometric vector illustration/gi) || [];
  assert.equal(styleHits.length, 1, `Bare partial style sentence must not double: ${polished[0].beats[0].imagePrompt}`);
  assert.ok(
    !/Medium eye-level shot of\./i.test(polished[0].beats[2].imagePrompt) &&
      /stone-paved open courtyard/i.test(polished[0].beats[2].imagePrompt),
    `Expected stub rebuild after stripping November 2 title-card: ${polished[0].beats[2].imagePrompt}`
  );

  // 4. Groaning beams & plural "sounds of" caught as unfilmable_abstraction, while literal subtitle text is ignored
  const issues = findImageContinuityIssues(
    [
      {
        index: 10,
        narratorLine: 'The ceiling beams groaned overhead.',
        estimatedSeconds: 6,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'beams groaned overhead.',
            estimatedSeconds: 3,
            locationId: 'courtyard',
            shotType: 'Wide Shot',
            cameraAngle: 'Low-Angle',
            imagePrompt: `Wide low-angle shot of Mara staring up at groaning beams while the sounds of boots approach below, ${style}. --ar 16:9`,
          },
          {
            beatIndex: 2,
            textSpan: 'while the ceiling beams groaned overhead.',
            estimatedSeconds: 3,
            locationId: 'courtyard',
            shotType: 'Low-Angle Shot',
            cameraAngle: 'Low-Angle',
            imagePrompt: `Low-angle shot looking up at heavy dark timber beams silhouetted against moonlight, ${style}. Embedded subtitle overlay reading "while the ceiling beams groaned overhead." in clean white geometric sans-serif font. --ar 16:9`,
          },
        ],
      },
    ],
    bible
  );
  assert.ok(
    issues.some((i) => i.beatIndex === 1 && i.code === 'unfilmable_abstraction'),
    `Expected "groaning beams" / "sounds of" to be flagged: ${JSON.stringify(issues)}`
  );
  assert.equal(
    issues.some((i) => i.beatIndex === 2 && i.code === 'unfilmable_abstraction'),
    false,
    `Embedded subtitle reading "beams groaned" must NOT trigger false unfilmable_abstraction: ${JSON.stringify(issues)}`
  );

  // 4b. Dangling "featuring a sharp," after stripping month/day title-card is cleaned cleanly
  const danglingFixed = validateAndPolishImageScenes(
    [
      {
        index: 3,
        narratorLine: 'On November 2, Mara walked the street.',
        estimatedSeconds: 2,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'On November 2,',
            estimatedSeconds: 2,
            locationId: 'courtyard',
            shotType: 'Wide Shot',
            cameraAngle: 'Eye-Level',
            imagePrompt: `Wide eye-level shot of a narrow cobbled street between tall brick facades featuring a sharp, crisp white title-card overlay reading November 2, rendered in ${style}. --ar 16:9`,
          },
        ],
      },
    ],
    [
      {
        index: 3,
        narratorLine: 'On November 2, Mara walked the street.',
        estimatedSeconds: 2,
        beats: [{ beatIndex: 1, textSpan: 'On November 2,', estimatedSeconds: 2 }],
      },
    ],
    bible,
    styleProfile,
    '--ar 16:9'
  );
  assert.ok(
    !/featuring\s+a\s+sharp\b/i.test(danglingFixed[0].beats[0].imagePrompt),
    `Expected dangling "featuring a sharp," removed: ${danglingFixed[0].beats[0].imagePrompt}`
  );

  // 5. All 9 Round 3 split boundaries protected
  assert.equal(hasInvalidSplitEnding('poured steaming molten', 'amber glass beside a microscope').invalid, true);
  assert.equal(hasInvalidSplitEnding('as Mara paid', 'for four silver lenses').invalid, true);
  assert.equal(hasInvalidSplitEnding('as a brass-winged', 'clockwork sparrow landed').invalid, true);
  assert.equal(hasInvalidSplitEnding('At midday, glaring vertical', 'sunlight baked the alley').invalid, true);
  assert.equal(hasInvalidSplitEnding('while Mara carried the cooled', 'cracked amber shard').invalid, true);
  assert.equal(hasInvalidSplitEnding('the streetlamps went', 'dead across the alley').invalid, true);
  assert.equal(hasInvalidSplitEnding('while the ceiling', 'beams groaned overhead.').invalid, true);
  assert.equal(hasInvalidSplitEnding('the clockwork sparrow burst', 'outward through the skylight').invalid, true);
  assert.equal(hasInvalidSplitEnding('a visibly pregnant', 'Mara gave birth').invalid, true);
});

runTest('Photoreal 35mm Round 4 torture fixes: (Youth)/(Elder) & fake-surname cleanup, framing header case, hull/whine/silence flags, and 6 splits', () => {
  const style =
    'Gritty 1970s 35mm Kodak documentary photography with muted teal-and-amber film grain and natural overcast contrast';
  const req: GenerateStoryRequest = {
    story: 'In 1928, Tomas climbed the ladder beside Cape Horn.',
    characterStyle: style,
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    autoSubtitles: false,
  };
  const { bible } = normalizeCompactBible(
    {
      title: 'The Cape Horn Watch',
      archetype: 'character_narrative',
      artStyle: style,
      colorPalette: 'muted teal and amber',
      lighting: 'natural overcast light',
      era: '1928 and 1963',
      setting: 'Cape Horn Watchtower',
      worldStyle: style,
      cast: [
        {
          id: 'tomas_old',
          name: 'Tomas (Elder)',
          role: 'Elder Keeper',
          visualLock: 'Fifty-seven-year-old man with grey mustache and brass monocle.',
          firstSceneIndex: 13,
        },
        {
          id: 'elena_young',
          name: 'Elena (Youth)',
          role: 'Sister',
          visualLock: 'Fourteen-year-old girl wearing olive skirt.',
          firstSceneIndex: 3,
        },
      ],
      locations: [
        {
          id: 'watchtower',
          name: 'Watchtower Interior',
          locationType: 'interior',
          visualLock: 'a damp stone watchtower',
          firstSceneIndex: 2,
        },
      ],
    },
    req
  );

  // 1. Strip leaked (Youth)/(Elder) parentheticals & unparenthesized fake surname "Tomas Elder"
  assert.equal(
    stripPromptMetaLeaksAndIds('Elena (Youth) watches Tomas Elder adjust his coat beside Tomas (Elder).', bible),
    'Elena watches Tomas adjust his coat beside Tomas.'
  );

  // 2. Lowercase capitalized framing headers
  assert.equal(
    polishStoryboardProse('Medium Eye-Level Shot of Tomas crouching beside the floorboard.'),
    'Medium eye-level shot of Tomas crouching beside the floorboard.'
  );
  assert.equal(
    polishStoryboardProse('Macro High-Angle Shot of the bent device.'),
    'Macro high-angle shot of the bent device.'
  );

  // 3. Catch groaning vertical timber support beam, metallic whine, rush of dread, and eerie silence
  const issues = findImageContinuityIssues(
    [
      {
        index: 8,
        narratorLine: 'Tomas heard the creaking steel hull.',
        estimatedSeconds: 6,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'heard the creaking steel hull',
            estimatedSeconds: 3,
            locationId: 'watchtower',
            shotType: 'Wide Shot',
            cameraAngle: 'Low-Angle',
            imagePrompt: `Wide low-angle shot of Tomas bracing against a groaning vertical timber support beam, ${style}. --ar 9:16`,
          },
          {
            beatIndex: 2,
            textSpan: 'and silence echoed',
            estimatedSeconds: 3,
            locationId: 'watchtower',
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            imagePrompt: `Medium eye-level shot of Tomas standing while an eerie silence fills the watchtower, ${style}. --ar 9:16`,
          },
        ],
      },
    ],
    bible
  );
  assert.ok(issues.some((i) => i.beatIndex === 1 && i.code === 'unfilmable_abstraction'));
  assert.ok(issues.some((i) => i.beatIndex === 2 && i.code === 'unfilmable_abstraction'));

  // 4. Round 4 split guards
  assert.equal(hasInvalidSplitEnding('By sunset, orange storm', 'clouds bruised the sky').invalid, true);
  assert.equal(hasInvalidSplitEnding('only one sputtering kerosene', 'wick lit the soaked floor').invalid, true);
  assert.equal(hasInvalidSplitEnding('and felt a cold rush', 'of dread as Elena whispered').invalid, true);
  assert.equal(hasInvalidSplitEnding('with Model 1954 lying', 'bent between them.').invalid, true);
  assert.equal(hasInvalidSplitEnding('and a brass monocle clipped', 'above his right eye.').invalid, true);
});

runTest('Round 5 PS1 retro low-poly 3D regressions: non-year prefixes, PS1 prefix restoration, high-angle framing, and split guards', () => {
  // 1. Non-year ledger/canon/bell/cellar/lot identifiers must never become year stamps
  assert.equal(extractExplicitYearStamp('Rami opened Ledger 1455 beside the lamp.'), undefined);
  assert.equal(extractExplicitYearStamp('They recited Canon 1488 in the courtyard.'), undefined);
  assert.equal(extractExplicitYearStamp('Bell 1466 cracked across its iron lip.'), undefined);
  assert.equal(extractExplicitYearStamp('He dragged Lot 1510 into Cistern 1502.'), undefined);
  assert.equal(extractExplicitYearStamp('In 1478, the eclipse darkened the square.'), '1478');
  assert.equal(extractExplicitYearStamp('By 1519, Rami had white hair.'), '1519');

  // 2. Surface-only PS1 echoes must NOT suppress restoring the "PS1 retro low-poly 3D" medium prefix
  const style = 'PS1 retro low-poly 3D with pixelated textures, faceted polygon edges, and dithered shadows';
  const req: GenerateStoryRequest = {
    story: 'In 1478, Rami studied Ledger 1455.',
    characterStyle: style,
    format: 'short',
    platform: 'Instagram Reels',
    durationMode: 'automatic',
    generationMode: 'image',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'The Sundial and the Ledger',
      archetype: 'character_narrative',
      artStyle: style,
      colorPalette: 'slate blue and warm ochre',
      lighting: 'low oil-lamp light',
      era: '1478 to 1519',
      setting: 'Courtyard',
      worldStyle: style,
      cast: [
        {
          id: 'rami',
          name: 'Rami',
          role: 'Apprentice',
          visualLock: 'lean dark-haired apprentice in wool tunic',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'courtyard',
          name: 'Courtyard',
          locationType: 'exterior',
          visualLock: 'limestone courtyard with stone arches',
          firstSceneIndex: 1,
        },
      ],
      props: [],
    },
    req
  );
  const validated = validateAndPolishImageScenes(
    [
      {
        index: 1,
        narratorLine: 'Rami opened Ledger 1455.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Rami opened Ledger 1455.',
            estimatedSeconds: 3,
            locationId: 'courtyard',
            shotType: 'Wide Shot',
            cameraAngle: 'High-Angle',
            imagePrompt:
              'Wide establishing shot from a high-angle of Rami opening a heavy book on a stone table, rendered with faceted polygon edges, low-resolution pixelated textures, and dithered shadows. --ar 9:16',
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'Rami opened Ledger 1455.',
        estimatedSeconds: 3,
        beats: [{ beatIndex: 1, textSpan: 'Rami opened Ledger 1455.', estimatedSeconds: 3 }],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16'
  );
  const outPrompt = validated[0].beats[0].imagePrompt;
  assert.match(outPrompt, /PS1 retro low-poly 3D/i, `PS1 prefix must be restored when only surface words appear: ${outPrompt}`);
  assert.match(outPrompt, /^Wide high-angle shot of /i, `Expected normalized framing header: ${outPrompt}`);
  assert.ok(!/1455\s+title|year\s+1455/i.test(outPrompt), `Ledger 1455 must not stamp a year title card: ${outPrompt}`);

  // 3. Direct polishStoryboardProse check for "Wide establishing shot from a high-angle of"
  assert.equal(
    polishStoryboardProse('Wide establishing shot from a high-angle of the courtyard.'),
    'Wide high-angle shot of the courtyard.'
  );

  // 4. Round 5 split guards
  assert.equal(hasInvalidSplitEnding('ink staining her right', 'knuckles as she turned').invalid, true);
  assert.equal(hasInvalidSplitEnding('iron shackles clamped tight', 'around both wrists').invalid, true);
  assert.equal(hasInvalidSplitEnding('only a low', 'hiss of steam escaped').invalid, true);
  assert.equal(hasInvalidSplitEnding('his whispered', 'promise hung in the rain').invalid, true);
  assert.equal(hasInvalidSplitEnding('against the carved', 'limestone plinth').invalid, true);

  // 5. Paraphrased PS1 worldStyle must not false-flag style_contamination on its own retro-3D terms
  const imgIssues = findImageContinuityIssues(validated, {
    ...bible,
    worldStyle: 'Low-resolution geometry with dithering on shadow transitions',
    styleTag: 'low-poly aesthetic',
  });
  assert.ok(
    !imgIssues.some((i) => i.code === 'style_contamination'),
    `Paraphrased PS1 worldStyle must not false-flag style_contamination: ${JSON.stringify(imgIssues)}`
  );
});

runTest('Round 6 ukiyo-e woodblock 16:9 regressions: kiln/barrel/sluice non-years, age-word parens, unfilmable flags, and split guards', () => {
  // 1. Industrial/waterway/storage nouns must never produce year stamps
  assert.equal(extractExplicitYearStamp('Inside the courtyard of Kiln 1842, he hauled a jar.'), undefined);
  assert.equal(extractExplicitYearStamp('He rolled planks past Barrel 1877.'), undefined);
  assert.equal(extractExplicitYearStamp('He knelt beside Sluice 1861.'), undefined);
  assert.equal(extractExplicitYearStamp('In 1864, seventeen-year-old Kenji crossed the bridge.'), '1864');
  assert.equal(extractExplicitYearStamp('In 1903, fifty-six-year-old Kenji returned.'), '1903');

  // 2. Spelled-out & numeric age parentheticals ("Kenji (seventeen)", "Kenji (fifty-six)") must strip cleanly
  const style =
    'Traditional Japanese woodblock print ukiyo-e illustration with bold sumi-ink contours, flat mineral indigo and vermilion pigments, and visible washi paper grain';
  const req: GenerateStoryRequest = {
    story: 'In 1864, Kenji carried raw mineral indigo.',
    characterStyle: style,
    format: 'long',
    platform: 'YouTube',
    durationMode: 'automatic',
    generationMode: 'image',
  };
  const { bible } = normalizeCompactBible(
    {
      title: 'The Salt Bridge and the Kiln',
      archetype: 'character_narrative',
      artStyle: style,
      colorPalette: 'indigo and vermilion',
      lighting: 'soft overcast daylight',
      era: '1864 to 1903',
      setting: 'Coastal Kiln',
      worldStyle: style,
      cast: [
        {
          id: 'kenji_young',
          name: 'Kenji (seventeen)',
          role: 'Apprentice',
          visualLock: 'lean apprentice in indigo kimono',
          firstSceneIndex: 1,
        },
        {
          id: 'kenji_old',
          name: 'Kenji (fifty-six)',
          role: 'Elder',
          visualLock: 'shaven head and scarred left brow',
          firstSceneIndex: 12,
        },
      ],
      locations: [
        {
          id: 'drying_shed',
          name: 'Drying Shed',
          locationType: 'interior',
          visualLock: 'windowless wooden drying shed',
          firstSceneIndex: 5,
        },
      ],
      props: [],
    },
    req
  );
  assert.equal(
    stripPromptMetaLeaksAndIds('Kenji (seventeen) watches Kenji (fifty-six) by the hearth.', bible),
    'Kenji watches Kenji by the hearth.'
  );

  // 3. Round 6 unfilmable phrases flagged
  const issues = findImageContinuityIssues(
    [
      {
        index: 5,
        narratorLine: 'Every floorboard gave a faint tremor.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Every floorboard gave a faint tremor.',
            estimatedSeconds: 3,
            locationId: 'drying_shed',
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            imagePrompt: `Medium eye-level shot of Hana standing as the wooden floorboard gives a faint tremor, ${style}. --ar 16:9`,
          },
        ],
      },
    ],
    bible
  );
  assert.ok(issues.some((i) => i.code === 'unfilmable_abstraction'));

  // 4. Round 6 compound split guards
  assert.equal(hasInvalidSplitEnding('beside a spotted stray', 'dog while smoke clung').invalid, true);
  assert.equal(hasInvalidSplitEnding('shaven head, scarred left', 'brow, and rusted copper').invalid, true);
  assert.equal(hasInvalidSplitEnding('laid down her faded vermilion', 'obi beside the ashes').invalid, true);
  assert.equal(hasInvalidSplitEnding('jar sits behind low', 'glass under track lights').invalid, true);
  assert.equal(hasInvalidSplitEnding('hauled a cracked stoneware', 'jar packed with planks').invalid, true);
  assert.equal(hasInvalidSplitEnding('dipped her brush into cold', 'tidal mud and sealed it').invalid, true);
  assert.equal(hasInvalidSplitEnding('over her soot-stained', 'apron near the kiln').invalid, true);
  assert.equal(hasInvalidSplitEnding('tucked a rusted copper', 'ladle through his sash').invalid, true);
});

runTest('Rounds 7-20 torture sweep regressions: 9 non-year prefixes, meta stateChanges filter, year paren strip, unseen hum/regret, and split guards', () => {
  // 1. All 9 non-year identifier prefixes uncovered across Rounds 7, 8, 9, 11, and 18
  for (const text of [
    'past Tram 1919',
    'inside Booth 1944',
    'Inside Row 1988,',
    'opened Flat 2002',
    'discovered Tape 1998',
    'behind Bench 2004',
    'into Shelf 2011',
    'near glowing Node 2063.',
    'from Module 2071.',
  ]) {
    assert.equal(extractExplicitYearStamp(text), undefined, `Expected no yearStamp for "${text}"`);
  }
  assert.equal(extractExplicitYearStamp('In 1994, Marco entered.'), '1994');
  assert.equal(extractExplicitYearStamp('In 2079, Kai watched the sunrise.'), '2079');

  // 2. Meta stateChanges ("Transitioning out of story", "Age transition from 19 to 41 years old") must be dropped
  const style =
    'Soft hand-painted watercolor storybook illustration with visible paper bloom, delicate sepia ink outlines, and translucent pastel washes';
  const req: GenerateStoryRequest = {
    story: 'In 1994, Marco carried a thermos.',
    characterStyle: style,
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
  };
  const { bible } = normalizeCompactBible(
    {
      title: 'VHS Thermos Mystery',
      archetype: 'character_narrative',
      artStyle: style,
      colorPalette: 'teal and amber',
      lighting: 'muted tungsten',
      era: '1994 to 2016',
      setting: 'Repair Garage',
      worldStyle: style,
      cast: [
        {
          id: 'marco_young',
          name: 'Marco (1994)',
          role: 'Tech',
          visualLock: 'lean young man in dark jacket',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'garage',
          name: 'Repair Garage',
          locationType: 'interior',
          visualLock: 'windowless repair garage',
          firstSceneIndex: 1,
        },
      ],
      props: [],
      stateChanges: [
        { castId: 'marco_young', fromSceneIndex: 1, visibleChange: 'Transitioning out of story' },
        { castId: 'marco_young', fromSceneIndex: 1, visibleChange: 'Age transition from 19 to 41 years old' },
        { castId: 'marco_young', fromSceneIndex: 2, visibleChange: 'wearing a heavy wool coat' },
      ],
    },
    req
  );
  assert.equal(bible.stateTimeline?.length, 1, `Meta stateChanges must be filtered out: ${JSON.stringify(bible.stateTimeline)}`);
  assert.equal(bible.stateTimeline?.[0].condition, 'wearing a heavy wool coat');

  // 3. Year parenthetical strip ("Marco (1994)" -> "Marco")
  assert.equal(stripPromptMetaLeaksAndIds('Marco (1994) opens the garage door.', bible), 'Marco opens the garage door.');

  // 4. Unseen hum & pale chill of regret flagged
  const issues = findImageContinuityIssues(
    [
      {
        index: 1,
        narratorLine: 'An unseen hum filled the garage.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'An unseen hum filled the garage.',
            estimatedSeconds: 3,
            locationId: 'garage',
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            imagePrompt: `Medium eye-level shot of Marco standing as an unseen hum resonates through the room, ${style}. --ar 9:16`,
          },
          {
            beatIndex: 2,
            textSpan: 'Regret showed on her face.',
            estimatedSeconds: 3,
            locationId: 'garage',
            shotType: 'Close-Up',
            cameraAngle: 'High-Angle',
            imagePrompt: `Close-up high-angle shot of her face showing a pale chill of regret, ${style}. --ar 9:16`,
          },
        ],
      },
    ],
    bible
  );
  assert.ok(issues.some((i) => i.beatIndex === 1 && i.code === 'unfilmable_abstraction'));
  assert.ok(issues.some((i) => i.beatIndex === 2 && i.code === 'unfilmable_abstraction'));

  // 5. Split guards
  assert.equal(hasInvalidSplitEnding('while a spotted calico', 'cat trotted behind').invalid, true);
  assert.equal(hasInvalidSplitEnding('beside a curious stray', 'fox near the dock').invalid, true);
});

runTest('Clive Wearing specificity & continuity regressions (Image Mode): Story Bible locks, missing appearance, prop color drift, retro-3D blur, meta wording, lighting dimmers fix', () => {
  const req: GenerateStoryRequest = {
    story: 'In 1995, a brain infection destroyed Clive Wearing\'s hippocampus. He writes in his brown leather diary and plays his black upright piano.',
    characterStyle: 'PS1 retro low-poly 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
  };
  const biblePrompt = buildCompactBiblePrompt(req, [
    {
      index: 1,
      narratorLine: req.story,
      estimatedSeconds: 6,
      beats: [{ beatIndex: 1, textSpan: req.story, estimatedSeconds: 6 }],
    },
  ]);
  assert.ok(biblePrompt.includes('build, face shape, skin tone'));
  assert.ok(biblePrompt.includes('fixedElements with 3 concise spatial landmarks'));
  assert.ok(biblePrompt.includes('anatomical/microscopic cutaway location'));

  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'The Infinite Moment',
      archetype: 'science_anatomy_explainer',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'clinical greys and muted warm wood',
      lighting: 'overhead fluorescent',
      era: '1995',
      setting: 'Hospital Room',
      worldStyle: 'PS1 retro low-poly 3D',
      cast: [
        {
          id: 'clive',
          name: 'Clive Wearing',
          role: 'Protagonist',
          visualLock: 'Lean pale 45-year-old man with receding dark brown hair, gaunt clean-shaven face, unbuttoned white cotton hospital shirt, drab grey wool trousers, and brown slippers.',
          shortLock: '45-year-old man with receding dark hair in white hospital shirt and grey trousers',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'room',
          name: 'Hospital Room',
          locationType: 'interior',
          visualLock: 'a windowless pale grey plastered hospital room with linoleum floor, ceiling fluorescent tube, metal hospital bed, and scarred oak table',
          firstSceneIndex: 1,
        },
      ],
      props: [
        {
          id: 'diary',
          name: "Clive's Diary",
          shortLock: 'worn brown leather-bound journal with cream lined pages and brass clasp',
          firstSceneIndex: 1,
        },
        {
          id: 'piano',
          name: 'Black Upright Piano',
          shortLock: 'glossy black upright piano with chipped ivory keys and brass pedals',
          firstSceneIndex: 1,
        },
      ],
    },
    req
  );

  // Batch system instruction includes specificity + science anatomy cutaway guidance
  const batchPrompt =
    buildImageBatchSystemInstruction(styleProfile, '--ar 9:16', bible) +
    '\n' +
    buildBatchPromptsRequest(
      [
        {
          index: 1,
          narratorLine: req.story,
          estimatedSeconds: 6,
          beats: [{ beatIndex: 1, textSpan: req.story, estimatedSeconds: 6 }],
        },
      ],
      bible,
      styleProfile,
      '--ar 9:16'
    );
  assert.ok(batchPrompt.includes('3D anatomical cross-section or macro cutaway'));
  assert.ok(batchPrompt.includes('weave their active locked hair/face, POV side-anchored traits, and exact garment colors/pieces'));

  // Prose typo fix: "lighting dimmers" -> "lighting dims"
  assert.equal(
    polishStoryboardProse('Clive sits motionless while the lighting dimmers slowly.'),
    'Clive sits motionless while the lighting dims slowly.'
  );

  // Validator catches missing character appearance, prop color drift, retro-3D blur, and meta wording
  const issues = findImageContinuityIssues(
    [
      {
        index: 1,
        narratorLine: 'Clive sat in the room.',
        estimatedSeconds: 9,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Clive sat in the room.',
            estimatedSeconds: 3,
            locationId: 'room',
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            imagePrompt:
              'Medium eye-level shot of Clive Wearing sitting at a table with a worn black leather diary, highlighting the lack of information recorded, PS1 retro low-poly 3D. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'His expression shifted.',
            estimatedSeconds: 3,
            locationId: 'room',
            shotType: 'Close-Up',
            cameraAngle: 'High-Angle',
            imagePrompt:
              'Close-up high-angle shot of Clive Wearing with his expression shifting from blank to startled, capturing a moment of intense mental strain while the background is blurred, PS1 retro low-poly 3D. --ar 9:16',
          },
          {
            beatIndex: 3,
            textSpan: 'He plays the piano.',
            estimatedSeconds: 3,
            locationId: 'room',
            shotType: 'Wide Shot',
            cameraAngle: 'Low-Angle',
            imagePrompt:
              'Wide low-angle shot of Clive Wearing with receding dark hair in his white hospital shirt and grey trousers playing a mahogany piano inside the pale grey hospital room with linoleum floor and metal bed, PS1 retro low-poly 3D. --ar 9:16',
          },
        ],
      },
    ],
    bible
  );
  assert.ok(
    !issues.some((i) => i.beatIndex === 1 && i.code === 'missing_character_appearance'),
    `Medium Shot beat 1 with exact Continuity Sheet name attached should not trigger missing_character_appearance: ${JSON.stringify(issues)}`
  );
  assert.ok(
    issues.some((i) => i.beatIndex === 1 && i.code === 'prop_color_drift'),
    `Expected brown->black diary prop_color_drift on beat 1: ${JSON.stringify(issues)}`
  );
  assert.ok(
    issues.some((i) => i.beatIndex === 1 && i.code === 'unfilmable_abstraction'),
    `Expected "highlighting the" unfilmable_abstraction on beat 1: ${JSON.stringify(issues)}`
  );
  assert.ok(
    issues.some((i) => i.beatIndex === 2 && i.code === 'missing_character_appearance'),
    `Close-Up beat 2 naming Clive Wearing without locked hair/face traits should trigger missing_character_appearance: ${JSON.stringify(issues)}`
  );
  assert.ok(
    issues.some((i) => i.beatIndex === 2 && i.code === 'style_contamination'),
    `Expected blurred background style_contamination on PS1 retro-3D beat 2: ${JSON.stringify(issues)}`
  );
  assert.ok(
    issues.some((i) => i.beatIndex === 2 && i.code === 'unfilmable_abstraction'),
    `Expected expression shifting / capturing a moment of on beat 2: ${JSON.stringify(issues)}`
  );
  assert.ok(
    !issues.some((i) => i.beatIndex === 3 && i.code === 'missing_character_appearance'),
    `Beat 3 includes hair/shirt/trousers and must not trigger missing_character_appearance: ${JSON.stringify(issues)}`
  );
  assert.ok(
    issues.some((i) => i.beatIndex === 3 && i.code === 'prop_color_drift'),
    `Expected black->mahogany piano prop_color_drift on beat 3: ${JSON.stringify(issues)}`
  );

  const polishPrompt = buildTargetedPolishPrompt(
    issues,
    [
      {
        index: 1,
        narratorLine: 'Clive sat in the room.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Clive sat in the room.',
            estimatedSeconds: 3,
            locationId: 'room',
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            imagePrompt: 'Medium eye-level shot of Clive Wearing, PS1 retro low-poly 3D. --ar 9:16',
          },
        ],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16'
  );
  assert.ok(polishPrompt.includes('Cast:') && polishPrompt.includes('receding dark brown hair'));
  assert.ok(polishPrompt.includes('Props:') && polishPrompt.includes('brown leather-bound journal'));
});

runTest('Silent Voyage of Sayo regressions (Image Mode): age-stage siblings, OTS cameraAngle, title card inline label, meta state filter, compound splits, blur/anchor/spotted checks', () => {
  const req: GenerateStoryRequest = {
    story: 'In 1972, Manfred Fritz Bajorat sailed across the Atlantic. Decades later in 2016, fishermen spotted his drifting yacht.',
    characterStyle: 'PS1 retro low-poly 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
  };

  // 1. normalizeCompactBible drops "Transitioning to ..." meta state changes
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'The Silent Voyage of Sayo',
      archetype: 'mystery_survival',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'weathered ocean blue and faded olive',
      lighting: 'overcast daylight',
      era: '1972',
      setting: 'Yacht Cabin',
      worldStyle: 'PS1 retro low-poly 3D',
      cast: [
        {
          id: 'manfred_young',
          name: 'Manfred Fritz Bajorat (Young)',
          role: 'Protagonist',
          visualLock: '30-year-old tanned man with short dark brown hair wearing a navy cotton polo shirt, khaki trousers, and brown leather loafers.',
          shortLock: '30-year-old man with short dark hair in navy polo, khaki trousers, and loafers',
          firstSceneIndex: 1,
        },
        {
          id: 'manfred_older',
          name: 'Manfred Fritz Bajorat (Older)',
          role: 'Protagonist',
          visualLock: '59-year-old weathered man with short greying hair wearing an olive green windbreaker, dark canvas trousers, and worn deck boots.',
          shortLock: '59-year-old man with greying hair in olive green windbreaker and dark trousers',
          firstSceneIndex: 2,
        },
      ],
      stateChanges: [
        {
          castId: 'manfred_older',
          fromSceneIndex: 1,
          visibleChange: 'Transitioning to older appearance with grey hair and windbreaker',
        },
        {
          castId: 'manfred_older',
          fromSceneIndex: 2,
          visibleChange: 'salt-crusted cheeks and chapped lips',
        },
      ],
      locations: [
        {
          id: 'cabin',
          name: 'Yacht Cabin',
          locationType: 'interior',
          visualLock: 'a cramped varnished teak yacht cabin with curved brass porthole, bolted chart table, and radio telephone mounted above the bunk',
          firstSceneIndex: 1,
        },
        {
          id: 'ocean',
          name: 'Open Ocean',
          locationType: 'exterior',
          visualLock: 'flat grey Atlantic ocean swells stretching under overcast sky with the drifting yacht hull ahead',
          firstSceneIndex: 2,
        },
      ],
      props: [
        {
          id: 'radio',
          name: 'Radio Telephone',
          shortLock: 'grey marine radio telephone with coiled black handset cord and analog tuning dial',
          firstSceneIndex: 1,
        },
      ],
    },
    req
  );
  const timeline = bible.stateTimeline || [];
  assert.ok(
    !timeline.some((s) => /transitioning\s+to/i.test(s.condition)),
    `Meta "Transitioning to..." state change should be dropped: ${JSON.stringify(timeline)}`
  );
  assert.ok(
    timeline.some((s) => /salt-crusted/i.test(s.condition)),
    'Concrete physical state change should be preserved'
  );

  // 2. Batch system instruction avoids "architectural/furniture anchors" and forbids year cards on radios/monitors/screens/dials
  const batchPrompt =
    buildImageBatchSystemInstruction(styleProfile, '--ar 9:16', bible) +
    '\n' +
    buildBatchPromptsRequest(
      [
        {
          index: 1,
          narratorLine: req.story,
          estimatedSeconds: 6,
          beats: [{ beatIndex: 1, textSpan: req.story, estimatedSeconds: 6 }],
        },
      ],
      bible,
      styleProfile,
      '--ar 9:16'
    );
  assert.ok(batchPrompt.includes('at least 2 fixed spatial landmarks'));
  assert.ok(!batchPrompt.includes('architectural/furniture anchors'));
  assert.ok(batchPrompt.includes('never carved or displayed on physical screens/walls/props'));

  // 3. Continuity validator checks
  const scenes = [
    {
      index: 1,
      narratorLine: 'In 1972, Manfred sailed his yacht.',
      estimatedSeconds: 3,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'In 1972, Manfred sailed his yacht.',
          estimatedSeconds: 3,
          yearStamp: '1972',
          locationId: 'cabin',
          shotType: 'Medium Shot',
          cameraAngle: 'Eye-Level',
          imagePrompt:
            'Medium eye-level shot of Manfred Fritz Bajorat with short dark brown hair in a navy polo shirt and khaki trousers beside the varnished teak chart table inside the yacht cabin, with crisp flat upper-frame overlay reading "1972", PS1 retro low-poly 3D. --ar 9:16',
        },
      ],
    },
    {
      index: 2,
      narratorLine: 'He stood near the radio. Fishermen spotted the drifting yacht.',
      estimatedSeconds: 12,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Years later, he stood near the radio.',
          estimatedSeconds: 3,
          locationId: 'cabin',
          shotType: 'Medium Shot',
          cameraAngle: 'Low-Angle',
          imagePrompt:
            'Medium low-angle shot of Manfred Fritz Bajorat with short greying hair in an olive green windbreaker and dark canvas trousers resting a hand on the varnished teak chart table beside the structural anchors of the yacht cabin, PS1 retro low-poly 3D. --ar 9:16',
        },
        {
          beatIndex: 2,
          textSpan: 'He stared at the dial.',
          estimatedSeconds: 3,
          locationId: 'cabin',
          shotType: 'Medium Shot',
          cameraAngle: 'Over-the-Shoulder',
          imagePrompt:
            'Medium over-the-shoulder shot past Manfred Fritz Bajorat toward the grey marine radio telephone mounted above the bunk inside the yacht cabin, PS1 retro low-poly 3D. --ar 9:16',
        },
        {
          beatIndex: 3,
          textSpan: 'The handset swung gently.',
          estimatedSeconds: 3,
          locationId: 'cabin',
          shotType: 'Close-Up',
          cameraAngle: 'High-Angle',
          imagePrompt:
            'Close-up high-angle shot of the coiled black handset cord hanging beside the porthole, blurred in the foreground with weathered teak wood, PS1 retro low-poly 3D. --ar 9:16',
        },
        {
          beatIndex: 4,
          textSpan: 'Fishermen spotted the drifting yacht.',
          estimatedSeconds: 3,
          locationId: 'ocean',
          shotType: 'Wide Shot',
          cameraAngle: 'Eye-Level',
          imagePrompt:
            'Wide eye-level shot of fishermen aboard a trawler staring across flat grey Atlantic ocean swells toward the drifting yacht hull under overcast daylight, PS1 retro low-poly 3D. --ar 9:16',
        },
      ],
    },
  ];
  const issues = findImageContinuityIssues(scenes, bible);
  assert.ok(
    !issues.some((i) => i.sceneIndex === 2 && i.beatIndex === 1 && i.code === 'missing_character_appearance'),
    `Active older sibling windbreaker must not false-positive against young sibling: ${JSON.stringify(issues)}`
  );
  assert.ok(
    issues.some((i) => i.sceneIndex === 2 && i.beatIndex === 1 && i.code === 'unfilmable_abstraction'),
    `Expected "structural anchors" unfilmable_abstraction on S2B1: ${JSON.stringify(issues)}`
  );
  assert.ok(
    !issues.some((i) => i.sceneIndex === 2 && i.beatIndex === 2 && i.code === 'missing_character_appearance'),
    `Over-the-Shoulder in cameraAngle must skip missing_character_appearance: ${JSON.stringify(issues)}`
  );
  assert.ok(
    issues.some((i) => i.sceneIndex === 2 && i.beatIndex === 3 && i.code === 'style_contamination'),
    `Expected "blurred in the foreground" style_contamination on PS1 retro-3D beat S2B3: ${JSON.stringify(issues)}`
  );

  // 4. Compound noun split guards
  assert.equal(hasInvalidSplitEnding('the grey marine radio', 'telephone mounted on the wall').invalid, true);
  assert.equal(hasInvalidSplitEnding('battered by dry ocean', 'winds for forty years').invalid, true);
  assert.equal(hasInvalidSplitEnding('his final distress', 'call never reached shore').invalid, true);

  // 5. Markdown export labels inline yearStamp cue as TITLE CARD (not QUOTE) and graph accepts "spotted" transition
  const result = {
    title: 'The Silent Voyage of Sayo',
    totalDurationSeconds: 15,
    generationMode: 'image' as const,
    styleProfile,
    characterSheet: {},
    locationSheet: {},
    storyBible: bible,
    scenes,
  };
  const graph = buildSceneStateGraph(result);
  assert.ok(
    !graph.anomalies.some((i) => i.code === 'location_whiplash' && i.sceneIndex === 2),
    `"spotted" should count as a valid transition cue without location_whiplash: ${JSON.stringify(graph.anomalies)}`
  );
  const md = generateProductionMarkdown(result, 'short', 'TikTok');
  assert.ok(
    md.includes('**Overlay Note (TITLE CARD):** "1972"'),
    'Inline beat overlay note for yearStamp must read TITLE CARD instead of QUOTE'
  );
  assert.ok(!md.includes('**Overlay Note (QUOTE):** "1972"'));
});

(async () => {
  const req: GenerateStoryRequest = {
    story: 'Clive Wearing sat at his oak desk in the hospital room.',
    characterStyle: 'PS1 retro low-poly 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'Polish Helper Test',
      archetype: 'science_anatomy_explainer',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'clinical greys and muted oak',
      lighting: 'overhead fluorescent',
      era: '1995',
      setting: 'Hospital Room',
      worldStyle: 'PS1 retro low-poly 3D',
      cast: [
        {
          id: 'clive',
          name: 'Clive Wearing',
          role: 'Protagonist',
          visualLock: '45-year-old man with receding dark hair in a white cotton shirt and grey trousers.',
          shortLock: '45-year-old man with receding dark hair in white shirt and grey trousers',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'room',
          name: 'Hospital Room',
          locationType: 'interior',
          visualLock: 'pale grey hospital room with linoleum floor and oak desk',
          firstSceneIndex: 1,
        },
      ],
      props: [],
    },
    req
  );
  const plannedScenes = [
    {
      index: 1,
      narratorLine: req.story,
      estimatedSeconds: 3,
      beats: [{ beatIndex: 1, textSpan: req.story, estimatedSeconds: 3 }],
    },
  ];
  const cleanScenes = [
    {
      index: 1,
      narratorLine: req.story,
      estimatedSeconds: 3,
      beats: [
        {
          beatIndex: 1,
          textSpan: req.story,
          estimatedSeconds: 3,
          locationId: 'room',
          shotType: 'Medium Shot',
          cameraAngle: 'Eye-Level',
          flaggedIssue: 'Stale old note',
          imagePrompt:
            'Medium eye-level shot of Clive Wearing with receding dark hair in a white cotton shirt and grey trousers seated at the oak desk in the pale grey hospital room with linoleum floor, PS1 retro low-poly 3D. --ar 9:16',
        },
      ],
    },
  ];

  // 1. Clean board clears stale flaggedIssue with 0 LLM calls
  let calls = 0;
  const staleCleared = await polishFlaggedImageScenes({
    scenes: cleanScenes,
    plannedScenes,
    bible,
    styleProfile,
    aspectFlag: '--ar 9:16',
    apiKey: 'test-key',
    executeCall: async () => {
      calls++;
      return { scenes: [] };
    },
  });
  assert.equal(calls, 0);
  assert.equal(staleCleared.beforeBeatCount, 0);
  assert.equal(staleCleared.scenes[0].beats[0].flaggedIssue, undefined);

  // 2. Flagged beat ("structural anchors") gets polished and cleared
  const flaggedScenes = [
    {
      ...cleanScenes[0],
      beats: [
        {
          ...cleanScenes[0].beats[0],
          flaggedIssue: undefined,
          imagePrompt:
            'Medium eye-level shot of Clive Wearing beside the structural anchors of the hospital room, PS1 retro low-poly 3D. --ar 9:16',
        },
      ],
    },
  ];
  const repaired = await polishFlaggedImageScenes({
    scenes: flaggedScenes,
    plannedScenes,
    bible,
    styleProfile,
    aspectFlag: '--ar 9:16',
    apiKey: 'test-key',
    executeCall: async () => ({
      scenes: [
        {
          sceneIndex: 1,
          beats: [
            {
              beatIndex: 1,
              shotType: 'Medium Shot',
              cameraAngle: 'Eye-Level',
              locationId: 'room',
              castIds: ['clive'],
              visualFocus: 'Clive Wearing seated at the oak desk',
              imagePrompt:
                'Medium eye-level shot of Clive Wearing with receding dark hair in a white cotton shirt and grey trousers seated at the oak desk in the pale grey hospital room with linoleum floor, PS1 retro low-poly 3D. --ar 9:16',
            },
          ],
        },
      ],
    }),
  });
  assert.equal(repaired.beforeBeatCount, 1);
  assert.equal(repaired.afterBeatCount, 0);
  assert.equal(repaired.scenes[0].beats[0].flaggedIssue, undefined);

  // 3. When all chunks fail in manual mode, throw so caller keeps existing prompts intact
  await assert.rejects(
    () =>
      polishFlaggedImageScenes({
        scenes: flaggedScenes,
        plannedScenes,
        bible,
        styleProfile,
        aspectFlag: '--ar 9:16',
        apiKey: 'test-key',
        throwOnAllChunksFailed: true,
        executeCall: async () => {
          throw new Error('Quota exceeded');
        },
      }),
    /Quota exceeded/
  );
  console.log('PASS: polishFlaggedImageScenes clears stale notes, repairs flagged beats, and rejects on total chunk failure');

  // Option A tests: loop detector, thought cap, no thought-as-JSON fallback
  assert.equal(
    detectTailRepetitionLoop('{"sceneIndex":1,"prompt":"looping segment here! "}'.repeat(5)),
    true,
    'Should detect 4+ consecutive repeated segments at stream tail'
  );
  assert.equal(
    detectTailRepetitionLoop('A normal unique scene prompt with varied framing and crisp details across multiple distinct sentences.'),
    false,
    'Should not false-positive on normal prose'
  );
  const thoughtOnlySse = new Response(
    new ReadableStream({
      start(controller) {
        const enc = new TextEncoder();
        controller.enqueue(
          enc.encode('data: {"candidates":[{"content":{"parts":[{"thought":true,"text":"thinking only"}]}}]}\n\n')
        );
        controller.close();
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } }
  );
  const thoughtOnlyRes = await readGeminiSseStream(thoughtOnlySse, { disallowThoughtFallback: true });
  assert.equal(thoughtOnlyRes.text, '', 'disallowThoughtFallback must never return raw thought text as JSON');

  const loopingThoughtSse = new Response(
    new ReadableStream({
      start(controller) {
        const enc = new TextEncoder();
        const chunk = 'I should check the scene carefully and verify details. '.repeat(30);
        controller.enqueue(
          enc.encode(`data: {"candidates":[{"content":{"parts":[{"thought":true,"text":${JSON.stringify(chunk)}}]}}]}\n\n`)
        );
        controller.close();
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } }
  );
  await assert.rejects(
    () => readGeminiSseStream(loopingThoughtSse, { maxThoughtChars: 300 }),
    /Reasoning stream exceeded 300 characters/
  );
  console.log('PASS: detectTailRepetitionLoop, maxThoughtChars cap, and disallowThoughtFallback');

  // Option A test: groundedProgress parity with Image pipeline (autoSubtitles + yearStamp/storyMode defaults)
  const progReq: GenerateStoryRequest = {
    story: 'A sailor spotted a lantern on the pier.',
    format: 'short',
    generationMode: 'image',
    yearStamp: false,
    storyMode: 'mystery_thriller',
    autoSubtitles: true,
    platform: 'TikTok',
    durationMode: 'automatic',
    characterStyle: 'Watercolor illustration',
    modelQuality: 'standard',
  };
  const imgCkptKey = buildCheckpointKey(
    progReq.story,
    undefined,
    'short',
    'image',
    'lite',
    progReq.characterStyle,
    undefined,
    undefined,
    undefined,
    {
      beatMode: progReq.beatMode,
      customScenes: progReq.customScenes,
      yearStamp: true,
      storyMode: 'auto',
      loopEndingToHook: progReq.loopEndingToHook,
      platform: progReq.platform,
      durationMode: progReq.durationMode,
      durationSeconds: progReq.durationSeconds,
      quotaSaverMode: true,
      autoSubtitles: true,
    }
  );
  saveGroundedCheckpoint({
    key: imgCkptKey,
    totalWords: 8,
    updatedAt: Date.now(),
    bible,
    plannedScenes,
    completedScenes: cleanScenes,
  });
  const prog = getGroundedProgressForRequest(progReq);
  assert.ok(prog && prog.completedScenes === 1, 'groundedProgress must match image pipeline checkpoint key');
  clearGroundedProgressForRequest(progReq);
  clearGroundedCheckpoint(imgCkptKey);
  console.log('PASS: groundedProgress matches image pipeline checkpoint key across autoSubtitles/yearStamp/model switches');

  // Option A test: historyStorage keeps variants distinct for autoSubtitles, loopEndingToHook, quotaSaverMode
  clearAllHistory();
  const baseHistResult = {
    title: 'Test',
    totalDurationSeconds: 5,
    generationMode: 'image' as const,
    styleProfile,
    characterSheet: {},
    locationSheet: {},
    scenes: cleanScenes,
    storyBible: bible,
  };
  addHistoryItem({ ...progReq, autoSubtitles: false, loopEndingToHook: false, quotaSaverMode: false }, baseHistResult);
  addHistoryItem({ ...progReq, autoSubtitles: true, loopEndingToHook: false, quotaSaverMode: false }, baseHistResult);
  addHistoryItem({ ...progReq, autoSubtitles: false, loopEndingToHook: true, quotaSaverMode: false }, baseHistResult);
  const histAfter = addHistoryItem({ ...progReq, autoSubtitles: false, loopEndingToHook: false, quotaSaverMode: true }, baseHistResult);
  assert.equal(histAfter.length, 4, 'Distinct autoSubtitles/loopEndingToHook/quotaSaverMode runs must be kept as separate history entries');
  clearAllHistory();
  console.log('PASS: historyStorage preserves distinct autoSubtitles/loopEndingToHook/quotaSaverMode variants');

  // Option A test: SceneStateGraph checks wired into findImageContinuityIssues + rewrite re-validation
  const graphBible = {
    ...bible,
    cast: [
      {
        id: 'clive',
        name: 'Clive Wearing',
        role: 'Patient',
        visualLock: 'man in a red coat',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'yard',
        name: 'Courtyard',
        locationType: 'exterior' as const,
        visualLock: 'stone courtyard',
        firstSceneIndex: 1,
      },
    ],
  };
  const graphScenes = [
    {
      index: 1,
      narratorLine: 'Clive stood outside.',
      estimatedSeconds: 4,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Clive stood outside.',
          estimatedSeconds: 2,
          shotType: 'Medium Shot',
          cameraAngle: 'Low-Angle',
          locationId: 'yard',
          castIds: ['clive'],
          imagePrompt:
            'Low-angle overhead shot of Clive Wearing in a red coat sitting on a sofa in the stone courtyard, PS1 retro low-poly 3D. --ar 9:16',
        },
        {
          beatIndex: 2,
          textSpan: 'He turned.',
          estimatedSeconds: 2,
          shotType: 'Medium Shot',
          cameraAngle: 'Eye-Level',
          locationId: 'yard',
          castIds: ['clive'],
          imagePrompt:
            'Medium eye-level shot of Clive Wearing in a blue coat standing in the stone courtyard, PS1 retro low-poly 3D. --ar 9:16',
        },
      ],
    },
  ];
  const graphIssues = findImageContinuityIssues(graphScenes, graphBible);
  assert.ok(graphIssues.some((i) => i.code === 'zone_conflict'), 'Should flag indoor sofa in exterior courtyard');
  assert.ok(graphIssues.some((i) => i.code === 'camera_contradiction'), 'Should flag low-angle + overhead conflict');
  assert.ok(graphIssues.some((i) => i.code === 'wardrobe_drift'), 'Should flag red coat -> blue coat drift');

  const rewriteValidationFlagged = validateRewrittenBeatContinuity(
    graphScenes[0].beats[0],
    graphScenes[0],
    { ...baseHistResult, storyBible: graphBible }
  );
  assert.ok(rewriteValidationFlagged.flaggedIssue && rewriteValidationFlagged.warnings.length > 0, 'Rewritten beat with errors should stay flagged');
  const rewriteValidationClean = validateRewrittenBeatContinuity(
    {
      ...graphScenes[0].beats[0],
      cameraAngle: 'Eye-Level',
      imagePrompt: 'Medium eye-level shot of Clive Wearing in a red coat standing in the stone courtyard, PS1 retro low-poly 3D. --ar 9:16',
    },
    graphScenes[0],
    { ...baseHistResult, storyBible: graphBible }
  );
  assert.equal(rewriteValidationClean.flaggedIssue, undefined, 'Clean rewritten beat should clear flaggedIssue');
  console.log('PASS: SceneStateGraph checks wired into findImageContinuityIssues and validateRewrittenBeatContinuity');

  // Phase 1 + Phase 2 tests: richer Story Bible normalization, userPrompt context, read-only next beat,
  // cross-scene duplicate check, withheld_spoiler, missing_named_entity, prop/location state contradictions, and Attach References.
  const p2Req: GenerateStoryRequest = {
    story: 'Clara guarded the brass sundial inside the stone courtyard until the secret forged treaty was exposed.',
    format: 'short',
    generationMode: 'image',
    storyMode: 'auto',
    characterStyle: 'Atmospheric 2D cel animation',
    platform: 'TikTok',
    durationMode: 'automatic',
  };
  const { bible: p2Bible, styleProfile: p2Style } = normalizeCompactBible(
    {
      title: 'The Sundial Pact',
      storySummary: 'Clara hides a brass sundial in a stone courtyard until a forged treaty breaks open the truth.',
      archetype: 'mystery_thriller',
      artStyle: 'Atmospheric 2D cel animation',
      colorPalette: 'cool slate and amber',
      lighting: 'overcast courtyard daylight',
      era: '1920s',
      setting: 'stone courtyard',
      worldStyle: '2D cel animation',
      cast: [
        {
          id: 'clara',
          name: 'Clara',
          role: 'Archivist',
          visualLock: '30-year-old woman with braided dark hair and navy wool coat',
          shortLock: 'navy wool coat and braided dark hair',
          firstSceneIndex: 1,
          ageStages: [
            {
              stage: 'elder',
              fromSceneIndex: 4,
              visualLock: '70-year-old woman with silver bun and charcoal wool shawl',
            },
          ],
        },
      ],
      locations: [
        {
          id: 'courtyard',
          name: 'Stone Courtyard',
          locationType: 'exterior',
          visualLock: 'cobblestone courtyard with iron gate and moss-covered well',
          shortLock: 'cobblestone courtyard with iron gate',
          firstSceneIndex: 1,
        },
      ],
      props: [
        {
          id: 'brass_sundial',
          name: 'Brass Sundial',
          shortLock: 'palm-sized tarnished brass sundial with etched Roman numerals',
          firstSceneIndex: 1,
        },
      ],
      propStates: [
        {
          propId: 'brass_sundial',
          fromSceneIndex: 2,
          state: 'shattered into bent brass halves',
        },
      ],
      locationStates: [
        {
          locationId: 'courtyard',
          fromSceneIndex: 3,
          state: 'flooded courtyard under standing rain',
        },
      ],
      withheldSecrets: [
        {
          secret: 'forged treaty hidden beneath cellar grate',
          revealSceneIndex: 3,
        },
      ],
      events: ['Clara inspects the sundial', 'The sundial shatters', 'The forged treaty emerges'],
      forbidden: ['Do not show modern cellphones'],
    },
    p2Req
  );
  assert.equal(p2Bible.storyGist, 'Clara hides a brass sundial in a stone courtyard until a forged treaty breaks open the truth.');
  assert.deepEqual(p2Bible.withheld, ['forged treaty hidden beneath cellar grate']);
  assert.equal(p2Bible.withheldSecrets?.[0].revealSceneIndex, 3);
  assert.equal(p2Bible.cast[0].ageStages?.[0].stage, 'elder');
  assert.equal(p2Bible.propStates?.[0].propId, 'brass_sundial');
  assert.equal(p2Bible.locationStates?.[0].locationId, 'courtyard');

  const p2UserPrompt = buildBatchPromptsRequest(
    [
      {
        index: 2,
        narratorLine: 'Clara dropped the brass sundial on the stones.',
        estimatedSeconds: 4,
        beats: [
          { beatIndex: 1, textSpan: 'Clara raised her hand', estimatedSeconds: 2 },
          { beatIndex: 2, textSpan: 'and dropped the brass sundial.', estimatedSeconds: 2 },
        ],
      },
      {
        index: 4,
        narratorLine: 'Years later, Clara returned.',
        estimatedSeconds: 3,
        beats: [{ beatIndex: 1, textSpan: 'Years later, Clara returned.', estimatedSeconds: 3 }],
      },
    ],
    p2Bible,
    p2Style,
    '--ar 9:16'
  );
  assert.ok(p2UserPrompt.includes('Archetype focus (Mystery/Thriller):'));
  assert.ok(p2UserPrompt.includes('Story Summary: Clara hides a brass sundial'));
  assert.ok(p2UserPrompt.includes('Key Plot Events: 1. Clara inspects the sundial'));
  assert.ok(p2UserPrompt.includes('Forbidden Mistakes for This Story: Do not show modern cellphones'));
  assert.ok(p2UserPrompt.includes('Withheld Secrets (Do NOT show or hint before revealScene):'));
  assert.ok(p2UserPrompt.includes('Read-only next beat in Scene 2'));
  assert.ok(p2UserPrompt.includes('Clara [elder]: 70-year-old woman with silver bun'));
  assert.ok(p2UserPrompt.includes('Prop Brass Sundial: shattered into bent brass halves'));
  assert.ok(p2UserPrompt.includes('Location Stone Courtyard: flooded courtyard under standing rain'));

  const p2Scenes = [
    {
      index: 1,
      narratorLine: 'Clara inspected the iron gate.',
      estimatedSeconds: 3,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Clara inspected the iron gate.',
          estimatedSeconds: 3,
          locationId: 'courtyard',
          castIds: ['clara'],
          shotType: 'Wide Shot',
          cameraAngle: 'Eye-Level',
          imagePrompt:
            'Wide eye-level shot of Clara in a navy wool coat clutching a forged treaty hidden beneath cellar grate beside the cobblestone courtyard iron gate, Atmospheric 2D cel animation. --ar 9:16',
        },
      ],
    },
    {
      index: 2,
      narratorLine: 'The intact sundial rested beside the gate.',
      estimatedSeconds: 3,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Clara watched the brass sundial beside the gate.',
          estimatedSeconds: 3,
          locationId: 'courtyard',
          castIds: [],
          shotType: 'Wide Shot',
          cameraAngle: 'Eye-Level',
          imagePrompt:
            'Wide eye-level shot of an intact pristine brass sundial resting beside the cobblestone courtyard iron gate in overcast daylight, Atmospheric 2D cel animation. --ar 9:16',
        },
      ],
    },
    {
      index: 3,
      narratorLine: 'A dry courtyard sat silent.',
      estimatedSeconds: 3,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'The stones looked silent.',
          estimatedSeconds: 3,
          locationId: 'courtyard',
          castIds: ['clara'],
          shotType: 'Medium Shot',
          cameraAngle: 'Low-Angle',
          imagePrompt:
            'Medium low-angle shot of Clara in a navy wool coat standing across the bone dry cobblestone courtyard by the iron gate, Atmospheric 2D cel animation. --ar 9:16',
        },
      ],
    },
  ];
  const p2Issues = findImageContinuityIssues(p2Scenes, p2Bible);
  const p2Codes = new Set(p2Issues.map((i) => i.code));
  assert.ok(p2Codes.has('withheld_spoiler'), `Expected withheld_spoiler, got: ${[...p2Codes].join(', ')}`);
  assert.ok(p2Codes.has('prop_state_contradiction'), `Expected prop_state_contradiction, got: ${[...p2Codes].join(', ')}`);
  assert.ok(p2Codes.has('location_state_contradiction'), `Expected location_state_contradiction, got: ${[...p2Codes].join(', ')}`);
  assert.ok(p2Codes.has('missing_named_entity'), `Expected missing_named_entity, got: ${[...p2Codes].join(', ')}`);

  // Cross-scene duplicate check
  const crossDupIssues = findImageContinuityIssues(
    [
      {
        index: 1,
        narratorLine: 'Clara waits by the iron gate.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Clara waits by the gate.',
            estimatedSeconds: 3,
            locationId: 'courtyard',
            castIds: ['clara'],
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            imagePrompt:
              'Medium eye-level shot of Clara in a navy wool coat waiting quietly beside the tall iron gate holding a lantern, Atmospheric 2D cel animation. --ar 9:16',
          },
        ],
      },
      {
        index: 2,
        narratorLine: 'Still waiting quietly.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'She waited by the gate.',
            estimatedSeconds: 3,
            locationId: 'courtyard',
            castIds: ['clara'],
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            imagePrompt:
              'Medium eye-level shot of Clara in a navy wool coat waiting quietly beside the tall iron gate holding a lantern, Atmospheric 2D cel animation. --ar 9:16',
          },
        ],
      },
    ],
    p2Bible
  );
  assert.ok(
    crossDupIssues.some((i) => i.sceneIndex === 2 && i.code === 'duplicate_consecutive_beat'),
    'Should detect cross-scene duplicate_consecutive_beat at Scene 2 Beat 1'
  );

  // Reference-attachment helper + Markdown export line
  const refs = resolveBeatReferences(p2Scenes[1].beats[0], p2Bible);
  assert.deepEqual(refs.all, ['Stone Courtyard', 'Brass Sundial']);
  assert.equal(formatAttachReferencesLine(p2Scenes[1].beats[0], p2Bible), 'Stone Courtyard, Brass Sundial');
  const md = generateProductionMarkdown(
    {
      ...baseHistResult,
      locationSheet: {
        'Stone Courtyard': 'Cobblestone courtyard framed by iron gate.',
      },
      storyBible: p2Bible,
      scenes: p2Scenes,
    },
    'short',
    'TikTok'
  );
  assert.ok(md.includes('- **Attach References:** Stone Courtyard, Brass Sundial'));
  console.log('PASS: Phase 1 & 2 Story Bible extensions, systemInstruction split, grounding/state validators, cross-scene duplicate check, and Attach References export');

  // Phase A & Phase B tests: zero maxItems in COMPACT_BIBLE_SCHEMA, fixedElements + scenePlan normalization/injection,
  // Master Reference Sheet Prompts + Markdown export, rawInvalidLocationId preservation, missing_location_anchor,
  // scene_setting_mismatch, flat_emotion_label, upgraded Close-Up / ageStage / color-trait character appearance checks,
  // and beatRewriteService parity.
  const hasMaxItemsKey = (node: unknown): boolean => {
    if (!node || typeof node !== 'object') return false;
    if (Array.isArray(node)) return node.some((item) => hasMaxItemsKey(item));
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (k === 'maxItems' || hasMaxItemsKey(v)) return true;
    }
    return false;
  };
  assert.equal(hasMaxItemsKey(COMPACT_BIBLE_SCHEMA), false, 'COMPACT_BIBLE_SCHEMA must never contain maxItems');

  const abReq: GenerateStoryRequest = {
    story: 'In the workshop, Mara checked the sundial. Outside on the rainy street, she ran toward the harbor.',
    format: 'short',
    generationMode: 'image',
    storyMode: 'auto',
    characterStyle: 'Atmospheric 2D cel animation',
    platform: 'TikTok',
    durationMode: 'automatic',
  };
  const { bible: abBible, styleProfile: abStyle } = normalizeCompactBible(
    {
      title: 'The Harbor Sundial',
      storySummary: 'Mara discovers a cracked sundial in her workshop and races through rain to the harbor.',
      archetype: 'mystery_thriller',
      artStyle: 'Atmospheric 2D cel animation',
      colorPalette: 'slate blue, ochre, brass',
      lighting: 'warm tungsten lamp light',
      era: '1930s',
      setting: 'Clock Workshop',
      worldStyle: 'Atmospheric 2D cel animation',
      cast: [
        {
          id: 'mara',
          name: 'Mara',
          role: 'Watchmaker',
          visualLock: '30-year-old woman with dark hair parted on the left, round brass glasses, navy wool coat, and leather boots',
          shortLock: '30-year-old woman with dark hair, brass glasses, and navy wool coat',
          firstSceneIndex: 1,
          ageStages: [
            {
              stage: 'elder',
              fromSceneIndex: 3,
              visualLock: '68-year-old woman with silver bun, wire spectacles, and charcoal wool shawl',
              shortLock: '68-year-old woman with silver bun and charcoal shawl',
            },
          ],
        },
      ],
      locations: [
        {
          id: 'workshop',
          name: 'Clock Workshop',
          locationType: 'interior',
          visualLock: 'cramped brick clockmaker room with arched window and timber workbench',
          shortLock: 'cramped brick clockmaker room',
          fixedElements: [
            'tall arched window on left wall',
            'scarred oak workbench centered under brass lamp',
            'hanging wall clock rack along right wall',
          ],
          firstSceneIndex: 1,
        },
        {
          id: 'harbor_street',
          name: 'Rainy Harbor Street',
          locationType: 'exterior',
          visualLock: 'wet cobblestone street flanked by iron streetlamps and brick warehouses',
          shortLock: 'wet cobblestone street with iron streetlamps',
          fixedElements: [
            'brick warehouse wall on left',
            'wet cobblestone lane down center',
            'black iron streetlamp row on right',
          ],
          firstSceneIndex: 2,
        },
      ],
      props: [
        {
          id: 'sundial',
          name: 'Brass Sundial',
          shortLock: 'tarnished brass pocket sundial with cracked glass face',
          firstSceneIndex: 1,
        },
      ],
      propStates: [{ propId: 'sundial', fromSceneIndex: 2, state: 'split brass casing' }],
      locationStates: [{ locationId: 'workshop', fromSceneIndex: 2, state: 'darkened blackout room' }],
      withheldSecrets: [{ secret: 'smuggled gold bars under floorboards', revealSceneIndex: 3 }],
      scenePlan: [
        { sceneIndex: 1, locationId: 'workshop', timeOfDay: 'evening', lightingMood: 'warm tungsten lamp glow' },
        { sceneIndex: 2, locationId: 'harbor_street', timeOfDay: 'night', lightingMood: 'cold rain-slick streetlamp glow' },
      ],
      events: ['Mara inspects the sundial', 'Mara sprints down the rainy harbor street'],
    },
    abReq
  );

  assert.equal(abBible.locations[0].fixedElements?.length, 3);
  assert.equal(abBible.scenePlan?.length, 2);
  assert.equal(abBible.scenePlan?.[1].locationId, 'harbor_street');

  // Master Reference Sheet Prompts (character + age stage + empty location plates) + Markdown export
  const refSheets = buildMasterReferenceSheets(abBible, 'short', abStyle);
  assert.equal(refSheets.characters.length, 2, 'Expected base character + elder ageStage turnaround sheets');
  assert.ok(
    refSheets.characters[0].prompt.includes('Character reference turnaround sheet') &&
      refSheets.characters[0].prompt.includes('round brass glasses')
  );
  assert.ok(refSheets.characters[1].title.includes('Elder') && refSheets.characters[1].prompt.includes('silver bun'));
  assert.equal(refSheets.locations.length, 2, 'Expected 2 empty location master plates');
  assert.ok(refSheets.locations[0].prompt.includes('no people') && refSheets.locations[0].prompt.includes('tall arched window on left wall'));

  // Batch request + Single-beat rewrite prompt parity (fixedElements, scenePlan, active ageStage, propStates, locationStates, withheldSecrets)
  const abBatchPrompt = buildBatchPromptsRequest(
    [
      {
        index: 1,
        narratorLine: 'Mara gripped the sundial at the workbench.',
        estimatedSeconds: 3,
        beats: [{ beatIndex: 1, textSpan: 'Mara gripped the sundial at the workbench.', estimatedSeconds: 3 }],
      },
    ],
    abBible,
    abStyle,
    '--ar 9:16'
  );
  assert.ok(abBatchPrompt.includes('fixed landmarks: tall arched window on left wall'));
  assert.ok(abBatchPrompt.includes('[Planned Setting: Clock Workshop (id=workshop) | time=evening | lighting=warm tungsten lamp glow]'));

  const abRewritePrompt = buildSingleBeatRewritePrompt({
    result: {
      ...baseHistResult,
      storyBible: abBible,
      styleProfile: abStyle,
    },
    scene: {
      index: 2,
      narratorLine: 'Mara ran down the wet street.',
      estimatedSeconds: 3,
      beats: [],
    },
    beat: {
      beatIndex: 1,
      textSpan: 'Mara ran down the wet street.',
      estimatedSeconds: 3,
      locationId: 'harbor_street',
      castIds: ['mara'],
      shotType: 'Medium Shot',
      cameraAngle: 'Low-Angle',
      imagePrompt: 'Medium low-angle shot of Mara running, Atmospheric 2D cel animation. --ar 9:16',
    },
    prevBeat: null,
    nextBeat: null,
    format: 'short',
    instruction: 'Sharpen expression and rain lighting',
  });
  assert.ok(abRewritePrompt.includes('Planned Setting for Scene 2: Rainy Harbor Street'));
  assert.ok(abRewritePrompt.includes('Fixed landmarks: brick warehouse wall on left'));
  assert.ok(abRewritePrompt.includes('Prop Locks:'));
  assert.ok(abRewritePrompt.includes('Active Prop States (Scene 2):'));
  assert.ok(abRewritePrompt.includes('Active Location States (Scene 2):'));
  assert.ok(abRewritePrompt.includes('Withheld Secrets'));
  assert.ok(abRewritePrompt.includes('observable facial-muscle micro-cues'));

  // rawInvalidLocationId preservation (stops silent masking with locations[0]) + scenePlan timeOfDay/lightingMood propagation + clearing on mergePolishedBeats
  const abValidated = validateAndPolishImageScenes(
    [
      {
        index: 2,
        narratorLine: 'Outside on the rainy street, Mara sprinted past the lamps.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Outside on the rainy street, Mara sprinted past the lamps.',
            estimatedSeconds: 3,
            locationId: 'hallucinated_rooftop',
            castIds: ['mara'],
            shotType: 'Wide Shot',
            cameraAngle: 'Low-Angle',
            imagePrompt:
              'Wide low-angle shot of Mara with dark hair, round brass glasses, and navy wool coat looking scared on a blank ground, Atmospheric 2D cel animation. --ar 9:16',
          },
        ],
      },
    ],
    [
      {
        index: 2,
        narratorLine: 'Outside on the rainy street, Mara sprinted past the lamps.',
        estimatedSeconds: 3,
        beats: [{ beatIndex: 1, textSpan: 'Outside on the rainy street, Mara sprinted past the lamps.', estimatedSeconds: 3 }],
      },
    ],
    abBible,
    abStyle,
    '--ar 9:16'
  );
  assert.equal(abValidated[0].beats[0].rawInvalidLocationId, 'hallucinated_rooftop', 'Invalid locationId must be preserved on rawInvalidLocationId');
  assert.equal(abValidated[0].beats[0].locationId, 'harbor_street', 'Fallback locationId should prefer Planned Setting');
  assert.equal(abValidated[0].timeOfDay, 'night');
  assert.equal(abValidated[0].lightingState, 'cold rain-slick streetlamp glow');

  // New validators: missing_location_anchor, scene_setting_mismatch, flat_emotion_label, Close-Up face/hair check (skipping hand Close-Up), generic single-noun without color/material
  const abIssues = findImageContinuityIssues(
    [
      ...abValidated,
      {
        index: 3,
        narratorLine: 'Years later, Mara stood in the workshop.',
        estimatedSeconds: 6,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Years later, Mara opened her hands.',
            estimatedSeconds: 3,
            locationId: 'workshop',
            castIds: ['mara'],
            shotType: 'Close-Up',
            cameraAngle: 'High-Angle',
            imagePrompt:
              'Close-up high-angle shot of Mara hands gripping the split brass pocket sundial over the oak workbench, Atmospheric 2D cel animation. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'Mara gazed forward.',
            estimatedSeconds: 3,
            locationId: 'workshop',
            castIds: ['mara'],
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            imagePrompt:
              'Medium eye-level shot of Mara in a shawl with knitted brows and narrowed eyelids gripping the scarred oak workbench beside the tall arched window on left wall, Atmospheric 2D cel animation. --ar 9:16',
          },
        ],
      },
    ],
    abBible
  );
  const abCodes = new Set(abIssues.map((i) => i.code));
  assert.ok(abCodes.has('scene_setting_mismatch'), `Expected scene_setting_mismatch for rawInvalidLocationId: ${JSON.stringify(abIssues)}`);
  assert.ok(abCodes.has('missing_location_anchor'), `Expected missing_location_anchor on blank ground Wide beat: ${JSON.stringify(abIssues)}`);
  assert.ok(abCodes.has('flat_emotion_label'), `Expected flat_emotion_label for "looking scared": ${JSON.stringify(abIssues)}`);
  assert.equal(
    abIssues.some((i) => i.sceneIndex === 3 && i.beatIndex === 1 && i.code === 'missing_character_appearance'),
    false,
    `Hand Close-Up must NOT falsely trigger missing_character_appearance: ${JSON.stringify(abIssues)}`
  );
  assert.equal(
    abIssues.some((i) => i.sceneIndex === 3 && i.beatIndex === 2 && i.code === 'missing_character_appearance'),
    false,
    `Medium Shot with exact Continuity Sheet name attached must NOT falsely trigger missing_character_appearance: ${JSON.stringify(abIssues)}`
  );
  assert.equal(
    abIssues.some((i) => i.sceneIndex === 3 && i.beatIndex === 2 && i.code === 'flat_emotion_label'),
    false,
    `Concrete facial muscles ("knitted brows and narrowed eyelids") must NOT trigger flat_emotion_label`
  );

  // mergePolishedBeats clears rawInvalidLocationId
  const abMerged = mergePolishedBeats(
    abValidated,
    {
      scenes: [
        {
          sceneIndex: 2,
          beats: [
            {
              beatIndex: 1,
              shotType: 'Wide Shot',
              cameraAngle: 'Low-Angle',
              locationId: 'harbor_street',
              castIds: ['mara'],
              imagePrompt:
                'Wide low-angle shot of Mara with dark hair, round brass glasses, and navy wool coat sprinting with knitted brows along the wet cobblestone lane beside the brick warehouse wall and black iron streetlamp row, Atmospheric 2D cel animation. --ar 9:16',
            },
          ],
        },
      ],
    },
    [
      {
        index: 2,
        narratorLine: 'Outside on the rainy street, Mara sprinted past the lamps.',
        estimatedSeconds: 3,
        beats: [{ beatIndex: 1, textSpan: 'Outside on the rainy street, Mara sprinted past the lamps.', estimatedSeconds: 3 }],
      },
    ],
    abBible,
    abStyle,
    '--ar 9:16'
  );
  assert.equal(abMerged[0].beats[0].rawInvalidLocationId, undefined, 'mergePolishedBeats must clear rawInvalidLocationId once valid locationId is returned');

  // Markdown export omits redundant Master Reference Sheet Prompts and strips non-visual role prefixes for Storyboard Runner
  const abMd = generateProductionMarkdown(
    {
      ...baseHistResult,
      storyBible: abBible,
      styleProfile: abStyle,
      characterSheet: {
        Mara: 'Watchmaker: 45-year-old woman with dark hair and round brass glasses.',
      },
      scenes: abMerged,
    },
    'short',
    'TikTok'
  );
  assert.ok(!abMd.includes('## Master Reference Sheet Prompts'), 'Master Reference Sheet Prompts must be omitted for Storyboard Runner');
  assert.ok(abMd.includes('- **Mara:** 45-year-old woman with dark hair'), 'Role prefix must be stripped from Cast Continuity Sheet in Markdown export');
  assert.ok(!abMd.includes('Watchmaker: 45-year-old'), 'Role label must not leak into Storyboard Runner Cast Continuity Sheet');

  // Storyboard Runner checks: creature reference wording, shortened-alias Attach References match,
  // findExactReferenceNameIssues, and findEmptyEstablishingRunIssues
  const emuBible: StoryBible = {
    ...abBible,
    cast: [
      {
        id: 'emu_flock',
        name: 'Emu Flock',
        role: 'Antagonist Wildlife',
        visualLock: 'Large brown flightless birds with shaggy feathers and long pale legs',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'campion_field',
        name: 'Campion Wheat Field',
        locationType: 'exterior',
        visualLock: 'Sun-bleached Australian wheat field with wooden fence line',
        fixedElements: ['wheat rows on left', 'central dirt track', 'wooden fence line in distance'],
        firstSceneIndex: 1,
      },
    ],
    scenePlan: [],
  };
  const creatureSheets = buildMasterReferenceSheets(emuBible, 'short', abStyle);
  assert.ok(
    creatureSheets.characters[0].prompt.includes('Creature reference sheet') &&
      !creatureSheets.characters[0].prompt.includes('neutral relaxed posture'),
    'Non-human wildlife should use creature reference sheet wording'
  );
  const emuScenes: Scene[] = [
    {
      index: 1,
      narratorLine: 'The Great Emu War of 1932 was an unusual military operation against twenty thousand migrating emus.',
      estimatedSeconds: 6,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'The Great Emu War of 1932',
          shotType: 'Wide Establishing',
          cameraAngle: 'High-Angle',
          locationId: 'campion_field',
          castIds: [],
          estimatedSeconds: 2,
          imagePrompt: 'Wide high-angle shot of an empty landscape across wheat rows on left and wooden fence line in distance, Atmospheric 2D cel animation. --ar 9:16',
        },
        {
          beatIndex: 2,
          textSpan: 'was an unusual military operation',
          shotType: 'Wide Shot',
          cameraAngle: 'Eye-Level',
          locationId: 'campion_field',
          castIds: [],
          estimatedSeconds: 2,
          imagePrompt: 'Wide eye-level shot of an empty field under harsh sun with wheat rows on left and central dirt track, Atmospheric 2D cel animation. --ar 9:16',
        },
        {
          beatIndex: 3,
          textSpan: 'against twenty thousand migrating birds.',
          shotType: 'Wide Shot',
          cameraAngle: 'Low-Angle',
          locationId: 'campion_field',
          castIds: [],
          estimatedSeconds: 2,
          imagePrompt: 'Wide low-angle shot of an empty landscape with central dirt track and wooden fence line, Atmospheric 2D cel animation. --ar 9:16',
        },
        {
          beatIndex: 4,
          textSpan: 'The emus scattered through the grain.',
          shotType: 'Medium Shot',
          cameraAngle: 'Eye-Level',
          locationId: 'campion_field',
          castIds: [],
          estimatedSeconds: 2,
          imagePrompt: 'Medium eye-level shot of brown emus scattering along the central dirt track near wheat rows on left, Atmospheric 2D cel animation. --ar 9:16',
        },
      ],
    },
  ];
  const emuAttach = formatAttachReferencesLine(emuScenes[0].beats[3], emuBible);
  assert.ok(!emuAttach.includes('Emu Flock'), `Leading word "emus" must not falsely alias group cast "Emu Flock", got: ${emuAttach}`);
  const emuIssues = findImageContinuityIssues(emuScenes, emuBible);
  assert.ok(
    emuIssues.some((i) => i.beatIndex === 3 && i.code === 'empty_establishing_run'),
    `Expected empty_establishing_run on 3rd empty wide shot: ${JSON.stringify(emuIssues)}`
  );
  assert.ok(
    !emuIssues.some((i) => i.beatIndex === 4 && i.code === 'missing_exact_reference_name' && i.message.includes('Emu Flock')),
    `Leading word "emus" must not falsely alias group cast "Emu Flock" in missing_exact_reference_name: ${JSON.stringify(emuIssues)}`
  );
  console.log('PASS: Phase A & B + Storyboard Runner Image pipeline checks (no maxItems, fixedElements/scenePlan, exact names, empty establishing run, role strip, creature sheet)');

  // --- Phase 2: Staged Image Pipeline, Lighting-Free artStyle, Shot Planner, Thinking Levels & Schema Hygiene ---
  // 1. stripLightingFromArtStyle applied directly in normalizeCompactBible
  const p2Norm = normalizeCompactBible(
    {
      title: 'Lighting Test',
      artStyle: 'Hand-painted gouache with bright even lighting',
      styleTag: 'Gouache illustration, soft even lighting',
      colorPalette: 'Warm ochre and slate blue',
      lighting: 'Late afternoon amber sun',
      era: '1920s',
      setting: 'Old theater',
      worldStyle: 'Hand-painted gouache',
      cast: [{ name: 'Clara', role: 'Lead', visualLock: 'Woman in burgundy coat', shortLock: 'Woman in burgundy coat', firstSceneIndex: 1 }],
      locations: [{ name: 'Main Stage', locationType: 'interior', visualLock: 'Wooden theater stage with velvet curtains', shortLock: 'Wooden theater stage', fixedElements: ['velvet curtain left', 'footlights center'], firstSceneIndex: 1 }],
      props: [{ name: 'Brass Lantern', shortLock: 'Weathered brass lantern', firstSceneIndex: 1 }],
      scenePlan: [{ sceneIndex: 1, locationId: 'loc_1', timeOfDay: 'dusk', lightingMood: 'warm footlights' }],
    },
    {
      story: 'Clara carries a brass lantern across the main stage.',
      format: 'short',
      platform: 'YouTube Shorts',
      durationMode: 'automatic',
      generationMode: 'image',
      characterStyle: 'Hand-painted gouache with bright even lighting',
    }
  );
  assert.ok(!/even lighting/i.test(p2Norm.styleProfile.artStyle), `artStyle must be lighting-free, got: ${p2Norm.styleProfile.artStyle}`);
  assert.ok(!/even lighting/i.test(p2Norm.styleProfile.styleTag || ''), `styleTag must be lighting-free, got: ${p2Norm.styleProfile.styleTag}`);
  assert.ok(p2Norm.styleProfile.lighting.includes('amber'), 'Dedicated lighting field must remain intact');

  // 2. Clause-level beat splitting keeps exact word-for-word narration without choppy fragments
  const danceSentence = 'She stepped into the spotlight and spun around to dance it out to recover.';
  const danceBeats = splitSentenceIntoPhraseBeats(danceSentence);
  assert.ok(verifySceneBeatsJoinToNarration(danceSentence, danceBeats).valid, 'Split beats must match exact narration word-for-word');
  assert.ok(!danceBeats.some((b) => /^to dance it$/i.test(b.trim())), `Should not chop orphan "to dance it": ${JSON.stringify(danceBeats)}`);

  // 3. Shot Plan: build prompt, parse/validate, enforce diversity, fallback, and inject into batch prompt
  const p2Registry = {
    cast: p2Norm.bible.cast.map((c) => ({ id: c.id, name: c.name, cue: c.shortLock })),
    locations: p2Norm.bible.locations.map((l) => ({ id: l.id, name: l.name, cue: l.exteriorLock || l.interiorLock || l.visualLock })),
    props: (p2Norm.bible.props || []).map((p) => ({ id: p.id, name: p.name, cue: p.shortLock })),
  };
  const p2BeatInputs = [
    { beatIndex: 1, sceneIndex: 1, beatInScene: 1, narrationSpan: 'Clara steps onstage.', durationSec: 2.5 },
    { beatIndex: 2, sceneIndex: 1, beatInScene: 2, narrationSpan: 'She lifts the lantern.', durationSec: 2.5 },
    { beatIndex: 3, sceneIndex: 1, beatInScene: 3, narrationSpan: 'Dust drifts in the beams.', durationSec: 2.5 },
    { beatIndex: 4, sceneIndex: 1, beatInScene: 4, narrationSpan: 'Shadows stretch behind her.', durationSec: 2.5 },
  ];
  const spPrompt = buildShotPlanPrompt({ beats: p2BeatInputs, registry: p2Registry, mode: 'image', storyTitle: 'Lighting Test' });
  assert.ok(spPrompt.includes('Clara') && spPrompt.includes('Main Stage'), 'Shot plan prompt must include canonical entity names');

  const monotonousRaw = {
    beats: p2BeatInputs.map((bi) => ({
      beatIndex: bi.beatIndex,
      sceneIndex: bi.sceneIndex,
      beatInScene: bi.beatInScene,
      narrationSpan: bi.narrationSpan,
      locationId: 'Main Stage', // alias -> should normalize to canonical ID
      castIds: ['clara'],
      propIds: ['brass lantern'],
      shotSize: 'Wide Establishing',
      cameraAngle: 'eye-level',
      cameraMove: null,
      visualProof: 'Clara visible on wooden stage holding lantern',
      stateNotes: null,
    })),
  };
  const validatedSp = parseAndValidateShotPlan(monotonousRaw, p2Registry, 'image');
  assert.equal(validatedSp.beats[0].locationId, p2Norm.bible.locations[0].id, 'Should normalize location name to canonical ID');
  assert.equal(validatedSp.beats[0].castIds[0], p2Norm.bible.cast[0].id, 'Should normalize cast casing to canonical ID');
  const diversifiedSp = enforceShotPlanDiversity(validatedSp);
  assert.ok(diversifiedSp.diversityAdjustments.length > 0, 'Should adjust 4x repeated Wide Establishing / eye-level shots');

  const fallbackSp = enforceShotPlanDiversity(buildFallbackShotPlan(p2BeatInputs, p2Registry, 'image'));
  assert.equal(fallbackSp.beats.length, p2BeatInputs.length, 'Fallback shot plan must cover every beat');

  const spMap = new Map(diversifiedSp.beats.map((b) => [`${b.sceneIndex}:${b.beatInScene}`, b]));
  const p2BatchReq = buildBatchPromptsRequest(
    [
      {
        index: 1,
        narratorLine: 'Clara steps onstage.',
        estimatedSeconds: 2.5,
        beats: [{ beatIndex: 1, textSpan: 'Clara steps onstage.', estimatedSeconds: 2.5 }],
      },
    ],
    p2Norm.bible,
    p2Norm.styleProfile,
    '--ar 9:16',
    undefined,
    undefined,
    spMap
  );
  assert.ok(p2BatchReq.includes('[Shot Plan:'), 'Batch prompt must inject [Shot Plan: ...] when provided');
  assert.ok(!/even lighting/i.test(p2BatchReq.split('\n').find((l) => l.startsWith('Locked Art Style')) || ''), 'Locked Art Style line must be lighting-free');

  // 4. Default batch size tightened to 12 beats
  const sixteenBeats = Array.from({ length: 16 }, (_, idx) => ({
    index: idx + 1,
    narratorLine: `Line ${idx + 1}.`,
    estimatedSeconds: 2.5,
    beats: [{ beatIndex: 1, textSpan: `Line ${idx + 1}.`, estimatedSeconds: 2.5 }],
  }));
  const defaultBatches = splitScenesIntoBatches(sixteenBeats);
  assert.equal(defaultBatches.length, 2, '16 beats with default batch size 12 should split into 2 batches');
  assert.equal(defaultBatches[0].length, 12, 'First batch should hold 12 beats');

  // 5. ZERO maxItems / minItems across ALL active Gemini schemas
  const allActiveSchemas = [
    ['COMPACT_BIBLE_SCHEMA', COMPACT_BIBLE_SCHEMA],
    ['DIRECT_BATCH_SCHEMA', DIRECT_BATCH_SCHEMA],
    ['STORY_SHOT_PLAN_RESPONSE_SCHEMA', STORY_SHOT_PLAN_RESPONSE_SCHEMA],
  ] as const;
  for (const [name, schema] of allActiveSchemas) {
    const serialized = JSON.stringify(schema);
    assert.ok(!/"maxItems"\s*:/.test(serialized), `${name} must not contain maxItems`);
    assert.ok(!/"minItems"\s*:/.test(serialized), `${name} must not contain minItems`);
  }

  // 6. thinkingLevel >= 'low' for bible & shotPlan on Flash / Flash-Lite, scaling to 'medium' on Pro/Helium/Hydrogen/Neon
  assert.equal(resolveThinkingLevelForStage('gemini-3.5-flash-lite', 'bible'), 'low');
  assert.equal(resolveThinkingLevelForStage('gemini-3.5-flash-lite', 'shotPlan'), 'low');
  assert.equal(resolveThinkingLevelForStage('gemini-3.1-flash-lite-preview', 'bible'), 'low');
  assert.equal(resolveThinkingLevelForStage('gemini-3.1-flash-lite-preview', 'shotPlan'), 'low');
  assert.equal(resolveThinkingLevelForStage('gemini-4-hydrogen', 'bible'), 'medium');
  assert.equal(resolveThinkingLevelForStage('gemini-4-neon', 'shotPlan'), 'medium');
  assert.equal(resolveThinkingLevelForStage('gemini-helium', 'bible'), 'medium');

  // 7. System instruction uses middle-ground lighting-free artStyle and concise rule set
  const p2Sys = buildImageBatchSystemInstruction(p2Norm.styleProfile, '--ar 9:16', p2Norm.bible);
  assert.ok(p2Sys.includes('short visual anchor phrase'), 'System instruction should enforce middle-ground concise prompts');
  assert.ok(!/even lighting/i.test(p2Sys), 'System instruction must not leak lighting into artStyle');

  // 8. Resumable checkpoint persists and restores Stage 2 shotPlan
  const p2CkptKey = buildCheckpointKey('Clara steps onstage.', undefined, 'short', 'image', 'standard');
  saveGroundedCheckpoint({
    key: p2CkptKey,
    totalWords: 3,
    updatedAt: Date.now(),
    bible: p2Norm.bible,
    plannedScenes: [
      {
        index: 1,
        narratorLine: 'Clara steps onstage.',
        estimatedSeconds: 2.5,
        beats: [{ beatIndex: 1, textSpan: 'Clara steps onstage.', estimatedSeconds: 2.5 }],
      },
    ],
    shotPlan: diversifiedSp,
    completedScenes: [],
  });
  const { getGroundedCheckpoint: getP2Ckpt } = await import('../services/groundedCheckpoint');
  const restoredP2Ckpt = getP2Ckpt(p2CkptKey);
  assert.ok(restoredP2Ckpt?.shotPlan && restoredP2Ckpt.shotPlan.beats.length === diversifiedSp.beats.length, 'Checkpoint must persist and restore Stage 2 shotPlan');
  clearGroundedCheckpoint(p2CkptKey);

  console.log('PASS: Phase 2 Image pipeline checks (lighting-free artStyle, clause-level splitting, Shot Plan + diversity, batch size 12, no maxItems/minItems, thinkingLevel >= low, shotPlan checkpoint persistence)');

  // Live-test surgical fixes verification (Issues 1-4)
  // 1. Short-form punchy beat splitting & zero "to dance it" regression
  const dancingHook = 'The Dancing Plague of 1518 began in Strasbourg';
  const dancingHookBeats = splitSentenceIntoPhraseBeats(dancingHook, { shortForm: true });
  assert.equal(dancingHookBeats.length, 2, `Expected 2 punchy beats for short-form hook, got: ${JSON.stringify(dancingHookBeats)}`);
  assert.equal(dancingHookBeats[0], 'The Dancing Plague');
  assert.equal(dancingHookBeats[1], 'of 1518 began in Strasbourg');
  assert.ok(verifySceneBeatsJoinToNarration(dancingHook, dancingHookBeats).valid, 'Hook beats must join word-for-word');

  const expertSentence = 'Experts still debate the cause, citing ergot poisoning or mass stress-induced hysteria.';
  const expertBeats = splitSentenceIntoPhraseBeats(expertSentence, { shortForm: true });
  assert.ok(expertBeats.length >= 2, `Expected >=2 beats for long short-form sentence, got: ${JSON.stringify(expertBeats)}`);
  assert.ok(verifySceneBeatsJoinToNarration(expertSentence, expertBeats).valid, 'Expert beats must join word-for-word');

  const toDanceCheck = splitSentenceIntoPhraseBeats('She stepped out to dance it off in the square.', { shortForm: true });
  assert.ok(verifySceneBeatsJoinToNarration('She stepped out to dance it off in the square.', toDanceCheck).valid);
  assert.ok(!toDanceCheck.some((b) => /^to dance it$/i.test(b.trim())), `Should not orphan "to dance it": ${JSON.stringify(toDanceCheck)}`);

  // 2. Solid-backdrop stripping (default vs explicit flat style) + normalizeCompactBible exterior cleaning
  assert.equal(userExplicitlyRequestsSolidBackdrop('storybook medieval watercolor'), false);
  assert.equal(userExplicitlyRequestsSolidBackdrop('stickman whiteboard'), true);
  const strippedBackdrop = stripSolidBackdropPhrases('Cobblestone town square, solid-color background sky, timber houses.');
  assert.ok(!/solid[- ]color background/i.test(strippedBackdrop), `Should strip solid-color background sky: ${strippedBackdrop}`);
  assert.ok(/cobblestone/i.test(strippedBackdrop) && /timber houses/i.test(strippedBackdrop));

  const preservedBackdrop = stripSolidBackdropPhrases(
    'Minimalist stickman whiteboard, plain backdrop',
    userExplicitlyRequestsSolidBackdrop('stickman whiteboard')
  );
  assert.ok(/plain backdrop/i.test(preservedBackdrop), 'Should preserve solid backdrop when user explicitly requests stickman whiteboard');

  const liveFixReq: GenerateStoryRequest = {
    story: 'In 1518, crowds filled the town square stage in Strasbourg.',
    characterStyle: 'Storybook ink illustration',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'image',
    yearStamp: true,
    storyMode: 'auto',
  };
  const liveFixNorm = normalizeCompactBible(
    {
      title: 'Dancing Plague 1518',
      archetype: 'historical_documentary',
      artStyle: 'Storybook ink illustration with solid-color background',
      styleTag: 'Storybook ink illustration, plain backdrop',
      colorPalette: 'ochre, slate blue, parchment',
      lighting: 'soft overcast daylight',
      era: '1518',
      setting: 'Strasbourg',
      worldStyle: 'Medieval European town',
      cast: [{ name: 'Townspeople', role: 'Crowd', visualLock: 'Crowd in wool tunics and linen caps', shortLock: 'Crowded medieval townspeople', firstSceneIndex: 1 }],
      locations: [
        {
          name: 'Town Square Stage',
          locationType: 'exterior',
          visualLock: 'Timber stage in cobblestone square with solid background sky and distant spire.',
          shortLock: 'Timber stage under plain backdrop.',
          fixedElements: ['wooden stage center', 'solid-color background sky', 'half-timbered houses left'],
          firstSceneIndex: 1,
        },
      ],
      props: [
        { name: 'Wooden Stage', shortLock: 'Raised oak stage platform', firstSceneIndex: 1 },
        { name: 'Wooden Flute', shortLock: 'Carved wooden medieval flute', firstSceneIndex: 1 },
      ],
    },
    liveFixReq,
    liveFixReq.story,
    [liveFixReq.story],
    userExplicitlyRequestsSolidBackdrop(liveFixReq.characterStyle)
  );

  assert.ok(!/solid[- ]color background/i.test(liveFixNorm.styleProfile.artStyle), `artStyle should strip solid-color background: ${liveFixNorm.styleProfile.artStyle}`);
  assert.ok(!/plain backdrop/i.test(liveFixNorm.styleProfile.styleTag || ''), `styleTag should strip plain backdrop: ${liveFixNorm.styleProfile.styleTag}`);
  assert.ok(!/solid background sky/i.test(liveFixNorm.bible.locations[0].visualLock), `exterior visualLock should strip solid background sky: ${liveFixNorm.bible.locations[0].visualLock}`);
  assert.ok(!/plain backdrop/i.test(liveFixNorm.bible.locations[0].exteriorLock || ''), `exteriorLock should strip plain backdrop: ${liveFixNorm.bible.locations[0].exteriorLock}`);
  assert.ok(
    !(liveFixNorm.bible.locations[0].fixedElements || []).some((el) => /solid[- ]color background/i.test(el)),
    'exterior fixedElements should strip solid-color background sky'
  );

  // 3. Redundant structure prop dropped while portable prop kept
  const propNames = (liveFixNorm.bible.props || []).map((p) => p.name);
  assert.ok(!propNames.includes('Wooden Stage'), `Redundant "Wooden Stage" prop should be dropped when "Town Square Stage" is a Location, got: ${JSON.stringify(propNames)}`);
  assert.ok(propNames.includes('Wooden Flute'), `Portable "Wooden Flute" prop must be kept, got: ${JSON.stringify(propNames)}`);

  // 4. Prompt text rules check (natural sky/horizon, crowd-scale persistence, concise crowd cue)
  const liveBiblePrompt = buildCompactBiblePrompt(liveFixReq, [
    { index: 1, narratorLine: liveFixReq.story, estimatedSeconds: 3, beats: [{ beatIndex: 1, textSpan: liveFixReq.story, estimatedSeconds: 3 }] },
  ]);
  assert.ok(/natural sky and distant horizon/i.test(liveBiblePrompt), 'Bible prompt must require natural sky & distant horizon for exteriors');
  assert.ok(/solid-color background/i.test(liveBiblePrompt) && /NEVER/i.test(liveBiblePrompt), 'Bible prompt must forbid solid-color background in artStyle/exteriors');
  assert.ok(/hundreds of dancers crowding the street/i.test(liveBiblePrompt), 'Bible prompt must instruct crowd-scale escalations in locationStates');
  assert.ok(/Wooden Stage/i.test(liveBiblePrompt) && /Town Square Stage/i.test(liveBiblePrompt), 'Bible prompt must forbid redundant structure props');

  const liveBatchSys = buildImageBatchSystemInstruction(liveFixNorm.styleProfile, '--ar 9:16', liveFixNorm.bible);
  assert.ok(/natural sky and distant horizon depth/i.test(liveBatchSys), 'Batch system instruction must require natural sky & horizon depth on exterior beats');
  assert.ok(/PERSISTENT CROWD SCALE/i.test(liveBatchSys), 'Batch system instruction must enforce persistent crowd scale');
  assert.ok(/concise 4-8 word crowd cue/i.test(liveBatchSys), 'Batch system instruction must enforce concise 4-8 word crowd cue');

  console.log('PASS: Live-test surgical fixes (short-form splitting, solid-backdrop stripping, redundant structure prop dedupe, natural-sky/crowd-scale/concise-crowd-cue rules)');

  // --- Generalized root-cause fixes unit tests ---
  // 1. Multi-word Cast/Location/Prop names never match their leading modifier alone
  const genAliasBible: StoryBible = {
    archetype: 'historical_documentary',
    styleTag: 'Painterly 2D cel animation',
    colorPalette: 'ochre and slate',
    lighting: 'overcast daylight',
    era: '1880s',
    worldStyle: 'Painterly 2D cel animation',
    styleFamily: 'illustration_2d',
    cast: [
      { id: 'c_guards', name: 'Alderney Guards', role: 'Soldiers', visualLock: 'Two sentries in wool greatcoats and brass buttons.' },
      { id: 'c_crowd', name: 'Restless Crowd', role: 'Bystanders', visualLock: 'Townspeople in linen aprons and dark caps.' },
      { id: 'c_unique', name: 'Helena Vance', role: 'Courier', visualLock: 'Woman in leather satchel and slate cloak.' },
      { id: 'c_dup1', name: 'Thomas Mercer', role: 'Merchant', visualLock: 'Man in gray vest.' },
      { id: 'c_dup2', name: 'David Mercer', role: 'Clerk', visualLock: 'Man in brown coat.' },
    ],
    locations: [
      { id: 'loc_square', name: 'Alderney Market Square', locationType: 'exterior', visualLock: 'Cobblestone plaza beneath a restless sky and stone arches.' },
      { id: 'loc_bridge', name: 'River Tollhouse', locationType: 'exterior', visualLock: 'Timber bridge house spanning a misty river.' },
    ],
    props: [
      { id: 'prop_used', name: 'Wax-Sealed Dispatch', shortLock: 'rolled parchment letter stamped with red wax' },
      { id: 'prop_unused', name: 'Brass Astrolabe', shortLock: 'engraved pocket navigation disc' },
    ],
    events: [],
    withheld: [],
    forbidden: [],
    assumptions: [],
  };

  const modifierOnlyScenes: Scene[] = [
    {
      index: 1,
      narratorLine: 'Fog drifted past the crossing.',
      estimatedSeconds: 2,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Fog drifted past the crossing.',
          imagePrompt: 'Wide eye-level shot across the Alderney border and a restless street at dawn, Painterly 2D cel animation. --ar 9:16',
          estimatedSeconds: 2,
          locationId: 'loc_square',
          castIds: [],
        },
      ],
    },
  ];
  const modifierIssues = findExactReferenceNameIssues(modifierOnlyScenes, genAliasBible, (b) => b.imagePrompt || '');
  assert.equal(
    modifierIssues.some((iss) => /Alderney Guards|Restless Crowd/i.test(iss.message)),
    false,
    `Leading modifiers must never falsely match multi-word cast names: ${JSON.stringify(modifierIssues)}`
  );

  // 2. Unique personal surname alias works ONLY for a unique 2+ word personal name not in locations/common roles
  const uniqueSurnameScenes: Scene[] = [
    {
      index: 1,
      narratorLine: 'Vance handed over the envelope.',
      estimatedSeconds: 2,
      beats: [
        {
          beatIndex: 2,
          textSpan: 'Vance handed over the envelope.',
          imagePrompt: 'Medium low-angle shot of Vance crossing the plaza with a leather satchel, Painterly 2D cel animation. --ar 9:16',
          estimatedSeconds: 2,
          locationId: 'loc_square',
          castIds: [],
        },
      ],
    },
  ];
  const uniqueIssues = findExactReferenceNameIssues(uniqueSurnameScenes, genAliasBible, (b) => b.imagePrompt || '');
  assert.ok(
    uniqueIssues.some((iss) => iss.code === 'missing_exact_reference_name' && iss.message.includes('Helena Vance')),
    `Unique surname "Vance" should resolve to "Helena Vance": ${JSON.stringify(uniqueIssues)}`
  );

  const dupSurnameScenes: Scene[] = [
    {
      index: 1,
      narratorLine: 'Mercer waited by the gate.',
      estimatedSeconds: 2,
      beats: [
        {
          beatIndex: 3,
          textSpan: 'Mercer waited by the gate.',
          imagePrompt: 'Medium eye-level shot of Mercer beside the tollhouse gate, Painterly 2D cel animation. --ar 9:16',
          estimatedSeconds: 2,
          locationId: 'loc_bridge',
          castIds: [],
        },
      ],
    },
  ];
  const dupIssues = findExactReferenceNameIssues(dupSurnameScenes, genAliasBible, (b) => b.imagePrompt || '');
  assert.equal(
    dupIssues.some((iss) => /Thomas Mercer|David Mercer/i.test(iss.message)),
    false,
    `Ambiguous surname "Mercer" shared by 2 cast members must not alias: ${JSON.stringify(dupIssues)}`
  );

  // 3. Structural short-form grammar guard across multiple verb + article/object patterns
  const grammarSentences = [
    'The courier delivered the sealed letter to the harbor gate.',
    'Engineers inspected the damaged bridge before the afternoon storm.',
    'Farmers harvested the golden grain across the terraced valley.',
  ];
  for (const s of grammarSentences) {
    const splits = splitSentenceIntoPhraseBeats(s, { shortForm: true });
    assert.ok(verifySceneBeatsJoinToNarration(s, splits).valid, `Exact join failed for: "${s}" -> ${JSON.stringify(splits)}`);
    for (let k = 0; k < splits.length - 1; k++) {
      const check = hasInvalidSplitEnding(splits[k], splits[k + 1]);
      assert.equal(
        check.invalid,
        false,
        `Invalid short-form split in "${s}": "${splits[k]}" | "${splits[k + 1]}" (${check.reason})`
      );
    }
  }

  // 4. duplicate_consecutive_beat strips shared Bible boilerplate (style + loc + cast/prop)
  //    and skips different camera angles / distinct actions while flagging true clones
  const dupTestScenes: Scene[] = [
    {
      index: 1,
      narratorLine: 'Helena Vance carried the dispatch across the plaza.',
      estimatedSeconds: 6,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Helena Vance arrived',
          shotType: 'Medium Shot',
          cameraAngle: 'Eye-Level',
          locationId: 'loc_square',
          castIds: ['c_unique'],
          estimatedSeconds: 2,
          imagePrompt:
            'Medium eye-level shot of Helena Vance in a leather satchel and slate cloak holding Wax-Sealed Dispatch rolled parchment letter stamped with red wax, stepping onto cobblestone plaza beneath a restless sky and stone arches, Painterly 2D cel animation. --ar 9:16',
        },
        {
          beatIndex: 2,
          textSpan: 'and inspected the seal.',
          shotType: 'Medium Shot',
          cameraAngle: 'High-Angle',
          locationId: 'loc_square',
          castIds: ['c_unique'],
          estimatedSeconds: 2,
          imagePrompt:
            'Medium high-angle shot of Helena Vance in a leather satchel and slate cloak holding Wax-Sealed Dispatch rolled parchment letter stamped with red wax, stepping onto cobblestone plaza beneath a restless sky and stone arches, Painterly 2D cel animation. --ar 9:16',
        },
        {
          beatIndex: 3,
          textSpan: 'She slid it under the iron grate.',
          shotType: 'Medium Shot',
          cameraAngle: 'High-Angle',
          locationId: 'loc_square',
          castIds: ['c_unique'],
          estimatedSeconds: 2,
          imagePrompt:
            'Medium high-angle shot of Helena Vance in a leather satchel and slate cloak tucking Wax-Sealed Dispatch rolled parchment letter stamped with red wax beneath a rusted iron grate beside dry moss, Painterly 2D cel animation. --ar 9:16',
        },
        {
          beatIndex: 4,
          textSpan: 'Then she froze beside the grate.',
          shotType: 'Medium Shot',
          cameraAngle: 'High-Angle',
          locationId: 'loc_square',
          castIds: ['c_unique'],
          estimatedSeconds: 2,
          imagePrompt:
            'Medium high-angle shot of Helena Vance in a leather satchel and slate tucking Wax-Sealed Dispatch rolled parchment letter stamped with red wax beneath a rusted iron grate beside dry moss, Painterly 2D cel animation. --ar 9:16',
        },
      ],
    },
  ];
  const dupCheckIssues = findImageContinuityIssues(dupTestScenes, genAliasBible);
  assert.equal(
    dupCheckIssues.some((iss) => iss.code === 'duplicate_consecutive_beat' && iss.beatIndex === 2),
    false,
    'Different camera angle must never flag duplicate_consecutive_beat'
  );
  assert.equal(
    dupCheckIssues.some((iss) => iss.code === 'duplicate_consecutive_beat' && iss.beatIndex === 3),
    false,
    'Distinct core action sharing cast/prop/location locks must not flag duplicate_consecutive_beat'
  );
  assert.ok(
    dupCheckIssues.some((iss) => iss.code === 'duplicate_consecutive_beat' && iss.beatIndex === 4),
    'Truly identical framing, angle, and action must still flag duplicate_consecutive_beat'
  );

  // 5. location_whiplash allows clean single A->B->A cutaway to established B, flags A->B->A->B ping-pong
  const cutawayCleanScenes: Scene[] = [
    {
      index: 1,
      narratorLine: 'She crossed the plaza as the tollhouse bell rang.',
      estimatedSeconds: 6,
      beats: [
        { beatIndex: 1, textSpan: 'She crossed', shotType: 'Wide Shot', locationId: 'loc_square', imagePrompt: 'Wide shot at Alderney Market Square. --ar 9:16', estimatedSeconds: 2 },
        { beatIndex: 2, textSpan: 'as the bell rang', shotType: 'Medium Shot', locationId: 'loc_bridge', imagePrompt: 'Medium shot at River Tollhouse. --ar 9:16', estimatedSeconds: 2 },
        { beatIndex: 3, textSpan: 'toward the arches.', shotType: 'Close-Up', locationId: 'loc_square', imagePrompt: 'Close-up at Alderney Market Square. --ar 9:16', estimatedSeconds: 2 },
      ],
    },
  ];
  assert.equal(
    findImageContinuityIssues(cutawayCleanScenes, genAliasBible).some((iss) => iss.code === 'location_whiplash'),
    false,
    'Single clean A->B->A cutaway to an established Story Bible location must not emit location_whiplash'
  );

  const pingPongScenes: Scene[] = [
    {
      index: 1,
      narratorLine: 'She bounced back and forth.',
      estimatedSeconds: 8,
      beats: [
        { beatIndex: 1, textSpan: 'Start', shotType: 'Wide Shot', locationId: 'loc_square', imagePrompt: 'Wide shot at Alderney Market Square. --ar 9:16', estimatedSeconds: 2 },
        { beatIndex: 2, textSpan: 'Cut', shotType: 'Medium Shot', locationId: 'loc_bridge', imagePrompt: 'Medium shot at River Tollhouse. --ar 9:16', estimatedSeconds: 2 },
        { beatIndex: 3, textSpan: 'Back', shotType: 'Close-Up', locationId: 'loc_square', imagePrompt: 'Close-up at Alderney Market Square. --ar 9:16', estimatedSeconds: 2 },
        { beatIndex: 4, textSpan: 'Again', shotType: 'Medium Shot', locationId: 'loc_bridge', imagePrompt: 'Medium shot at River Tollhouse. --ar 9:16', estimatedSeconds: 2 },
      ],
    },
  ];
  assert.ok(
    findImageContinuityIssues(pingPongScenes, genAliasBible).some((iss) => iss.code === 'location_whiplash'),
    'Rapid alternating A->B->A->B ping-pong must emit location_whiplash'
  );

  // 6. markdownExport prunes 0-reference Prop from ## Prop Continuity Sheet while keeping referenced Prop
  const exportedMd = generateProductionMarkdown(
    {
      request: {
        story: 'Helena Vance delivered the Wax-Sealed Dispatch.',
        characterStyle: 'Painterly 2D cel animation',
        format: 'short',
        platform: 'YouTube Shorts',
        durationMode: 'automatic',
        generationMode: 'image',
        storyMode: 'auto',
      },
      title: 'Border Courier',
      storyBible: genAliasBible,
      styleProfile: {
        artStyle: 'Painterly 2D cel animation',
        styleFamily: 'illustration_2d',
        colorPalette: 'ochre and slate',
        lighting: 'overcast daylight',
        aspectRatio: '9:16',
      } as any,
      scenes: dupTestScenes,
      totalEstimatedSeconds: 6,
      createdAt: new Date().toISOString(),
    } as any,
    'short',
    'YouTube Shorts'
  );
  assert.ok(exportedMd.includes('## Prop Continuity Sheet'), 'Export must preserve exact Prop Continuity Sheet heading');
  assert.ok(exportedMd.includes('Wax-Sealed Dispatch'), 'Referenced prop must be kept in Prop Continuity Sheet');
  assert.ok(!exportedMd.includes('Brass Astrolabe'), '0-reference prop must be pruned from Prop Continuity Sheet');

  // 7. System instruction includes concise repeated wardrobe reminder & documentary cutaway rules
  const genSys = buildImageBatchSystemInstruction(
    { artStyle: 'Painterly 2D cel animation', styleFamily: 'illustration_2d', colorPalette: 'ochre and slate', lighting: 'overcast daylight' } as any,
    '--ar 9:16',
    genAliasBible
  );
  assert.ok(/short visual anchor phrase/i.test(genSys), 'Batch system instruction must require concise wardrobe anchor phrase');
  assert.ok(/documentary cutaways/i.test(genSys), 'Batch system instruction must allow documentary cutaways');

  console.log('PASS: Generalized root-cause unit tests (multi-word modifiers, unique surname alias, structural grammar guards, boilerplate-stripped duplicate check, cutaway-aware whiplash, unused prop pruning)');

  // --- Post-a4947b8 Generalized Bugfix Tests ---
  {
    const sharedBible: StoryBible = {
      colorPalette: 'slate blue and warm ochre',
      lighting: 'overcast daylight',
      era: '1971',
      worldStyle: 'Painterly 2D cel animation',
      styleFamily: 'illustration_2d',
      events: [],
      withheld: [],
      forbidden: [],
      assumptions: [],
      cast: [
        {
          id: 'alex',
          name: 'Alex Mercer',
          role: 'Courier',
          visualLock: 'Man in dark grey trench coat.',
          shortLock: 'Man in dark grey trench coat',
          firstSceneIndex: 1,
        },
        {
          id: 'elena',
          name: 'Elena Mercer',
          role: 'Archivist',
          visualLock: 'Woman in yellow dress.',
          shortLock: 'Woman in yellow dress',
          firstSceneIndex: 1,
        },
        {
          id: 'unused_cast',
          name: 'Victor Hale',
          role: 'Inspector',
          visualLock: 'Man in brown tweed suit.',
          shortLock: 'Man in brown tweed suit',
          firstSceneIndex: 2,
        },
      ],
      locations: [
        {
          id: 'airfield',
          name: 'North Airfield',
          locationType: 'exterior',
          visualLock: 'Wide concrete tarmac under grey clouds.',
          firstSceneIndex: 1,
        },
        {
          id: 'unused_loc',
          name: 'Subterranean Vault',
          locationType: 'interior',
          visualLock: 'Reinforced steel archive vault.',
          firstSceneIndex: 2,
        },
      ],
      props: [
        {
          id: 'dispatch_case',
          name: 'Leather Courier Satchel',
          shortLock: 'Worn leather courier satchel',
          firstSceneIndex: 1,
        },
        {
          id: 'short_satchel',
          name: 'Satchel',
          shortLock: 'Shorter prop name used to verify longest-first masking',
          firstSceneIndex: 1,
        },
        {
          id: 'used_prop',
          name: 'Brass Compass',
          shortLock: 'Small weathered brass pocket compass',
          firstSceneIndex: 1,
        },
        {
          id: 'unused_prop',
          name: 'Silver Sextant',
          shortLock: 'Antique marine sextant in wooden box',
          firstSceneIndex: 2,
        },
      ],
    };

    // 1. Shared-surname & substring-collision isolation
    const alexOnlyBeat = {
      beatIndex: 1,
      textSpan: 'Alex Mercer checked the manifest.',
      shotType: 'Medium Shot',
      locationId: 'airfield',
      castIds: ['alex'],
      estimatedSeconds: 3,
      imagePrompt: 'Medium shot of Alex Mercer holding the Leather Courier Satchel and Brass Compass at North Airfield. --ar 9:16',
    };
    const resolved = resolveBeatReferences(alexOnlyBeat, sharedBible);
    assert.ok(resolved.cast.includes('Alex Mercer'), `Expected Alex Mercer to be attached: ${JSON.stringify(resolved.cast)}`);
    assert.ok(!resolved.cast.includes('Elena Mercer'), `Shared surname "Mercer" must NEVER attach Elena Mercer: ${JSON.stringify(resolved.cast)}`);
    assert.ok(resolved.props.includes('Leather Courier Satchel'), `Expected full prop name to attach: ${JSON.stringify(resolved.props)}`);
    assert.ok(!resolved.props.includes('Satchel'), `Longest-first masking must block substring alias "Satchel" inside already-matched prop name: ${JSON.stringify(resolved.props)}`);

    // Verify findExactReferenceNameIssues does NOT falsely flag Elena Mercer via shared surname "Mercer"
    const nameIssues = findExactReferenceNameIssues(
      [
        {
          index: 1,
          narratorLine: 'Alex Mercer waited by the hangar.',
          estimatedSeconds: 3,
          beats: [alexOnlyBeat],
        },
      ],
      sharedBible,
      (b) => b.imagePrompt || ''
    );
    assert.equal(
      nameIssues.some((iss) => iss.message.includes('Elena Mercer')),
      false,
      `findExactReferenceNameIssues must NOT flag Elena Mercer for shared surname "Mercer": ${JSON.stringify(nameIssues)}`
    );

    // 2. Single-beat Year Stamp isolation & duplicate-word cleanup
    const withOverlay = 'Wide shot of North Airfield in 1971. A translucent corner bar displays 1971. --ar 9:16';
    const strippedOverlay = stripLeakedYearStampOverlay(withOverlay, false);
    assert.ok(!/translucent corner bar/i.test(strippedOverlay), `Expected leaked corner bar overlay to be stripped: ${strippedOverlay}`);
    assert.ok(/in 1971/i.test(strippedOverlay), `Normal scene prose "in 1971" must be preserved: ${strippedOverlay}`);
    assert.ok(strippedOverlay.endsWith('--ar 9:16'), `Aspect flag must remain intact: ${strippedOverlay}`);

    const keptOverlay = stripLeakedYearStampOverlay(withOverlay, true);
    assert.equal(keptOverlay, withOverlay, 'When allowYearStamp is true, overlay text must be preserved unchanged');

    const fgLettering = 'Medium shot of the tarmac. Crisp foreground overlay lettering in the upper frame reading 1971. --ar 9:16';
    assert.ok(
      !/foreground overlay lettering/i.test(stripLeakedYearStampOverlay(fgLettering, false)),
      'Expected foreground overlay lettering reading 1971 to be stripped'
    );

    assert.equal(collapseConsecutiveDuplicateWords('Tarmac tarmac runway'), 'Tarmac runway');
    assert.equal(collapseConsecutiveDuplicateWords('She had had enough of that that plan.'), 'She had had enough of that that plan.');

    // 3. Generalized wardrobe_drift (compound garments + clause proximity vs true color conflict)
    const matchingWardrobeGraph = buildSceneStateGraph({
      title: 'Wardrobe Match Test',
      totalDurationSeconds: 4,
      generationMode: 'image',
      characterSheet: {},
      locationSheet: {},
      storyBible: sharedBible,
      styleProfile: {
        artStyle: 'Painterly 2D cel animation',
        styleFamily: 'illustration_2d',
        colorPalette: 'slate blue and warm ochre',
        lighting: 'overcast daylight',
        aspectRatio: '9:16',
      } as any,
      scenes: [
        {
          index: 1,
          narratorLine: 'Elena Mercer stood on the tarmac.',
          estimatedSeconds: 8,
          beats: [
            {
              beatIndex: 1,
              textSpan: 'Elena Mercer stood on the tarmac.',
              shotType: 'Wide Shot',
              locationId: 'airfield',
              castIds: ['elena'],
              estimatedSeconds: 4,
              imagePrompt: 'Wide shot of Elena Mercer in a yellow dress at North Airfield. --ar 9:16',
            },
            {
              beatIndex: 2,
              textSpan: 'She turned toward the hangar.',
              shotType: 'Medium Shot',
              locationId: 'airfield',
              castIds: ['elena'],
              estimatedSeconds: 4,
              imagePrompt: 'Medium shot of Elena Mercer in a pale yellow cotton A-line mini-dress at North Airfield. --ar 9:16',
            },
          ],
        },
      ],
    });
    assert.equal(
      matchingWardrobeGraph.anomalies.some((c) => c.code === 'wardrobe_drift'),
      false,
      `Locked "yellow dress" vs "pale yellow cotton A-line mini-dress" must NOT trigger wardrobe_drift: ${JSON.stringify(matchingWardrobeGraph.anomalies)}`
    );

    const conflictingWardrobeGraph = buildSceneStateGraph({
      title: 'Wardrobe Conflict Test',
      totalDurationSeconds: 8,
      generationMode: 'image',
      characterSheet: {},
      locationSheet: {},
      storyBible: sharedBible,
      styleProfile: {
        artStyle: 'Painterly 2D cel animation',
        styleFamily: 'illustration_2d',
        colorPalette: 'slate blue and warm ochre',
        lighting: 'overcast daylight',
        aspectRatio: '9:16',
      } as any,
      scenes: [
        {
          index: 1,
          narratorLine: 'Elena Mercer stood on the tarmac.',
          estimatedSeconds: 8,
          beats: [
            {
              beatIndex: 1,
              textSpan: 'Elena Mercer stood on the tarmac.',
              shotType: 'Wide Shot',
              locationId: 'airfield',
              castIds: ['elena'],
              estimatedSeconds: 4,
              imagePrompt: 'Wide shot of Elena Mercer in a yellow dress at North Airfield. --ar 9:16',
            },
            {
              beatIndex: 2,
              textSpan: 'She turned toward the hangar.',
              shotType: 'Medium Shot',
              locationId: 'airfield',
              castIds: ['elena'],
              estimatedSeconds: 4,
              imagePrompt: 'Medium shot of Elena Mercer in a red mini-dress at North Airfield. --ar 9:16',
            },
          ],
        },
      ],
    });
    assert.equal(
      conflictingWardrobeGraph.anomalies.some((c) => c.code === 'wardrobe_drift'),
      true,
      `Locked "yellow dress" vs "red mini-dress" MUST trigger wardrobe_drift: ${JSON.stringify(conflictingWardrobeGraph.anomalies)}`
    );

    // 4. Neighbor-aware beat rewrite (including cross-scene neighbors when prevBeat/nextBeat are null)
    const neighborScenes: Scene[] = [
      {
        index: 1,
        narratorLine: 'First line.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'First line.',
            shotType: 'Wide Establishing',
            cameraAngle: 'High-Angle',
            locationId: 'airfield',
            castIds: ['alex'],
            estimatedSeconds: 3,
            imagePrompt: 'Wide high-angle establishing shot of North Airfield tarmac in rain. --ar 9:16',
          },
        ],
      },
      {
        index: 2,
        narratorLine: 'Middle line.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Middle line.',
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            locationId: 'airfield',
            castIds: ['alex'],
            estimatedSeconds: 3,
            imagePrompt: 'Medium eye-level shot of Alex Mercer checking the Brass Compass. --ar 9:16',
          },
        ],
      },
      {
        index: 3,
        narratorLine: 'Final line.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Final line.',
            shotType: 'Close-Up',
            cameraAngle: 'Low-Angle',
            locationId: 'airfield',
            castIds: ['elena'],
            estimatedSeconds: 3,
            imagePrompt: 'Close-up low-angle shot of Elena Mercer closing the ledger door. --ar 9:16',
          },
        ],
      },
    ];
    const rewritePrompt = buildSingleBeatRewritePrompt({
      result: {
        request: {
          story: 'First line. Middle line. Final line.',
          characterStyle: 'Painterly 2D cel animation',
          format: 'short',
          platform: 'YouTube Shorts',
          durationMode: 'automatic',
          generationMode: 'image',
          storyMode: 'auto',
        },
        title: 'Station Ledger',
        storyBible: sharedBible,
        styleProfile: {
          artStyle: 'Painterly 2D cel animation',
          styleFamily: 'illustration_2d',
          colorPalette: 'slate blue and warm ochre',
          lighting: 'overcast daylight',
          aspectRatio: '9:16',
        } as any,
        scenes: neighborScenes,
        totalEstimatedSeconds: 9,
        createdAt: new Date().toISOString(),
      } as any,
      scene: neighborScenes[1],
      beat: neighborScenes[1].beats[0],
      prevBeat: null,
      nextBeat: null,
      format: 'short',
      instruction: 'Clarify the compass inspection.',
    });
    assert.ok(/Adjacent Beat Context/i.test(rewritePrompt), 'Rewrite prompt must include Adjacent Beat Context');
    assert.ok(/Wide Establishing/i.test(rewritePrompt) && /High-Angle/i.test(rewritePrompt), 'Rewrite prompt must include previous beat framing');
    assert.ok(/Close-Up/i.test(rewritePrompt) && /Low-Angle/i.test(rewritePrompt), 'Rewrite prompt must include next beat framing');
    assert.ok(/chronological/i.test(rewritePrompt) && /avoid repeating/i.test(rewritePrompt), 'Rewrite prompt must instruct chronological progression and anti-repeat framing');

    // 5. 0-beat Cast, Location, and Prop pruning in markdownExport
    const prunedMd = generateProductionMarkdown(
      {
        request: {
          story: 'Alex Mercer checked the Brass Compass at North Airfield.',
          characterStyle: 'Painterly 2D cel animation',
          format: 'short',
          platform: 'YouTube Shorts',
          durationMode: 'automatic',
          generationMode: 'image',
          storyMode: 'auto',
        },
        title: 'Station Ledger',
        storyBible: sharedBible,
        characterSheet: {
          'Alex Mercer': 'Man in dark grey trench coat.',
          'Victor Hale': 'Man in brown tweed suit.',
        },
        locationSheet: {
          'North Airfield': 'Wide concrete tarmac under grey clouds.',
          'Subterranean Vault': 'Reinforced steel archive vault.',
        },
        styleProfile: {
          artStyle: 'Painterly 2D cel animation',
          styleFamily: 'illustration_2d',
          colorPalette: 'slate blue and warm ochre',
          lighting: 'overcast daylight',
          aspectRatio: '9:16',
        } as any,
        scenes: [
          {
            index: 1,
            narratorLine: 'Alex Mercer checked the Brass Compass at North Airfield.',
            estimatedSeconds: 3,
            beats: [alexOnlyBeat],
          },
        ],
        totalEstimatedSeconds: 3,
        createdAt: new Date().toISOString(),
      } as any,
      'short',
      'YouTube Shorts'
    );
    const extractSheetSection = (md: string, heading: string) => {
      const start = md.indexOf(heading);
      assert.ok(start >= 0, `Must preserve ${heading} heading`);
      const after = md.slice(start + heading.length);
      const next = after.search(/\n## /);
      return next >= 0 ? after.slice(0, next) : after;
    };
    const castSheet = extractSheetSection(prunedMd, '## Cast Continuity Sheet');
    const locationSheet = extractSheetSection(prunedMd, '## Location Continuity Sheet');
    const propSheet = extractSheetSection(prunedMd, '## Prop Continuity Sheet');
    assert.ok(castSheet.includes('Alex Mercer'), 'Referenced cast member must be kept in Cast Continuity Sheet');
    assert.ok(!castSheet.includes('Victor Hale'), '0-beat cast member must be pruned from Cast Continuity Sheet');
    assert.ok(locationSheet.includes('North Airfield'), 'Referenced location must be kept in Location Continuity Sheet');
    assert.ok(!locationSheet.includes('Subterranean Vault'), '0-beat location must be pruned from Location Continuity Sheet');
    assert.ok(propSheet.includes('Brass Compass'), 'Referenced prop must be kept in Prop Continuity Sheet');
    assert.ok(!propSheet.includes('Silver Sextant'), '0-beat prop must be pruned from Prop Continuity Sheet');

    console.log('PASS: Post-a4947b8 bugfix tests (shared-surname/substring isolation, year-stamp & duplicate-word sanitizers, generalized wardrobe_drift, neighbor-aware beat rewrite, 0-beat Cast/Location/Prop pruning)');
  }

  // Generalized continuity hardening tests (planned location resolution, exact reference names, baseline cast rule, concise title)
  {
    const req: GenerateStoryRequest = {
      story: 'Clara stood in the yard. Later she performed on stage. That night she rested inside the quiet room.',
      characterStyle: 'Painterly 2D cel animation',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'image',
      yearStamp: true,
      storyMode: 'auto',
    };
    const { bible, styleProfile, title: normalizedTitle } = normalizeCompactBible(
      {
        title: 'The Lantern Keeper Journey Across Three Cities And One Stormy Winter Night With Unexpected Guests And Broken Clocks Forever Changed Everything In The Harbor Before Dawn Finally Arrived Over Quiet Rooftops And Distant Hills While Everyone Slept Soundly Waiting For Morning To Bring Calm Weather Back Home',
        archetype: 'character_narrative',
        artStyle: 'Painterly 2D cel animation',
        colorPalette: 'warm ochre and cool slate',
        lighting: 'soft overcast daylight',
        era: '1920s',
        setting: 'Yard',
        worldStyle: 'Painterly 2D cel animation',
        cast: [
          {
            id: 'clara_bennett',
            name: 'Clara Bennett',
            role: 'Lead',
            visualLock: 'Woman in olive wool coat and brown boots.',
            shortLock: 'Woman in olive coat',
            firstSceneIndex: 1,
          },
          {
            id: 'jonas_reed',
            name: 'Jonas Reed',
            role: 'Stagehand',
            visualLock: 'Man in charcoal vest and cap.',
            shortLock: 'Man in charcoal vest',
            firstSceneIndex: 2,
          },
        ],
        locations: [
          { id: 'loc_yard', name: 'Yard', locationType: 'exterior', visualLock: 'Open cobblestone yard under grey clouds.', firstSceneIndex: 1 },
          { id: 'loc_stage', name: 'Stage', locationType: 'interior', visualLock: 'Timber stage framed by velvet curtains.', firstSceneIndex: 2 },
          { id: 'loc_room', name: 'Room', locationType: 'interior', visualLock: 'Quiet plastered room with narrow window.', firstSceneIndex: 3 },
        ],
        scenePlan: [
          { sceneIndex: 1, locationId: 'loc_yard', timeOfDay: 'morning', lightingMood: 'soft daylight' },
          { sceneIndex: 2, locationId: 'loc_stage', timeOfDay: 'evening', lightingMood: 'amber footlights' },
          { sceneIndex: 3, locationId: 'loc_room', timeOfDay: 'night', lightingMood: 'dim lamp glow' },
        ],
      },
      req
    );

    // 1. Multi-scene planned location resolution never leaks locations[0] (Yard) when model omits/emits invalid locationId
    const plannedScenes = [
      {
        index: 1,
        narratorLine: 'Clara stood in the yard.',
        estimatedSeconds: 2.5,
        beats: [{ beatIndex: 1, textSpan: 'Clara stood in the yard.', estimatedSeconds: 2.5 }],
      },
      {
        index: 2,
        narratorLine: 'Later she performed on stage.',
        estimatedSeconds: 2.5,
        beats: [{ beatIndex: 1, textSpan: 'Later she performed on stage.', estimatedSeconds: 2.5 }],
      },
      {
        index: 3,
        narratorLine: 'That night she rested inside the quiet room.',
        estimatedSeconds: 2.5,
        beats: [{ beatIndex: 1, textSpan: 'That night she rested inside the quiet room.', estimatedSeconds: 2.5 }],
      },
    ];
    const shotPlanByKey = new Map([
      [
        '2:1',
        {
          beatIndex: 2,
          sceneIndex: 2,
          beatInScene: 1,
          narrationSpan: 'Later she performed on stage.',
          shotSize: 'Medium Shot' as const,
          cameraAngle: 'Low-Angle' as const,
          cameraMotion: 'Static' as const,
          locationId: 'loc_stage',
          castIds: ['clara_bennett', 'jonas_reed'],
          propIds: [],
          visualProof: 'Performer gesturing under footlights',
          stateNotes: '',
        },
      ],
    ]);
    const polished = validateAndPolishImageScenes(
      [
        {
          index: 1,
          narratorLine: 'Clara stood in the yard.',
          estimatedSeconds: 2.5,
          beats: [
            {
              beatIndex: 1,
              textSpan: '',
              estimatedSeconds: 0,
              shotType: 'Wide Shot',
              cameraAngle: 'Eye-Level',
              locationId: 'loc_yard',
              castIds: ['clara_bennett'],
              imagePrompt: 'Wide eye-level shot of Clara Bennett in olive coat at Yard, rendered in Painterly 2D cel animation. --ar 9:16',
            },
          ],
        },
        {
          index: 2,
          narratorLine: 'Later she performed on stage.',
          estimatedSeconds: 2.5,
          beats: [
            {
              beatIndex: 1,
              textSpan: '',
              estimatedSeconds: 0,
              shotType: 'Medium Shot',
              cameraAngle: 'Low-Angle',
              locationId: 'invalid_hall_id',
              castIds: [],
              imagePrompt: 'Medium low-angle shot of Bennett gesturing beside Reed under amber footlights, rendered in Painterly 2D cel animation. --ar 9:16',
            },
          ],
        },
        {
          index: 3,
          narratorLine: 'That night she rested inside the quiet room.',
          estimatedSeconds: 2.5,
          beats: [
            {
              beatIndex: 1,
              textSpan: '',
              estimatedSeconds: 0,
              shotType: 'Wide Shot',
              cameraAngle: 'High-Angle',
              locationId: '',
              castIds: ['clara_bennett'],
              imagePrompt: 'Wide high-angle shot of a quiet figure resting near a narrow window, rendered in Painterly 2D cel animation. --ar 9:16',
            },
          ],
        },
      ],
      plannedScenes,
      bible,
      styleProfile,
      '--ar 9:16',
      undefined,
      shotPlanByKey
    );
    assert.equal(polished[0].beats[0].locationId, 'loc_yard');
    assert.equal(polished[1].beats[0].locationId, 'loc_stage', 'Invalid locationId must fall back to shotPlanByKey (Stage), not locations[0] (Yard)');
    assert.equal(polished[2].beats[0].locationId, 'loc_room', 'Missing locationId must fall back to scenePlan (Room), not locations[0] (Yard)');
    assert.ok(polished[1].beats[0].imagePrompt.includes('Stage'), 'Exact planned location Stage must be anchored');
    assert.ok(polished[1].beats[0].imagePrompt.includes('Clara Bennett'), 'Unique surname Bennett must expand to exact name Clara Bennett');
    assert.ok(polished[1].beats[0].imagePrompt.includes('Jonas Reed'), 'Unique surname Reed must expand to exact name Jonas Reed');
    assert.ok(polished[2].beats[0].imagePrompt.includes('Room'), 'Exact planned location Room must be anchored');
    assert.ok(polished[2].beats[0].imagePrompt.includes('Clara Bennett'), 'Missing active cast name must be anchored');
    assert.ok(polished[1].beats[0].imagePrompt.endsWith('--ar 9:16'));
    assert.ok(polished[2].beats[0].imagePrompt.endsWith('--ar 9:16'));
    console.log('PASS: Multi-scene planned location resolution order avoids locations[0] leakage');

    // 2. ensureExactReferenceNames anchors missing names, expands unique surname, preserves --ar without duplicating descriptions
    const anchored = ensureExactReferenceNames({
      prompt: 'Medium shot of Bennett turning toward the doorway, rendered in Painterly 2D cel animation. --ar 9:16',
      location: bible.locations[1],
      activeCast: [bible.cast[0], bible.cast[1]],
      shotType: 'Medium Shot',
      allCast: bible.cast,
    });
    assert.ok(anchored.includes('Clara Bennett'), `Expected Clara Bennett in "${anchored}"`);
    assert.ok(anchored.includes('Jonas Reed'), `Expected Jonas Reed in "${anchored}"`);
    assert.ok(anchored.includes('inside Stage'), `Expected interior anchor "inside Stage" in "${anchored}"`);
    assert.ok(anchored.endsWith('--ar 9:16'), `Expected --ar 9:16 preserved in "${anchored}"`);
    const anchoredAgain = ensureExactReferenceNames({
      prompt: anchored,
      location: bible.locations[1],
      activeCast: [bible.cast[0], bible.cast[1]],
      shotType: 'Medium Shot',
      allCast: bible.cast,
    });
    assert.equal(anchoredAgain, anchored, 'ensureExactReferenceNames must be idempotent');
    console.log('PASS: ensureExactReferenceNames anchors missing location/cast names and expands unique surnames cleanly');

    // 3. buildCompactBiblePrompt includes baseline/pre-transformation Cast rule AND 2-6 word title rule
    const biblePrompt = buildCompactBiblePrompt(req, plannedScenes);
    assert.ok(/2-6 word headline/i.test(biblePrompt), 'Bible prompt must require concise 2-6 word headline title');
    assert.ok(/FIRST appearance/i.test(biblePrompt) && /stateChanges/i.test(biblePrompt), 'Bible prompt must keep base Cast locks baseline/pre-transformation and put mid-story changes in stateChanges');
    console.log('PASS: buildCompactBiblePrompt includes baseline Cast rule and 2-6 word title rule');

    // 4. sanitizeStoryTitle trims 50-word synopsis to 2-6 word headline while leaving short titles untouched
    const longSynopsis =
      'In a quiet coastal town during the winter of 1924, a young lighthouse apprentice discovered an ancient brass compass washed ashore after a violent midnight storm, setting off a perilous voyage across uncharted northern waters where forgotten secrets from the old harbor guild suddenly resurfaced before sunrise.';
    const condensed = sanitizeStoryTitle(longSynopsis, req.story);
    const condensedWords = condensed.split(/\s+/).filter(Boolean);
    assert.ok(condensedWords.length >= 2 && condensedWords.length <= 6, `Expected 2-6 words, got ${condensedWords.length}: "${condensed}"`);
    assert.equal(sanitizeStoryTitle('The Brass Compass', req.story), 'The Brass Compass');
    assert.ok(normalizedTitle && normalizedTitle.split(/\s+/).filter(Boolean).length <= 6, `normalizeCompactBible title should be condensed, got: "${normalizedTitle}"`);
    console.log('PASS: sanitizeStoryTitle condenses long synopsis titles while leaving short titles untouched');

    // 5. buildTargetedPolishPrompt emits explicit target locationId & exact Continuity Sheet names for repair
    const polishPrompt = buildTargetedPolishPrompt(
      [
        {
          sceneIndex: 2,
          beatIndex: 1,
          code: 'scene_setting_mismatch',
          message: 'Scene 2 beat drifted from planned location.',
        },
        {
          sceneIndex: 2,
          beatIndex: 1,
          code: 'missing_exact_reference_name',
          message: 'Beat omitted exact reference name.',
        },
      ],
      polished,
      bible,
      styleProfile,
      '--ar 9:16'
    );
    assert.ok(polishPrompt.includes('Required target locationId & exact name: loc_stage (Stage)'), polishPrompt);
    assert.ok(polishPrompt.includes('Exact Continuity Sheet names to use verbatim: location="Stage"'), polishPrompt);
    console.log('PASS: buildTargetedPolishPrompt passes explicit target locationId and exact Continuity Sheet names');
  }

  // Generalized polish regression suite (clean natural prose, persistent state filtering, chronological beats)
  {
    // 1. stripLeakedSheetTagsAndParentheticalEchoes
    const cleanedSheet = stripLeakedSheetTagsAndParentheticalEchoes(
      'Wide shot of Exterior Harbor Pier (Exterior weathered wooden dock stretching beneath slate gray clouds and tall mooring posts) beside the [Exterior] stone seawall and an exterior wall. Clara Vance (35-year-old woman in wool navy coat with brass buttons and short brown hair) walks past.',
      ['Harbor Pier', 'Clara Vance']
    );
    assert.ok(!cleanedSheet.includes('(Exterior weathered'), `Should strip parenthetical sheet dump: ${cleanedSheet}`);
    assert.ok(!cleanedSheet.includes('(35-year-old woman'), `Should strip long cast sheet dump: ${cleanedSheet}`);
    assert.ok(!/\[Exterior\]/i.test(cleanedSheet), `Should strip [Exterior] tag: ${cleanedSheet}`);
    assert.ok(!/\bof Exterior Harbor Pier\b/.test(cleanedSheet), `Should strip leaked Exterior prefix after "of ": ${cleanedSheet}`);
    assert.ok(cleanedSheet.includes('Harbor Pier'), `Should keep entity name: ${cleanedSheet}`);
    assert.ok(cleanedSheet.includes('Clara Vance'), `Should keep cast name: ${cleanedSheet}`);
    assert.ok(cleanedSheet.includes('exterior wall'), `Should preserve normal lowercase prose "exterior wall": ${cleanedSheet}`);
    const cleanedSetting = stripLeakedSheetTagsAndParentheticalEchoes(
      'Setting is Exterior Quarry Road. Close-up of a rough exterior wall under flat cloudlight.',
      ['Quarry Road']
    );
    assert.ok(cleanedSetting.includes('Setting is Quarry Road'), `Should strip leaked Exterior after "Setting is ": ${cleanedSetting}`);
    assert.ok(cleanedSetting.includes('exterior wall'), `Should keep lowercase "exterior wall": ${cleanedSetting}`);
    console.log('PASS: stripLeakedSheetTagsAndParentheticalEchoes cleans sheet dumps & leaked prefixes while keeping natural prose');

    // 2. ensureExactReferenceNames inserts location BEFORE art style suffix and skips blind cast insertion on Close-Up / Medium Close-Up
    const styleSuffix = 'Painterly 2D cel animation';
    const anchoredBeforeStyle = ensureExactReferenceNames({
      prompt: `Wide shot of a dusty lantern swinging in the breeze, rendered in ${styleSuffix}. --ar 9:16`,
      location: {
        id: 'loc_pier',
        name: 'Harbor Pier',
        locationType: 'exterior',
        visualLock: 'Weathered wooden dock.',
      },
      activeCast: [],
      shotType: 'Wide Shot',
      allCast: [],
      artStyle: styleSuffix,
    });
    const locIdx = anchoredBeforeStyle.indexOf('at Harbor Pier');
    const styleIdx = anchoredBeforeStyle.indexOf(`rendered in ${styleSuffix}`);
    assert.ok(locIdx > -1 && styleIdx > -1 && locIdx < styleIdx, `Location anchor must precede art style suffix: "${anchoredBeforeStyle}"`);

    const cuCast = {
      id: 'c_clara',
      name: 'Clara Vance',
      role: 'Inspector',
      visualLock: 'Woman in navy coat.',
      shortLock: 'Woman in navy coat.',
      firstSceneIndex: 1,
    };
    const cuPrompt = ensureExactReferenceNames({
      prompt: `Close-Up of a cracked brass pocket watch resting on oak planks, rendered in ${styleSuffix}. --ar 9:16`,
      location: {
        id: 'loc_pier',
        name: 'Harbor Pier',
        locationType: 'exterior',
        visualLock: 'Weathered wooden dock.',
      },
      activeCast: [cuCast],
      shotType: 'Close-Up',
      allCast: [cuCast],
      artStyle: styleSuffix,
    });
    assert.ok(!/featuring Clara Vance/i.test(cuPrompt), `Close-Up must skip blind ", featuring <Character>": "${cuPrompt}"`);
    const mcuPrompt = ensureExactReferenceNames({
      prompt: `Medium Close-Up of a dripping iron valve bolted to rusted pipework, rendered in ${styleSuffix}. --ar 9:16`,
      location: undefined,
      activeCast: [cuCast],
      shotType: 'Medium Close-Up',
      allCast: [cuCast],
      artStyle: styleSuffix,
    });
    assert.ok(!/featuring Clara Vance/i.test(mcuPrompt), `Medium Close-Up must skip blind ", featuring <Character>": "${mcuPrompt}"`);
    console.log('PASS: ensureExactReferenceNames inserts location before artStyle suffix and skips blind cast insertion on Close-Up/MCU');

    // 3. buildImageBatchSystemInstruction forbids parenthetical sheet dumps & [Exterior]/[Interior] prefixes, enforces chronological action order
    const genericReq: GenerateStoryRequest = {
      story: 'An inspector crossed the harbor pier and examined a cracked lantern.',
      characterStyle: styleSuffix,
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'image',
      yearStamp: false,
      storyMode: 'auto',
    };
    const genericNorm = normalizeCompactBible(
      {
        title: 'Harbor Lantern',
        archetype: 'mystery_thriller',
        artStyle: styleSuffix,
        colorPalette: 'slate blue and warm brass',
        lighting: 'overcast morning light',
        era: '1932',
        setting: 'Harbor Pier',
        worldStyle: styleSuffix,
        cast: [cuCast],
        locations: [{ id: 'loc_pier', name: 'Harbor Pier', locationType: 'exterior', visualLock: 'Wooden dock.', firstSceneIndex: 1 }],
      },
      genericReq
    );
    const sysInstr = buildImageBatchSystemInstruction(genericNorm.styleProfile, '--ar 9:16', genericNorm.bible);
    assert.ok(/NEVER emit parenthetical sheet dumps/i.test(sysInstr), 'Must forbid parenthetical sheet dumps');
    assert.ok(/\[Exterior\]/i.test(sysInstr) && /\[Interior\]/i.test(sysInstr), 'Must explicitly forbid [Exterior]/[Interior] prefixes');
    assert.ok(/chronological/i.test(sysInstr), 'Must enforce chronological beat-by-beat action order');
    assert.ok(!sysInstr.includes('<Exact Name> (<brief visual cue>)'), 'Must not instruct inline parenthetical syntax');
    const batchReq = buildBatchPromptsRequest(
      [
        {
          index: 1,
          narratorLine: 'An inspector crossed the harbor pier.',
          estimatedSeconds: 3,
          beats: [{ beatIndex: 1, textSpan: 'An inspector crossed the harbor pier.', estimatedSeconds: 3 }],
        },
      ],
      genericNorm.bible,
      genericNorm.styleProfile,
      '--ar 9:16'
    );
    assert.ok(batchReq.includes('- Name: Clara Vance | id: c_clara'), `Cast block should use clean labeled lines: ${batchReq}`);
    assert.ok(batchReq.includes('- Name: Harbor Pier | id: loc_pier'), `Location block should use clean labeled lines: ${batchReq}`);
    console.log('PASS: buildImageBatchSystemInstruction and buildBatchPromptsRequest enforce clean natural prose & chronological order');

    // 4. buildCompactBiblePrompt restricts stateChanges to persistent appearance/wardrobe/injury states only
    const compactPrompt = buildCompactBiblePrompt(genericReq, [
      {
        index: 1,
        narratorLine: 'An inspector crossed the harbor pier.',
        estimatedSeconds: 3,
        beats: [{ beatIndex: 1, textSpan: 'An inspector crossed the harbor pier.', estimatedSeconds: 3 }],
      },
    ]);
    assert.ok(/persistent visual appearance, wardrobe, prop-wear, or injury states/i.test(compactPrompt), 'Must define stateChanges as persistent appearance/wardrobe/injury states');
    assert.ok(/FORBID transient actions, poses, postures, or vehicle occupancy/i.test(compactPrompt), 'Must explicitly forbid transient actions/poses/occupancy in stateChanges');
    console.log('PASS: buildCompactBiblePrompt restricts stateChanges to persistent appearance/wardrobe/injury states');

    // 5. findOmittedStateLockIssues skips transient posture/action states while flagging persistent appearance/injury states
    assert.equal(isTransientActionState('sitting inside a vintage automobile'), true);
    assert.equal(isTransientActionState('drinking from a glass bottle'), true);
    assert.equal(isTransientActionState('collapsed flat on the ground'), true);
    assert.equal(isTransientActionState('bandaged left arm'), false);
    assert.equal(isTransientActionState('mud-stained torn shirt'), false);

    const stateTestBible: StoryBible = {
      ...genericNorm.bible,
      stateTimeline: [
        { castId: 'c_clara', fromSceneIndex: 1, condition: 'sitting inside a vintage automobile', visibleMarkers: [] },
        { castId: 'c_clara', fromSceneIndex: 1, condition: 'drinking from a glass bottle', visibleMarkers: [] },
        { castId: 'c_clara', fromSceneIndex: 1, condition: 'collapsed flat on the ground', visibleMarkers: [] },
        { castId: 'c_clara', fromSceneIndex: 1, condition: 'bandaged left forearm', visibleMarkers: [] },
        { castId: 'c_clara', fromSceneIndex: 1, condition: 'muddy torn shirt', visibleMarkers: [] },
      ],
    };
    const stateTestScene: Scene = {
      index: 2,
      narratorLine: 'Clara Vance stepped onto the dock and looked out over the bay.',
      estimatedSeconds: 3,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Clara Vance stepped onto the dock',
          estimatedSeconds: 3,
          shotType: 'Medium Shot',
          castIds: ['c_clara'],
          locationId: 'loc_pier',
          imagePrompt: 'Medium shot of Clara Vance walking along Harbor Pier overlooking calm harbor water. --ar 9:16',
        },
      ],
    };
    const stateIssues = findOmittedStateLockIssues(stateTestScene, stateTestBible, (bt) => bt.imagePrompt);
    const issueMsgs = stateIssues.map((i) => i.message).join(' | ');
    assert.ok(!issueMsgs.includes('sitting inside a vintage automobile'), `Should skip transient state: ${issueMsgs}`);
    assert.ok(!issueMsgs.includes('drinking from a glass bottle'), `Should skip transient state: ${issueMsgs}`);
    assert.ok(!issueMsgs.includes('collapsed flat on the ground'), `Should skip transient state: ${issueMsgs}`);
    assert.ok(issueMsgs.includes('bandaged left forearm'), `Should flag persistent injury state: ${issueMsgs}`);
    assert.ok(issueMsgs.includes('muddy torn shirt'), `Should flag persistent wardrobe state: ${issueMsgs}`);
    console.log('PASS: findOmittedStateLockIssues skips transient posture/action states while flagging persistent injury/wardrobe states');

    // 6. buildShotPlanPrompt enforces strict beat-by-beat chronological alignment and distinct visual moments across consecutive beats
    const spPrompt = buildShotPlanPrompt({
      mode: 'image',
      beats: [
        {
          beatIndex: 1,
          sceneIndex: 1,
          beatInScene: 1,
          narrationSpan: 'Clara stepped onto the foggy pier',
          durationSec: 2,
        },
        {
          beatIndex: 2,
          sceneIndex: 1,
          beatInScene: 2,
          narrationSpan: 'and spotted a cracked brass lantern.',
          durationSec: 2,
        },
      ],
      registry: {
        locations: [{ id: 'loc_pier', name: 'Harbor Pier' }],
        cast: [{ id: 'c_clara', name: 'Clara Vance' }],
        props: [{ id: 'p_lantern', name: 'Brass Lantern' }],
      },
    });
    assert.ok(/chronological/i.test(spPrompt), `Shot plan prompt should enforce chronological alignment: ${spPrompt}`);
    assert.ok(/distinct/i.test(spPrompt), `Shot plan prompt should enforce distinct visual moments across consecutive beats: ${spPrompt}`);
    console.log('PASS: buildShotPlanPrompt enforces strict beat-by-beat chronological alignment and distinct visual moments');
  }

  // Test: Attach References & Continuity Sheets stay 100% in sync (every attached ref exists in exported sheets)
  {
    const syncBible: StoryBible = {
      era: '1930s',
      colorPalette: 'warm ochre and dust brown',
      styleFamily: 'stylized_3d',
      worldStyle: 'Clean flat-shaded 3D',
      styleTag: 'Clean flat-shaded 3D',
      lighting: 'bright daylight',
      cast: [
        {
          id: 'c_patrol',
          name: 'Field Patrol',
          role: 'soldiers',
          visualLock: 'soldiers in khaki coats',
          shortLock: 'khaki coat soldiers',
          firstSceneIndex: 1,
        },
        {
          id: 'c_birds',
          name: 'Wild Flock',
          role: 'birds',
          visualLock: 'tall dark birds',
          shortLock: 'dark birds',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'l_plain',
          name: 'Dry Plain',
          locationType: 'exterior',
          visualLock: 'flat dusty plain under blue sky',
          moodTag: 'midday sun',
          firstSceneIndex: 1,
        },
      ],
      props: [
        {
          id: 'p_crate',
          name: 'Ammunition Crate',
          shortLock: 'olive wooden crate with metal latches',
          firstSceneIndex: 1,
        },
        {
          id: 'p_unused',
          name: 'Unused Lantern',
          shortLock: 'brass oil lantern',
          firstSceneIndex: 1,
        },
      ],
      events: [],
      withheld: [],
      forbidden: [],
      assumptions: [],
    };
    const syncResult = {
      title: 'Sync Export Test',
      totalDurationSeconds: 5,
      generationMode: 'image' as const,
      storyBible: syncBible,
      styleProfile: {
        artStyle: 'Clean flat-shaded 3D',
        lighting: 'midday sun',
        colorPalette: 'warm ochre',
        setting: 'Dry Plain',
        eraAndSetting: '1930s - Dry Plain',
      },
      characterSheet: {
        'Field Patrol': 'soldiers in khaki coats',
        'Wild Flock': 'tall dark birds',
      },
      locationSheet: {
        'Dry Plain': 'flat dusty plain under blue sky',
      },
      scenes: [
        {
          index: 1,
          narratorLine: 'The crate of ammunition sat nearby.',
          estimatedSeconds: 5,
          beats: [
            {
              beatIndex: 1,
              textSpan: 'The crate of ammunition sat nearby.',
              estimatedSeconds: 5,
              shotType: 'Wide',
              cameraAngle: 'eye-level',
              cameraMovement: 'Static',
              locationId: 'l_plain',
              castIds: ['c_patrol'],
              imagePrompt:
                'Wide eye-level shot of Field Patrol beside a heavy wooden ammunition crate at Dry Plain. Clean flat-shaded 3D. --ar 9:16',
            },
          ],
        },
      ],
    };
    const md = generateProductionMarkdown(syncResult, 'short', 'TikTok');
    const sheetNames = new Set<string>();
    let inSheet = false;
    for (const line of md.split('\n')) {
      if (/^## (?:Cast|Location|Prop) Continuity Sheet\b/.test(line)) {
        inSheet = true;
        continue;
      }
      if (/^## /.test(line)) {
        inSheet = false;
        continue;
      }
      if (inSheet) {
        const m = line.match(/^- \*\*([^:*]+):\*\*/);
        if (m) sheetNames.add(m[1].trim().toLowerCase());
      }
    }
    const attachMatches = [...md.matchAll(/^- \*\*Attach References:\*\* (.+)$/gm)];
    assert.ok(attachMatches.length > 0, 'Expected at least one Attach References line');
    for (const m of attachMatches) {
      const refs = m[1].split(',').map((r) => r.trim()).filter(Boolean);
      for (const ref of refs) {
        assert.ok(
          sheetNames.has(ref.toLowerCase()),
          `Attached reference "${ref}" missing from exported Continuity Sheets: [${[...sheetNames].join(', ')}]`
        );
      }
    }
    assert.ok(!md.includes('Unused Lantern'), 'Unused Lantern should stay pruned from Continuity Sheets');
    console.log('PASS: Attach References and exported Continuity Sheets stay 100% in sync');
  }

  // Test: duplicate_consecutive_beat skips when visible cast/subject sets differ at same location/angle
  {
    const dupCastBible: StoryBible = {
      era: '1930s',
      colorPalette: 'warm ochre',
      styleFamily: 'stylized_3d',
      worldStyle: 'Clean flat-shaded 3D',
      styleTag: 'Clean flat-shaded 3D',
      lighting: 'bright daylight',
      cast: [
        {
          id: 'c_soldiers',
          name: 'Patrol Crew',
          role: 'soldiers',
          visualLock: 'soldiers in tan coats',
          shortLock: 'tan coat soldiers',
          firstSceneIndex: 1,
        },
        {
          id: 'c_flock',
          name: 'Plains Flock',
          role: 'birds',
          visualLock: 'dark running birds',
          shortLock: 'dark birds',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'l_field',
          name: 'Open Field',
          locationType: 'exterior',
          visualLock: 'dry grassy field under clear sky',
          moodTag: 'midday sun',
          firstSceneIndex: 1,
        },
      ],
      props: [],
      events: [],
      withheld: [],
      forbidden: [],
      assumptions: [],
    };
    const dupCastScenes: Scene[] = [
      {
        index: 1,
        narratorLine: 'Patrol Crew checked notes while Plains Flock ran across the field.',
        estimatedSeconds: 6,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Patrol Crew checked notes',
            estimatedSeconds: 3,
            shotType: 'Medium',
            cameraAngle: 'eye-level',
            cameraMovement: 'Static',
            locationId: 'l_field',
            castIds: ['c_soldiers'],
            imagePrompt:
              'Medium eye-level shot of Patrol Crew looking down at a notepad in Open Field under bright daylight. Clean flat-shaded 3D. --ar 9:16',
          },
          {
            beatIndex: 2,
            textSpan: 'while Plains Flock ran across the field.',
            estimatedSeconds: 3,
            shotType: 'Medium',
            cameraAngle: 'eye-level',
            cameraMovement: 'Static',
            locationId: 'l_field',
            castIds: ['c_flock'],
            imagePrompt:
              'Medium eye-level shot of Plains Flock sprinting rapidly across Open Field under bright daylight. Clean flat-shaded 3D. --ar 9:16',
          },
        ],
      },
    ];
    const dupIssues = findImageContinuityIssues(dupCastScenes, dupCastBible).filter(
      (i) => i.code === 'duplicate_consecutive_beat'
    );
    assert.strictEqual(
      dupIssues.length,
      0,
      `Different cast sets should never trigger duplicate_consecutive_beat, got: ${JSON.stringify(dupIssues)}`
    );
    console.log('PASS: duplicate_consecutive_beat skips consecutive beats with different visible characters');
  }

  // Test: ensureExactReferenceNames inserts location anchor BEFORE artStyle even when modifier clauses follow artStyle
  {
    const anchored = ensureExactReferenceNames({
      prompt:
        'Wide eye-level shot of riders crossing dusty terrain. Clean flat-shaded 3D animation style with minimalist geometry and smooth surfaces. --ar 9:16',
      location: {
        id: 'l_road',
        name: 'Dusty Highway',
        locationType: 'exterior',
        visualLock: 'long dirt road with sparse brush',
      },
      shotType: 'Wide',
      artStyle: 'Clean flat-shaded 3D animation style',
    });
    const locIdx = anchored.indexOf('at Dusty Highway');
    const styleIdx = anchored.indexOf('Clean flat-shaded 3D animation style');
    assert.ok(locIdx !== -1, `Expected "at Dusty Highway" in: ${anchored}`);
    assert.ok(styleIdx !== -1, `Expected artStyle in: ${anchored}`);
    assert.ok(
      locIdx < styleIdx,
      `Expected "at Dusty Highway" (${locIdx}) BEFORE artStyle (${styleIdx}): ${anchored}`
    );
    assert.ok(anchored.endsWith('--ar 9:16'), `Expected trailing --ar 9:16: ${anchored}`);
    console.log('PASS: ensureExactReferenceNames inserts location anchor before artStyle with trailing modifiers');
  }

  // Test 1: Directional lighting phrases do NOT trigger camera_contradiction
  {
    const lightBible: StoryBible = {
      era: 'Historical',
      colorPalette: 'stone grey and muted ochre',
      styleFamily: 'stylized_3d',
      worldStyle: 'Clean flat-shaded 3D',
      styleTag: 'Clean flat-shaded 3D',
      lighting: 'top-down daylight',
      cast: [],
      locations: [
        {
          id: 'l_plaza',
          name: 'Stone Plaza',
          locationType: 'exterior',
          visualLock: 'open cobblestone plaza with arched walls',
          moodTag: 'top-down bright neutral daylight',
          firstSceneIndex: 1,
        },
      ],
      props: [],
      events: [],
      withheld: [],
      forbidden: [],
      assumptions: [],
    };
    const makeLightScene = (prompt: string): Scene[] => [
      {
        index: 1,
        narratorLine: 'The relic sat on the pedestal.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'The relic sat on the pedestal.',
            estimatedSeconds: 3,
            shotType: 'Close-Up',
            cameraAngle: 'Low-Angle',
            cameraMovement: 'Static',
            locationId: 'l_plaza',
            imagePrompt: prompt,
          },
        ],
      },
    ];
    const topDownGraph = buildSceneStateGraph({
      title: 'Lighting Test',
      totalDurationSeconds: 3,
      generationMode: 'image',
      storyBible: lightBible,
      styleProfile: {
        artStyle: 'Clean flat-shaded 3D',
        lighting: 'top-down daylight',
        colorPalette: 'stone grey',
        setting: 'Stone Plaza',
        eraAndSetting: 'Historical - Stone Plaza',
      },
      characterSheet: {},
      locationSheet: { 'Stone Plaza': 'open cobblestone plaza' },
      scenes: makeLightScene(
        'Close-up low-angle shot of an iron lantern on a pedestal at Stone Plaza under top-down bright neutral daylight. Clean flat-shaded 3D. --ar 9:16'
      ),
    });
    const overheadSunGraph = buildSceneStateGraph({
      title: 'Lighting Test 2',
      totalDurationSeconds: 3,
      generationMode: 'image',
      storyBible: lightBible,
      styleProfile: {
        artStyle: 'Clean flat-shaded 3D',
        lighting: 'overhead sunlight',
        colorPalette: 'stone grey',
        setting: 'Stone Plaza',
        eraAndSetting: 'Historical - Stone Plaza',
      },
      characterSheet: {},
      locationSheet: { 'Stone Plaza': 'open cobblestone plaza' },
      scenes: makeLightScene(
        'Close-up low-angle shot of a weathered pillar at Stone Plaza under overhead sunlight. Clean flat-shaded 3D. --ar 9:16'
      ),
    });
    assert.strictEqual(
      topDownGraph.anomalies.filter((a) => a.code === 'camera_contradiction').length,
      0,
      'top-down bright neutral daylight must not trigger camera_contradiction'
    );
    assert.strictEqual(
      overheadSunGraph.anomalies.filter((a) => a.code === 'camera_contradiction').length,
      0,
      'overhead sunlight must not trigger camera_contradiction'
    );
    console.log('PASS: directional lighting phrases do not trigger camera_contradiction');
  }

  // Test 2: Preserved historical artifact displayed "today" does NOT trigger teleported_prop
  {
    const preservedBible: StoryBible = {
      era: 'Medieval',
      colorPalette: 'warm stone and aged oak',
      styleFamily: 'stylized_3d',
      worldStyle: 'Clean flat-shaded 3D',
      styleTag: 'Clean flat-shaded 3D',
      lighting: 'soft daylight',
      cast: [],
      locations: [
        {
          id: 'l_tower',
          name: 'Bell Tower',
          locationType: 'interior',
          visualLock: 'tall stone tower chamber with arched window',
          moodTag: 'soft daylight',
          firstSceneIndex: 1,
        },
      ],
      props: [
        {
          id: 'p_vessel',
          name: 'Oak Relic Vessel',
          shortLock: 'banded oak vessel with iron hoop',
          firstSceneIndex: 1,
        },
      ],
      events: [],
      withheld: [],
      forbidden: [],
      assumptions: [],
    };
    const preservedScenes: Scene[] = [
      {
        index: 2,
        narratorLine: 'The Oak Relic Vessel remains on display inside the Bell Tower today.',
        estimatedSeconds: 4,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'The Oak Relic Vessel remains on display inside the Bell Tower today.',
            estimatedSeconds: 4,
            shotType: 'Medium',
            cameraAngle: 'eye-level',
            cameraMovement: 'Static',
            locationId: 'l_tower',
            imagePrompt:
              'Medium eye-level shot of the Oak Relic Vessel resting preserved inside the Bell Tower under soft daylight. Clean flat-shaded 3D. --ar 9:16',
          },
        ],
      },
    ];
    assert.strictEqual(
      findImageContinuityIssues(preservedScenes, preservedBible).filter((i) => i.code === 'teleported_prop').length,
      0,
      'Preserved historical artifact on display today must not trigger teleported_prop'
    );
    console.log('PASS: preserved historical artifact displayed today does not trigger teleported_prop');
  }

  // Test 3: Scene 1 cold-open hook & Shot Plan firstScene sync + reference-backed appearance lock + reverse (<Exact Name>) unwrap
  {
    const hookBible: StoryBible = {
      era: 'Historical',
      colorPalette: 'warm earth',
      styleFamily: 'stylized_3d',
      worldStyle: 'Clean flat-shaded 3D',
      styleTag: 'Clean flat-shaded 3D',
      lighting: 'soft daylight',
      cast: [
        {
          id: 'c_guard',
          name: 'Captain Thorne',
          role: 'officer',
          visualLock: 'short dark hair, steel cuirass, crimson cloak, leather boots',
          shortLock: 'dark hair, steel cuirass, crimson cloak',
          firstSceneIndex: 3,
        },
      ],
      locations: [
        {
          id: 'l_gate',
          name: 'City Gate',
          locationType: 'exterior',
          visualLock: 'tall stone city gate under clear sky',
          moodTag: 'midday sun',
          firstSceneIndex: 2,
        },
      ],
      props: [],
      events: [],
      withheld: [],
      forbidden: [],
      assumptions: [],
    };
    const hookScenes: Scene[] = [
      {
        index: 1,
        narratorLine: 'It began with a stolen relic.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'It began with a stolen relic.',
            estimatedSeconds: 3,
            shotType: 'Wide',
            cameraAngle: 'low-angle',
            cameraMovement: 'Static',
            locationId: 'l_gate',
            castIds: ['c_guard'],
            imagePrompt:
              'Wide low-angle shot of Captain Thorne striding forward at City Gate under midday sun. Clean flat-shaded 3D. --ar 9:16',
          },
        ],
      },
    ];
    const hookIssues = findImageContinuityIssues(hookScenes, hookBible);
    assert.strictEqual(
      hookIssues.filter((i) => i.code === 'early_cast_spoiler' || i.code === 'early_location_spoiler').length,
      0,
      'Scene 1 cold-open hook must not trigger early_cast_spoiler or early_location_spoiler'
    );
    assert.strictEqual(
      hookIssues.filter((i) => i.code === 'missing_character_appearance').length,
      0,
      'Wide shot with exact Continuity Sheet name attached must not trigger missing_character_appearance'
    );
    const unwrapped = stripLeakedSheetTagsAndParentheticalEchoes(
      'Wide shot of a tall officer in steel armor (Captain Thorne) standing at the gate.',
      ['Captain Thorne']
    );
    assert.ok(!unwrapped.includes('(Captain Thorne)'), `Expected parens removed: ${unwrapped}`);
    assert.ok(unwrapped.includes('Captain Thorne'), `Expected exact name preserved: ${unwrapped}`);
    console.log('PASS: Scene 1 hooks, reference-backed appearance lock, and (<Exact Name>) unwrap work cleanly');
  }

  // Test: Entity-agnostic Close-Up lock check works for non-human characters (robots/animals)
  {
    const nonHumanBible: StoryBible = {
      era: 'Sci-Fi',
      colorPalette: 'brushed steel and amber',
      styleFamily: 'stylized_3d',
      worldStyle: 'Clean flat-shaded 3D',
      styleTag: 'Clean flat-shaded 3D',
      lighting: 'soft daylight',
      cast: [
        {
          id: 'c_bot',
          name: 'Scout Unit',
          role: 'robot',
          visualLock: 'compact wheeled copper chassis with twin glowing amber optics and stubby antenna',
          shortLock: 'copper wheeled robot with amber optics',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'l_bay',
          name: 'Docking Bay',
          locationType: 'interior',
          visualLock: 'clean white hangar bay',
          moodTag: 'soft daylight',
          firstSceneIndex: 1,
        },
      ],
      props: [],
      events: [],
      withheld: [],
      forbidden: [],
      assumptions: [],
    };
    const nonHumanCuMsg = findMissingCharacterAppearanceMessages(
      'Close-up eye-level shot of compact copper Scout Unit with glowing amber optics at Docking Bay.',
      'Close-Up',
      1,
      nonHumanBible,
      'eye-level'
    );
    assert.strictEqual(
      nonHumanCuMsg.length,
      0,
      `Non-human Close-Up matching 2+ Story Bible descriptor tokens must NOT flag: ${JSON.stringify(nonHumanCuMsg)}`
    );
    const bareNonHumanCuMsg = findMissingCharacterAppearanceMessages(
      'Close-up eye-level shot of Scout Unit at Docking Bay.',
      'Close-Up',
      1,
      nonHumanBible,
      'eye-level'
    );
    assert.strictEqual(
      bareNonHumanCuMsg.length,
      1,
      'Non-human Close-Up with zero visual descriptors should still flag'
    );
    console.log('PASS: Close-Up appearance lock works generically for non-human entities');
  }

  // Test: sceneStateGraph allows single clean A->B->A cutaway to registered location (no error), flags A->B->A->B
  {
    const cutBible: StoryBible = {
      era: 'Historical',
      colorPalette: 'stone grey',
      styleFamily: 'stylized_3d',
      worldStyle: 'Clean flat-shaded 3D',
      styleTag: 'Clean flat-shaded 3D',
      lighting: 'soft daylight',
      cast: [],
      locations: [
        { id: 'loc_a', name: 'Council Hall', locationType: 'interior', visualLock: 'stone hall', firstSceneIndex: 1 },
        { id: 'loc_b', name: 'Outer Courtyard', locationType: 'exterior', visualLock: 'cobble yard', firstSceneIndex: 1 },
      ],
      props: [],
      events: [],
      withheld: [],
      forbidden: [],
      assumptions: [],
    };
    const mkCutResult = (locs: string[]) => ({
      title: 'Cutaway Test',
      totalDurationSeconds: locs.length * 2,
      generationMode: 'image' as const,
      storyBible: cutBible,
      styleProfile: {
        artStyle: 'Clean flat-shaded 3D',
        lighting: 'soft daylight',
        colorPalette: 'stone grey',
        setting: 'Council Hall',
        eraAndSetting: 'Historical',
      },
      characterSheet: {},
      locationSheet: { 'Council Hall': 'stone hall', 'Outer Courtyard': 'cobble yard' },
      scenes: [
        {
          index: 1,
          narratorLine: 'They debated inside, glanced outside, and returned to the ruling.',
          estimatedSeconds: locs.length * 2,
          beats: locs.map((locationId, idx) => ({
            beatIndex: idx + 1,
            textSpan: `beat ${idx + 1}`,
            estimatedSeconds: 2,
            shotType: 'Medium',
            cameraAngle: 'eye-level',
            locationId,
            imagePrompt: `Medium shot at ${locationId === 'loc_a' ? 'Council Hall' : 'Outer Courtyard'}. Clean flat-shaded 3D. --ar 9:16`,
          })),
        },
      ],
    });
    const abaGraph = buildSceneStateGraph(mkCutResult(['loc_a', 'loc_b', 'loc_a']));
    assert.strictEqual(
      abaGraph.anomalies.filter((a) => a.code === 'location_whiplash' && a.severity === 'error').length,
      0,
      `Single A->B->A cutaway to registered location must NOT emit location_whiplash error: ${JSON.stringify(abaGraph.anomalies)}`
    );
    const ababGraph = buildSceneStateGraph(mkCutResult(['loc_a', 'loc_b', 'loc_a', 'loc_b']));
    assert.ok(
      ababGraph.anomalies.some((a) => a.code === 'location_whiplash' && a.severity === 'error'),
      `Rapid A->B->A->B ping-pong MUST emit location_whiplash error: ${JSON.stringify(ababGraph.anomalies)}`
    );
    console.log('PASS: sceneStateGraph allows single A->B->A cutaway and flags rapid A->B->A->B ping-pong');
  }

  // Test: Redundant prop whose full name appears inside a Location Continuity Sheet name is pruned
  {
    const { bible: redPropBible } = normalizeCompactBible(
      {
        title: 'Structure Prop Test',
        locations: [
          {
            id: 'l_sq',
            name: 'Town Square Gallows',
            locationType: 'exterior',
            visualLock: 'timber frame on stone square',
            shortLock: 'timber square',
            firstSceneIndex: 1,
          },
          {
            id: 'l_br',
            name: 'Stone Bridge',
            locationType: 'exterior',
            visualLock: 'arched stone bridge over river',
            shortLock: 'arched bridge',
            firstSceneIndex: 1,
          },
        ],
        props: [
          { id: 'p_gal', name: 'Gallows', shortLock: 'wooden gallows frame', firstSceneIndex: 1 },
          { id: 'p_br', name: 'Bridge', shortLock: 'stone arch bridge', firstSceneIndex: 1 },
          { id: 'p_key', name: 'Iron Key', shortLock: 'heavy iron key', firstSceneIndex: 1 },
        ],
      },
      {
        story: 'Test story.',
        characterStyle: '',
        format: 'short',
        platform: 'TikTok',
        generationMode: 'image',
        durationMode: 'automatic',
      },
      ''
    );
    const propNames = (redPropBible.props || []).map((p) => p.name);
    assert.ok(!propNames.includes('Gallows'), `Gallows should be pruned as part of Town Square Gallows: ${propNames}`);
    assert.ok(!propNames.includes('Bridge'), `Bridge should be pruned as part of Stone Bridge: ${propNames}`);
    assert.ok(propNames.includes('Iron Key'), `Portable Iron Key must be kept: ${propNames}`);
    console.log('PASS: redundant location-contained props are pruned while portable props remain');
  }

  // Test: 4-beat Eye-Level sequence is broken deterministically to <= 2 consecutive Eye-Level beats
  {
    const eyePlan = enforceShotPlanDiversity({
      beats: [1, 2, 3, 4].map((beatIndex) => ({
        beatIndex,
        sceneIndex: 1,
        beatInScene: beatIndex,
        narrationSpan: `Beat ${beatIndex} narration.`,
        locationId: 'l_main',
        castIds: ['c_hero'],
        propIds: [],
        shotSize: 'Medium',
        cameraAngle: 'Eye-Level',
        visualProof: `Visual ${beatIndex}`,
        stateNotes: null,
      })),
      diversityAdjustments: [],
    });
    let run = 0;
    let maxRun = 0;
    for (const b of eyePlan.beats) {
      if (/^eye[\s-]*level$/i.test(b.cameraAngle)) {
        run++;
        if (run > maxRun) maxRun = run;
      } else {
        run = 0;
      }
    }
    assert.ok(maxRun <= 2, `Expected max consecutive Eye-Level run <= 2, got ${maxRun}: ${JSON.stringify(eyePlan.beats.map((b) => b.cameraAngle))}`);
    assert.ok(
      /^low[\s-]*angle$|^high[\s-]*angle$/i.test(eyePlan.beats[2].cameraAngle),
      `Expected 3rd Eye-Level beat rotated to low-angle or high-angle, got ${eyePlan.beats[2].cameraAngle}`
    );

    const synced = syncEyeLevelOpeningToPlannedAngle(
      'Medium eye-level shot of Hero standing at Courtyard.',
      'Eye-Level',
      'low-angle'
    );
    assert.strictEqual(synced.cameraAngle, 'Low-Angle');
    assert.ok(synced.prompt.startsWith('Medium low-angle shot'), `Expected opening synced to low-angle: ${synced.prompt}`);
    console.log('PASS: 4-beat Eye-Level sequence broken to <=2 consecutive and drifted eye-level syncs to planned angle');
  }

  console.log('\nAll Text-to-Image behavior tests passed!');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});


