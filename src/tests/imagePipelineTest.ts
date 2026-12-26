import assert from 'node:assert/strict';
import {
  hasInvalidSplitEnding,
  splitSentenceIntoPhraseBeats,
  verifySceneBeatsJoinToNarration,
} from '../services/beatSplitting';
import { buildCheckpointKey } from '../services/groundedCheckpoint';
import {
  buildBatchPromptsRequest,
  buildCompactBiblePrompt,
  buildSubtitleStyleSpec,
  buildTargetedPolishPrompt,
  cleanStyleDescription,
  findImageContinuityIssues,
  mergePolishedBeats,
  normalizeCompactBible,
  stripPhotorealContamination,
  stripPromptBuzzwords,
  stripPromptMetaLeaksAndIds,
  validateAndPolishImageScenes,
} from '../services/imageStoryboardPipeline';
import { buildSceneStateGraph } from '../services/pipeline/sceneStateGraph';
import { buildSingleBeatRewritePrompt, normalizeRewrittenBeat } from '../services/beatRewriteService';
import { buildBeatPatternDirective } from '../services/storyAdapter';
import { generateProductionMarkdown } from '../services/markdownExport';
import {
  getGeminiExecutionChain,
  getGeminiModelDisplayName,
  resolveGeminiModelId,
} from '../services/geminiApi';
import {
  MAX_STORYBOARD_FEEDBACK_BYTES,
  STORYBOARD_HEADER_MARKER,
  validateFeedbackMessage,
  validateStoryboardMarkdownFile,
} from '../utils/feedbackValidation';
import { GenerateStoryRequest } from '../types';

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

// 5. Checkpoint key differs when quotaSaverMode changes
runTest('buildCheckpointKey isolates quotaSaverMode runs', () => {
  const kNormal = buildCheckpointKey('Hello world.', undefined, 'short', 'image', 'standard', '', undefined, undefined, undefined, {
    quotaSaverMode: false,
  });
  const kLowCall = buildCheckpointKey('Hello world.', undefined, 'short', 'image', 'standard', '', undefined, undefined, undefined, {
    quotaSaverMode: true,
  });
  assert.notEqual(kNormal, kLowCall, 'Checkpoint keys must differ when quotaSaverMode is toggled');
  assert.ok(kLowCall.includes('_lowcall'));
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
        ],
      },
    ],
    bible
  );

  assert.ok(issues.some((i) => i.code === 'early_cast_spoiler' && i.sceneIndex === 4 && i.beatIndex === 2));
  assert.ok(issues.some((i) => i.code === 'early_location_spoiler' && i.sceneIndex === 4 && i.beatIndex === 2));
  assert.ok(issues.some((i) => i.code === 'location_whiplash' && i.sceneIndex === 4 && i.beatIndex === 2));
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
    'Wide eye-level shot of a cramped canvas tent interior illuminated by dim ambient light from entrance, rendered in PS1 retro low-poly 3D. --ar 9:16'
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
        { beatIndex: 3, textSpan: 'fit round sockets,', locationId: 'lunar_module_interior', shotType: 'Medium Shot', imagePrompt: 'Medium shot inside lunar module. --ar 9:16', estimatedSeconds: 1.5 },
        { beatIndex: 4, textSpan: 'engineers in Houston', locationId: 'command_module_interior', shotType: 'Wide Shot', imagePrompt: 'Wide shot inside command module. --ar 9:16', estimatedSeconds: 1.3 },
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
              locationId: 'command_module_interior', // model forgot to switch locationId back
              visualFocus: 'Astronaut assembling cardboard adapter',
              imagePrompt: 'Wide high-angle shot inside a cramped lunar module cabin with gold foil walls, rendered in PS1 retro low-poly 3D. --ar 9:16',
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
  assert.ok(p.includes('equipment. PS1 retro low-poly 3D'), `Expected clean punctuation before style, got: ${p}`);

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
  assert.ok(biblePrompt.includes('standalone vignette locations'));
  assert.ok(biblePrompt.includes('modern analogy examples'));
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
  assert.ok(biblePrompt.includes('public throne hall vs. private birth/bedchamber'));
  assert.ok(biblePrompt.includes('visibly pregnant with a rounded belly'));
  assert.ok(biblePrompt.includes('named sibling groups, creatures, or factions'));

  const batchPrompt = buildBatchPromptsRequest(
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
  assert.ok(batchPrompt.includes('PG-13 physical silhouettes'));
  assert.ok(batchPrompt.includes('NEVER copy adult locks'));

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
              'Wide low-angle shot of Cronus with his head tilted back and jaws wide open, lowering a glowing swaddled silhouette toward his mouth, rendered in stylized 3D epic animation. --ar 9:16',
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
              'Medium side-profile shot of Rhea visibly pregnant with a rounded belly beneath her draped white gown, cradling her stomach with both hands, rendered in stylized 3D epic animation. --ar 9:16',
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
              'Medium shot of a bearded king holding a tiny swaddled newborn baby, rendered in stylized 3D epic animation. --ar 9:16',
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
              'Wide shot of Zeus shattering iron chains in sparks as the towering one-eyed Cyclopes rise free, rendered in stylized 3D epic animation. --ar 9:16',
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
  assert.ok(biblePrompt.includes('added/removed outerwear or costumes'));
  assert.ok(biblePrompt.includes('do NOT write "windowless" if keyLightDirection uses light from a window'));

  const batchPrompt = buildBatchPromptsRequest(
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
  assert.ok(!batchPrompt.includes('1919'), 'Rule 14 must not contain literal example year 1919');
  assert.ok(batchPrompt.includes('simply hears a sound from outside'));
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
  const batchPrompt = buildBatchPromptsRequest(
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
  assert.ok(batchPrompt.includes('parallel cutaway scene'));
  assert.ok(batchPrompt.includes('turn off overhead fluorescent lights'));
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
  assert.ok(biblePrompt.includes('NEVER soften a power outage or blackout into a "power flicker"'));
  assert.ok(biblePrompt.includes('perched or held companion animals'));
  assert.ok(biblePrompt.includes('no anachronistic metallic plate armor'));

  const batchPrompt = buildBatchPromptsRequest(
    [{ index: 11, narratorLine: 'During a subway power outage,', estimatedSeconds: 3, beats: [{ beatIndex: 1, textSpan: 'subway power outage,', estimatedSeconds: 3 }] }],
    bible,
    styleProfile,
    '--ar 9:16'
  );
  assert.ok(batchPrompt.includes('PRIOR lighting before the darkness hits'));
  assert.ok(batchPrompt.includes('NEVER teleport a historical hidden object'));
  assert.ok(batchPrompt.includes('exiting outward/upward'));
  assert.ok(batchPrompt.includes('blur of motion'));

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
  assert.ok(biblePrompt.includes('ALWAYS set untilSceneIndex to end historical clothing'));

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

  const batchPrompt = buildBatchPromptsRequest(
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
  assert.ok(batchPrompt.includes('MID-ACTION POSE, ANCHORED GAZE & FOREGROUND DEPTH'));
  assert.ok(batchPrompt.includes('silhouette posture'));
  assert.ok(batchPrompt.includes('eye-gaze anchor'));
  assert.ok(batchPrompt.includes('parallax depth'));
  assert.ok(batchPrompt.includes('ZERO camera motion verbs'));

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

  // Angle variety + peak pose directive in batch prompt
  const batchPrompt = buildBatchPromptsRequest(
    [{ index: 1, narratorLine: 'Diana stepped forward.', estimatedSeconds: 4, beats: [{ beatIndex: 1, textSpan: 'Diana stepped forward.', estimatedSeconds: 4 }] }],
    bible,
    styleProfile,
    '--ar 9:16'
  );
  assert.ok(batchPrompt.includes('NEVER default to 3 or more Eye-Level shots in a row'));
  assert.ok(batchPrompt.includes('beginning the motion of'));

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
  assert.ok(batchPrompt.includes('never etched or carved onto props, slate, or walls'));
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
  assert.ok(/CONCRETE GARMENTS/i.test(biblePrompt), 'Bible prompt must require concrete garment pieces/colors');
  assert.ok(/NO BAKED-IN POSES/i.test(biblePrompt), 'Bible prompt must ban baking temporary poses into cast visualLock');
  assert.ok(/RECURRING FACTION CAST/i.test(biblePrompt), 'Bible prompt must require recurring faction cast entries');
  assert.ok(/CONCRETE PROPS/i.test(biblePrompt), 'Bible prompt must require concrete prop hardware/material/display');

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

  const batchPrompt = buildBatchPromptsRequest(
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
  assert.ok(/DYNAMIC TIME-OF-DAY & LIGHTING OVERRIDE/i.test(batchPrompt), 'Batch prompt must include dynamic lighting override rule');
  assert.ok(/STYLE-NATIVE SURFACES/i.test(batchPrompt), 'Batch prompt must include style-native surface rule');
  assert.ok(/PATTERN INTERRUPT ON SHORT PIVOT BEATS/i.test(batchPrompt), 'Batch prompt must include short pivot pattern interrupt rule');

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

console.log('\nAll Text-to-Image behavior tests passed!');

