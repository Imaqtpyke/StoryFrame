import assert from 'node:assert/strict';
import {
  hasInvalidSplitEnding,
  splitSentenceIntoPhraseBeats,
  verifySceneBeatsJoinToNarration,
} from '../services/beatSplitting';
import { buildCheckpointKey } from '../services/groundedCheckpoint';
import {
  normalizeCompactBible,
  validateAndPolishImageScenes,
} from '../services/imageStoryboardPipeline';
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

console.log('\nAll Text-to-Image behavior tests passed!');
