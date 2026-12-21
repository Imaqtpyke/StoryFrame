import assert from 'node:assert/strict';
import {
  hasInvalidSplitEnding,
  splitSentenceIntoPhraseBeats,
  verifySceneBeatsJoinToNarration,
} from '../services/beatSplitting';
import { buildCheckpointKey } from '../services/groundedCheckpoint';
import {
  cleanStyleDescription,
  findImageContinuityIssues,
  normalizeCompactBible,
  stripPromptBuzzwords,
  validateAndPolishImageScenes,
} from '../services/imageStoryboardPipeline';
import { normalizeRewrittenBeat } from '../services/beatRewriteService';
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

console.log('\nAll Text-to-Image behavior tests passed!');
