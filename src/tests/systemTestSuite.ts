import {
  resolveYearStampTargets,
  rebuildCastLockWithTraits,
  ensureImpliedPropsAndLocationElements,
  injectCastVisualLocks,
  sanitizeMentalStatesToVisibleCues,
  sanitizeSoundWordsForImagePrompt,
  compileStoryBeatLedger,
  validateAndSanitizeBeat,
  validateContinuityAndLedger,
} from '../services/directPipeline';
import {
  analyzeStoryAdaptation,
  isConfinedSingleSettingStory,
  classifyStoryArchetype,
} from '../services/storyAdapter';

const adapterSuite = 'SystemTestSuite';

function assert(condition: boolean, suiteName: string, message: string, details: string) {
  if (!condition) {
    console.error(`[FAIL] [${suiteName}] ${message}`);
    console.error(`Details: ${details}`);
    process.exit(1);
  } else {
    console.log(`[PASS] [${suiteName}] ${message}`);
  }
}

// Additional regression for Time Traveler, Alien Abduction, Shapeshifter & Ghost scenarios
const timeTravelerText =
  'If you encounter a time traveler, try not to spook them. Keep a pleasant expression and ask polite questions about the price of wheat in 1842. Pull out a ledger to check your breakfast plate.';
const alienAbductionText =
  'If you are abducted by aliens, do not panic. Wait inside the spaceship cabin before they beam you back home.';
const shapeshifterText =
  'If you are being followed by a shapeshifter through the woods, do not look directly at it.';
const ghostText =
  'If you are being chased by a ghost through a haunted house, do not run. Pretend you are showing the ghost around like a real estate agent.';

const timeTravelerAdapt = analyzeStoryAdaptation(
  [{ index: 1, narratorLine: timeTravelerText, beats: [] } as any],
  { narration: timeTravelerText, characterStyle: 'Low poly retro 3d' } as any
);
const timeTravelerStampTargets = resolveYearStampTargets(
  [
    {
      index: 1,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'If you encounter a time traveler, ask about the price of wheat in 1842.',
        },
      ],
    } as any,
  ],
  true
);
const wwiStampTargets = resolveYearStampTargets(
  [{ index: 1, beats: [{ beatIndex: 1, textSpan: 'In December 1914, soldiers held the trenches.' }] } as any],
  true
);

const repairedShapeshifterLock = rebuildCastLockWithTraits(
  'tall hooded figure, translucent shades',
  'tall hooded figure in translucent shades of blue and violet'
);
const ghostBible: any = {
  worldStyle: 'Low poly retro 3d',
  styleFamily: 'retro_3d',
  lighting: 'warm amber interior light',
  colorPalette: 'warm brown, deep gray, amber glow',
  paletteAccents: [{ element: 'Ghost', colors: 'pale blue-cyan glow' }],
  cast: [
    {
      id: 'protagonist',
      name: 'Homeowner',
      role: 'Protagonist',
      visualLock: 'low-poly man wearing a gray shirt and loose blue jeans',
      shortLock: 'low-poly man in gray shirt and loose blue jeans',
      firstSceneIndex: 1,
    },
    {
      id: 'ghost_1',
      name: 'The Ghost',
      role: 'Pursuer',
      visualLock: 'translucent semi-transparent blue low-poly apparition',
      shortLock: 'translucent blue low-poly apparition',
      detailLock: 'translucent semi-transparent blue face, Shimmering',
      signature: ['translucent semi-transparent blue', 'Shimmering'],
      firstSceneIndex: 1,
    },
  ],
  props: [
    {
      id: 'breakfast_plate',
      name: 'Breakfast Plate',
      shortLock: 'ceramic plate with scrambled eggs and toast',
      firstSceneIndex: 1,
    },
  ],
  locations: [
    {
      id: 'cozy_diner',
      name: 'Cozy Diner',
      locationType: 'interior',
      visualLock: 'retro checkered diner booth and counter under warm lamps',
      fixedElements: ['wooden booth', 'table counter'],
    },
    {
      id: 'spaceship_cabin',
      name: 'Alien Spaceship Cabin',
      locationType: 'interior',
      visualLock: 'metallic spacecraft chamber with curved viewport and glowing console',
      fixedElements: ['metal exam table', 'control console'],
    },
    {
      id: 'apartment',
      name: 'Cozy Apartment Interior',
      locationType: 'interior',
      visualLock: 'warm wooden living room with sofa and doorway',
      fixedElements: ['sofa', 'wooden doorway'],
    },
  ],
  stateTimeline: [
    {
      castId: 'ghost_1',
      fromSceneIndex: 2,
      fromBeatIndex: 1,
      condition: 'Ghost surface stabilizes',
      visibleMarkers: ['smoothed vertex mesh'],
    },
  ],
};

const ghostEnriched = ensureImpliedPropsAndLocationElements(ghostBible, [
  { index: 1, narratorLine: ghostText, beats: [] } as any,
]);
const ghostEnrichedCast = ghostEnriched.cast.find((c: any) => c.id === 'ghost_1');
const ghostLockWithMesh = injectCastVisualLocks(
  'Close-Up, eye-level, Inside Cozy Diner under amber light, midground center, gazing forward, The Ghost lowers its head while drifting past the booth.',
  ['ghost_1'],
  ghostEnriched,
  2,
  'Close-Up',
  'detail',
  2
);

const acceptFix = sanitizeMentalStatesToVisibleCues(
  'Homeowner reaches out to accept the papers carefully.'
);
const signalingFix = sanitizeMentalStatesToVisibleCues(
  'Homeowner offers a firm handshake, signaling professional respect.'
);
const listenFix = sanitizeSoundWordsForImagePrompt(
  'The Ghost pauses, tilting its pixelated head sideways to listen attentively, then nods in silent agreement.'
);

const alienReturnScenes: any[] = [
  {
    index: 3,
    narratorLine: 'Wait calmly inside the spaceship cabin before they beam you back home.',
    beats: [
      {
        beatIndex: 1,
        textSpan: 'Wait calmly inside the spaceship cabin',
        textHint: 'inside',
      },
      {
        beatIndex: 2,
        textSpan: 'until they finish scanning you',
      },
      {
        beatIndex: 3,
        textSpan: 'before they beam you back home.',
      },
    ],
  },
];
const alienLedger = compileStoryBeatLedger(
  {
    ...ghostEnriched,
    whereabouts: [
      {
        sceneIndex: 3,
        castId: 'protagonist',
        castName: 'Homeowner',
        locationId: 'spaceship_cabin',
        place: 'Alien Spaceship Cabin',
        insideOutside: 'inside',
        suited: 'unsuited',
      },
    ],
  },
  alienReturnScenes,
  false
);
const alienB1Loc = (alienLedger.beatLedger || []).find((e) => e.sceneIndex === 3 && e.beatIndex === 1)?.locationId;
const alienB2Loc = (alienLedger.beatLedger || []).find((e) => e.sceneIndex === 3 && e.beatIndex === 2)?.locationId;
const alienB3Loc = (alienLedger.beatLedger || []).find((e) => e.sceneIndex === 3 && e.beatIndex === 3)?.locationId;

const breakfastLedger = compileStoryBeatLedger(
  {
    ...ghostEnriched,
    whereabouts: [
      {
        sceneIndex: 1,
        castId: 'protagonist',
        castName: 'Homeowner',
        locationId: 'cozy_diner',
        place: 'Cozy Diner',
        insideOutside: 'inside',
        suited: 'unsuited',
      },
    ],
  },
  [
    {
      index: 1,
      narratorLine: 'You sit in a diner booth beside your Breakfast Plate and look across the table.',
      beats: [
        { beatIndex: 1, textSpan: 'You sit in a diner booth' },
        { beatIndex: 2, textSpan: 'and keep a pleasant expression' },
        { beatIndex: 3, textSpan: 'beside your Breakfast Plate.' },
      ],
    } as any,
  ],
  false
);
const breakfastSetupB2 = (breakfastLedger.beatLedger || []).find((e) => e.sceneIndex === 1 && e.beatIndex === 2)?.visibleIds || [];

const alienClawBible: any = {
  ...ghostEnriched,
  cast: [
    {
      id: 'alien_1',
      name: 'Alien',
      role: 'Extraterrestrial',
      visualLock: 'grey alien with three-fingered geometric claws and large dark eyes',
      shortLock: 'grey alien with three-fingered geometric claws',
      handsLock: 'three-fingered geometric claws',
      firstSceneIndex: 1,
    },
  ],
};
const humanHandBeat = validateAndSanitizeBeat(
  {
    beatIndex: 4,
    textSpan: 'Press a human hand gently against the metal seam, showing no signs of agitation.',
    estimatedSeconds: 3,
    shotType: 'Close-Up',
    cameraAngle: 'eye-level',
    view: 'detail',
    locationId: 'spaceship_cabin',
    lighting: 'amber light',
    castIds: ['alien_1'],
    imagePrompt:
      'Close-Up, eye-level, Inside Alien Spaceship Cabin under amber light, foreground center, gazing downward, a human hand in loose blue jeans sleeve presses flat against the metal seam in low-poly retro 3D style, sharp geometric edges, showing no signs of agitation.',
  } as any,
  { beatIndex: 4, textSpan: 'Press a human hand gently against the seam.' } as any,
  alienClawBible,
  {
    format: 'short',
    generationMode: 'image',
    isI2V: false,
    sceneIndex: 2,
    sceneNarration: 'Examine the interior cabin carefully.',
    fullNarration: alienAbductionText,
  }
);

const jeansPaletteIssues = validateContinuityAndLedger(
  [
    {
      index: 1,
      narratorLine: 'You hurry down the hallway in your jeans.',
      beats: [
        {
          beatIndex: 1,
          textSpan: 'You hurry down the hallway',
          shotType: 'Medium Shot',
          cameraAngle: 'eye-level',
          view: 'interior',
          locationId: 'apartment',
          lighting: 'amber light',
          castIds: ['protagonist'],
          visibleIds: ['protagonist'],
          imagePrompt:
            'Medium Shot, eye-level, Inside Cozy Apartment Interior under amber light, midground center, gazing backward, Homeowner hurries down the hallway wearing a gray shirt and loose blue jeans toward the doorway. Details: Homeowner: low-poly man in gray shirt and loose blue jeans. Low poly retro 3d, matte shading. Vertical 9:16 portrait composition. --ar 9:16',
        },
      ],
    } as any,
  ],
  ghostEnriched,
  'image',
  { yearStampEnabled: false }
).filter((i) => i.code === 'palette_out_of_bounds');

assert(
  isConfinedSingleSettingStory(timeTravelerText) &&
    isConfinedSingleSettingStory(alienAbductionText) &&
    isConfinedSingleSettingStory(shapeshifterText) &&
    isConfinedSingleSettingStory(ghostText) &&
    classifyStoryArchetype(timeTravelerText) === 'what_if_speculative' &&
    !timeTravelerAdapt.isMultiLocationDynamic &&
    timeTravelerStampTargets.length === 0 &&
    wwiStampTargets.length > 0 &&
    repairedShapeshifterLock === 'tall hooded figure, translucent geometric form' &&
    !(ghostEnrichedCast?.signature || []).some((s: string) => /shimmering|semi-transparent/i.test(s)) &&
    /smoothed vertex mesh/i.test(ghostLockWithMesh) &&
    !/Shimmering|semi-transparent/i.test(ghostLockWithMesh) &&
    /\bto take the papers\b/i.test(acceptFix) &&
    !/casting glint/i.test(signalingFix) &&
    !/\bto tilts\b/i.test(listenFix) &&
    /\bwordless agreement\b/i.test(listenFix) &&
    alienB1Loc === 'spaceship_cabin' &&
    alienB2Loc === 'spaceship_cabin' &&
    alienB3Loc === 'apartment' &&
    breakfastSetupB2.includes('breakfast_plate') &&
    !/three-fingered geometric claws/i.test(humanHandBeat.imagePrompt) &&
    !/low-poly retro 3D style/i.test(humanHandBeat.imagePrompt.split('Details:')[0]) &&
    !/no signs of agitation/i.test(humanHandBeat.imagePrompt) &&
    jeansPaletteIssues.length === 0,
  adapterSuite,
  'Time Traveler, Alien Abduction, Shapeshifter & Ghost regression: prevents false documentary/YearStamp on 1842, repairs translucent/Shimmering locks & smoothed vertex mesh detail retention, fixes accept/listen/signaling/negative grammar, locks Alien cabin return split & Breakfast Plate setup, avoids alien claws on human hand, and allows declared cast jeans hue',
  `archetype=${classifyStoryArchetype(timeTravelerText)}, ttStamps=${timeTravelerStampTargets.length}, shapeLock=${repairedShapeshifterLock}, ghostMesh=${ghostLockWithMesh}, acceptFix=${acceptFix}, signalingFix=${signalingFix}, listenFix=${listenFix}, alienLocs=${alienB1Loc}/${alienB2Loc}/${alienB3Loc}, b2Setup=${breakfastSetupB2.join(',')}, handPrompt=${humanHandBeat.imagePrompt}, jeansPaletteIssues=${jeansPaletteIssues.length}`
);
