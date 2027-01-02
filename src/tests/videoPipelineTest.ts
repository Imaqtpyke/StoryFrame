import assert from 'node:assert/strict';
import { hasInvalidSplitEnding } from '../services/beatSplitting';
import {
  buildSubtitleStyleSpec,
  extractExplicitYearStamp,
  normalizeCompactBible,
  stripPromptMetaLeaksAndIds,
} from '../services/imageStoryboardPipeline';
import { planNarrationClips } from '../services/pipeline/activeHelpers';
import {
  buildCheckpointKey,
  clearGroundedCheckpoint,
  saveGroundedCheckpoint,
} from '../services/groundedCheckpoint';
import { buildSceneStateGraph } from '../services/pipeline/sceneStateGraph';
import {
  formatEntityDisplayName,
  stripLightingFromArtStyle,
  stripSolidBackdropPhrases,
  userExplicitlyRequestsSolidBackdrop,
} from '../services/textSanitizers';
import { generateProductionMarkdown } from '../services/markdownExport';
import { buildSingleBeatRewritePrompt } from '../services/beatRewriteService';
import {
  buildFallbackShotPlan,
  buildShotPlanPrompt,
  enforceShotPlanDiversity,
  parseAndValidateShotPlan,
  STORY_SHOT_PLAN_RESPONSE_SCHEMA,
} from '../services/pipeline/shotPlanner';
import {
  buildVideoBatchPrompt,
  buildVideoBatchSystemInstruction,
  buildVideoPolishPrompt,
  clampVideoBibleFirstScenes,
  detectConflictingCameraMoves,
  executeVideoStoryboardPipeline,
  findVideoContinuityIssues,
  polishFlaggedVideoScenes,
  splitVideoScenesEvenly,
  syncShotMetadataWithStartFrame,
  validateAndPolishVideoScenes,
  VIDEO_BATCH_SCHEMA,
} from '../services/videoStoryboardPipeline';
import { readGeminiSseStream, resolveThinkingLevelForStage } from '../services/geminiApi';
import { GenerateStoryRequest, StoryBible, StyleProfile } from '../types';

function runTest(name: string, fn: () => void) {
  fn();
  console.log(`PASS: ${name}`);
}

// 1. Phrase-safe video clip splitting on Velcro and Post-it Notes
runTest('planNarrationClips packs Velcro and Post-it Notes into phrase-safe 5s video clips', () => {
  const velcro =
    "George de Mestral invented Velcro in 1941 after returning from a hunting trip in the Swiss Alps and noticing how stubbornly burdock burrs clung to his wool trousers and his dog's fur. Under a microscope, he saw hundreds of tiny, flexible hooks that snagged onto the microscopic loops of fabric and hair.";
  const postIt =
    'Post-it Notes were born from a "failed" 3M glue experiment in 1968 when scientist Spencer Silver tried to create a super-strong adhesive for aerospace construction and instead ended up with a weird low-tack glue that stuck lightly to surfaces without leaving residue.';

  for (const [label, story] of [
    ['Velcro', velcro],
    ['Post-it', postIt],
  ] as const) {
    const plan = planNarrationClips({
      story,
      characterStyle: 'PS1 retro low-poly 3D',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'video',
      videoWorkflow: 'i2v',
      targetVideoDuration: 5,
    });
    const lines = plan.plannedScenes.flatMap((s) => s.beats.map((b) => b.textSpan));
    assert.ok(lines.length >= 2, `${label} should split into multiple clips`);
    assert.ok(plan.plannedScenes.some((s) => s.beats.length > 1), `${label} should group beats into multi-beat scenes`);
    for (let i = 0; i < lines.length - 1; i++) {
      const cur = lines[i];
      const next = lines[i + 1];
      const bad = hasInvalidSplitEnding(cur, next);
      assert.equal(
        bad.invalid,
        false,
        `${label} clip ${i + 1} has bad split: "${cur}" | "${next}" (${bad.reason})`
      );
    }
    const joined = lines.join(' ').replace(/\s+/g, ' ').trim();
    assert.equal(joined, story.replace(/\s+/g, ' ').trim(), `${label} must preserve exact narration`);
  }
});

// 2. Preserves alphanumeric brands like 3M, 3D, 4K
runTest('formatEntityDisplayName keeps 3M, 3D, and 4K intact', () => {
  assert.equal(formatEntityDisplayName('3M Laboratory'), '3M Laboratory');
  assert.equal(formatEntityDisplayName('3M Executives'), '3M Executives');
  assert.equal(formatEntityDisplayName('retro3D'), 'Retro3D');
  assert.equal(formatEntityDisplayName('myCameraAngle'), 'My Camera Angle');
});

// 3. Single lowercase air-quoted word "failed" must NOT trigger a physical NOTE overlay
runTest('buildSceneStateGraph ignores single air-quoted word "failed" near "Notes"', () => {
  const req: GenerateStoryRequest = {
    story: 'Post-it Notes were born from a "failed" 3M glue experiment in 1968.',
    characterStyle: 'PS1 retro low-poly 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'video',
    targetVideoDuration: 5,
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'Post-it Notes',
      archetype: 'science_mechanism',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'canary yellow and cool gray',
      lighting: 'overhead fluorescent tubes',
      era: '1968',
      setting: '3M Laboratory',
      worldStyle: 'PS1 retro low-poly 3D',
      cast: [],
      locations: [{ id: 'lab', name: '3M Laboratory', locationType: 'interior', visualLock: 'a cluttered 3M research laboratory', firstSceneIndex: 1 }],
    },
    req
  );
  const graph = buildSceneStateGraph({
    title: 'Post-it Notes',
    totalDurationSeconds: 5,
    generationMode: 'video',
    targetVideoDuration: 5,
    styleProfile,
    characterSheet: {},
    locationSheet: {},
    storyBible: bible,
    scenes: [
      {
        index: 1,
        narratorLine: req.story,
        estimatedSeconds: 5,
        beats: [
          {
            beatIndex: 1,
            textSpan: req.story,
            locationId: 'lab',
            shotType: 'Wide Shot',
            cameraAngle: 'Eye-Level',
            startFramePrompt: 'Wide eye-level shot inside a cluttered 3M research laboratory, rendered in PS1 retro low-poly 3D. --ar 9:16',
            i2vMotionPrompt: '(~5s clip) Scientist leans forward studying a glass beaker while camera performs a slow push-in. Audio: Quiet hum, no spoken dialogue.',
            imagePrompt: '(~5s clip) Scientist leans forward studying a glass beaker while camera performs a slow push-in. Audio: Quiet hum, no spoken dialogue.',
            estimatedSeconds: 5,
          },
        ],
      },
    ],
  });
  assert.equal(graph.overlayCues.length, 0, 'Single air-quoted word "failed" should not become a NOTE overlay');
});

// 4. Header sync, Start Frame stillness, exact Voiceover Audio lock, interior phrasing, and zero hallucinated VO
runTest('validateAndPolishVideoScenes syncs headers, strips motion leaks, locks exact voiceover, and flags clean output at 0', () => {
  const req: GenerateStoryRequest = {
    story: 'In 1941, George de Mestral examined burdock burrs under his microscope.',
    characterStyle: 'PS1 retro low-poly 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'video',
    videoWorkflow: 'i2v',
    videoVoiceoverAudio: true,
    targetVideoDuration: 5,
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'Velcro Origin',
      archetype: 'science_mechanism',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'olive green and warm wood',
      lighting: 'warm desk lamp from upper-left',
      era: '1941',
      setting: '3M Laboratory',
      worldStyle: 'PS1 retro low-poly 3D',
      cast: [{ id: 'george', name: 'George de Mestral', role: 'Engineer', visualLock: 'Man in tweed jacket.', firstSceneIndex: 1 }],
      locations: [{ id: 'lab', name: '3M Laboratory', locationType: 'interior', visualLock: 'a cluttered 3M Laboratory desk', firstSceneIndex: 1 }],
    },
    req
  );

  const synced = syncShotMetadataWithStartFrame('Macro close-up, high-angle shot of a burdock burr.', 'Wide Shot', 'Eye-Level');
  assert.equal(synced.shotType, 'Macro Close-Up');
  assert.equal(synced.cameraAngle, 'High-Angle');

  const scenes = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 1,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Wide Shot', // intentionally mismatched
            cameraAngle: 'Low-Angle', // intentionally mismatched
            cameraMovement: 'Slow Push-In',
            locationId: 'lab',
            castIds: ['george'],
            startFramePrompt:
              'Macro close-up, eye-level shot of a brass microscope and burdock burr inside a cluttered 3M Laboratory desk, capturing the moment of discovery with smooth motion, shot on 85mm with bokeh, rendered in PS1 retro low-poly 3D. --ar 9:16',
            i2vMotionPrompt:
              'At 3M Laboratory, tweezers gently lift a burr under the lens. Audio: Voiceover says: "WRONG HALLUCINATED LINE FROM SCENE 8". --ar 9:16',
            ambientSfx: 'soft brass click and quiet room hum',
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'In 1941, George de Mestral examined burdock burrs under his microscope.',
        estimatedSeconds: 5,
        beats: [{ beatIndex: 1, textSpan: 'In 1941, George de Mestral examined burdock burrs under his microscope.', estimatedSeconds: 5 }],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16',
    5,
    true
  );

  const beat = scenes[0].beats[0];
  assert.equal(beat.shotType, 'Macro Close-Up');
  assert.equal(beat.cameraAngle, 'Eye-Level');
  assert.equal(beat.yearStamp, '1941');
  assert.ok(beat.startFramePrompt?.includes('1941'), 'Expected embedded 1941 Year Stamp');
  assert.ok(!/smooth motion|85mm|bokeh/i.test(beat.startFramePrompt || ''), beat.startFramePrompt);
  assert.ok(beat.i2vMotionPrompt?.startsWith('(~5s clip) '), beat.i2vMotionPrompt);
  assert.ok(!/--ar\s+\d+:\d+/i.test(beat.i2vMotionPrompt || ''), `Motion prompt must NOT include --ar: ${beat.i2vMotionPrompt}`);
  assert.ok(beat.i2vMotionPrompt?.includes('Inside 3M Laboratory'), 'Interior phrasing should say Inside');
  assert.ok(beat.i2vMotionPrompt?.includes('In 1941, George de Mestral examined burdock burrs under his microscope.'), 'Must lock exact voiceover line');
  assert.ok(!beat.i2vMotionPrompt?.includes('WRONG HALLUCINATED LINE'), 'Must replace hallucinated voiceover');
  assert.ok(beat.i2vMotionPrompt?.includes('slow push-in'), 'Should ensure a camera movement verb is present');
  assert.equal(findVideoContinuityIssues(scenes, bible).length, 0);

  // Also test Voiceover OFF strips spoken narration cleanly
  const silentScenes = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 1,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Slow Pan Right',
            locationId: 'lab',
            startFramePrompt: 'Medium eye-level shot inside a cluttered 3M Laboratory desk, rendered in PS1 retro low-poly 3D. --ar 9:16',
            i2vMotionPrompt: 'Hands turn the brass focus knob while the camera pans slowly right. Audio: Voiceover says: "Should disappear". soft ticking.',
          },
        ],
      },
    ],
    [{ index: 1, narratorLine: 'He adjusted the focus knob.', estimatedSeconds: 5, beats: [{ beatIndex: 1, textSpan: 'He adjusted the focus knob.', estimatedSeconds: 5 }] }],
    bible,
    styleProfile,
    '--ar 9:16',
    5,
    false
  );
  assert.ok(silentScenes[0].beats[0].i2vMotionPrompt?.endsWith('no spoken dialogue.'));
  assert.ok(!/--ar\s+\d+:\d+/i.test(silentScenes[0].beats[0].i2vMotionPrompt || ''));
  assert.ok(!silentScenes[0].beats[0].i2vMotionPrompt?.includes('Should disappear'));
});

// 5. findVideoContinuityIssues catches real video bugs
runTest('findVideoContinuityIssues flags static motion, missing Audio, motion leak, and 3x repeated framing', () => {
  const { bible } = normalizeCompactBible(
    {
      title: 'Issue Check',
      archetype: 'character_narrative',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'gray',
      lighting: 'soft light',
      era: '2024',
      setting: 'Lab',
      worldStyle: 'PS1 retro low-poly 3D',
      cast: [],
      locations: [{ id: 'lab', name: 'Lab', locationType: 'interior', visualLock: 'a lab', firstSceneIndex: 1 }],
    },
    {
      story: 'Test.',
      characterStyle: 'PS1 retro low-poly 3D',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'video',
      targetVideoDuration: 5,
    }
  );
  const badScenes = [1, 2, 3].map((idx) => ({
    index: idx,
    narratorLine: `Line ${idx}.`,
    estimatedSeconds: 5,
    beats: [
      {
        beatIndex: 1,
        textSpan: `Line ${idx}.`,
        locationId: 'lab',
        shotType: 'Medium Shot',
        cameraAngle: 'Eye-Level',
        startFramePrompt: idx === 1 ? 'Medium eye-level shot with smooth motion, rendered in PS1 retro low-poly 3D. --ar 9:16' : 'Medium eye-level shot inside a lab. --ar 9:16',
        i2vMotionPrompt: idx === 1 ? '(~5s clip) Desk.' : '(~5s clip) Scientist turns slowly as camera performs a slow push-in. Audio: quiet hum, no spoken dialogue.',
        imagePrompt: '',
        estimatedSeconds: 5,
      },
    ],
  }));
  const issues = findVideoContinuityIssues(badScenes, bible);
  assert.ok(issues.some((i) => i.code === 'static_motion_prompt'));
  assert.ok(issues.some((i) => i.code === 'missing_audio_cue'));
  assert.ok(issues.some((i) => i.code === 'motion_in_start_frame'));
  assert.ok(issues.some((i) => i.code === 'repeated_framing' && i.sceneIndex === 3));
});

// 6. Regression: framing sync, static motion fallback, even batching, and non-year monospace bar stripping
runTest('Fixes framing sync, static camera grammar, even batching, and stray non-year year bars', () => {
  assert.deepEqual(
    syncShotMetadataWithStartFrame('Medium close-up, high-angle shot of Harry Coover.', 'Close-Up', 'High-Angle'),
    { shotType: 'Medium Close-Up', cameraAngle: 'High-Angle' }
  );
  assert.deepEqual(
    syncShotMetadataWithStartFrame('Macro eye-level shot of a translucent liquid.', 'Macro close-up', 'macro'),
    { shotType: 'Macro Close-Up', cameraAngle: 'Eye-Level' }
  );
  assert.deepEqual(
    syncShotMetadataWithStartFrame('Over-the-shoulder eye-level shot of Noah mixing putty.', 'Over-the-Shoulder', 'Over-the-Shoulder'),
    { shotType: 'Over-the-Shoulder', cameraAngle: 'Eye-Level' }
  );
  assert.deepEqual(
    syncShotMetadataWithStartFrame('Close-up of a tin on a desk.', 'Close-Up', 'macro'),
    { shotType: 'Close-Up', cameraAngle: 'Eye-Level' }
  );

  // Even batch splitting (10 -> 5 + 5, 9 -> 5 + 4, 8 -> 8, 12 -> 6 + 6)
  const makeScenes = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      index: i + 1,
      narratorLine: `Clip ${i + 1}.`,
      estimatedSeconds: 5,
      beats: [{ beatIndex: 1, textSpan: `Clip ${i + 1}.`, estimatedSeconds: 5 }],
    }));
  assert.deepEqual(splitVideoScenesEvenly(makeScenes(10), 8).map((b) => b.length), [5, 5]);
  assert.deepEqual(splitVideoScenesEvenly(makeScenes(9), 8).map((b) => b.length), [5, 4]);
  assert.deepEqual(splitVideoScenesEvenly(makeScenes(8), 8).map((b) => b.length), [8]);
  assert.deepEqual(splitVideoScenesEvenly(makeScenes(12), 8).map((b) => b.length), [6, 6]);

  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'Super Glue',
      archetype: 'science_mechanism',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'cool gray and glass blue',
      lighting: 'overhead lab fluorescents',
      era: '1951',
      setting: 'Kodak Laboratory',
      worldStyle: 'PS1 retro low-poly 3D',
      cast: [],
      locations: [{ id: 'lab', name: 'Kodak Laboratory', locationType: 'interior', visualLock: 'a Kodak research laboratory', firstSceneIndex: 1 }],
    },
    {
      story: 'Nine years later, while supervising a team developing heat-resistant polymers.',
      characterStyle: 'PS1 retro low-poly 3D',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'video',
      videoWorkflow: 'i2v',
      videoVoiceoverAudio: true,
      targetVideoDuration: 5,
    }
  );

  const polished = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 1,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Static',
            locationId: 'lab',
            startFramePrompt:
              'Medium eye-level shot inside a Kodak research laboratory. White 1951 text in monospace pixel font on a black rectangular background bar at the bottom. PS1 retro low-poly 3D. --ar 9:16',
            i2vMotionPrompt:
              'A static shot of the scientist staring down at the two glued glass prisms in disbelief.',
            ambientSfx: 'fluorescent light hum',
          },
        ],
      },
      {
        sceneIndex: 2,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Static',
            locationId: 'lab',
            startFramePrompt: 'Medium eye-level shot of a prism on a bench. PS1 retro low-poly 3D. --ar 9:16',
            i2vMotionPrompt: 'Dust settles softly over the glass prisms on the metal bench.',
            ambientSfx: 'quiet room hum',
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'Nine years later, while supervising a team developing heat-resistant polymers.',
        estimatedSeconds: 5,
        beats: [{ beatIndex: 1, textSpan: 'Nine years later, while supervising a team developing heat-resistant polymers.', estimatedSeconds: 5 }],
      },
      {
        index: 2,
        narratorLine: 'The prisms never moved again.',
        estimatedSeconds: 5,
        beats: [{ beatIndex: 1, textSpan: 'The prisms never moved again.', estimatedSeconds: 5 }],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16',
    5,
    true
  );

  assert.equal(polished[0].beats[0].yearStamp, undefined);
  assert.ok(!/1951|monospace|rectangular/i.test(polished[0].beats[0].startFramePrompt || ''), polished[0].beats[0].startFramePrompt);
  assert.ok(!/performs a static/i.test(polished[0].beats[0].i2vMotionPrompt || ''), polished[0].beats[0].i2vMotionPrompt);
  assert.ok(!/performs a static/i.test(polished[1].beats[0].i2vMotionPrompt || ''), polished[1].beats[0].i2vMotionPrompt);
  assert.ok(/camera holds steady for 5 seconds/i.test(polished[1].beats[0].i2vMotionPrompt || ''), polished[1].beats[0].i2vMotionPrompt);
});

// 7. Regression: Play-Doh & Super Glue exact narration preservation and cleaner splits
runTest('planNarrationClips avoids Play-Doh and Super Glue dangling splits', () => {
  const playDoh =
    "Play-Doh started out in the 1930s as a wallpaper cleaner designed to scrub soot left behind by coal furnaces. Made by Kutol Products in Cincinnati and developed with help from Noah McVicker, the putty was a soft, non-toxic blend of flour, water, salt, borax, and mineral oil. Most homes heated rooms by burning coal, leaving thick soot across walls; rolling the tacky dough over wallpaper lifted the grime cleanly away instead of smearing it like a wet rag. After World War II, however, families switched to cleaner gas and electric heating and washable vinyl wallpaper—causing Kutol's sales to plummet toward bankruptcy.";
  const superGlue =
    "Super Glue was invented completely by accident—twice—by Dr. Harry Coover while working as a chemist at Eastman Kodak, first in 1942 and again in 1951. In 1942, Coover was trying to mold clear plastic gunsights for Allied soldiers and experimented with chemicals called cyanoacrylates. His team quickly rejected the formula as a failure because it stuck aggressively to everything it touched inside the lab. Nine years later, while supervising a team developing heat-resistant polymers for jet cockpit canopies, colleague Fred Joyner spread a thin film of ethyl cyanoacrylate between two glass refractometer prisms to measure how it bent light—and instantly cemented the pricey prisms shut.";

  for (const [label, story] of [
    ['Play-Doh', playDoh],
    ['Super Glue', superGlue],
  ] as const) {
    const plan = planNarrationClips({
      story,
      characterStyle: 'PS1 retro low-poly 3D',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'video',
      videoWorkflow: 'i2v',
      targetVideoDuration: 5,
    });
    const lines = plan.plannedScenes.flatMap((s) => s.beats.map((b) => b.textSpan));
    console.log(`  [${label} clips]: ${lines.map((l, i) => `C${i + 1}="${l}"`).join(' | ')}`);
    const joined = lines
      .join(' ')
      .replace(/\s+/g, ' ')
      .replace(/([—–])\s+/g, '$1')
      .trim();
    const expected = story
      .replace(/\s+/g, ' ')
      .replace(/([—–])\s+/g, '$1')
      .trim();
    assert.equal(joined, expected, `${label} must preserve exact narration`);

    for (let i = 0; i < lines.length - 1; i++) {
      const cur = lines[i];
      const next = lines[i + 1];
      assert.ok(!/\bdesigned$/i.test(cur), `${label} split after "designed": "${cur}" | "${next}"`);
      assert.ok(!/\bstuck$/i.test(cur), `${label} split after "stuck": "${cur}" | "${next}"`);
      assert.ok(!/\bspread$/i.test(cur), `${label} split after "spread": "${cur}" | "${next}"`);
      assert.ok(!/\bgas$/i.test(cur) || !/^and\s+electric/i.test(next), `${label} split "gas | and electric": "${cur}" | "${next}"`);
    }
  }
});

// 8. Regression: Kevlar 3s lighting-angle immunity, non-duplicate OTS, Title Case cameraMovement, split guards, and 3s word cap
runTest('Prevents Kevlar 3s angle hijack, duplicate OTS, lowercase movement, bad splits, and >8-word 3s clips', () => {
  // Lighting phrase must NOT hijack cameraAngle
  assert.deepEqual(
    syncShotMetadataWithStartFrame(
      'Medium shot, eye-level view of a chemist standing at a lab bench with overhead diffuse lighting.',
      'Medium Shot',
      'Eye-Level'
    ),
    { shotType: 'Medium Shot', cameraAngle: 'Eye-Level' }
  );
  // Over-the-Shoulder shot without explicit tilt must NOT duplicate OTS into cameraAngle
  assert.deepEqual(
    syncShotMetadataWithStartFrame(
      'Medium over-the-shoulder shot of a glass beaker on a metal counter.',
      'Over-the-Shoulder',
      'Over-the-Shoulder'
    ),
    { shotType: 'Over-the-Shoulder', cameraAngle: 'Eye-Level' }
  );
  // Actual overhead framing still works
  assert.deepEqual(
    syncShotMetadataWithStartFrame(
      'Overhead shot of beakers arranged on a metal bench.',
      'Wide Shot',
      'Eye-Level'
    ),
    { shotType: 'Wide Shot', cameraAngle: 'Overhead' }
  );

  // Split guards for throw/out, times/stronger, and useful
  assert.equal(hasInvalidSplitEnding('refusing to throw', 'out the cloudy mix').invalid, true);
  assert.equal(hasInvalidSplitEnding('five times', 'stronger than steel').invalid, true);
  assert.equal(hasInvalidSplitEnding('useful', 'chemistry in the lab').invalid, true);

  // Title Case cameraMovement normalization
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'Kevlar',
      archetype: 'science_mechanism',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'yellow and slate gray',
      lighting: 'overhead diffuse lighting',
      era: '1965',
      setting: 'DuPont Lab',
      worldStyle: 'PS1 retro low-poly 3D',
      cast: [],
      locations: [{ id: 'lab', name: 'DuPont Lab', locationType: 'interior', visualLock: 'a DuPont chemistry lab', firstSceneIndex: 1 }],
    },
    {
      story: 'Test.',
      characterStyle: 'PS1 retro low-poly 3D',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'video',
      videoWorkflow: 'i2v',
      targetVideoDuration: 3,
    }
  );
  const res = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 1,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'slow push-in',
            locationId: 'lab',
            startFramePrompt: 'Medium eye-level shot inside a DuPont chemistry lab with overhead diffuse lighting. PS1 retro low-poly 3D. --ar 9:16',
            i2vMotionPrompt: 'Hands lift a glass flask as the camera pushes in slowly.',
            ambientSfx: 'soft glass clink',
          },
        ],
      },
    ],
    [{ index: 1, narratorLine: 'She tested the solution.', estimatedSeconds: 3, beats: [{ beatIndex: 1, textSpan: 'She tested the solution.', estimatedSeconds: 3 }] }],
    bible,
    styleProfile,
    '--ar 9:16',
    3,
    false
  );
  assert.equal(res[0].beats[0].cameraMovement, 'Slow Push-In');
  assert.equal(res[0].beats[0].cameraAngle, 'Eye-Level');

  // 3s video clips must stay <= 8 words so pacing warnings stay clear
  const kevlarStyle =
    'In 1965, Stephanie Kwolek discovered Kevlar at DuPont, refusing to throw out a cloudy liquid mixture that turned into a fiber five times stronger than steel and transformed useful chemistry into life-saving body armor.';
  const plan3s = planNarrationClips({
    story: kevlarStyle,
    characterStyle: 'PS1 retro low-poly 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'video',
    videoWorkflow: 'i2v',
    targetVideoDuration: 3,
  });
  for (const sc of plan3s.plannedScenes) {
    for (const bt of sc.beats) {
      const wc = bt.textSpan.split(/\s+/).filter(Boolean).length;
      assert.ok(wc <= 8, `3s clip exceeded 8 words (${wc}): "${bt.textSpan}"`);
    }
  }
});

// 9. Regression: Potato Chips, Art of Glass & Bubble Wrap fixes
runTest('Ignores IBM 1401 year stamp, clamps multi-clip firstSceneIndex, prevents cross-sentence merges, catches camera remains static, and trims quote commas', () => {
  // Model numbers must NOT trigger Year Stamp, real years MUST trigger Year Stamp
  assert.equal(extractExplicitYearStamp('its fragile new IBM 1401 business computer—'), undefined);
  assert.equal(extractExplicitYearStamp('using the new Model 1900 press'), undefined);
  assert.equal(extractExplicitYearStamp('In 1957, they tried selling it.'), '1957');
  assert.equal(extractExplicitYearStamp('Back in 1853, George Crum served fries.'), '1853');

  // clampVideoBibleFirstScenes snaps multi-clip sentences back to sentence start & sole location to Scene 1
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'Bubble Wrap',
      archetype: 'science_mechanism',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'cool plastic blue and warm wood',
      lighting: 'overhead workshop bulb',
      era: '1957',
      setting: 'Hawthorne Garage Workshop',
      worldStyle: 'PS1 retro low-poly 3D',
      cast: [{ id: 'chavannes', name: 'Marc Chavannes', role: 'Engineer', visualLock: 'Man in cardigan', firstSceneIndex: 3 }],
      locations: [
        { id: 'garage', name: 'Hawthorne Garage Workshop', locationType: 'interior', visualLock: 'a cluttered garage', firstSceneIndex: 4 },
        { id: 'ibm', name: 'IBM Shipping Office', locationType: 'interior', visualLock: 'a clean shipping office', firstSceneIndex: 6 },
      ],
    },
    {
      story: 'Test.',
      characterStyle: 'PS1 retro low-poly 3D',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'video',
      videoWorkflow: 'i2v',
      targetVideoDuration: 3,
    }
  );
  const planned = [
    { index: 1, narratorLine: 'Bubble Wrap began as a failed attempt', estimatedSeconds: 3, beats: [{ beatIndex: 1, textSpan: 'Bubble Wrap began as a failed attempt', estimatedSeconds: 3 }] },
    { index: 2, narratorLine: 'to make textured wallpaper', estimatedSeconds: 3, beats: [{ beatIndex: 1, textSpan: 'to make textured wallpaper', estimatedSeconds: 3 }] },
    { index: 3, narratorLine: 'by engineer Marc Chavannes', estimatedSeconds: 3, beats: [{ beatIndex: 1, textSpan: 'by engineer Marc Chavannes', estimatedSeconds: 3 }] },
    { index: 4, narratorLine: 'inside Hawthorne Garage Workshop.', estimatedSeconds: 3, beats: [{ beatIndex: 1, textSpan: 'inside Hawthorne Garage Workshop.', estimatedSeconds: 3 }] },
    { index: 5, narratorLine: 'Later, IBM needed a safe way', estimatedSeconds: 3, beats: [{ beatIndex: 1, textSpan: 'Later, IBM needed a safe way', estimatedSeconds: 3 }] },
    { index: 6, narratorLine: 'to ship its IBM 1401.', estimatedSeconds: 3, beats: [{ beatIndex: 1, textSpan: 'to ship its IBM 1401.', estimatedSeconds: 3 }] },
  ];
  const clamped = clampVideoBibleFirstScenes(bible, planned);
  assert.equal(clamped.locations[0].firstSceneIndex, 1);
  assert.equal(clamped.cast[0].firstSceneIndex, 1);
  assert.equal(clamped.locations[1].firstSceneIndex, 5);

  // "camera remains static" must NOT double-append "The camera holds steady for 3 seconds."
  const polished = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 6,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Static',
            locationId: 'ibm',
            startFramePrompt: 'Medium eye-level shot inside a clean shipping office. PS1 retro low-poly 3D. --ar 9:16',
            i2vMotionPrompt: 'The camera remains completely static as dust settles on the crate.',
            ambientSfx: 'quiet office hum',
          },
        ],
      },
    ],
    [planned[5]],
    clamped,
    styleProfile,
    '--ar 9:16',
    3,
    false
  );
  assert.equal(polished[0].beats[0].yearStamp, undefined);
  assert.ok(!/holds steady/i.test(polished[0].beats[0].i2vMotionPrompt || ''), polished[0].beats[0].i2vMotionPrompt);

  // Cross-sentence merge guard: "molds using compressed air." must NOT merge with "Modern plants"
  const glassPlan = planNarrationClips({
    story: 'Bottles are blown into iron molds using compressed air. Modern plants rely on automated lines to form liquid glass inside metal molds.',
    characterStyle: '3D explainer',
    format: 'long',
    platform: 'YouTube',
    durationMode: 'automatic',
    generationMode: 'video',
    videoWorkflow: 'i2v',
    targetVideoDuration: 3,
  });
  for (const sc of glassPlan.plannedScenes) {
    for (const bt of sc.beats) {
      assert.ok(!/\.\s+[A-Z]/.test(bt.textSpan), `Cross-sentence merge leaked in: "${bt.textSpan}"`);
    }
  }

  // New modifier & verb split guards
  assert.equal(hasInvalidSplitEnding('a failed', 'attempt at wallpaper').invalid, true);
  assert.equal(hasInvalidSplitEnding('the bumpy', 'sheet protected glass').invalid, true);
  assert.equal(hasInvalidSplitEnding('to ship', 'its fragile computer').invalid, true);
  assert.equal(hasInvalidSplitEnding('rely on automated', 'lines every hour').invalid, true);
  assert.equal(hasInvalidSplitEnding('hot liquid', 'glass flows fast').invalid, true);
  assert.equal(hasInvalidSplitEnding('heavy metal', 'molds close tight').invalid, true);
  assert.equal(hasInvalidSplitEnding('several independent', 'molding stations').invalid, true);

  // Quote comma cleanup: "gobs," ignored as single lowercase word; "Epsicle," trimmed to "Epsicle"
  const quoteGraph = buildSceneStateGraph({
    title: 'Glass & Popsicle',
    totalDurationSeconds: 6,
    generationMode: 'video',
    targetVideoDuration: 3,
    styleProfile,
    characterSheet: {},
    locationSheet: {},
    storyBible: clamped,
    scenes: [
      {
        index: 1,
        narratorLine: 'Droplets called "gobs," fall down, and later Frank called it an "Epsicle," in 1924.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Droplets called "gobs," fall down, and later Frank called it an "Epsicle," in 1924.',
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            startFramePrompt: 'Medium eye-level shot.',
            i2vMotionPrompt: '(~3s clip) Glass falls.',
            imagePrompt: '(~3s clip) Glass falls.',
            estimatedSeconds: 3,
          },
        ],
      },
    ],
  });
  assert.ok(!quoteGraph.overlayCues.some((c) => c.text.toLowerCase().includes('gob')));
  assert.ok(quoteGraph.overlayCues.some((c) => c.text === 'Epsicle'));
});

// 10. Regression: Blink Ration, Memory Pawnshop & Shadow Baker final polish
runTest('Catches dollies/holds static/maintains a steady, strips locked art style leak, and guards 6 tight 3s splits', () => {
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'Final Polish',
      archetype: 'character_narrative',
      artStyle: 'stickman',
      colorPalette: 'black ink and warm amber',
      lighting: 'soft dusk glow',
      era: 'modern',
      setting: 'Bakery',
      worldStyle: 'stickman',
      cast: [],
      locations: [{ id: 'bakery', name: 'Bakery', locationType: 'interior', visualLock: 'a cozy bakery', firstSceneIndex: 1 }],
    },
    {
      story: 'Test.',
      characterStyle: 'stickman',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'video',
      videoWorkflow: 'i2v',
      targetVideoDuration: 3,
    }
  );

  const polished = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 1,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Dolly Out',
            locationId: 'bakery',
            startFramePrompt: 'Medium eye-level shot inside a cozy bakery, locked art style stickman. --ar 9:16',
            i2vMotionPrompt: 'Warm bread steams as the camera dollies out smoothly.',
            ambientSfx: 'soft oven crackle',
          },
        ],
      },
      {
        sceneIndex: 2,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Close-Up',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Static',
            locationId: 'bakery',
            startFramePrompt: 'Close-up eye-level shot of the counter, stickman. --ar 9:16',
            i2vMotionPrompt: 'Dust drifts gently while the camera holds static on the counter.',
            ambientSfx: 'quiet room tone',
          },
        ],
      },
      {
        sceneIndex: 3,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Close-Up',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Static',
            locationId: 'bakery',
            startFramePrompt: 'Close-up eye-level shot of flour, stickman. --ar 9:16',
            i2vMotionPrompt: 'Steam rises as the camera maintains a steady frame.',
            ambientSfx: 'soft clock tick',
          },
        ],
      },
    ],
    [1, 2, 3].map((index) => ({
      index,
      narratorLine: `Clip ${index}.`,
      estimatedSeconds: 3,
      beats: [{ beatIndex: 1, textSpan: `Clip ${index}.`, estimatedSeconds: 3 }],
    })),
    bible,
    styleProfile,
    '--ar 9:16',
    3,
    false
  );

  assert.ok(!/locked\s+art\s+style/i.test(polished[0].beats[0].startFramePrompt || ''), polished[0].beats[0].startFramePrompt);
  assert.ok(!/performs a dolly out/i.test(polished[0].beats[0].i2vMotionPrompt || ''), polished[0].beats[0].i2vMotionPrompt);
  assert.ok(!/holds steady for 3 seconds/i.test(polished[1].beats[0].i2vMotionPrompt || ''), polished[1].beats[0].i2vMotionPrompt);
  assert.ok(!/holds steady for 3 seconds/i.test(polished[2].beats[0].i2vMotionPrompt || ''), polished[2].beats[0].i2vMotionPrompt);

  // 6 tight 3s split guards from Blink Ration, Memory Pawnshop & Shadow Baker
  assert.equal(hasInvalidSplitEnding('normal human', 'blinking dropped sharply').invalid, true);
  assert.equal(hasInvalidSplitEnding('massive traffic', 'jams blocked the road').invalid, true);
  assert.equal(hasInvalidSplitEnding('a borrowed', 'scar crossed his cheek').invalid, true);
  assert.equal(hasInvalidSplitEnding('inside the flour', 'bin every morning').invalid, true);
  assert.equal(hasInvalidSplitEnding('warm loaves cured', 'loneliness across town').invalid, true);
  assert.equal(hasInvalidSplitEnding('a gentle', 'autumn breeze blew past').invalid, true);
});

// 11. Multi-beat video grouping, autoSubtitles (9:16 & 16:9), beat-balanced batching, and Chronometer polish
runTest('Groups video clips into multi-beat scenes, embeds locked subtitles, balances batches by beats, and applies Chronometer polish', () => {
  // A. Multi-beat grouping: 3 sentences -> 3 scenes, each containing its own clip beats
  const story =
    'In 1842, a Halifax clockmaker tuned his brass marine chronometer beside the harbor fog window. He spent all night catching the newly polished brass in a bright gold flare. By sunrise every ship navigator trusted his exact timekeeping down to the steady tick.';
  const plan = planNarrationClips({
    story,
    characterStyle: 'painterly oil illustration',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'video',
    videoWorkflow: 'i2v',
    targetVideoDuration: 3,
  });
  assert.equal(plan.plannedScenes.length, 3, `Expected 3 sentence-grouped scenes, got ${plan.plannedScenes.length}`);
  assert.ok(plan.plannedScenes.every((s) => s.beats.length >= 2), 'Each long sentence should contain multiple beats');
  assert.equal(plan.plannedScenes[0].estimatedSeconds, plan.plannedScenes[0].beats.length * 3);
  const allBeats = plan.plannedScenes.flatMap((s) => s.beats.map((b) => b.textSpan));
  assert.equal(allBeats.join(' ').replace(/\s+/g, ' ').trim(), story);
  for (const line of allBeats) {
    const wc = line.split(/\s+/).filter(Boolean).length;
    assert.ok(wc <= 8, `Chronometer 3s beat exceeded 8 words (${wc}): "${line}"`);
  }

  // Single 10-word phrase split check
  const singlePhrasePlan = planNarrationClips({
    story: 'catching the newly polished brass in a bright gold flare.',
    characterStyle: 'painterly oil illustration',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'video',
    videoWorkflow: 'i2v',
    targetVideoDuration: 3,
  });
  assert.ok(singlePhrasePlan.plannedScenes[0].beats.length >= 2, '10-word single phrase should split in 3s mode');
  for (const bt of singlePhrasePlan.plannedScenes[0].beats) {
    assert.ok(bt.textSpan.split(/\s+/).filter(Boolean).length <= 8, `Too long: "${bt.textSpan}"`);
  }

  // B. exact & steady split guards
  assert.equal(hasInvalidSplitEnding('his exact', 'timekeeping saved ships').invalid, true);
  assert.equal(hasInvalidSplitEnding('a steady', 'hand turned the key').invalid, true);

  // C. Beat-balanced batch splitting never splits a scene mid-way
  const multiScenes = [3, 3, 3, 2].map((count, i) => ({
    index: i + 1,
    narratorLine: `Scene ${i + 1}.`,
    estimatedSeconds: count * 3,
    beats: Array.from({ length: count }, (_, b) => ({
      beatIndex: b + 1,
      textSpan: `S${i + 1} B${b + 1}.`,
      estimatedSeconds: 3,
    })),
  }));
  const multiBatches = splitVideoScenesEvenly(multiScenes, 8);
  assert.deepEqual(
    multiBatches.map((batch) => batch.reduce((sum, s) => sum + s.beats.length, 0)),
    [6, 5]
  );

  // D. Locked autoSubtitles (9:16 & 16:9) + Chronometer camera-verb regexes
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'Chronometer of Halifax',
      archetype: 'historical_documentary',
      artStyle: 'painterly oil illustration',
      colorPalette: 'warm brass and foggy slate blue',
      lighting: 'soft overcast harbor window light',
      era: '1842',
      setting: 'Clockmaker Workshop',
      worldStyle: 'painterly oil illustration',
      cast: [],
      locations: [
        { id: 'shop', name: 'Clockmaker Workshop', locationType: 'interior', visualLock: 'a wooden harbor workshop', firstSceneIndex: 1 },
      ],
    },
    {
      story,
      characterStyle: 'painterly oil illustration',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'video',
      targetVideoDuration: 3,
      autoSubtitles: true,
    }
  );

  const sub916 = buildSubtitleStyleSpec('TikTok', '--ar 9:16');
  const sub169 = buildSubtitleStyleSpec('YouTube', '--ar 16:9');
  const cameraLines = [
    'The brass pendulum ticks while the frame stays static.',
    'Light glints off the dial as the lens maintains a rigid, static focus.',
    'Harbor fog drifts outside with the camera remaining static.',
    'Hands steady the gear while the camera holds a steady frame.',
    'The camera gently pushes into the exposed escapement wheel.',
  ];
  const polished916 = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 1,
        beats: cameraLines.map((motion, idx) => ({
          beatIndex: idx + 1,
          shotType: idx % 2 === 0 ? 'Close-Up' : 'Medium Shot',
          cameraAngle: idx % 2 === 0 ? 'High-Angle' : 'Eye-Level',
          cameraMovement: idx === 4 ? 'Slow Push-In' : 'Static',
          locationId: 'shop',
          startFramePrompt: `${idx % 2 === 0 ? 'Close-up high-angle' : 'Medium eye-level'} shot of brass gears inside Clockmaker Workshop, a wooden harbor workshop, painterly oil illustration. --ar 9:16`,
          i2vMotionPrompt: motion,
          ambientSfx: 'soft brass gear ticking',
        })),
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'Sample multi-beat scene.',
        estimatedSeconds: cameraLines.length * 3,
        beats: cameraLines.map((_, idx) => ({
          beatIndex: idx + 1,
          textSpan: `Line number ${idx + 1}.`,
          estimatedSeconds: 3,
        })),
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16',
    3,
    true,
    sub916
  );

  assert.equal(polished916[0].beats.length, 5);
  assert.equal(polished916[0].estimatedSeconds, 15);
  for (let i = 0; i < 5; i++) {
    const bt = polished916[0].beats[i];
    const expectedLine = `Line number ${i + 1}.`;
    assert.ok(
      bt.startFramePrompt?.includes(`Embedded subtitle overlay reading "${expectedLine}"`) &&
        bt.startFramePrompt?.includes('lower-middle safe zone') &&
        bt.startFramePrompt?.endsWith(' --ar 9:16'),
      `Bad 9:16 subtitle start frame: ${bt.startFramePrompt}`
    );
    assert.ok(
      bt.i2vMotionPrompt?.includes(`Keep the embedded subtitle "${expectedLine}" sharp, legible, and completely stationary`) &&
        bt.i2vMotionPrompt?.includes('Audio: Voiceover says:') &&
        !/--ar\s+\d+:\d+/i.test(bt.i2vMotionPrompt || ''),
      `Bad 9:16 subtitle motion prompt: ${bt.i2vMotionPrompt}`
    );
    assert.ok(
      !/The camera holds steady for 3 seconds|Camera performs a slow push-in/i.test(bt.i2vMotionPrompt || ''),
      `Camera regex missed phrase in beat ${i + 1}: ${bt.i2vMotionPrompt}`
    );
  }

  // 16:9 horizontal safe zone check
  const polished169 = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 1,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Wide Shot',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Static',
            locationId: 'shop',
            startFramePrompt: 'Wide eye-level shot inside a wooden harbor workshop, painterly oil illustration. --ar 16:9',
            i2vMotionPrompt: 'Fog drifts past the window while the frame stays static.',
            ambientSfx: 'soft harbor bell',
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'Wide frame test.',
        estimatedSeconds: 3,
        beats: [{ beatIndex: 1, textSpan: 'Wide frame test.', estimatedSeconds: 3 }],
      },
    ],
    bible,
    styleProfile,
    '--ar 16:9',
    3,
    false,
    sub169
  );
  assert.ok(
    polished169[0].beats[0].startFramePrompt?.includes('lower bottom third') &&
      polished169[0].beats[0].startFramePrompt?.endsWith(' --ar 16:9'),
    polished169[0].beats[0].startFramePrompt
  );
  // Check 3x repeated framing flags cleanly across multi-beat scenes
  assert.equal(findVideoContinuityIssues(polished916, bible).length, 0);
});

// 12. Regression: Chronometer's Second Breath 99% polish (headers, dup overlays, Scene 1 lock, 5s 15w split, camera verbs, oven vent, quote cleanup, 6 splits)
runTest('Applies Chronometer Second Breath 99% polish across headers, overlays, quotes, Scene 1, 5s splits, camera verbs, and oven vent', () => {
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'Chronometer Second Breath',
      archetype: 'character_narrative',
      artStyle: 'flat-shaded 3D animation',
      colorPalette: 'warm brass and coastal slate',
      lighting: 'soft overhead white light',
      era: '1950s',
      setting: 'Clock Shop',
      worldStyle: 'flat-shaded 3D animation',
      cast: [],
      locations: [
        { id: 'street', name: 'Coastal Street', locationType: 'exterior', visualLock: 'a brick coastal street with an oven vent above the silent storefront', firstSceneIndex: 2 },
        { id: 'shop', name: 'Arthur Clock Shop', locationType: 'interior', visualLock: 'a cozy wooden clock shop', firstSceneIndex: 3 },
      ],
    },
    {
      story: 'Arthur maintained the only clock shop in town.',
      characterStyle: 'flat-shaded 3D animation',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'video',
      targetVideoDuration: 5,
      autoSubtitles: true,
    }
  );

  // 1. Guarantee Scene 1 always has an allowed location (snaps matching shop to Scene 1)
  const rawLocationsBible = {
    ...bible,
    locations: bible.locations.map((l) => ({
      ...l,
      firstSceneIndex: l.id === 'street' ? 2 : 3,
    })),
  };
  const clamped = clampVideoBibleFirstScenes(rawLocationsBible, [
    {
      index: 1,
      narratorLine: 'For thirty-two years, Arthur maintained the only clock shop in a coastal town.',
      estimatedSeconds: 10,
      beats: [
        { beatIndex: 1, textSpan: 'For thirty-two years, Arthur maintained', estimatedSeconds: 5 },
        { beatIndex: 2, textSpan: 'the only clock shop in a coastal town.', estimatedSeconds: 5 },
      ],
    },
    {
      index: 2,
      narratorLine: 'Fog covered the coastal street.',
      estimatedSeconds: 5,
      beats: [{ beatIndex: 1, textSpan: 'Fog covered the coastal street.', estimatedSeconds: 5 }],
    },
    {
      index: 3,
      narratorLine: 'Inside Arthur Clock Shop the chimes rang.',
      estimatedSeconds: 5,
      beats: [{ beatIndex: 1, textSpan: 'Inside Arthur Clock Shop the chimes rang.', estimatedSeconds: 5 }],
    },
  ]);
  assert.equal(clamped.locations.find((l) => l.id === 'shop')?.firstSceneIndex, 1);

  // 2. Unmatched outer dialogue quote cleanup preserves word-internal apostrophes
  const sub916 = buildSubtitleStyleSpec('TikTok', '--ar 9:16');
  assert.ok(sub916.imageDirective("'He served as a navigator on merchant vessels").includes('reading "He served as a navigator on merchant vessels"'));
  assert.ok(sub916.imageDirective("enough to prove that.'").includes('reading "enough to prove that."'));
  assert.ok(sub916.imageDirective("inside Arthur's clock shop").includes('reading "inside Arthur\'s clock shop"'));

  // 3. Strip duplicate model-written Text overlay: in both start frame and motion prompt + polish prompt rule
  const cameraCases = [
    { text: 'Arthur stares while the frame holds a perfectly static composition.', move: 'Static' },
    { text: 'A slow slide glides past the brass gears along the counter.', move: 'Slow Slide' },
    { text: 'The camera performs a slow truck left across the wooden storefront.', move: 'Slow Truck Left' },
    { text: 'The lens smoothly pulls out from the cracked crystal face.', move: 'Pull Out' },
  ];
  const polished = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 1,
        beats: cameraCases.map((c, idx) => ({
          beatIndex: idx + 1,
          shotType: idx % 2 === 0 ? 'Close-Up' : 'Medium Shot',
          cameraAngle: 'Eye-Level',
          cameraMovement: c.move,
          locationId: 'shop',
          startFramePrompt: `${idx % 2 === 0 ? 'Close-up' : 'Medium'} eye-level shot inside a wooden clock shop, flat-shaded 3D animation. Text overlay: "Duplicate text here". --ar 9:16`,
          i2vMotionPrompt: `${c.text} Text overlay: "Duplicate text here".`,
          ambientSfx: 'soft clock ticking',
        })),
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'Sample multi-beat scene.',
        estimatedSeconds: 20,
        beats: cameraCases.map((_, idx) => ({
          beatIndex: idx + 1,
          textSpan: `Line ${idx + 1}.`,
          estimatedSeconds: 5,
        })),
      },
    ],
    clamped,
    styleProfile,
    '--ar 9:16',
    5,
    true,
    sub916
  );

  for (const bt of polished[0].beats) {
    assert.ok(!/Text overlay:/i.test(bt.startFramePrompt || ''), `Dup overlay leaked in start frame: ${bt.startFramePrompt}`);
    assert.ok(!/Text overlay:/i.test(bt.i2vMotionPrompt || ''), `Dup overlay leaked in motion: ${bt.i2vMotionPrompt}`);
    assert.ok(!/The camera holds steady for 5 seconds|Camera performs a [^.]*over 5 seconds\./i.test(bt.i2vMotionPrompt || ''), `Camera doubled in: ${bt.i2vMotionPrompt}`);
  }
  const polishMsg = buildVideoPolishPrompt(
    [{ sceneIndex: 1, beatIndex: 1, code: 'static_motion_prompt', message: 'Test' }],
    polished,
    clamped,
    styleProfile,
    '--ar 9:16',
    5,
    sub916
  );
  assert.ok(polishMsg.includes('Do NOT write any "Text overlay:"'), 'Polish prompt must forbid duplicate subtitle text');

  // 4. Shot List markdown header prints total scene duration (20s), not clip duration (5s)
  const md = generateProductionMarkdown(
    {
      title: 'Chronometer Second Breath',
      totalDurationSeconds: 20,
      generationMode: 'video',
      videoWorkflow: 'i2v',
      targetVideoDuration: 5,
      autoSubtitles: true,
      styleProfile,
      characterSheet: {},
      locationSheet: { 'Arthur Clock Shop': '[Interior] a cozy wooden clock shop' },
      storyBible: clamped,
      scenes: polished,
      timingSource: 'estimated',
    },
    'short',
    'TikTok'
  );
  assert.ok(md.includes('### SCENE 1 (20s)'), 'Shot List header must show total scene duration');
  assert.ok(!md.includes('### SCENE 1 (5s)'), 'Shot List header must not print single-clip duration');

  // 5. 5s single unsplit 15-word phrase splits cleanly to <= 13 words
  const plan5s = planNarrationClips({
    story: 'Finding a replacement mainspring with the exact torque required to drive the fusee chain forever.',
    characterStyle: 'flat-shaded 3D animation',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'video',
    targetVideoDuration: 5,
  });
  assert.ok(plan5s.plannedScenes[0].beats.length >= 2, '15-word single phrase should split in 5s mode');
  for (const bt of plan5s.plannedScenes[0].beats) {
    assert.ok(bt.textSpan.split(/\s+/).filter(Boolean).length <= 13, `5s clip exceeded 13 words: "${bt.textSpan}"`);
  }

  // 6. Exterior "oven vent" must NOT trigger indoor zone_conflict
  const ventGraph = buildSceneStateGraph({
    title: 'Vent Test',
    totalDurationSeconds: 5,
    generationMode: 'video',
    targetVideoDuration: 5,
    styleProfile,
    characterSheet: {},
    locationSheet: {},
    storyBible: clamped,
    scenes: [
      {
        index: 2,
        narratorLine: 'Fog swirled past the oven vent.',
        estimatedSeconds: 5,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Fog swirled past the oven vent.',
            locationId: 'street',
            shotType: 'Wide Shot',
            cameraAngle: 'Eye-Level',
            startFramePrompt: 'Wide eye-level shot outside along a brick wall with an oven vent above the silent storefront. --ar 9:16',
            i2vMotionPrompt: '(~5s clip) Fog drifts past the oven vent while the frame stays static. Audio: wind, no spoken dialogue. --ar 9:16',
            imagePrompt: '(~5s clip) Fog drifts past the oven vent while the frame stays static. Audio: wind, no spoken dialogue. --ar 9:16',
            estimatedSeconds: 5,
          },
        ],
      },
    ],
  });
  assert.equal(ventGraph.anomalies.some((a) => a.code === 'zone_conflict'), false, 'Exterior oven vent should not trigger zone_conflict');

  // 7. 6 Chronometer 5s split guards
  assert.equal(hasInvalidSplitEnding('lined the plaster', 'walls every morning').invalid, true);
  assert.equal(hasInvalidSplitEnding('pale quartz', 'sand wedged inside').invalid, true);
  assert.equal(hasInvalidSplitEnding('replace', 'the rusted mainspring').invalid, true);
  assert.equal(hasInvalidSplitEnding('with a jasper', 'stone until gleaming').invalid, true);
  assert.equal(hasInvalidSplitEnding('a pot of dark', 'roast coffee').invalid, true);
  assert.equal(hasInvalidSplitEnding('what happened out', 'there was secret').invalid, true);
});

// 13. Regression: Boiled Egg Debt fixes (doubled articles, static composition, narration handoff & story comprehension rules)
runTest('Collapses doubled articles, recognizes static composition, and includes story-comprehension rules in video batch prompt', () => {
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'The Boiled Egg Debt',
      archetype: 'moral_fable',
      artStyle: 'hand-sculpted claymation stop-motion',
      colorPalette: 'warm ochre, terracotta, and slate gray',
      lighting: 'soft overcast daylight',
      era: 'timeless village fable',
      setting: 'Village Market Stall',
      worldStyle: 'hand-sculpted claymation stop-motion',
      cast: [
        {
          id: 'egg_seller',
          name: 'The Egg Seller',
          role: 'Merchant',
          visualLock: 'Stout clay merchant in a brown apron.',
          shortLock: 'Clay merchant in brown apron.',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'market_stall',
          name: 'Market Stall',
          locationType: 'exterior',
          visualLock: 'a wooden market stall with wicker baskets',
          firstSceneIndex: 1,
        },
      ],
    },
    {
      story: 'A traveler owed coins for twelve boiled eggs.',
      characterStyle: 'hand-sculpted claymation stop-motion',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'video',
      targetVideoDuration: 3,
    }
  );

  // 1. Doubled articles collapse cleanly while preserving leading capitalization
  assert.equal(
    stripPromptMetaLeaksAndIds('The The Egg Seller stared at the the egg_seller cart.', bible),
    'The Egg Seller stared at the Egg Seller cart.'
  );

  // 2. "in a static composition" does NOT double-append "The camera holds steady for 3 seconds."
  const polished = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 1,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Static',
            locationId: 'market_stall',
            startFramePrompt:
              'Medium eye-level shot of the The Egg Seller beside a wooden stall, hand-sculpted claymation stop-motion. --ar 9:16',
            i2vMotionPrompt:
              'The The Egg Seller nods once in a static composition while warm dust settles.',
            ambientSfx: 'soft village breeze',
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'The egg seller demanded payment.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'The egg seller demanded payment.',
            estimatedSeconds: 3,
          },
        ],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16',
    3,
    false
  );
  assert.ok(!/\bthe\s+the\b/i.test(polished[0].beats[0].startFramePrompt || ''), polished[0].beats[0].startFramePrompt);
  assert.ok(!/\bthe\s+the\b/i.test(polished[0].beats[0].i2vMotionPrompt || ''), polished[0].beats[0].i2vMotionPrompt);
  assert.ok(!/The camera holds steady for 3 seconds\./i.test(polished[0].beats[0].i2vMotionPrompt || ''), polished[0].beats[0].i2vMotionPrompt);

  // 3. Batch prompt includes previous narration handoff and speaker/idiom/prop-state/location rules
  const batchPrompt =
    buildVideoBatchSystemInstruction({
      styleProfile,
      aspectFlag: '--ar 9:16',
      clipSec: 3,
      includeVoiceover: false,
      bible,
    }) +
    '\n' +
    buildVideoBatchPrompt({
      batchScenes: [
        {
          index: 15,
          narratorLine: '"Why?"',
          estimatedSeconds: 3,
          beats: [{ beatIndex: 1, textSpan: '"Why?"', estimatedSeconds: 3 }],
        },
      ],
      bible,
      styleProfile,
      aspectFlag: '--ar 9:16',
      clipSec: 3,
      includeVoiceover: false,
      priorEndingSummary:
        'Scene 14 Beat 1 ended on Medium Shot (Eye-Level) at market_stall. Previous narration: "Wait, you owe me more than that."',
    });
  assert.ok(batchPrompt.includes('Previous narration: "Wait, you owe me more than that."'));
  assert.ok(batchPrompt.includes('EXPRESSIVE FACIAL MICRO-CUES & SPEAKER TRACKING:'));
  assert.ok(batchPrompt.includes('SETTING PLAN, TRANSITION TYPE & 180-DEGREE SCREEN DIRECTION:'));
  assert.ok(batchPrompt.includes('keep consecutive beats in the same active location'));
});

// 14. Regression: 5-script video torture fixes (hyphenated shot sync, active states header, teleported_prop, unfilmable_abstraction, lighting_contradiction)
runTest('Syncs hyphenated/angle-leaked shot metadata, stamps active states, and catches teleported props, unfilmable abstractions, and blackout lighting contradictions', () => {
  // 1. Hyphenated framing & angle-word sanitization in shotType
  const medCu = syncShotMetadataWithStartFrame(
    'Medium-close-up, high-angle shot of a baker beside the oven. --ar 9:16',
    'Close-Up',
    'Eye-Level'
  );
  assert.equal(medCu.shotType, 'Medium Close-Up');
  assert.equal(medCu.cameraAngle, 'High-Angle');

  const angleLeak = syncShotMetadataWithStartFrame(
    'Extreme eye-level shot of a golden watch spring inside the gears. --ar 9:16',
    'Extreme eye-level shot',
    'Eye-Level'
  );
  assert.equal(angleLeak.shotType, 'Extreme Close-Up');
  assert.equal(angleLeak.cameraAngle, 'Eye-Level');

  // 2. Inline active states and new continuity rules in buildVideoBatchPrompt
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'The Neon Pinball Heir',
      archetype: 'mystery',
      artStyle: '1980s neon-noir cel animation',
      colorPalette: 'cyan, amber, indigo',
      lighting: 'emergency amber glow',
      era: '1983 and modern day',
      setting: 'Arcade Workshop',
      worldStyle: '1980s neon-noir cel animation',
      cast: [
        {
          id: 'leo',
          name: 'Leo Park',
          role: 'Technician',
          visualLock: 'Teenage boy in denim jacket.',
          shortLock: 'Teen boy in denim jacket.',
          firstSceneIndex: 1,
        },
      ],
      stateChanges: [
        {
          castId: 'leo',
          fromSceneIndex: 5,
          visibleChange: 'white gauze bandage wrapped around left forearm',
        },
      ],
      locations: [
        {
          id: 'bakery_interior',
          name: 'Bakery Interior',
          locationType: 'interior',
          visualLock: 'Brick oven bakery',
          firstSceneIndex: 1,
        },
        {
          id: 'subway_train',
          name: 'Stalled Subway Train',
          locationType: 'interior',
          visualLock: 'Dim stalled subway carriage',
          firstSceneIndex: 13,
        },
        {
          id: 'modern_library',
          name: 'Modern Library',
          locationType: 'interior',
          visualLock: 'Dark campus library aisle',
          firstSceneIndex: 14,
        },
      ],
      props: [
        {
          id: 'gold_token',
          name: 'Gold Brass Token',
          shortLock: 'Tarnished 1983 brass arcade token',
          firstSceneIndex: 2,
        },
        {
          id: 'amber_bottle',
          name: 'Amber Glass Bottle',
          shortLock: 'Stoppered 1927 amber apothecary bottle',
          firstSceneIndex: 2,
        },
      ],
    },
    {
      story: 'A brass token and an amber bottle were hidden before a blackout.',
      characterStyle: '1980s neon-noir cel animation',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'video',
      targetVideoDuration: 5,
    }
  );

  const batchPrompt =
    buildVideoBatchSystemInstruction({
      styleProfile,
      aspectFlag: '--ar 9:16',
      clipSec: 5,
      includeVoiceover: false,
      bible,
    }) +
    '\n' +
    buildVideoBatchPrompt({
      batchScenes: [
        {
          index: 6,
          narratorLine: 'Leo opened the rusted padlock.',
          estimatedSeconds: 5,
          beats: [{ beatIndex: 1, textSpan: 'Leo opened the rusted padlock.', estimatedSeconds: 5 }],
        },
      ],
      bible,
      styleProfile,
      aspectFlag: '--ar 9:16',
      clipSec: 5,
      includeVoiceover: false,
    });
  assert.ok(batchPrompt.includes('[Active states: Leo Park: white gauze bandage wrapped around left forearm]'));
  assert.ok(batchPrompt.includes('without teleporting historical props'));

  // 3. findVideoContinuityIssues detects unfilmable_abstraction, lighting_contradiction (active fluor + ongoing blackout sunlight), and teleported_prop
  const testScenes = [
    {
      index: 4,
      narratorLine: 'Before Claire could leave, an air-raid blackout killed the hanging bulbs.',
      estimatedSeconds: 5,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'an air-raid blackout killed the hanging bulbs.',
          locationId: 'bakery_interior',
          shotType: 'Medium Shot',
          cameraAngle: 'Eye-Level',
          startFramePrompt: 'Medium eye-level shot of harsh buzzing fluorescent overhead tubes above Claire. --ar 9:16',
          i2vMotionPrompt: '(~5s clip) Claire turns toward the oven as shadows deepen while the camera slowly pushes in. Audio: faint electrical hum, no spoken dialogue. --ar 9:16',
          imagePrompt: '(~5s clip) Claire turns toward the oven as shadows deepen while the camera slowly pushes in. Audio: faint electrical hum, no spoken dialogue. --ar 9:16',
          estimatedSeconds: 5,
        },
      ],
    },
    {
      index: 5,
      narratorLine: 'Reeling backward, Marcel stood beside the cooling brick oven.',
      estimatedSeconds: 5,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Marcel stood beside the cooling brick oven.',
          locationId: 'bakery_interior',
          shotType: 'Wide Shot',
          cameraAngle: 'Eye-Level',
          startFramePrompt: 'Wide eye-level shot of the bakery interior drenched in warm sunlight from upper-left. --ar 9:16',
          i2vMotionPrompt: '(~5s clip) Dust drifts in golden sunlight as the camera slowly pans across the cooling brick oven. Audio: creaking wood, no spoken dialogue. --ar 9:16',
          imagePrompt: '(~5s clip) Dust drifts in golden sunlight as the camera slowly pans across the cooling brick oven. Audio: creaking wood, no spoken dialogue. --ar 9:16',
          estimatedSeconds: 5,
        },
      ],
    },
    {
      index: 12,
      narratorLine: 'In 1998, a silver-haired Nora entered the sunlit museum inside the lighthouse.',
      estimatedSeconds: 5,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Nora entered the sunlit museum.',
          locationId: 'bakery_interior',
          shotType: 'Wide Shot',
          cameraAngle: 'Eye-Level',
          startFramePrompt: 'Wide eye-level shot of Nora entering a room filled with warm sunlight. --ar 9:16',
          i2vMotionPrompt: '(~5s clip) Nora walks slowly across the sunlit floor while the camera tracks gently forward. Audio: soft footsteps, no spoken dialogue. --ar 9:16',
          imagePrompt: '(~5s clip) Nora walks slowly across the sunlit floor while the camera tracks gently forward. Audio: soft footsteps, no spoken dialogue. --ar 9:16',
          estimatedSeconds: 5,
        },
      ],
    },
    {
      index: 13,
      narratorLine: 'Today, whenever a sleepy passenger rides a stalled subway train, few realize what one brass token unlocked.',
      estimatedSeconds: 5,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'few realize what one brass token unlocked.',
          locationId: 'subway_train',
          shotType: 'Extreme Close-Up',
          cameraAngle: 'High-Angle',
          startFramePrompt: 'Extreme close-up, high-angle shot of a tarnished brass token resting on a dark subway bench, contrasted with the memory of the lighthouse. --ar 9:16',
          i2vMotionPrompt: '(~5s clip) The camera slowly pulls back to signify a hidden strength holding the legacy together. Audio: faint metallic click, no spoken dialogue. --ar 9:16',
          imagePrompt: '(~5s clip) The camera slowly pulls back to signify a hidden strength holding the legacy together. Audio: faint metallic click, no spoken dialogue. --ar 9:16',
          estimatedSeconds: 5,
        },
      ],
    },
    {
      index: 14,
      narratorLine: 'Today, whenever a student studies in a library blackout, few imagine how one amber bottle survived.',
      estimatedSeconds: 5,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'few imagine how one amber bottle survived.',
          locationId: 'modern_library',
          shotType: 'Close-Up',
          cameraAngle: 'High-Angle',
          startFramePrompt: 'Close-up, high-angle shot of an amber bottle resting on a dark library shelf behind old books. --ar 9:16',
          i2vMotionPrompt: '(~5s clip) Dim phone light glides across the glass surface while the camera slowly tilts upward. Audio: faint hum, no spoken dialogue. --ar 9:16',
          imagePrompt: '(~5s clip) Dim phone light glides across the glass surface while the camera slowly tilts upward. Audio: faint hum, no spoken dialogue. --ar 9:16',
          estimatedSeconds: 5,
        },
      ],
    },
  ];

  const issues = findVideoContinuityIssues(testScenes, bible);
  assert.ok(issues.some((i) => i.code === 'lighting_contradiction' && i.sceneIndex === 4));
  assert.ok(issues.some((i) => i.code === 'lighting_contradiction' && i.sceneIndex === 5));
  assert.equal(
    issues.some((i) => i.code === 'lighting_contradiction' && i.sceneIndex === 12),
    false,
    'Year-jump sunlit museum epilogue must reset ongoing blackout tracking'
  );
  assert.ok(issues.some((i) => i.code === 'teleported_prop' && i.sceneIndex === 13));
  assert.ok(issues.some((i) => i.code === 'teleported_prop' && i.sceneIndex === 14));
  assert.ok(issues.some((i) => i.code === 'unfilmable_abstraction' && i.sceneIndex === 13));

  const polishPrompt = buildVideoPolishPrompt(issues, testScenes, bible, styleProfile, '--ar 9:16', 5);
  assert.ok(polishPrompt.includes('Fix teleported_prop'));
  assert.ok(polishPrompt.includes('Fix unfilmable_abstraction'));
  assert.ok(polishPrompt.includes('Fix lighting_contradiction'));
});

// 15. Regression: Multi-duration (3s/4s/5s/6s/8s/10s) torture fixes
runTest('Restores dropped art-style medium prefix, fixes static zoom, recognizes flicker/die/sweep verbs, catches 3-letter prop teleports, and ignores dark fluorescent wording', () => {
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'The Signal Lantern Key',
      archetype: 'mystery',
      artStyle:
        'Vintage 1950s travel poster screenprint in muted olive green, rust crimson, cream parchment sky, sharp geometric silhouettes, and dry ink grain',
      colorPalette: 'muted olive green, rust crimson, cream parchment sky',
      lighting: 'dim red lantern glow',
      era: '1958 and modern day',
      setting: 'Signal Tower Cabin',
      worldStyle: 'Vintage 1950s travel poster screenprint',
      cast: [
        {
          id: 'arthur',
          name: 'Arthur Bell',
          role: 'Signalman',
          visualLock: 'Older signalman in dark wool cap.',
          shortLock: 'Signalman in wool cap.',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'signal_tower',
          name: 'Signal Tower Cabin',
          locationType: 'interior',
          visualLock: 'Wooden signal tower cabin',
          firstSceneIndex: 1,
        },
        {
          id: 'modern_studio',
          name: 'Modern Studio',
          locationType: 'interior',
          visualLock: 'Minimalist studio workspace',
          firstSceneIndex: 10,
        },
      ],
      props: [
        {
          id: 'cobalt_jar',
          name: 'Squat stoneware jar',
          shortLock: 'Cobalt glazed stoneware jar',
          firstSceneIndex: 1,
        },
      ],
    },
    {
      story: 'A squat stoneware jar survived a storm blackout.',
      characterStyle:
        'Vintage 1950s travel poster screenprint in muted olive green, rust crimson, cream parchment sky, sharp geometric silhouettes, and dry ink grain',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'video',
      targetVideoDuration: 10,
    }
  );

  // 1. Re-attaches missing art style medium prefix without duplicating the palette tail
  const polished = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 1,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Slow Zoom-In',
            locationId: 'signal_tower',
            startFramePrompt:
              'Medium shot, eye-level of Arthur Bell beside telegraph relays, muted olive green, rust crimson, cream parchment sky, sharp geometric silhouettes, and dry ink grain. --ar 9:16',
            i2vMotionPrompt:
              'The camera performs a slow static zoom into the brass key as dust drifts in moonlight.',
            ambientSfx: 'distant rain on wooden roof',
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'Arthur waited beside the relay board.',
        estimatedSeconds: 10,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Arthur waited beside the relay board.',
            estimatedSeconds: 10,
          },
        ],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16',
    10,
    false
  );
  const sf = polished[0].beats[0].startFramePrompt || '';
  const mo = polished[0].beats[0].i2vMotionPrompt || '';
  assert.ok(sf.includes('Vintage 1950s travel poster screenprint in muted olive green'), sf);
  assert.equal((sf.match(/muted olive green/gi) || []).length, 1, 'Must not double the palette tail');
  assert.ok(mo.startsWith('(~10s clip) '), mo);
  assert.ok(!/\bstatic\s+zoom\b/i.test(mo), mo);
  assert.ok(/\bslow\s+zoom\b/i.test(mo), mo);

  // 2. Detects 3-letter prop noun ("jar"), "representing the forgotten...", clears dark fluorescent false positive & flicker/die/sweep motion verbs
  const issues = findVideoContinuityIssues(
    [
      {
        index: 6,
        narratorLine: 'The basement went completely dark during a power outage.',
        estimatedSeconds: 5,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'went completely dark during a power outage.',
            locationId: 'signal_tower',
            shotType: 'Wide Shot',
            cameraAngle: 'Low-Angle',
            startFramePrompt:
              'Wide low-angle shot of the dark cabin where flickering fluorescent lights overhead are dark, Vintage 1950s travel poster screenprint. --ar 9:16',
            i2vMotionPrompt:
              '(~5s clip) The lone console flickers and dies while a cold flashlight beam sweeps across the floor. Audio: electrical click, no spoken dialogue. --ar 9:16',
            imagePrompt:
              '(~5s clip) The lone console flickers and dies while a cold flashlight beam sweeps across the floor. Audio: electrical click, no spoken dialogue. --ar 9:16',
            estimatedSeconds: 5,
          },
        ],
      },
      {
        index: 10,
        narratorLine: 'Today, whenever an artist works during a neighborhood blackout, few remember the stoneware jar.',
        estimatedSeconds: 8,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'few remember the stoneware jar.',
            locationId: 'modern_studio',
            shotType: 'Close-Up',
            cameraAngle: 'High-Angle',
            startFramePrompt:
              'Close-up high-angle shot of the cobalt stoneware jar resting on a table in a modern studio, Vintage 1950s travel poster screenprint. --ar 9:16',
            i2vMotionPrompt:
              '(~8s clip) Phone light drifts across the glaze, representing the forgotten protection of the past. Audio: soft room tone, no spoken dialogue. --ar 9:16',
            imagePrompt:
              '(~8s clip) Phone light drifts across the glaze, representing the forgotten protection of the past. Audio: soft room tone, no spoken dialogue. --ar 9:16',
            estimatedSeconds: 8,
          },
        ],
      },
    ],
    bible
  );

  assert.equal(issues.some((i) => i.code === 'lighting_contradiction' && i.sceneIndex === 6), false);
  assert.equal(issues.some((i) => i.code === 'static_motion_prompt' && i.sceneIndex === 6), false);
  assert.ok(issues.some((i) => i.code === 'teleported_prop' && i.sceneIndex === 10));
  assert.ok(issues.some((i) => i.code === 'unfilmable_abstraction' && i.sceneIndex === 10));
});

// 18. Viral cinematography & kinetic upgrade: single-axis camera moves, conflicting camera QA, expression transitions & start-frame leak guard
runTest('Enforces single-dominant AI-safe camera moves, flags conflicting camera axes, preserves Handheld POV casing, and strips viral camera leaks from Start Frames', () => {
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'In This Town',
      archetype: 'what_if_speculative',
      artStyle: 'Gritty nocturnal 3D realism',
      colorPalette: 'sodium amber and rain-slick slate',
      lighting: 'wet streetlamp glow from upper-left',
      era: 'Contemporary',
      setting: 'Foggy Main Street',
      worldStyle: 'Gritty nocturnal 3D realism',
      cast: [
        {
          id: 'mara',
          name: 'Mara',
          role: 'Resident',
          visualLock: 'Woman in a damp charcoal trench coat with dark hair.',
          shortLock: 'Woman in charcoal coat.',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'street',
          name: 'Foggy Main Street',
          locationType: 'exterior',
          visualLock: 'Wet asphalt street lined with dark shopfronts and mist',
          firstSceneIndex: 1,
        },
      ],
    },
    {
      story: 'In this town, never answer a knock after midnight.',
      characterStyle: 'Gritty nocturnal 3D realism',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'video',
      targetVideoDuration: 5,
    }
  );

  // 1. Batch prompt includes viral single-dominant camera taxonomy, action-first I2V, and expression transition / anchored gaze directives
  const batchPrompt =
    buildVideoBatchSystemInstruction({
      styleProfile,
      aspectFlag: '--ar 9:16',
      clipSec: 5,
      includeVoiceover: false,
      bible,
    }) +
    '\n' +
    buildVideoBatchPrompt({
      batchScenes: [
        {
          index: 1,
          narratorLine: 'In this town, never answer a knock after midnight.',
          estimatedSeconds: 5,
          beats: [{ beatIndex: 1, textSpan: 'In this town, never answer a knock after midnight.', estimatedSeconds: 5 }],
        },
      ],
      bible,
      styleProfile,
      aspectFlag: '--ar 9:16',
      clipSec: 5,
      includeVoiceover: false,
    });
  assert.ok(batchPrompt.includes('SINGLE DOMINANT AI-SAFE CAMERA MOVE'), 'Batch system instruction must include single-dominant camera rule');
  assert.ok(batchPrompt.includes('Lateral Parallax Truck'), 'Batch system instruction must list Lateral Parallax Truck');
  assert.ok(batchPrompt.includes('Subtle 30-Degree Arc'), 'Batch system instruction must list Subtle 30-Degree Arc');
  assert.ok(batchPrompt.includes('Handheld POV'), 'Batch system instruction must list Handheld POV');
  assert.ok(batchPrompt.includes('PURE ACTION-FIRST'), 'Batch system instruction must enforce action-first I2V discipline');
  assert.ok(batchPrompt.includes('EXPRESSIVE FACIAL MICRO-CUES & SPEAKER TRACKING'), 'Batch system instruction must include facial micro-cues & anchored eye gaze rule');

  // 2. detectConflictingCameraMoves catches stacked axes and ignores valid single-axis moves or character head tilts
  assert.ok(
    detectConflictingCameraMoves('The camera pans left while zooming in rapidly across the wet alley.').length >= 2,
    'Must catch pan + zoom stacking'
  );
  assert.ok(
    detectConflictingCameraMoves('Camera pushes in slowly while orbiting around Mara and booming up.').length >= 2,
    'Must catch dolly + orbit + crane stacking'
  );
  assert.ok(
    detectConflictingCameraMoves('The camera remains completely static as it trucks right along the curb.').length >= 2,
    'Must catch static + lateral truck contradiction'
  );
  assert.deepEqual(
    detectConflictingCameraMoves('Mara tilts her head slightly as her eyes widen and lock onto the lens during a slow dolly push-in.'),
    [],
    'Character tilting head during single slow dolly push-in must NOT false-positive'
  );
  assert.deepEqual(
    detectConflictingCameraMoves('Rain streaks cross the foreground as the camera performs a smooth lateral parallax truck right.'),
    [],
    'Single lateral parallax truck must pass cleanly'
  );
  assert.deepEqual(
    detectConflictingCameraMoves('Dust motes drift in the doorway as handheld POV sway breathes gently forward.'),
    [],
    'Single handheld POV sway must pass cleanly'
  );

  // 3. validateAndPolishVideoScenes preserves Handheld POV casing, avoids double-appending camera prose for viral moves, and strips viral camera leaks from startFramePrompt
  const polished = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 1,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'handheld pov',
            locationId: 'street',
            startFramePrompt:
              'Medium eye-level shot of Mara pausing mid-stride outside Foggy Main Street, lateral parallax truck, whip pan, 30-degree arc, Gritty nocturnal 3D realism. --ar 9:16',
            i2vMotionPrompt:
              'Mara flinches as rain lashes past the lens while handheld POV sway breathes steadily forward.',
            ambientSfx: 'steady rain on wet asphalt',
          },
          {
            beatIndex: 2,
            shotType: 'Close-Up',
            cameraAngle: 'Low-Angle',
            cameraMovement: 'crane boom up',
            locationId: 'street',
            startFramePrompt:
              'Close-up low-angle shot of Mara peering toward the shuttered doorway, Gritty nocturnal 3D realism. --ar 9:16',
            i2vMotionPrompt:
              'Her eyes widen and jaw tightens as smoke billows past and the camera booms up smoothly.',
            ambientSfx: 'distant metallic latch rattle',
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'In this town, never answer a knock after midnight.',
        estimatedSeconds: 10,
        beats: [
          { beatIndex: 1, textSpan: 'In this town,', estimatedSeconds: 5 },
          { beatIndex: 2, textSpan: 'never answer a knock after midnight.', estimatedSeconds: 5 },
        ],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16',
    5,
    false
  );

  assert.equal(polished[0].beats[0].cameraMovement, 'Handheld POV');
  assert.ok(
    !/lateral\s+parallax\s+truck|whip\s+pan|30-degree\s+arc/i.test(polished[0].beats[0].startFramePrompt || ''),
    `Start Frame must strip leaked viral camera moves: ${polished[0].beats[0].startFramePrompt}`
  );
  assert.ok(
    !/Camera performs a/i.test(polished[0].beats[0].i2vMotionPrompt || ''),
    `Handheld POV motion should be recognized by CAMERA_MOVE_VERB_RE without double-appending: ${polished[0].beats[0].i2vMotionPrompt}`
  );
  assert.ok(
    !/Camera performs a/i.test(polished[0].beats[1].i2vMotionPrompt || ''),
    `Boom up motion should be recognized by CAMERA_MOVE_VERB_RE without double-appending: ${polished[0].beats[1].i2vMotionPrompt}`
  );

  // 4. findVideoContinuityIssues flags conflicting_camera_moves and passes clean viral moves; polish prompt includes repair guidance
  const issues = findVideoContinuityIssues(
    [
      {
        index: 1,
        narratorLine: 'In this town, never answer a knock after midnight.',
        estimatedSeconds: 10,
        beats: [
          polished[0].beats[0],
          {
            ...polished[0].beats[1],
            i2vMotionPrompt:
              '(~5s clip) Mara recoils as the camera pans left while zooming in and orbiting around her face. Audio: sharp door knock, no spoken dialogue. --ar 9:16',
          },
        ],
      },
    ],
    bible
  );
  assert.equal(issues.some((i) => i.beatIndex === 1 && i.code === 'static_motion_prompt'), false);
  assert.equal(issues.some((i) => i.beatIndex === 1 && i.code === 'conflicting_camera_moves'), false);
  assert.ok(issues.some((i) => i.beatIndex === 2 && i.code === 'conflicting_camera_moves'));

  const polishPrompt = buildVideoPolishPrompt(
    issues,
    [{ ...polished[0], beats: [polished[0].beats[0], { ...polished[0].beats[1], i2vMotionPrompt: '(~5s clip) Mara recoils as the camera pans left while zooming in. Audio: sharp knock, no spoken dialogue. --ar 9:16' }] }],
    bible,
    styleProfile,
    '--ar 9:16',
    5
  );
  assert.ok(polishPrompt.includes('Fix conflicting_camera_moves'));

  // 5. Video single-beat rewrite prompt includes single dominant camera axis + action-first I2V discipline
  const rewritePrompt = buildSingleBeatRewritePrompt({
    result: {
      title: 'In This Town',
      totalDurationSeconds: 5,
      styleProfile,
      characterSheet: {},
      locationSheet: {},
      scenes: polished,
      generationMode: 'video',
      videoWorkflow: 'i2v',
      targetVideoDuration: 5,
      storyBible: bible,
      timingSource: 'estimated',
    },
    scene: polished[0],
    beat: polished[0].beats[0],
    prevBeat: null,
    nextBeat: polished[0].beats[1],
    format: 'short',
    instruction: 'Make it feel tenser',
  });
  assert.ok(rewritePrompt.includes('ONE dominant AI-safe camera move'));
  assert.ok(rewritePrompt.includes('ZERO --ar flags'));
});

runTest('Round 1 Snyder torture fixes: POV typo, a/an article, push/pull & lateral+POV conflicts, duplicate framing/location, style dedupe, and audio/realization leaks', () => {
  const style =
    'Zack Snyder Justice League cinematography, desaturated steel-blue and ash-grey palette, heavy chiaroscuro contrast';
  const styleProfile: StyleProfile = {
    artStyle: style,
    styleTag: 'Snyder Cinematic',
    colorPalette: 'desaturated steel-blue and ash-grey',
    lighting: 'cold storm key light',
    era: 'Modern',
    setting: 'Nuclear Silo Interior',
    eraAndSetting: 'Modern - Nuclear Silo Interior',
    styleFamily: 'photoreal',
  };
  const bible: StoryBible = {
    storyGist: 'Silo Clash',
    cast: [
      {
        id: 'clark',
        name: 'Clark Kent',
        role: 'Hero',
        visualLock: 'man in matte black armored suit',
        shortLock: 'man in black suit',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'silo',
        name: 'Nuclear Silo Interior',
        locationType: 'interior',
        visualLock: 'a cavern of scorched steel beams',
        interiorLock: 'a cavern of scorched steel beams',
        moodTag: 'cold storm key light',
        firstSceneIndex: 1,
      },
    ],
    props: [],
    events: [],
    withheld: [],
    forbidden: [],
    worldStyle: style,
    styleTag: 'Snyder Cinematic',
    colorPalette: styleProfile.colorPalette,
    lighting: styleProfile.lighting,
    era: 'Modern',
    styleFamily: 'photoreal',
    archetype: 'character_narrative',
    assumptions: [],
  };

  // 1. Conflicting same-axis opposite directions & blended lateral+handheld POV
  assert.deepEqual(
    detectConflictingCameraMoves('The camera pulls back in a slow push-in as he reacts.'),
    ['push-in', 'pull-back']
  );
  assert.ok(
    detectConflictingCameraMoves('The camera tracks laterally, mimicking a handheld POV sway across the shrine.').length >= 2
  );
  // Single clean moves still pass
  assert.deepEqual(
    detectConflictingCameraMoves('Handheld POV sway breathes gently forward down the wet hallway.'),
    []
  );

  // 2. POV typo, "an impact micro-shake" grammar, duplicate framing, Interior interior, a armored, and repeated style clause
  const polished = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 1,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Wide Shot',
            cameraAngle: 'High-Angle',
            cameraMovement: 'Handheld Ppv',
            locationId: 'silo',
            startFramePrompt: `Wide Shot, High-Angle shot of Clark Kent in a armored suit inside the Nuclear Silo Interior interior, desaturated steel-blue and ash-grey palette, heavy chiaroscuro contrast, ${style}.`,
            i2vMotionPrompt: 'Rainwater sheets down rusted ladders while smoke rises past the lens.',
            ambientSfx: 'distant thunder and dripping water',
          },
          {
            beatIndex: 2,
            shotType: 'Medium Shot',
            cameraAngle: 'Low-Angle',
            cameraMovement: 'Impact Micro-Shake',
            locationId: 'silo',
            startFramePrompt: `Medium-shot low-angle of Clark Kent clenching his jaw under cold light, ${style}.`,
            i2vMotionPrompt: 'His fist slams the steel bulkhead and sparks burst outward.',
            ambientSfx: 'heavy metallic thud',
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'He dropped into the dark silo and struck the wall.',
        estimatedSeconds: 6,
        beats: [
          { beatIndex: 1, textSpan: 'He dropped into the dark silo', estimatedSeconds: 3 },
          { beatIndex: 2, textSpan: 'and struck the wall.', estimatedSeconds: 3 },
        ],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16',
    3,
    false
  );

  const b1 = polished[0].beats[0];
  const b2 = polished[0].beats[1];
  assert.equal(b1.cameraMovement, 'Handheld POV');
  assert.ok(b1.startFramePrompt?.startsWith('Wide high-angle shot of'), `Got: ${b1.startFramePrompt}`);
  assert.ok(b1.startFramePrompt?.includes('an armored suit'), `Got: ${b1.startFramePrompt}`);
  assert.ok(!/Interior\s+interior/i.test(b1.startFramePrompt || ''), `Got: ${b1.startFramePrompt}`);
  assert.equal(
    (b1.startFramePrompt?.match(/desaturated steel-blue and ash-grey palette/gi) || []).length,
    1,
    `Repeated style clause should be deduped: ${b1.startFramePrompt}`
  );
  assert.ok(b2.startFramePrompt?.startsWith('Medium low-angle shot of'), `Got: ${b2.startFramePrompt}`);
  assert.ok(
    /Camera performs an impact micro-shake/i.test(b2.i2vMotionPrompt || ''),
    `Expected "an impact micro-shake", got: ${b2.i2vMotionPrompt}`
  );

  // 3. Expanded unfilmable / audio / commentary detections
  const issues = findVideoContinuityIssues(
    [
      {
        index: 1,
        narratorLine: 'He stared at the wall.',
        estimatedSeconds: 9,
        beats: [
          {
            ...b1,
            beatIndex: 1,
            i2vMotionPrompt: '(~3s clip) His brow shifts as he realizes his surroundings during a slow push-in. Audio: low hum, no spoken dialogue. --ar 9:16',
          },
          {
            ...b2,
            beatIndex: 2,
            i2vMotionPrompt: '(~3s clip) The lens shutter clicks with a sharp shutter sound during a slow push-in. Audio: hum, no spoken dialogue. --ar 9:16',
          },
          {
            ...b2,
            beatIndex: 3,
            i2vMotionPrompt: '(~3s clip) Ash drifts past the stone, emphasizing the ominous stillness as the camera holds steady. Audio: wind, no spoken dialogue. --ar 9:16',
          },
        ],
      },
    ],
    bible
  );
  assert.ok(issues.some((i) => i.beatIndex === 1 && i.code === 'unfilmable_abstraction'));
  assert.ok(issues.some((i) => i.beatIndex === 2 && i.code === 'unfilmable_abstraction'));
  assert.ok(issues.some((i) => i.beatIndex === 3 && i.code === 'unfilmable_abstraction'));

  // 4. Batch prompt rules guard repeated moves, POV spelling, and foreground year stamp
  const batchPrompt =
    buildVideoBatchSystemInstruction({
      styleProfile,
      aspectFlag: '--ar 9:16',
      clipSec: 3,
      includeVoiceover: false,
      bible,
    }) +
    '\n' +
    buildVideoBatchPrompt({
      batchScenes: [
        {
          index: 1,
          narratorLine: 'He stood in the rain.',
          estimatedSeconds: 3,
          beats: [{ beatIndex: 1, textSpan: 'He stood in the rain.', estimatedSeconds: 3 }],
        },
      ],
      bible,
      styleProfile,
      aspectFlag: '--ar 9:16',
      clipSec: 3,
      includeVoiceover: false,
    });
  assert.ok(batchPrompt.includes('Never repeat the same cameraMovement label on two consecutive clips'));
  assert.ok(batchPrompt.includes('NEVER combine competing camera axes or opposite directions'));
  assert.ok(batchPrompt.includes('spell "POV", never "PPV"'));
});

runTest('Viral torture fixes: wires loopOpeningHook in Video Mode, lowercases leaked Title-Case camera labels in motion prose, catches bare signifying/hums with, and enforces zero-freeze subject rule', () => {
  const style = 'Clean glossy 3D educational animation, crisp studio rim lighting';
  const styleProfile: StyleProfile = {
    artStyle: style,
    styleTag: '3D Science',
    colorPalette: 'ocean teal and coral orange',
    lighting: 'soft top-down ocean light',
    era: 'Contemporary',
    setting: 'Underwater Void',
    eraAndSetting: 'Contemporary - Underwater Void',
    styleFamily: 'stylized_3d',
  };
  const bible: StoryBible = {
    storyGist: 'Mantis Strike',
    cast: [],
    locations: [
      {
        id: 'void',
        name: 'Underwater Void',
        locationType: 'exterior',
        visualLock: 'deep translucent blue water',
        moodTag: 'soft top-down ocean light',
        firstSceneIndex: 1,
      },
    ],
    props: [],
    events: [],
    withheld: [],
    forbidden: [],
    worldStyle: style,
    styleTag: '3D Science',
    colorPalette: styleProfile.colorPalette,
    lighting: styleProfile.lighting,
    era: 'Contemporary',
    styleFamily: 'stylized_3d',
    archetype: 'science_anatomy_explainer',
    assumptions: [],
  };

  // 1. loopOpeningHook + zero-freeze subject wording
  const batchPrompt =
    buildVideoBatchSystemInstruction({
      styleProfile,
      aspectFlag: '--ar 9:16',
      clipSec: 3,
      includeVoiceover: true,
      bible,
    }) +
    '\n' +
    buildVideoBatchPrompt({
      batchScenes: [
        {
          index: 4,
          narratorLine: 'The bubble collapses.',
          estimatedSeconds: 3,
          beats: [{ beatIndex: 1, textSpan: 'The bubble collapses.', estimatedSeconds: 3 }],
        },
      ],
      bible,
      styleProfile,
      aspectFlag: '--ar 9:16',
      clipSec: 3,
      includeVoiceover: true,
      loopOpeningHook: 'Medium Shot - Medium eye-level shot of mantis shrimp suspended in open water',
    });
  assert.ok(batchPrompt.includes('12. LOOP ENDING TO HOOK:'));
  assert.ok(batchPrompt.includes('Medium eye-level shot of mantis shrimp'));
  assert.ok(batchPrompt.includes('never write "remains static" or "remains still"'));

  // 2. Lowercase leaked Title-Case camera label inside motion prose & normalize "Medium shot, eye-level of"
  const polished = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 1,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Lateral Parallax Truck',
            locationId: 'void',
            startFramePrompt: `Medium shot, eye-level of a peacock mantis shrimp poised in clear blue water, ${style}.`,
            i2vMotionPrompt: 'A slow Lateral Parallax Truck movement slides past drifting bubbles as tendrils sway.',
            ambientSfx: 'muted underwater current',
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'A mantis shrimp punches fast.',
        estimatedSeconds: 3,
        beats: [{ beatIndex: 1, textSpan: 'A mantis shrimp punches fast.', estimatedSeconds: 3 }],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16',
    3,
    false
  );
  const b1 = polished[0].beats[0];
  assert.ok(b1.startFramePrompt?.startsWith('Medium eye-level shot of'), `Got: ${b1.startFramePrompt}`);
  assert.ok(
    b1.i2vMotionPrompt?.includes('slow lateral parallax truck movement'),
    `Expected lowercase camera label in motion prose, got: ${b1.i2vMotionPrompt}`
  );

  // 3. Bare "signifying" and "hums with" caught as unfilmable_abstraction
  const issues = findVideoContinuityIssues(
    [
      {
        index: 1,
        narratorLine: 'The latch snaps open.',
        estimatedSeconds: 6,
        beats: [
          {
            ...b1,
            beatIndex: 1,
            i2vMotionPrompt: '(~3s clip) The tendon snaps with an impact micro-shake, signifying stored energy release. Audio: sharp click, no spoken dialogue. --ar 9:16',
          },
          {
            ...b1,
            beatIndex: 2,
            i2vMotionPrompt: '(~3s clip) The flickering bulb hums with instability as fog drifts past during a slow push-in. Audio: wind, no spoken dialogue. --ar 9:16',
          },
        ],
      },
    ],
    bible
  );
  assert.ok(issues.some((i) => i.beatIndex === 1 && i.code === 'unfilmable_abstraction'));
  assert.ok(issues.some((i) => i.beatIndex === 2 && i.code === 'unfilmable_abstraction'));
});

runTest('3s 5-story torture regressions: dominant slash camera move, no doubled quote period, subject freeze check, Extreme Wide framing dedupe, and split guards', () => {
  const style = 'Glossy 3D medical cutaway animation';
  const styleProfile: StyleProfile = {
    artStyle: style,
    styleTag: '3D Medical',
    colorPalette: 'teal and warm amber',
    lighting: 'warm rim lighting',
    era: 'Present',
    setting: 'Studio cutaway',
    eraAndSetting: 'Present - Studio cutaway',
    styleFamily: 'stylized_3d',
  };
  const bible: StoryBible = {
    storyGist: 'Tooth Cavity',
    cast: [],
    locations: [
      {
        id: 'tooth',
        name: 'Tooth Pulp Chamber',
        locationType: 'interior',
        visualLock: 'translucent enamel cutaway over warm amber dentin',
        moodTag: 'tense',
        firstSceneIndex: 1,
      },
    ],
    props: [],
    events: [],
    withheld: [],
    forbidden: [],
    worldStyle: style,
    styleTag: '3D Medical',
    colorPalette: styleProfile.colorPalette,
    lighting: styleProfile.lighting,
    era: 'Present',
    styleFamily: 'stylized_3d',
    archetype: 'science_anatomy_explainer',
    assumptions: [],
  };
  const polished = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 1,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Extreme Wide Shot',
            cameraAngle: 'Low-Angle',
            cameraMovement: 'Whip Pan / Impact Micro-Shake',
            locationId: 'tooth',
            startFramePrompt: `Extreme Wide Shot, Low-Angle shot of a glossy enamel tooth crown under warm rim lighting, ${style}.`,
            i2vMotionPrompt: 'They remain perfectly still while golden sparks pulse across the chamber wall during a whip pan.',
            ambientSfx: 'heavy rhythmic thud',
          },
          {
            beatIndex: 2,
            shotType: 'Medium Shot',
            cameraAngle: 'Low-Angle',
            cameraMovement: 'Slow Push-In',
            locationId: 'tooth',
            startFramePrompt: `Medium shot, low-angle shot, looking up at cracked enamel ridges, ${style}.`,
            i2vMotionPrompt: 'The camera slowly pushes in as glowing bubbles drift upward.',
            ambientSfx: 'soft hiss',
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'Feels like a hammer tap inside your jaw. Next beat follows.',
        estimatedSeconds: 6,
        beats: [
          { beatIndex: 1, textSpan: 'feels like a hammer tap inside your jaw.', estimatedSeconds: 3 },
          { beatIndex: 2, textSpan: 'More than a hundred fifty suffered severe injuries.', estimatedSeconds: 3 },
        ],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16',
    3,
    true
  );
  const b1 = polished[0].beats[0];
  const b2 = polished[0].beats[1];
  assert.equal(b1.cameraMovement, 'Whip Pan');
  assert.ok(b1.startFramePrompt?.startsWith('Extreme wide low-angle shot of'), `Got: ${b1.startFramePrompt}`);
  assert.ok(b2.startFramePrompt?.startsWith('Medium low-angle shot, looking up'), `Got: ${b2.startFramePrompt}`);
  const mwCheck = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 1,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Medium Wide Shot',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Slow Push-In',
            locationId: 'tooth',
            startFramePrompt: `Medium Wide Shot, Eye-Level shot of a cracked enamel base, ${style}.`,
            i2vMotionPrompt: 'The camera slowly pushes in as glowing bubbles drift upward.',
            ambientSfx: 'soft hiss',
          },
        ],
      },
    ],
    [{ index: 1, narratorLine: 'Test line.', estimatedSeconds: 3, beats: [{ beatIndex: 1, textSpan: 'Test line.', estimatedSeconds: 3 }] }],
    bible,
    styleProfile,
    '--ar 9:16',
    3,
    false
  );
  assert.ok(mwCheck[0].beats[0].startFramePrompt?.startsWith('Medium wide eye-level shot of'), `Got: ${mwCheck[0].beats[0].startFramePrompt}`);
  assert.ok(b1.i2vMotionPrompt?.includes('inside your jaw." Ambient:'), `Got: ${b1.i2vMotionPrompt}`);
  assert.ok(!b1.i2vMotionPrompt?.includes('jaw.".'), `Double period leaked: ${b1.i2vMotionPrompt}`);

  const freezeIssues = findVideoContinuityIssues(polished, bible);
  assert.ok(
    freezeIssues.some((i) => i.beatIndex === 1 && i.code === 'static_motion_prompt'),
    `Expected subject freeze flag, got: ${JSON.stringify(freezeIssues)}`
  );

  // Split guards
  assert.equal(hasInvalidSplitEnding('against the rigid', 'walls of the tooth').invalid, true);
  assert.equal(hasInvalidSplitEnding('outer shell glossy', 'brown simply to hide').invalid, true);
  assert.equal(hasInvalidSplitEnding('roared through the crowded', 'streets of Boston').invalid, true);
  assert.equal(hasInvalidSplitEnding('the smell of burnt', 'sugar finally retreated').invalid, true);
  assert.equal(hasInvalidSplitEnding('a faint sweet', 'scent rises straight').invalid, true);
  assert.equal(hasInvalidSplitEnding('like peeling a rubber', 'glove off your palm').invalid, true);
  assert.equal(hasInvalidSplitEnding('with a clear', 'sheet of plastic').invalid, true);
  assert.equal(hasInvalidSplitEnding('that left the solar', 'surface eight minutes ago').invalid, true);
  assert.equal(hasInvalidSplitEnding('crystals straight', 'out of the shell').invalid, true);
  assert.equal(hasInvalidSplitEnding('dark shadow right', 'across the wet asphalt').invalid, true);
  assert.equal(hasInvalidSplitEnding('haul survivors clear', 'without sinking').invalid, false);
  assert.equal(hasInvalidSplitEnding('and more than a hundred fifty', 'suffered severe injuries').invalid, false);

  // 1000-word Zack D. lightning torture findings
  const metaLoopCheck = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 1,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Macro penetration shot',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Slow Push-In',
            locationId: 'tooth',
            startFramePrompt: `Macro penetration shot of translucent enamel fibers, ${style}.`,
            i2vMotionPrompt: 'Hair stirs gently in wind, looping the scene back to the start of the journey.',
            ambientSfx: 'distant wind',
          },
        ],
      },
    ],
    [{ index: 1, narratorLine: 'Of your head.', estimatedSeconds: 3, beats: [{ beatIndex: 1, textSpan: 'Of your head.', estimatedSeconds: 3 }] }],
    bible,
    styleProfile,
    '--ar 9:16',
    3,
    false
  );
  assert.equal(metaLoopCheck[0].beats[0].shotType, 'Macro Penetration Shot');
  const metaIssues = findVideoContinuityIssues(metaLoopCheck, bible);
  assert.ok(metaIssues.some((i) => i.code === 'unfilmable_abstraction'), `Expected meta-loop leak flag, got: ${JSON.stringify(metaIssues)}`);
  assert.equal(hasInvalidSplitEnding('sets off a violent', 'chain reaction').invalid, true);
  assert.equal(hasInvalidSplitEnding('center of your bruised', 'chest without').invalid, true);
  assert.equal(hasInvalidSplitEnding('fired a calm', 'controlled pulse').invalid, true);

  // 1500-word torture findings: split model number false yearStamp + general noun freeze check
  const ibmSplitCheck = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 41,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Slow Push-In',
            locationId: 'tooth',
            startFramePrompt: `Medium shot of Claire holding a flashlight toward an IBM mainframe, ${style}.`,
            i2vMotionPrompt: 'Dust drifts gently across the beam as the diver remains perfectly still while the camera arcs smoothly.',
            ambientSfx: 'soft room hum',
          },
          {
            beatIndex: 2,
            shotType: 'Close-Up',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Lateral Parallax Truck',
            locationId: 'tooth',
            startFramePrompt: `Close-up of spinning magnetic tape reels, ${style}.`,
            i2vMotionPrompt: 'Tape reels turn steadily while the camera remains perfectly still.',
            ambientSfx: 'soft reel whirr',
          },
        ],
      },
    ],
    [
      {
        index: 41,
        narratorLine: 'Claire aimed her flashlight beam across the IBM 1401 tape reels, watching the shadows sway gently.',
        estimatedSeconds: 6,
        beats: [
          { beatIndex: 1, textSpan: 'Claire aimed her flashlight beam across the IBM', estimatedSeconds: 3 },
          { beatIndex: 2, textSpan: '1401 tape reels, watching the shadows sway gently.', estimatedSeconds: 3 },
        ],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16',
    3,
    false
  );
  assert.equal(ibmSplitCheck[0].beats[1].yearStamp, undefined, 'Split IBM || 1401 must not emit yearStamp 1401');
  const ibmFreezeIssues = findVideoContinuityIssues(ibmSplitCheck, bible);
  assert.ok(
    ibmFreezeIssues.some((i) => i.beatIndex === 1 && i.code === 'static_motion_prompt'),
    `Expected "diver remains perfectly still" to be flagged, got: ${JSON.stringify(ibmFreezeIssues)}`
  );
  assert.ok(
    !ibmFreezeIssues.some((i) => i.beatIndex === 2 && i.code === 'static_motion_prompt'),
    `Expected "camera remains perfectly still" NOT to be flagged, got: ${JSON.stringify(ibmFreezeIssues)}`
  );
  const ibmPlan = planNarrationClips({
    story: 'Claire aimed her flashlight beam across the IBM 1401 tape reels watching the shadows sway gently across the dark room.',
    characterStyle: '',
    format: 'short',
    platform: 'tiktok',
    durationMode: 'custom',
    targetVideoDuration: 3,
    generationMode: 'video',
  });
  const ibmAllSpans = ibmPlan.plannedScenes.flatMap((sc) => sc.beats.map((b) => b.textSpan));
  assert.ok(
    ibmAllSpans.some((span) => /\bIBM\s+1401\b/.test(span)),
    `Expected planNarrationClips to keep IBM 1401 together, got: ${JSON.stringify(ibmAllSpans)}`
  );

  // Debt of Shadows shared dynamic lighting & streetlight-shutoff regression in Text-to-Video
  const videoBatch =
    buildVideoBatchSystemInstruction({
      styleProfile,
      aspectFlag: '--ar 9:16',
      clipSec: 3,
      includeVoiceover: true,
      bible,
    }) +
    '\n' +
    buildVideoBatchPrompt({
      batchScenes: [
        {
          index: 1,
          narratorLine: 'Then the bank turned off the streetlights.',
          estimatedSeconds: 3,
          beats: [{ beatIndex: 1, textSpan: 'Then the bank turned off the streetlights.', estimatedSeconds: 3 }],
        },
      ],
      bible,
      styleProfile,
      aspectFlag: '--ar 9:16',
      clipSec: 3,
      includeVoiceover: true,
    });
  assert.ok(/explicit narration time-of-day or lighting cues override baseline lighting/i.test(videoBatch), 'Video batch system instruction must enforce time-of-day lighting override');
  assert.ok(/Match surfaces to/i.test(videoBatch), 'Video batch system instruction must enforce style-native surfaces');

  const streetShutoffIssues = findVideoContinuityIssues(
    [
      {
        index: 1,
        narratorLine: 'Then the bank locked its doors and turned off the streetlights.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'turned off the streetlights.',
            estimatedSeconds: 3,
            locationId: 'tooth',
            shotType: 'Wide Shot',
            cameraAngle: 'High-Angle',
            cameraMovement: 'Slow Push-In',
            imagePrompt: `Wide high-angle shot of the bank plaza under harsh artificial overhead lighting, ${style}. --ar 9:16`,
            startFramePrompt: `Wide high-angle shot of the bank plaza under harsh artificial overhead lighting, ${style}. --ar 9:16`,
            i2vMotionPrompt: '(~3s clip) Dust drifts slowly across the stone steps as the camera pushes in smoothly. Audio: distant wind. --ar 9:16',
          },
        ],
      },
    ],
    bible
  );
  assert.ok(
    streetShutoffIssues.some((i) => i.code === 'lighting_contradiction'),
    `Expected streetlight-shutoff lighting contradiction in video auditor, got: ${JSON.stringify(streetShutoffIssues)}`
  );
});

runTest('Stop-Motion Video Mode torture fixes: dedupes inline Ambient, ignores Leica 1932, cleans Nora Young, flags sound-of & consecutive Static', () => {
  const style = 'Stop-motion miniature claymation with hand-sculpted felt textures and tactile matte props style';
  const req: GenerateStoryRequest = {
    story: 'In 1946, Nora tucked a Leica 1932 rangefinder inside her satchel.',
    format: 'short',
    platform: 'tiktok',
    characterStyle: style,
    durationMode: 'automatic',
    generationMode: 'video',
    targetVideoDuration: 5,
    videoVoiceoverAudio: true,
    yearStamp: true,
    storyMode: 'auto',
    modelQuality: 'flash31lite',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: "The Night Switchman's Signal",
      archetype: 'character_narrative',
      artStyle: style,
      colorPalette: 'ochre, cobalt, charcoal',
      lighting: 'soft lamp glow',
      era: '1946',
      setting: 'railway station',
      cast: [
        {
          id: 'nora_young',
          name: 'Nora (Youth)',
          role: 'Protagonist',
          visualLock: 'Twelve-year-old Nora in a faded ochre wool cape.',
          shortLock: 'twelve-year-old Nora in ochre cape',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'vault',
          name: 'Brick Boiler Vault',
          locationType: 'interior',
          visualLock: 'windowless brick boiler chamber with iron grate',
          firstSceneIndex: 1,
        },
      ],
    },
    req
  );

  // 1. Pre-Audio inline "Ambient: ..." is stripped (never duplicated), "Nora Young" cleaned, "Leica 1932" not year-stamped
  const polished = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 1,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Close-Up',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Locked-Off Static',
            locationId: 'vault',
            startFramePrompt: `Close-up eye-level shot of Nora Young hiding a Leica 1932 rangefinder inside the vault, ${style}. --ar 9:16`,
            i2vMotionPrompt:
              'Nora Young wedges the rangefinder into the bricks while dust motes drift. Ambient: soft scraping of stone on stone. The camera holds steady for 5 seconds.',
            ambientSfx: 'soft scraping of stone on stone',
          },
          {
            beatIndex: 2,
            shotType: 'Medium Shot',
            cameraAngle: 'High-Angle',
            cameraMovement: 'Locked-Off Static',
            locationId: 'vault',
            startFramePrompt: `Medium high-angle shot of twelve-year-old Nora listening to the sharp sound of shattering glass with pixelated textures, ${style}. --ar 9:16`,
            i2vMotionPrompt:
              'Nora whips her head toward the ceiling as dust shakes loose while the camera holds steady for 5 seconds.',
            ambientSfx: 'glass shatter, creaking wood',
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'Beside a Leica 1932 rangefinder, Nora hid the valve.',
        estimatedSeconds: 10,
        beats: [
          { beatIndex: 1, textSpan: 'Beside a Leica 1932 rangefinder,', estimatedSeconds: 5 },
          { beatIndex: 2, textSpan: 'Nora hid the valve.', estimatedSeconds: 5 },
        ],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16',
    5,
    true
  );

  const b1 = polished[0].beats[0];
  assert.equal(b1.yearStamp, undefined, 'Leica 1932 must not set yearStamp in Video Mode');
  assert.ok(!/\bNora\s+Young\b/i.test(`${b1.startFramePrompt} ${b1.i2vMotionPrompt}`), `Fake surname Nora Young leaked: ${b1.startFramePrompt}`);
  const ambientMatches = (b1.i2vMotionPrompt || '').match(/\bAmbient\s*:/gi) || [];
  assert.equal(ambientMatches.length, 1, `Ambient: must appear exactly once, got ${ambientMatches.length}: ${b1.i2vMotionPrompt}`);

  // 2. Auditor flags consecutive Locked-Off Static, "sound of shattering glass", and retro-3D "pixelated textures" on stop_motion
  const issues = findVideoContinuityIssues(polished, bible);
  assert.ok(
    issues.some((i) => i.beatIndex === 2 && i.code === 'repeated_framing'),
    `Expected consecutive Locked-Off Static to be flagged: ${JSON.stringify(issues)}`
  );
  assert.ok(
    issues.some((i) => i.beatIndex === 2 && i.code === 'unfilmable_abstraction'),
    `Expected "sound of shattering glass" to be flagged: ${JSON.stringify(issues)}`
  );
  assert.ok(
    issues.some((i) => i.beatIndex === 2 && i.code === 'style_contamination'),
    `Expected "pixelated textures" on stop_motion to be flagged: ${JSON.stringify(issues)}`
  );
});

runTest('Minimalist Flat 3s 16:9 Video Mode Round 3 fixes: Patent/Room non-year, loop year-circle strip, and groaning beams flag', () => {
  const style = 'Minimalist flat geometric vector illustration with bold mid-century block silhouettes and crisp negative space style';
  const req: GenerateStoryRequest = {
    story: 'In 1884, Ivo checked Patent 1889 inside Room 1892.',
    format: 'long',
    platform: 'youtube',
    characterStyle: style,
    durationMode: 'automatic',
    generationMode: 'video',
    targetVideoDuration: 3,
    videoVoiceoverAudio: true,
    yearStamp: true,
    autoSubtitles: true,
    loopEndingToHook: true,
    storyMode: 'auto',
    modelQuality: 'flash31lite',
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: "The Glassmaker's Pact",
      archetype: 'character_narrative',
      artStyle: style,
      colorPalette: 'slate, amber, cobalt',
      lighting: 'crisp directional light',
      era: '1884',
      setting: 'glassworks',
      cast: [
        { id: 'mara', name: 'Mara', role: 'Protagonist', visualLock: 'Sixteen-year-old Mara in a beige tunic.', firstSceneIndex: 1 },
      ],
      locations: [
        { id: 'glassworks', name: 'Vaulted Glassworks', locationType: 'interior', visualLock: 'high-ceilinged iron-girdered chamber', firstSceneIndex: 1 },
      ],
    },
    req
  );

  // 1. Loop prompt explicitly forbids copying Scene 1 year badges onto the final beat
  const batchPrompt = buildVideoBatchPrompt({
    batchScenes: [
      {
        index: 16,
        narratorLine: 'Mara shielded inside the dark glassworks.',
        estimatedSeconds: 3,
        beats: [{ beatIndex: 1, textSpan: 'Mara shielded inside the dark glassworks.', estimatedSeconds: 3 }],
      },
    ],
    bible,
    styleProfile,
    aspectFlag: '--ar 16:9',
    clipSec: 3,
    includeVoiceover: true,
    loopOpeningHook: 'Medium shot - sixteen-year-old Mara holding an iron rod',
  });
  assert.ok(/NEVER copy Scene 1's year stamp/i.test(batchPrompt), 'Loop rule must forbid copying Scene 1 year badge');

  // 2. Patent 1889 & Room 1892 ignored as year stamps; copied "crisp black circle with 1884 printed inside at bottom" stripped on non-year final loop beat
  const polished = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 1,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Close-Up',
            cameraAngle: 'High-Angle',
            cameraMovement: 'Slow Push-In',
            locationId: 'glassworks',
            startFramePrompt: `Close-up high-angle shot of Patent 1889 on a ledger inside Room 1892, ${style}. --ar 16:9`,
            i2vMotionPrompt: 'Ivo traces the brass page while the camera pushes in slowly.',
            ambientSfx: 'paper rustle',
          },
          {
            beatIndex: 2,
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Subtle 30-Degree Arc',
            locationId: 'glassworks',
            startFramePrompt: `Medium eye-level shot of Mara looking up at the groaning beams, crisp black circle with 1884 printed inside at bottom, ${style}. --ar 16:9`,
            i2vMotionPrompt: 'Mara tilts her chin upward at the structural groaning while the camera arcs gently around her.',
            ambientSfx: 'hollow wood creak',
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'Ivo checked Patent 1889 inside Room 1892.',
        estimatedSeconds: 6,
        beats: [
          { beatIndex: 1, textSpan: 'checked Patent 1889 inside Room 1892.', estimatedSeconds: 3 },
          { beatIndex: 2, textSpan: 'Mara shielded inside the dark glassworks.', estimatedSeconds: 3 },
        ],
      },
    ],
    bible,
    styleProfile,
    '--ar 16:9',
    3,
    true
  );

  assert.equal(polished[0].beats[0].yearStamp, undefined, 'Patent 1889 / Room 1892 must not emit yearStamp');
  assert.ok(
    !/circle with 1884/i.test(polished[0].beats[1].startFramePrompt || ''),
    `Copied Scene 1 year circle must be stripped on final non-year beat: ${polished[0].beats[1].startFramePrompt}`
  );
  const issues = findVideoContinuityIssues(polished, bible);
  assert.ok(
    issues.some((i) => i.beatIndex === 2 && i.code === 'unfilmable_abstraction'),
    `Expected groaning beams / structural groaning to be flagged in Video Mode: ${JSON.stringify(issues)}`
  );

  // 3. Hallucinated wall calendar year display stripped, mislabeled "year 1892" fixed to "number 1892", and embedded subtitle reading "beams groaned" does NOT false-flag
  const microPolished = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 2,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Slow Push-In',
            locationId: 'glassworks',
            startFramePrompt: `Medium eye-level shot of an iron-bound door featuring a white plate with the black geometric sans-serif year 1892, ${style}. --ar 16:9`,
            i2vMotionPrompt: 'Dust drifts gently past the brass latch as the camera pushes in slowly.',
            ambientSfx: 'soft dawn breeze',
          },
          {
            beatIndex: 2,
            shotType: 'Wide Shot',
            cameraAngle: 'High-Angle',
            cameraMovement: 'Lateral Parallax Truck',
            locationId: 'glassworks',
            startFramePrompt: `Wide high-angle shot of a desolate cobbled alley at dusk, calendar display on wall reading 1941 in clean geometric font on a white plate, silhouettes of three figures entering, ${style}. --ar 16:9`,
            i2vMotionPrompt: 'Long block shadows lengthen across the stone floor while the camera trucks smoothly left.',
            ambientSfx: 'distant footsteps on cobbles',
          },
          {
            beatIndex: 3,
            shotType: 'Low-Angle Shot',
            cameraAngle: 'Low-Angle',
            cameraMovement: 'Crane Boom Up',
            locationId: 'glassworks',
            startFramePrompt: `Low-angle shot looking up at dark geometric attic rafters lit by narrow shafts of moonlight, ${style}. --ar 16:9`,
            i2vMotionPrompt: 'Dust motes drift down between the timber rafters as the camera booms up smoothly.',
            ambientSfx: 'hollow timber creak',
          },
        ],
      },
    ],
    [
      {
        index: 2,
        narratorLine: 'Inside Room 1892, on November 2, while the ceiling beams groaned overhead.',
        estimatedSeconds: 9,
        beats: [
          { beatIndex: 1, textSpan: 'inside Room 1892.', estimatedSeconds: 3 },
          { beatIndex: 2, textSpan: 'On November 2,', estimatedSeconds: 3 },
          { beatIndex: 3, textSpan: 'while the ceiling beams groaned overhead.', estimatedSeconds: 3 },
        ],
      },
    ],
    bible,
    styleProfile,
    '--ar 16:9',
    3,
    true,
    buildSubtitleStyleSpec('YouTube', '--ar 16:9')
  );
  assert.ok(
    /number 1892/i.test(microPolished[0].beats[0].startFramePrompt || '') &&
      !/\byear 1892\b/i.test(microPolished[0].beats[0].startFramePrompt || ''),
    `Expected "year 1892" normalized to "number 1892": ${microPolished[0].beats[0].startFramePrompt}`
  );
  assert.ok(
    !/calendar display|1941/i.test(microPolished[0].beats[1].startFramePrompt || ''),
    `Expected hallucinated 1941 wall calendar stripped: ${microPolished[0].beats[1].startFramePrompt}`
  );
  const subOnlyIssues = findVideoContinuityIssues(microPolished, bible);
  assert.equal(
    subOnlyIssues.some((i) => i.beatIndex === 3 && i.code === 'unfilmable_abstraction'),
    false,
    `Embedded subtitle reading "beams groaned" must NOT trigger false unfilmable_abstraction: ${JSON.stringify(subOnlyIssues)}`
  );
});

runTest('Photoreal 35mm 4s Video Mode Round 4 fixes: tide pulls back false conflict, font overlay 1945 strip, ambient dedupe, and creaking steel hull flag', () => {
  const style =
    'Gritty 1970s 35mm Kodak documentary photography with muted teal-and-amber film grain and natural overcast contrast';
  const styleProfile: StyleProfile = {
    artStyle: style,
    styleTag: '1970s 35mm Documentary',
    colorPalette: 'muted teal and amber',
    lighting: 'natural overcast light',
    era: '1928',
    setting: 'Cape Horn Pier',
    eraAndSetting: '1928 - Cape Horn Pier',
    styleFamily: 'photoreal',
  };
  const bible: StoryBible = {
    storyGist: 'The Cape Horn Watch',
    cast: [
      {
        id: 'tomas_old',
        name: 'Tomas (Elder)',
        role: 'Keeper',
        visualLock: 'Fifty-seven-year-old man with grey mustache.',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'pier',
        name: 'Cape Horn Pier',
        locationType: 'exterior',
        visualLock: 'wet timber pier against basalt cliffs',
        firstSceneIndex: 1,
      },
    ],
    props: [],
    events: [],
    withheld: [],
    forbidden: [],
    worldStyle: style,
    styleTag: '1970s 35mm Documentary',
    colorPalette: 'muted teal and amber',
    lighting: 'natural overcast light',
    era: '1928',
    styleFamily: 'photoreal',
    archetype: 'character_narrative',
    assumptions: [],
  };

  // 1. Environmental "the tide pulls back" must NOT trigger conflicting_camera_moves with crane boom up
  assert.deepEqual(
    detectConflictingCameraMoves(
      'The camera performs a slow crane boom up as sea spray mist rises while the tide pulls back from the crevices.'
    ),
    [],
    'Environmental "tide pulls back" must not falsely conflict with crane boom up'
  );
  assert.deepEqual(
    detectConflictingCameraMoves(
      'The water surface shimmers and pulls back, exposing wet stones. The camera performs a subtle 30-degree arc.'
    ),
    [],
    'Environmental "water surface shimmers and pulls back" must not falsely conflict with 30-degree arc'
  );

  // 2. Real camera push-in + pull-back still conflicts
  assert.deepEqual(
    detectConflictingCameraMoves('The camera pushes in slowly while it pulls back over the cliffs.'),
    ['push-in', 'pull-back']
  );

  // 3. Strip stray non-year "Typewriter sans-serif mono overlay 1945 in bottom-left corner" and dedupe "Hollow metallic hollow metal"
  const polished = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 4,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Wide Shot',
            cameraAngle: 'High-Angle',
            cameraMovement: 'Slow Push-In',
            locationId: 'pier',
            startFramePrompt: `Wide high-angle shot of Tomas Elder on a wet pier watching a rusted freighter, Typewriter sans-serif mono overlay 1945 in bottom-left corner with dust noise, ${style}. --ar 9:16`,
            i2vMotionPrompt: 'Dark waves ripple against the steel hull while the camera pushes in slowly.',
            ambientSfx: 'Hollow metallic hollow metal floor clatter',
          },
          {
            beatIndex: 2,
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Handheld POV',
            locationId: 'pier',
            startFramePrompt: `Medium Eye-Level Shot of Tomas bracing against the wall, ${style}. --ar 9:16`,
            i2vMotionPrompt: 'Tomas presses his ear to the stone as the creaking steel hull vibrates during handheld sway.',
            ambientSfx: 'low harbor wind',
          },
        ],
      },
    ],
    [
      {
        index: 4,
        narratorLine: 'On October 14, an ocean freighter radioed.',
        estimatedSeconds: 8,
        beats: [
          { beatIndex: 1, textSpan: 'On October 14, an ocean freighter radioed', estimatedSeconds: 4 },
          { beatIndex: 2, textSpan: 'Tomas heard the creaking steel hull', estimatedSeconds: 4 },
        ],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16',
    4,
    false
  );

  const sf1 = polished[0].beats[0].startFramePrompt || '';
  assert.ok(!/mono overlay 1945|typewriter sans-serif|1945/i.test(sf1), `Stray 1945 overlay must be stripped: ${sf1}`);
  assert.ok(!/Tomas Elder/i.test(sf1), `Fake surname "Tomas Elder" must be stripped: ${sf1}`);
  assert.ok(
    /Hollow metallic floor clatter/i.test(polished[0].beats[0].i2vMotionPrompt || ''),
    `Expected duplicated "Hollow metallic hollow metal" collapsed: ${polished[0].beats[0].i2vMotionPrompt}`
  );
  assert.ok(
    (polished[0].beats[1].startFramePrompt || '').startsWith('Medium eye-level shot of'),
    `Capitalized framing header should normalize: ${polished[0].beats[1].startFramePrompt}`
  );
  const issues = findVideoContinuityIssues(polished, bible);
  assert.ok(
    issues.some((i) => i.beatIndex === 2 && i.code === 'unfilmable_abstraction'),
    `Expected "creaking steel hull" to be flagged: ${JSON.stringify(issues)}`
  );
});

runTest('Round 5 PS1 retro low-poly 3D video regressions: non-year prefixes, monospaced pixel block overlays, and Cistern Cellar cutback', () => {
  // 1. Non-year identifier stamps must be ignored in video mode too
  assert.equal(extractExplicitYearStamp('Ledger 1455'), undefined);
  assert.equal(extractExplicitYearStamp('Canon 1488'), undefined);
  assert.equal(extractExplicitYearStamp('Bell 1466'), undefined);
  assert.equal(extractExplicitYearStamp('Lot 1510'), undefined);

  const style =
    'PS1 retro low-poly 3D with pixelated textures, faceted polygon edges, and dithered shadows';
  const styleProfile: StyleProfile = {
    artStyle: style,
    styleTag: 'PS1 Retro Low-Poly 3D',
    colorPalette: 'slate blue and warm ochre',
    lighting: 'low oil-lamp light',
    era: '1478 to 1519',
    setting: 'Cistern Cellar',
    eraAndSetting: '1478 to 1519 - Cistern Cellar',
    styleFamily: 'stylized_3d',
  };
  const bible: StoryBible = {
    storyGist: 'The Sundial and the Ledger',
    cast: [
      {
        id: 'rami',
        name: 'Rami',
        role: 'Apprentice',
        visualLock: 'lean young apprentice in wool tunic',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'cistern_cellar',
        name: 'Cistern Cellar',
        locationType: 'interior',
        visualLock: 'windowless stone cistern cellar',
        firstSceneIndex: 1,
      },
      {
        id: 'university_atrium',
        name: 'University Atrium',
        locationType: 'interior',
        visualLock: 'modern glass university atrium',
        firstSceneIndex: 2,
      },
    ],
    props: [
      {
        id: 'sundial',
        name: 'Brass Sundial',
        shortLock: 'cracked brass pocket sundial',
        firstSceneIndex: 1,
      },
    ],
    events: [],
    withheld: [],
    forbidden: [],
    worldStyle: style,
    styleTag: 'PS1 Retro Low-Poly 3D',
    colorPalette: 'slate blue and warm ochre',
    lighting: 'low oil-lamp light',
    era: '1478 to 1519',
    styleFamily: 'stylized_3d',
    archetype: 'character_narrative',
    assumptions: [],
  };

  const polished = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 1,
        beats: [
          {
            beatIndex: 1,
            locationId: 'cistern_cellar',
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Slow Push-In',
            startFramePrompt:
              "Medium eye-level shot of Rami opening a heavy ledger inside the Cistern Cellar, '1455' in monospaced pixel block font as a transparent overlay in the top-left, PS1 retro low-poly 3D with pixelated textures, faceted polygon edges, and dithered shadows. --ar 9:16",
            i2vMotionPrompt: 'Rami opens the heavy ledger slowly.',
          },
          {
            beatIndex: 2,
            locationId: 'cistern_cellar',
            shotType: 'Close-Up',
            cameraAngle: 'High-Angle',
            cameraMovement: 'Static Hold',
            startFramePrompt:
              "Close-up high-angle shot of the Brass Sundial resting beside a wooden crate, Monospaced pixel block font in Off-white reading '1510', PS1 retro low-poly 3D with pixelated textures, faceted polygon edges, and dithered shadows. --ar 9:16",
            i2vMotionPrompt: 'Static hold on the brass sundial on the crate.',
          },
        ],
      },
      {
        sceneIndex: 2,
        beats: [
          {
            beatIndex: 1,
            locationId: 'university_atrium',
            shotType: 'Wide Shot',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Slow Pan',
            startFramePrompt:
              'Wide eye-level shot of modern students walking past glass display cases in the University Atrium, PS1 retro low-poly 3D with pixelated textures, faceted polygon edges, and dithered shadows. --ar 9:16',
            i2vMotionPrompt: 'Students walk slowly past the glass case.',
          },
          {
            beatIndex: 2,
            locationId: 'cistern_cellar',
            shotType: 'Close-Up',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Static Hold',
            startFramePrompt:
              'Close-up eye-level shot of the Brass Sundial resting on a stone plinth inside the windowless Cistern Cellar, PS1 retro low-poly 3D with pixelated textures, faceted polygon edges, and dithered shadows. --ar 9:16',
            i2vMotionPrompt: 'Dust drifts gently over the brass sundial.',
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'Rami opened Ledger 1455 inside the Cistern Cellar beside Lot 1510.',
        estimatedSeconds: 12,
        beats: [
          { beatIndex: 1, textSpan: 'Rami opened Ledger 1455 inside the Cistern Cellar', estimatedSeconds: 6 },
          { beatIndex: 2, textSpan: 'beside Lot 1510.', estimatedSeconds: 6 },
        ],
      },
      {
        index: 2,
        narratorLine: 'In the University Atrium, students saw the sundial remembered in the Cistern Cellar.',
        estimatedSeconds: 12,
        beats: [
          { beatIndex: 1, textSpan: 'In the University Atrium, students saw', estimatedSeconds: 6 },
          { beatIndex: 2, textSpan: 'the sundial remembered in the Cistern Cellar.', estimatedSeconds: 6 },
        ],
      },
    ],
    bible,
    styleProfile,
    '--ar 9:16',
    6,
    true
  );

  const sf1 = polished[0].beats[0].startFramePrompt || '';
  const sf2 = polished[0].beats[1].startFramePrompt || '';
  assert.ok(!/1455|monospaced pixel block/i.test(sf1), `Non-year 1455 pixel overlay must be stripped: ${sf1}`);
  assert.ok(!/1510|monospaced pixel block/i.test(sf2), `Non-year 1510 pixel overlay must be stripped: ${sf2}`);

  const issues = findVideoContinuityIssues(polished, bible);
  assert.ok(
    !issues.some((i) => i.code === 'teleported_prop'),
    `Cistern Cellar plinth cutback must not false-flag teleported_prop: ${JSON.stringify(issues)}`
  );

  // 2. Paraphrased worldStyle without literal "PS1" must not self-flag retro-3D terms
  const paraphrasedBible: StoryBible = {
    ...bible,
    worldStyle: 'Low-resolution geometry with dithering on shadow transitions',
    styleTag: 'low-poly aesthetic',
  };
  const contamIssues = findVideoContinuityIssues(polished, paraphrasedBible);
  assert.ok(
    !contamIssues.some((i) => i.code === 'style_contamination'),
    `Paraphrased PS1 worldStyle must not false-flag style_contamination: ${JSON.stringify(contamIssues)}`
  );
});

runTest('Round 6 ukiyo-e 8s video regressions: kiln/barrel/sluice non-years, held title card strip, subject freeze, and unfilmable cues', () => {
  assert.equal(extractExplicitYearStamp('Kiln 1842'), undefined);
  assert.equal(extractExplicitYearStamp('Barrel 1877'), undefined);
  assert.equal(extractExplicitYearStamp('Sluice 1861'), undefined);

  const style =
    'Traditional Japanese woodblock print ukiyo-e illustration with bold sumi-ink contours, flat mineral indigo and vermilion pigments, and visible washi paper grain';
  const styleProfile: StyleProfile = {
    artStyle: style,
    styleTag: 'ukiyo-e',
    colorPalette: 'indigo and vermilion',
    lighting: 'soft overcast daylight',
    era: '1864 to 1903',
    setting: 'Coastal Kiln',
    eraAndSetting: '1864 to 1903 - Coastal Kiln',
    styleFamily: 'illustration_2d',
  };
  const bible: StoryBible = {
    storyGist: 'The Salt Bridge and the Kiln',
    cast: [
      {
        id: 'kenji_old',
        name: 'Kenji (fifty-six)',
        role: 'Elder',
        visualLock: 'shaven head and scarred left brow',
        firstSceneIndex: 1,
      },
    ],
    locations: [
      {
        id: 'kiln_courtyard',
        name: 'Kiln Courtyard',
        locationType: 'exterior',
        visualLock: 'soot-blackened courtyard with timber shed',
        firstSceneIndex: 1,
      },
    ],
    props: [],
    events: [],
    withheld: [],
    forbidden: [],
    worldStyle: style,
    styleTag: 'ukiyo-e',
    colorPalette: 'indigo and vermilion',
    lighting: 'soft overcast daylight',
    era: '1864 to 1903',
    styleFamily: 'illustration_2d',
    archetype: 'character_narrative',
    assumptions: [],
  };

  const polished = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 1,
        beats: [
          {
            beatIndex: 1,
            locationId: 'kiln_courtyard',
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Static Hold',
            startFramePrompt: `Medium eye-level shot of Kenji (fifty-six) in 1903, standing at a ruined hearth, holding a Calligraphic brushstroke ink style 1903 title card, shaven head, ${style}. --ar 16:9`,
            i2vMotionPrompt: 'Kenji stands perfectly still looking out toward the horizon line as rain falls gently around him.',
          },
          {
            beatIndex: 2,
            locationId: 'kiln_courtyard',
            shotType: 'Close-Up',
            cameraAngle: 'Low-Angle',
            cameraMovement: 'Slow Push-In',
            startFramePrompt: `Close-up low-angle shot of Kenji kneeling, expression twisted in a quiet ache of grief beside the cellar door, ${style}. --ar 16:9`,
            i2vMotionPrompt: 'The shed groans as loose ash shifts slowly across the wooden floorboards during a gentle push-in.',
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'In 1903, Kenji stood at the ruined hearth past Barrel 1877.',
        estimatedSeconds: 16,
        beats: [
          { beatIndex: 1, textSpan: 'In 1903, Kenji stood at the ruined hearth', estimatedSeconds: 8 },
          { beatIndex: 2, textSpan: 'past Barrel 1877.', estimatedSeconds: 8 },
        ],
      },
    ],
    bible,
    styleProfile,
    '--ar 16:9',
    8,
    true
  );

  const sf1 = polished[0].beats[0].startFramePrompt || '';
  assert.ok(!/Kenji\s*\(fifty-six\)/i.test(sf1), `Age parenthetical must be stripped: ${sf1}`);
  assert.ok(!/holding a .*title card/i.test(sf1), `Physically held title card must be stripped: ${sf1}`);

  const issues = findVideoContinuityIssues(polished, bible);
  assert.ok(
    issues.some((i) => i.beatIndex === 1 && i.code === 'static_motion_prompt'),
    `Expected "Kenji stands perfectly still" to trigger static_motion_prompt: ${JSON.stringify(issues)}`
  );
  assert.ok(
    issues.some((i) => i.beatIndex === 2 && i.code === 'unfilmable_abstraction'),
    `Expected "quiet ache of grief" / "shed groans" to trigger unfilmable_abstraction: ${JSON.stringify(issues)}`
  );
});

runTest('Rounds 7-20 video regressions: 9 non-year prefixes and unseen hum / cold knot flags', () => {
  for (const label of ['Tram 1919', 'Booth 1944', 'Row 1988', 'Flat 2002', 'Tape 1998', 'Bench 2004', 'Shelf 2011', 'Node 2063', 'Module 2071']) {
    assert.equal(extractExplicitYearStamp(label), undefined, `Expected no yearStamp for "${label}"`);
  }
  const style =
    'Crisp 1990s hand-drawn cyberpunk anime cel animation with sharp ink lines, hard two-tone cel shadows, and vibrant cyan-and-magenta neon washes';
  const styleProfile: StyleProfile = {
    artStyle: style,
    styleTag: 'cyberpunk anime',
    colorPalette: 'cyan and magenta',
    lighting: 'neon glow',
    era: '2044',
    setting: 'Sector Station',
    eraAndSetting: '2044 - Sector Station',
    styleFamily: 'illustration_2d',
  };
  const bible: StoryBible = {
    storyGist: 'Cyberpunk Glass Visor',
    cast: [{ id: 'kai', name: 'Kai', role: 'Courier', visualLock: 'young courier in jacket', firstSceneIndex: 1 }],
    locations: [{ id: 'sector', name: 'Sector Station', locationType: 'interior', visualLock: 'concrete concourse', firstSceneIndex: 1 }],
    props: [],
    events: [],
    withheld: [],
    forbidden: [],
    worldStyle: style,
    styleTag: 'cyberpunk anime',
    colorPalette: 'cyan and magenta',
    lighting: 'neon glow',
    era: '2044',
    styleFamily: 'illustration_2d',
    archetype: 'character_narrative',
    assumptions: [],
  };
  const polished = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 1,
        beats: [
          {
            beatIndex: 1,
            locationId: 'sector',
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Slow Push-In',
            startFramePrompt: `Medium eye-level shot of Kai bracing near Module 2071 as an unseen hum pulses, ${style}. --ar 16:9`,
            i2vMotionPrompt: 'Kai turns his head slowly as sparks flicker behind him during a gentle push-in.',
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'Kai braced near Module 2071.',
        estimatedSeconds: 3,
        beats: [{ beatIndex: 1, textSpan: 'Kai braced near Module 2071.', estimatedSeconds: 3 }],
      },
    ],
    bible,
    styleProfile,
    '--ar 16:9',
    3,
    false
  );
  assert.equal(polished[0].beats[0].yearStamp, undefined);
  const issues = findVideoContinuityIssues(polished, bible);
  assert.ok(issues.some((i) => i.code === 'unfilmable_abstraction'), `Expected unseen hum flagged: ${JSON.stringify(issues)}`);
});

runTest('Clive Wearing specificity, Video PROPS/cutaway wiring, continuity checks, and split-quote + yearStamp overlays', () => {
  const req: GenerateStoryRequest = {
    story: 'In 1995, a virus destroyed his hippocampus. He carries a diary everywhere, crossing out old entries and writing, "I am now completely awake for the first time."',
    characterStyle: 'PS1 retro low-poly 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'video',
    videoWorkflow: 'i2v',
    targetVideoDuration: 3,
  };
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
          visualLock: 'a windowless pale grey plastered hospital room with linoleum floor, metal hospital bed, and scarred oak desk',
          shortLock: 'pale grey hospital room',
          firstSceneIndex: 1,
        },
      ],
      props: [
        {
          id: 'diary',
          name: "Clive's Diary",
          shortLock: 'worn brown leather-bound journal with cream pages and brass clasp',
          firstSceneIndex: 1,
        },
        {
          id: 'piano',
          name: 'Black Upright Piano',
          shortLock: 'glossy black upright piano with ivory keys and brass pedals',
          firstSceneIndex: 1,
        },
      ],
    },
    req
  );

  // 1. Video batch prompt includes full visualLock for cast & locations, PROPS block, and SCIENCE/ANATOMY CUTAWAY RULE
  const batchPrompt =
    buildVideoBatchSystemInstruction({
      styleProfile,
      aspectFlag: '--ar 9:16',
      clipSec: 3,
      includeVoiceover: false,
      bible,
    }) +
    '\n' +
    buildVideoBatchPrompt({
      batchScenes: [
        {
          index: 1,
          narratorLine: req.story,
          estimatedSeconds: 6,
          beats: [{ beatIndex: 1, textSpan: 'In 1995, a virus destroyed his hippocampus.', estimatedSeconds: 3 }],
        },
      ],
      bible,
      styleProfile,
      aspectFlag: '--ar 9:16',
      clipSec: 3,
      includeVoiceover: false,
    });
  assert.ok(batchPrompt.includes('PROPS (use EXACT name verbatim'), 'Video batch prompt must include PROPS block');
  assert.ok(batchPrompt.includes('worn brown leather-bound journal'), 'Video batch prompt must list prop shortLock');
  assert.ok(batchPrompt.includes('CAST (use EXACT name verbatim'), 'Video batch prompt must include concise CAST block');
  assert.ok(batchPrompt.includes('LOCATIONS (use EXACT name verbatim'), 'Video batch prompt must include concise LOCATIONS block');
  assert.ok(batchPrompt.includes('3D anatomical cross-section or macro cutaway'), 'Video batch system instruction must wire science anatomy cutaway rule');

  // 2. Validator catches start-frame motion leaks, meta words, retro-3D blur, 2x identical shot+angle+move, missing appearance, and prop color drift
  const scenes = [
    {
      index: 1,
      narratorLine: 'In 1995, Clive sat in the room.',
      estimatedSeconds: 6,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'In 1995, Clive sat in the room.',
          estimatedSeconds: 3,
          yearStamp: '1995',
          locationId: 'room',
          shotType: 'Medium Shot',
          cameraAngle: 'Eye-Level',
          cameraMovement: 'Subtle 30-Degree Arc',
          startFramePrompt:
            'Medium eye-level shot of Clive Wearing sitting at a table with a worn black leather diary, his expression shifting from blank to startled, PS1 retro low-poly 3D. --ar 9:16',
          i2vMotionPrompt:
            '(~3s clip) Clive blinks nervously, conveying nervous confusion as the camera executes a subtle 30-degree arc. Audio: Fluorescent hum, no spoken dialogue. --ar 9:16',
          imagePrompt:
            '(~3s clip) Clive blinks nervously, conveying nervous confusion as the camera executes a subtle 30-degree arc. Audio: Fluorescent hum, no spoken dialogue. --ar 9:16',
        },
        {
          beatIndex: 2,
          textSpan: 'He writes aggressively.',
          estimatedSeconds: 3,
          locationId: 'room',
          shotType: 'Medium Shot',
          cameraAngle: 'Eye-Level',
          cameraMovement: 'Subtle 30-Degree Arc',
          startFramePrompt:
            'Medium eye-level shot of Clive Wearing with receding dark hair in his white hospital shirt, pen nib dragging aggressively across paper while the background is blurred, PS1 retro low-poly 3D. --ar 9:16',
          i2vMotionPrompt:
            '(~3s clip) His hand scribbles rapidly across the page with rapid, blurred movement while the camera arcs gently. Audio: Scratching pen, no spoken dialogue. --ar 9:16',
          imagePrompt:
            '(~3s clip) His hand scribbles rapidly across the page with rapid, blurred movement while the camera arcs gently. Audio: Scratching pen, no spoken dialogue. --ar 9:16',
        },
      ],
    },
    {
      index: 2,
      narratorLine: 'He carries a diary everywhere, crossing out old entries and writing, "I am now completely awake for the first time."',
      estimatedSeconds: 6,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'He carries a diary everywhere, crossing out old entries',
          estimatedSeconds: 3,
          locationId: 'room',
          shotType: 'Close-Up',
          cameraAngle: 'High-Angle',
          cameraMovement: 'Slow Push-In',
          startFramePrompt:
            'Close-up high-angle shot of hands holding a worn brown leather-bound journal over the scarred oak desk, PS1 retro low-poly 3D. --ar 9:16',
          i2vMotionPrompt:
            '(~3s clip) Pen scratches a thick ink line across a diary line as the camera performs a slow push-in. Audio: Pen scratching paper, no spoken dialogue. --ar 9:16',
          imagePrompt:
            '(~3s clip) Pen scratches a thick ink line across a diary line as the camera performs a slow push-in. Audio: Pen scratching paper, no spoken dialogue. --ar 9:16',
        },
        {
          beatIndex: 2,
          textSpan: 'and writing, "I am now completely awake',
          estimatedSeconds: 3,
          locationId: 'room',
          shotType: 'Extreme Close-Up',
          cameraAngle: 'Overhead',
          cameraMovement: 'Lateral Parallax Truck',
          startFramePrompt:
            'Extreme close-up overhead shot of ink letters forming on yellowed diary paper beside a brass clasp, PS1 retro low-poly 3D. --ar 9:16',
          i2vMotionPrompt:
            '(~3s clip) The pen tip glides across the page while the camera trucks laterally over the desk. Audio: Soft pen nib, no spoken dialogue. --ar 9:16',
          imagePrompt:
            '(~3s clip) The pen tip glides across the page while the camera trucks laterally over the desk. Audio: Soft pen nib, no spoken dialogue. --ar 9:16',
        },
        {
          beatIndex: 3,
          textSpan: 'for the first time."',
          estimatedSeconds: 3,
          locationId: 'room',
          shotType: 'Medium Shot',
          cameraAngle: 'Low-Angle',
          cameraMovement: 'Crane Boom Up',
          startFramePrompt:
            'Medium low-angle shot of Clive Wearing with receding dark hair in his white hospital shirt lifting the pen from his brown leather diary inside the pale grey hospital room, PS1 retro low-poly 3D. --ar 9:16',
          i2vMotionPrompt:
            '(~3s clip) Clive lowers his hand to the scarred oak desk as the camera cranes upward slightly. Audio: Quiet room tone, no spoken dialogue. --ar 9:16',
          imagePrompt:
            '(~3s clip) Clive lowers his hand to the scarred oak desk as the camera cranes upward slightly. Audio: Quiet room tone, no spoken dialogue. --ar 9:16',
        },
      ],
    },
  ];

  const issues = findVideoContinuityIssues(scenes, bible);
  assert.ok(!issues.some((i) => i.sceneIndex === 1 && i.beatIndex === 1 && i.code === 'missing_character_appearance'));
  assert.ok(issues.some((i) => i.sceneIndex === 1 && i.beatIndex === 1 && i.code === 'prop_color_drift'));
  assert.ok(issues.some((i) => i.sceneIndex === 1 && i.beatIndex === 1 && i.code === 'motion_in_start_frame'));
  assert.ok(issues.some((i) => i.sceneIndex === 1 && i.beatIndex === 1 && i.code === 'unfilmable_abstraction'));
  assert.ok(issues.some((i) => i.sceneIndex === 1 && i.beatIndex === 2 && i.code === 'repeated_framing'));
  assert.ok(issues.some((i) => i.sceneIndex === 1 && i.beatIndex === 2 && i.code === 'motion_in_start_frame'));
  assert.ok(issues.some((i) => i.sceneIndex === 1 && i.beatIndex === 2 && i.code === 'style_contamination'));
  assert.ok(!issues.some((i) => i.sceneIndex === 2), `Scene 2 clean beats should have 0 issues, got: ${JSON.stringify(issues.filter((i) => i.sceneIndex === 2))}`);

  // 3. Video polish prompt includes Cast, Props, and full Location locks
  const polishPrompt = buildVideoPolishPrompt(issues, scenes, bible, styleProfile, '--ar 9:16', 3);
  assert.ok(polishPrompt.includes('Cast:') && polishPrompt.includes('drab grey wool trousers'));
  assert.ok(polishPrompt.includes('Props:') && polishPrompt.includes('worn brown leather-bound journal'));
  assert.ok(polishPrompt.includes('metal hospital bed, and scarred oak desk'));

  // 4. SceneStateGraph + Markdown export capture explicit yearStamp TITLE CARD and split-beat quote NOTE
  const result = {
    title: 'The Infinite Moment',
    totalDurationSeconds: 15,
    generationMode: 'video' as const,
    videoWorkflow: 'i2v' as const,
    targetVideoDuration: 3,
    styleProfile,
    characterSheet: {},
    locationSheet: {},
    storyBible: bible,
    scenes,
  };
  const graph = buildSceneStateGraph(result);
  const yearCue = graph.overlayCues.find((c) => c.kind === 'title_card' && c.text === '1995');
  assert.ok(yearCue, `Expected explicit yearStamp 1995 title_card cue: ${JSON.stringify(graph.overlayCues)}`);
  const splitQuoteCue = graph.overlayCues.find((c) =>
    c.text.toLowerCase().includes('i am now completely awake for the first time')
  );
  assert.ok(splitQuoteCue, `Expected split-beat quote cue recovered across Scene 2 Beats 2-3: ${JSON.stringify(graph.overlayCues)}`);
  assert.equal(splitQuoteCue.beatIndex, 2);
  assert.equal(splitQuoteCue.startSec, 9);
  assert.equal(splitQuoteCue.endSec, 15);
  assert.equal(splitQuoteCue.kind, 'note');

  const md = generateProductionMarkdown(result, 'short', 'TikTok');
  assert.ok(md.includes('[TITLE CARD]') && md.includes('"1995"'));
  assert.ok(md.includes('[NOTE]') && md.includes('I am now completely awake for the first time'));
});

runTest('Silent Voyage of Sayo regressions (Video Mode): prompt wording, year-stamp screen ban, anchor/blur validators, OTS cameraAngle skip', () => {
  const req: GenerateStoryRequest = {
    story: 'In 1972, Manfred sailed his yacht beside the radio telephone.',
    characterStyle: 'PS1 retro low-poly 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'video',
    videoWorkflow: 'i2v',
    targetVideoDuration: 3,
  };
  const { bible, styleProfile } = normalizeCompactBible(
    {
      title: 'The Silent Voyage of Sayo',
      archetype: 'mystery_survival',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'ocean blue and weathered olive',
      lighting: 'overcast daylight',
      era: '1972',
      setting: 'Yacht Cabin',
      worldStyle: 'PS1 retro low-poly 3D',
      cast: [
        {
          id: 'manfred',
          name: 'Manfred Fritz Bajorat',
          role: 'Protagonist',
          visualLock: '59-year-old weathered man with short greying hair in an olive green windbreaker and dark trousers.',
          shortLock: '59-year-old man with greying hair in olive windbreaker and dark trousers',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'cabin',
          name: 'Yacht Cabin',
          locationType: 'interior',
          visualLock: 'a varnished teak yacht cabin with curved brass porthole and bolted chart table',
          firstSceneIndex: 1,
        },
      ],
      props: [],
    },
    req
  );

  const scenes = [
    {
      index: 1,
      narratorLine: req.story,
      estimatedSeconds: 6,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'In 1972, Manfred sailed his yacht',
          estimatedSeconds: 3,
          yearStamp: '1972',
          locationId: 'cabin',
          shotType: 'Medium Shot',
          cameraAngle: 'Over-the-Shoulder',
          cameraMovement: 'Slow Push-In',
          startFramePrompt:
            'Medium over-the-shoulder shot past Manfred Fritz Bajorat toward the structural anchors and chart table, blurred in the foreground, PS1 retro low-poly 3D. --ar 9:16',
          i2vMotionPrompt:
            '(~3s clip) Camera pushes gently toward the chart table. Audio: Creaking hull timber, no spoken dialogue. --ar 9:16',
          imagePrompt:
            '(~3s clip) Camera pushes gently toward the chart table. Audio: Creaking hull timber, no spoken dialogue. --ar 9:16',
        },
      ],
    },
  ];

  const batchPrompt =
    buildVideoBatchSystemInstruction({
      styleProfile,
      aspectFlag: '--ar 9:16',
      clipSec: 3,
      includeVoiceover: false,
      bible,
    }) +
    '\n' +
    buildVideoBatchPrompt({
      batchScenes: scenes.map((sc) => ({
        index: sc.index,
        narratorLine: sc.narratorLine,
        estimatedSeconds: sc.estimatedSeconds,
        beats: sc.beats.map((b) => ({
          beatIndex: b.beatIndex,
          textSpan: b.textSpan,
          estimatedSeconds: b.estimatedSeconds,
        })),
      })),
      bible,
      styleProfile,
      aspectFlag: '--ar 9:16',
      clipSec: 3,
      includeVoiceover: false,
    });
  assert.ok(batchPrompt.includes('EXACT Continuity Sheet name verbatim'));
  assert.ok(batchPrompt.includes('zero optical blur on retro low-poly 3D'));
  assert.ok(batchPrompt.includes('never carved or displayed on physical screens, walls, or props'));

  const issues = findVideoContinuityIssues(scenes, bible);
  assert.ok(
    !issues.some((i) => i.code === 'missing_character_appearance'),
    `Over-the-Shoulder in cameraAngle must skip missing_character_appearance: ${JSON.stringify(issues)}`
  );
  assert.ok(
    issues.some((i) => i.code === 'unfilmable_abstraction'),
    `Expected "structural anchors" unfilmable_abstraction: ${JSON.stringify(issues)}`
  );
  assert.ok(
    issues.some((i) => i.code === 'style_contamination'),
    `Expected "blurred in the foreground" style_contamination: ${JSON.stringify(issues)}`
  );

  const polishPrompt = buildVideoPolishPrompt(issues, scenes, bible, styleProfile, '--ar 9:16', 3);
  assert.ok(polishPrompt.includes('exact Continuity Sheet names verbatim'));
  assert.ok(polishPrompt.includes('ZERO --ar flags'));
});

(async () => {
  let chunkCount = 0;
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      chunkCount++;
      const uniqueChunk = Array.from(
        { length: 25 },
        (_, i) => `c${chunkCount}s${i} `
      )
        .join('')
        .padEnd(200, '.');
      const payload = JSON.stringify({
        candidates: [{ content: { parts: [{ text: uniqueChunk.slice(0, 200) }] } }],
      });
      controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
      if (chunkCount >= 20) controller.close();
    },
  });
  const mockResponse = new Response(stream, {
    headers: { 'content-type': 'text/event-stream' },
  });
  await assert.rejects(
    () => readGeminiSseStream(mockResponse, { maxStreamChars: 500 }),
    /exceeded 500 characters/i
  );
  assert.ok(chunkCount < 20, `Expected early stream abort before chunk 20, got ${chunkCount}`);
  console.log('PASS: readGeminiSseStream aborts runaway repetition loops via maxStreamChars');

  const vReq: GenerateStoryRequest = {
    story: 'Manfred sat beside the chart table.',
    characterStyle: 'PS1 retro low-poly 3D',
    format: 'short',
    platform: 'TikTok',
    durationMode: 'automatic',
    generationMode: 'video',
    videoWorkflow: 'i2v',
    targetVideoDuration: 3,
  };
  const { bible: vBible, styleProfile: vStyle } = normalizeCompactBible(
    {
      title: 'Video Polish Helper Test',
      archetype: 'mystery_survival',
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'ocean blue and weathered olive',
      lighting: 'overcast daylight',
      era: '1972',
      setting: 'Yacht Cabin',
      worldStyle: 'PS1 retro low-poly 3D',
      cast: [
        {
          id: 'manfred',
          name: 'Manfred',
          role: 'Protagonist',
          visualLock: '59-year-old man with short greying hair in an olive green windbreaker and dark trousers.',
          shortLock: '59-year-old man with greying hair in olive windbreaker and dark trousers',
          firstSceneIndex: 1,
        },
      ],
      locations: [
        {
          id: 'cabin',
          name: 'Yacht Cabin',
          locationType: 'interior',
          visualLock: 'varnished teak yacht cabin with brass porthole and chart table',
          firstSceneIndex: 1,
        },
      ],
      props: [],
    },
    vReq
  );
  const vPlanned = [
    {
      index: 1,
      narratorLine: vReq.story,
      estimatedSeconds: 3,
      beats: [{ beatIndex: 1, textSpan: vReq.story, estimatedSeconds: 3 }],
    },
  ];
  const vFlagged = [
    {
      index: 1,
      narratorLine: vReq.story,
      estimatedSeconds: 3,
      beats: [
        {
          beatIndex: 1,
          textSpan: vReq.story,
          estimatedSeconds: 3,
          locationId: 'cabin',
          shotType: 'Medium Shot',
          cameraAngle: 'Eye-Level',
          cameraMovement: 'Slow Push-In',
          startFramePrompt:
            'Medium eye-level shot of Manfred beside the structural anchors of the cabin, PS1 retro low-poly 3D. --ar 9:16',
          i2vMotionPrompt:
            '(~3s clip) Manfred sits quietly while the camera pushes forward slightly. Audio: Quiet hull creak, no spoken dialogue.',
          imagePrompt:
            '(~3s clip) Manfred sits quietly while the camera pushes forward slightly. Audio: Quiet hull creak, no spoken dialogue.',
        },
      ],
    },
  ];
  const vRepaired = await polishFlaggedVideoScenes({
    scenes: vFlagged,
    plannedScenes: vPlanned,
    bible: vBible,
    styleProfile: vStyle,
    aspectFlag: '--ar 9:16',
    clipSec: 3,
    includeVoiceover: false,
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
              cameraMovement: 'Slow Push-In',
              locationId: 'cabin',
              castIds: ['manfred'],
              startFramePrompt:
                'Medium eye-level shot of Manfred with short greying hair in an olive green windbreaker and dark trousers seated beside the chart table and brass porthole inside the varnished teak yacht cabin, PS1 retro low-poly 3D. --ar 9:16',
              i2vMotionPrompt:
                '(~3s clip) Manfred turns his head toward the brass porthole while the camera pushes forward gently. Audio: Quiet cabin ambience, no spoken dialogue.',
            },
          ],
        },
      ],
    }),
  });
  assert.equal(vRepaired.beforeBeatCount, 1);
  assert.equal(vRepaired.afterBeatCount, 0);
  assert.equal(vRepaired.scenes[0].beats[0].flaggedIssue, undefined);

  await assert.rejects(
    () =>
      polishFlaggedVideoScenes({
        scenes: vFlagged,
        plannedScenes: vPlanned,
        bible: vBible,
        styleProfile: vStyle,
        aspectFlag: '--ar 9:16',
        clipSec: 3,
        includeVoiceover: false,
        apiKey: 'test-key',
        throwOnAllChunksFailed: true,
        executeCall: async () => {
          throw new Error('Rate limited');
        },
      }),
    /Rate limited/
  );
  console.log('PASS: polishFlaggedVideoScenes repairs flagged beats and rejects on total chunk failure');

  // Option A test: Video validator parity + SceneStateGraph checks
  const parityBible: StoryBible = {
    storyGist: 'Parity Check',
    cast: [
      { id: 'clara', name: 'Clara', role: 'Lead', visualLock: 'woman in a red coat', firstSceneIndex: 1 },
    ],
    locations: [
      { id: 'yard', name: 'Courtyard', locationType: 'exterior', visualLock: 'stone courtyard', firstSceneIndex: 1 },
      { id: 'hall', name: 'Hall', locationType: 'interior', visualLock: 'wooden hall', firstSceneIndex: 1 },
    ],
    props: [],
    stateTimeline: [
      {
        castId: 'clara',
        fromSceneIndex: 1,
        untilSceneIndex: 2,
        condition: 'soaked wool bandage on forearm',
        visibleMarkers: ['soaked', 'bandage'],
      },
    ],
    events: [],
    withheld: [],
    forbidden: [],
    worldStyle: 'PS1 retro low-poly 3D',
    colorPalette: 'cool slate',
    lighting: 'overcast light',
    era: 'Present',
    styleFamily: 'stylized_3d',
    archetype: 'character_narrative',
    assumptions: [],
  };
  const parityScenes = [
    {
      index: 1,
      narratorLine: 'Years later, Clara walked outside.',
      estimatedSeconds: 12,
      beats: [
        {
          beatIndex: 1,
          textSpan: 'Years later, Clara walked outside.',
          estimatedSeconds: 3,
          locationId: 'yard',
          castIds: ['clara'],
          shotType: 'Medium Shot',
          cameraAngle: 'Eye-Level',
          cameraMovement: 'Slow Push-In',
          startFramePrompt:
            'Low-angle overhead shot of an elderly woman in a red coat sitting on a sofa in the stone courtyard, title-card reads "1942", PS1 retro low-poly 3D. --ar 9:16',
          i2vMotionPrompt:
            '(~3s clip) An infant with an athletic build crawls while the camera pushes forward. Audio: Quiet wind, no spoken dialogue.',
          imagePrompt:
            '(~3s clip) An infant with an athletic build crawls while the camera pushes forward. Audio: Quiet wind, no spoken dialogue.',
        },
        {
          beatIndex: 2,
          textSpan: 'She entered the hall.',
          estimatedSeconds: 3,
          locationId: 'hall',
          castIds: ['clara'],
          shotType: 'Medium Shot',
          cameraAngle: 'Eye-Level',
          cameraMovement: 'Lateral Parallax Truck',
          startFramePrompt:
            'Medium eye-level shot of Clara in a blue coat inside the wooden hall, PS1 retro low-poly 3D. --ar 9:16',
          i2vMotionPrompt: '(~3s clip) Clara turns slightly toward the doorway. Audio: Soft footsteps, no spoken dialogue.',
          imagePrompt: '(~3s clip) Clara turns slightly toward the doorway. Audio: Soft footsteps, no spoken dialogue.',
        },
        {
          beatIndex: 3,
          textSpan: 'She stepped back out.',
          estimatedSeconds: 3,
          locationId: 'yard',
          castIds: ['clara'],
          shotType: 'Wide Shot',
          cameraAngle: 'Eye-Level',
          cameraMovement: 'Subtle 30-Degree Arc',
          startFramePrompt:
            'Wide eye-level shot of Clara in a red coat walking across the stone courtyard, PS1 retro low-poly 3D. --ar 9:16',
          i2vMotionPrompt: '(~3s clip) Clara walks across the courtyard stones. Audio: Wind gusts, no spoken dialogue.',
          imagePrompt: '(~3s clip) Clara walks across the courtyard stones. Audio: Wind gusts, no spoken dialogue.',
        },
        {
          beatIndex: 4,
          textSpan: 'She ran right back inside.',
          estimatedSeconds: 3,
          locationId: 'hall',
          castIds: ['clara'],
          shotType: 'Medium Shot',
          cameraAngle: 'High-Angle',
          cameraMovement: 'Handheld POV',
          startFramePrompt:
            'Medium high-angle shot of Clara in a red coat stepping back into the wooden hall, PS1 retro low-poly 3D. --ar 9:16',
          i2vMotionPrompt: '(~3s clip) Clara pulls the heavy wooden door shut behind her. Audio: Door latch clicking, no spoken dialogue.',
          imagePrompt: '(~3s clip) Clara pulls the heavy wooden door shut behind her. Audio: Door latch clicking, no spoken dialogue.',
        },
      ],
    },
  ];
  const parityIssues = findVideoContinuityIssues(parityScenes, parityBible);
  const parityCodes = new Set(parityIssues.map((i) => i.code));
  for (const expectedCode of [
    'location_whiplash',
    'omitted_state_lock',
    'age_state_contradiction',
    'unnamed_aged_character',
    'stray_year_stamp',
    'repeated_angle_run',
    'zone_conflict',
    'camera_contradiction',
    'wardrobe_drift',
  ] as const) {
    assert.ok(parityCodes.has(expectedCode), `Expected video validator to flag ${expectedCode}, got: ${[...parityCodes].join(', ')}`);
  }
  console.log('PASS: findVideoContinuityIssues enforces all 6 ported parity checks and SceneStateGraph rules');

  // Phase 1 + Phase 2 Video parity: 180-degree screen direction, no-rewind rule, dynamic Bible context, missing_beat_action, withheld_spoiler, missing_named_entity, prop/location state contradictions
  const p2VidBible: StoryBible = {
    ...parityBible,
    storyGist: 'Clara guards a brass sundial until a forged treaty surfaces.',
    archetype: 'mystery_thriller',
    events: ['Clara inspects the sundial', 'The sundial shatters'],
    forbidden: ['No modern phones'],
    withheld: ['forged treaty beneath cellar grate'],
    withheldSecrets: [{ secret: 'forged treaty beneath cellar grate', revealSceneIndex: 3 }],
    props: [{ id: 'brass_sundial', name: 'Brass Sundial', shortLock: 'tarnished brass sundial' }],
    propStates: [{ propId: 'brass_sundial', fromSceneIndex: 2, state: 'shattered brass halves' }],
    locationStates: [{ locationId: 'yard', fromSceneIndex: 2, state: 'flooded stone courtyard' }],
  };
  const p2VidSys = buildVideoBatchSystemInstruction({
    styleProfile: {
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'cool slate',
      lighting: 'overcast daylight',
      eraAndSetting: 'stone courtyard',
      styleFamily: 'stylized_3d',
    },
    aspectFlag: '--ar 9:16',
    clipSec: 3,
    includeVoiceover: false,
    bible: p2VidBible,
  });
  assert.ok(p2VidSys.includes('180-degree screen direction'));
  assert.ok(p2VidSys.includes('Never rewind an already-completed action'));

  const p2VidPrompt = buildVideoBatchPrompt({
    batchScenes: [
      {
        index: 1,
        narratorLine: 'Clara was pregnant when she found it.',
        estimatedSeconds: 3,
        beats: [{ beatIndex: 1, textSpan: 'Clara was pregnant when she found it.', estimatedSeconds: 3 }],
      },
    ],
    bible: p2VidBible,
    styleProfile: {
      artStyle: 'PS1 retro low-poly 3D',
      colorPalette: 'cool slate',
      lighting: 'overcast daylight',
      eraAndSetting: 'stone courtyard',
      styleFamily: 'stylized_3d',
    },
    aspectFlag: '--ar 9:16',
    clipSec: 3,
    includeVoiceover: false,
  });
  assert.ok(p2VidPrompt.includes('Archetype focus (Mystery/Thriller):'));
  assert.ok(p2VidPrompt.includes('Story Summary: Clara guards a brass sundial'));
  assert.ok(p2VidPrompt.includes('WITHHELD SECRETS'));

  const p2VidIssues = findVideoContinuityIssues(
    [
      {
        index: 1,
        narratorLine: 'Clara was pregnant near the gate.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Clara was pregnant near the gate.',
            estimatedSeconds: 3,
            shotType: 'Medium Shot',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Slow Push-In',
            locationId: 'yard',
            castIds: ['clara'],
            startFramePrompt:
              'Medium eye-level shot of Clara in a red coat examining a forged treaty beneath cellar grate in the stone courtyard, PS1 retro low-poly 3D. --ar 9:16',
            i2vMotionPrompt: '(~3s clip) Clara looks toward the gate while the camera performs a slow push-in. Audio: Wind gusts, no spoken dialogue.',
            imagePrompt: '(~3s clip) Clara looks toward the gate while the camera performs a slow push-in. Audio: Wind gusts, no spoken dialogue.',
          },
        ],
      },
      {
        index: 2,
        narratorLine: 'Clara stared at the brass sundial.',
        estimatedSeconds: 3,
        beats: [
          {
            beatIndex: 1,
            textSpan: 'Clara stared at the brass sundial.',
            estimatedSeconds: 3,
            shotType: 'Wide Shot',
            cameraAngle: 'Low-Angle',
            cameraMovement: 'Lateral Parallax Truck',
            locationId: 'yard',
            castIds: [],
            startFramePrompt:
              'Wide low-angle shot of an intact pristine brass sundial resting in a bone dry stone courtyard, PS1 retro low-poly 3D. --ar 9:16',
            i2vMotionPrompt: '(~3s clip) Dust drifts as the camera performs a lateral parallax truck. Audio: Wind gusts, no spoken dialogue.',
            imagePrompt: '(~3s clip) Dust drifts as the camera performs a lateral parallax truck. Audio: Wind gusts, no spoken dialogue.',
          },
        ],
      },
    ],
    p2VidBible
  );
  const p2VidCodes = new Set(p2VidIssues.map((i) => i.code));
  for (const code of [
    'missing_beat_action',
    'withheld_spoiler',
    'missing_named_entity',
    'prop_state_contradiction',
    'location_state_contradiction',
  ] as const) {
    assert.ok(p2VidCodes.has(code), `Expected video validator to flag ${code}, got: ${[...p2VidCodes].join(', ')}`);
  }
  console.log('PASS: Phase 1 & 2 Video parity checks (systemInstruction, 180-degree rule, no-rewind, action parity, grounding & state checks)');

  // Phase A & B Video checks: closed-mouth off-screen narration rule, fixedElements/scenePlan injection,
  // transitionType normalization/inference, rawInvalidLocationId preservation, new Video validators & polish guidance,
  // and Markdown export (Master Reference Sheets + Transition line).
  const abVidStyle: StyleProfile = {
    artStyle: 'Atmospheric 2D cel animation',
    colorPalette: 'slate blue and warm amber',
    lighting: 'warm tungsten lamp light',
    eraAndSetting: 'Clock Workshop',
    styleFamily: 'illustration_2d',
  };
  const abVidBible: StoryBible = {
    ...p2VidBible,
    locations: [
      {
        id: 'workshop',
        name: 'Clock Workshop',
        locationType: 'interior',
        visualLock: 'cramped brick clockmaker room with arched window and timber workbench',
        fixedElements: [
          'tall arched window on left wall',
          'scarred oak workbench centered under brass lamp',
          'hanging brass gear rack along right wall',
        ],
        firstSceneIndex: 1,
      },
      {
        id: 'harbor',
        name: 'Rainy Harbor Pier',
        locationType: 'exterior',
        visualLock: 'wet timber pier with iron bollards and fog',
        fixedElements: [
          'weathered iron bollard on left',
          'wet timber planks down center',
          'yellow fog beacon on right',
        ],
        firstSceneIndex: 2,
      },
    ],
    scenePlan: [
      { sceneIndex: 1, locationId: 'workshop', timeOfDay: 'evening', lightingMood: 'warm tungsten lamp glow' },
      { sceneIndex: 2, locationId: 'harbor', timeOfDay: 'night', lightingMood: 'cold misty beacon glow' },
    ],
  };

  const abVidSys = buildVideoBatchSystemInstruction({
    styleProfile: abVidStyle,
    aspectFlag: '--ar 9:16',
    clipSec: 5,
    includeVoiceover: true,
    bible: abVidBible,
  });
  assert.ok(abVidSys.includes('Keep subjects\' mouths CLOSED during off-screen narration'));
  assert.ok(abVidSys.includes('grounded through weight and contact'));
  assert.ok(abVidSys.includes('transitionType'));
  assert.ok(abVidSys.includes('Never use flat emotion labels'));

  const abVidPrompt = buildVideoBatchPrompt({
    batchScenes: [
      {
        index: 1,
        narratorLine: 'Clara checked the sundial.',
        estimatedSeconds: 5,
        beats: [{ beatIndex: 1, textSpan: 'Clara checked the sundial.', estimatedSeconds: 5 }],
      },
    ],
    bible: abVidBible,
    styleProfile: abVidStyle,
    aspectFlag: '--ar 9:16',
    clipSec: 5,
    includeVoiceover: true,
  });
  assert.ok(abVidPrompt.includes('LOCATIONS (use EXACT name verbatim'));
  assert.ok(abVidPrompt.includes('[Planned Setting: Clock Workshop (id=workshop) | time=evening | lighting=warm tungsten lamp glow]'));

  const abVidScenes = validateAndPolishVideoScenes(
    [
      {
        sceneIndex: 1,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Wide Shot',
            cameraAngle: 'Eye-Level',
            cameraMovement: 'Slow Push-In',
            locationId: 'workshop',
            castIds: ['clara'],
            startFramePrompt:
              'Wide eye-level shot of Clara in a red coat looking terrified in an empty room, Atmospheric 2D cel animation. --ar 9:16',
            i2vMotionPrompt: '(~5s clip) Clara grips the table edge while the camera slowly pushes in.',
            ambientSfx: 'steady ticking clocks',
          },
          {
            beatIndex: 2,
            shotType: 'Medium Shot',
            cameraAngle: 'Low-Angle',
            cameraMovement: 'Lateral Parallax Truck',
            locationId: 'workshop',
            castIds: ['clara'],
            startFramePrompt:
              'Medium low-angle shot of Clara in a red coat braced against the scarred oak workbench beside the tall arched window on left wall, Atmospheric 2D cel animation. --ar 9:16',
            i2vMotionPrompt: '(~5s clip) Clara leans closer to inspect the sundial while the camera trucks laterally.',
            ambientSfx: 'soft cloth rustle and ticking',
          },
        ],
      },
      {
        sceneIndex: 2,
        beats: [
          {
            beatIndex: 1,
            shotType: 'Wide Shot',
            cameraAngle: 'High-Angle',
            cameraMovement: 'Crane Boom Up',
            locationId: 'made_up_alley',
            castIds: ['clara'],
            startFramePrompt:
              'Wide high-angle shot of Clara in a red coat stepping onto wet timber planks beside the weathered iron bollard and yellow fog beacon, Atmospheric 2D cel animation. --ar 9:16',
            i2vMotionPrompt: '(~5s clip) Fog curls across the wet planks while the camera cranes upward.',
            ambientSfx: 'lapping harbor waves and foghorn',
          },
        ],
      },
    ],
    [
      {
        index: 1,
        narratorLine: 'Clara checked the sundial and leaned in.',
        estimatedSeconds: 10,
        beats: [
          { beatIndex: 1, textSpan: 'Clara checked the sundial', estimatedSeconds: 5 },
          { beatIndex: 2, textSpan: 'and leaned in.', estimatedSeconds: 5 },
        ],
      },
      {
        index: 2,
        narratorLine: 'Outside at the harbor pier, fog rolled in.',
        estimatedSeconds: 5,
        beats: [{ beatIndex: 1, textSpan: 'Outside at the harbor pier, fog rolled in.', estimatedSeconds: 5 }],
      },
    ],
    abVidBible,
    abVidStyle,
    '--ar 9:16',
    5,
    false
  );

  assert.equal(abVidScenes[0].beats[0].transitionType, 'Cut', 'Scene 1 Beat 1 should default to Cut');
  assert.equal(abVidScenes[0].beats[1].transitionType, 'Continuous', 'Same-location Beat 2 should infer Continuous');
  assert.equal(abVidScenes[1].beats[0].transitionType, 'Cut', 'Location change on Scene 2 Beat 1 should infer Cut');
  assert.equal(abVidScenes[1].beats[0].rawInvalidLocationId, 'made_up_alley', 'Invalid Video locationId must be preserved on rawInvalidLocationId');
  assert.equal(abVidScenes[1].beats[0].locationId, 'harbor', 'Fallback locationId should prefer Planned Setting');

  const abVidIssues = findVideoContinuityIssues(abVidScenes, abVidBible);
  const abVidCodes = new Set(abVidIssues.map((i) => i.code));
  assert.ok(abVidCodes.has('missing_location_anchor'), `Expected Video missing_location_anchor: ${JSON.stringify(abVidIssues)}`);
  assert.ok(abVidCodes.has('flat_emotion_label'), `Expected Video flat_emotion_label for "looking terrified": ${JSON.stringify(abVidIssues)}`);
  assert.ok(abVidCodes.has('scene_setting_mismatch'), `Expected Video scene_setting_mismatch for rawInvalidLocationId: ${JSON.stringify(abVidIssues)}`);

  const abVidPolish = buildVideoPolishPrompt(abVidIssues, abVidScenes, abVidBible, abVidStyle, '--ar 9:16', 5);
  assert.ok(abVidPolish.includes('Fix missing_location_anchor'));
  assert.ok(abVidPolish.includes('Fix scene_setting_mismatch'));
  assert.ok(abVidPolish.includes('Fix flat_emotion_label'));
  assert.ok(abVidPolish.includes('Fix missing_exact_reference_name'));
  assert.ok(abVidPolish.includes('Fix empty_establishing_run'));
  assert.ok(abVidPolish.includes('Fixed landmarks: tall arched window on left wall'));

  const abVidMd = generateProductionMarkdown(
    {
      title: 'The Harbor Sundial',
      totalDurationSeconds: 15,
      generationMode: 'video',
      videoWorkflow: 'i2v',
      targetVideoDuration: 5,
      styleProfile: abVidStyle,
      characterSheet: {},
      locationSheet: {},
      storyBible: abVidBible,
      scenes: abVidScenes,
    },
    'short',
    'TikTok'
  );
  assert.ok(!abVidMd.includes('## Master Reference Sheet Prompts'), 'Master Reference Sheet Prompts must be omitted for Storyboard Runner');
  assert.ok(abVidMd.includes('- **Transition:** Continuous (Chain Last Frame from Previous Clip)'));
  assert.ok(abVidMd.includes('- **Transition:** Cut'));
  console.log('PASS: Phase A & B + Storyboard Runner Video pipeline checks (closed-mouth VO rule, exact names, empty establishing run, transitionType, Markdown export)');

  // Phase 2: Video pipeline targeted tests
  // 1) stripLightingFromArtStyle applied across video prompts & startFrame fallback/append
  {
    const litStyle: StyleProfile = {
      artStyle: 'Hand-painted gouache with bright even lighting, textured paper',
      colorPalette: 'warm ochre and slate blue',
      lighting: 'dim candle glow',
      era: '1930s',
      setting: 'Harbor Workshop',
      eraAndSetting: '1930s - Harbor Workshop',
      styleFamily: 'illustration_2d',
    };
    const cleaned = stripLightingFromArtStyle(litStyle.artStyle);
    assert.ok(!/bright even lighting/i.test(cleaned), `Expected lighting stripped: "${cleaned}"`);
    const sysInst = buildVideoBatchSystemInstruction({
      styleProfile: litStyle,
      aspectFlag: '--ar 9:16',
      clipSec: 5,
      includeVoiceover: false,
      bible: abVidBible,
    });
    assert.ok(!/bright even lighting/i.test(sysInst), 'System instruction must strip baked-in lighting from artStyle');
    assert.ok(sysInst.includes(cleaned), 'System instruction must use cleaned lighting-free artStyle');
    assert.ok(sysInst.includes('ZERO --ar flags'), 'System instruction must ban --ar on i2vMotionPrompt');

    const promptWithLitStyle = buildVideoBatchPrompt({
      batchScenes: [
        {
          index: 1,
          narratorLine: 'Clara checked the brass gear.',
          estimatedSeconds: 5,
          beats: [{ beatIndex: 1, textSpan: 'Clara checked the brass gear.', estimatedSeconds: 5 }],
        },
      ],
      bible: abVidBible,
      styleProfile: litStyle,
      aspectFlag: '--ar 9:16',
      clipSec: 5,
      includeVoiceover: false,
    });
    assert.ok(!/bright even lighting/i.test(promptWithLitStyle), 'Batch prompt must strip baked-in lighting from artStyle');

    const polishedLit = validateAndPolishVideoScenes(
      [
        {
          sceneIndex: 1,
          beats: [
            {
              beatIndex: 1,
              shotType: 'Medium Shot',
              cameraAngle: 'Eye-Level',
              cameraMovement: 'Slow Push-In',
              locationId: 'workshop',
              startFramePrompt: 'Medium eye-level shot of Clara at the workbench. --ar 9:16',
              i2vMotionPrompt: 'Clara turns the brass gear as the camera pushes in slowly. --ar 9:16',
              ambientSfx: 'soft brass click',
            },
          ],
        },
      ],
      [
        {
          index: 1,
          narratorLine: 'Clara checked the brass gear.',
          estimatedSeconds: 5,
          beats: [{ beatIndex: 1, textSpan: 'Clara checked the brass gear.', estimatedSeconds: 5 }],
        },
      ],
      abVidBible,
      litStyle,
      '--ar 9:16',
      5,
      false
    );
    assert.ok(
      !/bright even lighting/i.test(polishedLit[0].beats[0].startFramePrompt || ''),
      `Appended artStyle must be lighting-free: ${polishedLit[0].beats[0].startFramePrompt}`
    );
    assert.ok(
      !/--ar\s+\d+:\d+/i.test(polishedLit[0].beats[0].i2vMotionPrompt || ''),
      `i2vMotionPrompt must have zero --ar flags: ${polishedLit[0].beats[0].i2vMotionPrompt}`
    );
    assert.ok(
      polishedLit[0].beats[0].startFramePrompt?.endsWith(' --ar 9:16'),
      'startFramePrompt must keep trailing --ar flag'
    );
    console.log('PASS: Phase 2 stripLightingFromArtStyle & pure Flow Motion Prompt (no --ar)');
  }

  // 2) Shot Plan integration + diversity enforcement + fallback
  {
    const registry = {
      cast: [{ id: 'clara', name: 'Clara Voss', cue: 'mechanic' }],
      locations: [{ id: 'workshop', name: 'Clock Workshop', cue: 'interior' }],
      props: [{ id: 'sundial', name: 'Brass Sundial', cue: 'brass dial' }],
    };
    const shotBeats = [1, 2, 3, 4].map((i) => ({
      beatIndex: i,
      sceneIndex: 1,
      beatInScene: i,
      narrationSpan: `Beat ${i} narration.`,
      durationSec: 5,
    }));
    const spPrompt = buildShotPlanPrompt({ beats: shotBeats, registry, mode: 'video', storyTitle: 'Sundial' });
    assert.ok(spPrompt.includes('Clara Voss') && spPrompt.includes('Clock Workshop'));
    const rawMonotone = {
      beats: [1, 2, 3, 4].map((i) => ({
        beatIndex: i,
        sceneIndex: 1,
        beatInScene: i,
        narrationSpan: `Beat ${i} narration.`,
        locationId: 'Clock Workshop',
        castIds: ['Clara Voss'],
        propIds: ['Brass Sundial'],
        shotSize: 'Wide Establishing',
        cameraAngle: 'Eye-Level',
        cameraMove: 'Slow Push-In',
        visualProof: `Concrete visual proof ${i}`,
        stateNotes: i === 2 ? 'lantern lit' : null,
      })),
    };
    const parsedPlan = parseAndValidateShotPlan(rawMonotone, registry, 'video');
    assert.equal(parsedPlan.beats[0].locationId, 'workshop');
    assert.deepEqual(parsedPlan.beats[0].castIds, ['clara']);
    assert.deepEqual(parsedPlan.beats[0].propIds, ['sundial']);
    const diversePlan = enforceShotPlanDiversity(parsedPlan);
    assert.ok(diversePlan.diversityAdjustments.length > 0, 'Expected diversity adjustments on monotone shot plan');

    const fallbackPlan = buildFallbackShotPlan(shotBeats, registry, 'video');
    assert.equal(fallbackPlan.beats.length, 4);

    const plannedBatchPrompt = buildVideoBatchPrompt({
      batchScenes: [
        {
          index: 1,
          narratorLine: 'Beat 1 narration. Beat 2 narration.',
          estimatedSeconds: 10,
          beats: [
            { beatIndex: 1, textSpan: 'Beat 1 narration.', estimatedSeconds: 5 },
            { beatIndex: 2, textSpan: 'Beat 2 narration.', estimatedSeconds: 5 },
          ],
        },
      ],
      bible: abVidBible,
      styleProfile: abVidStyle,
      aspectFlag: '--ar 9:16',
      clipSec: 5,
      includeVoiceover: false,
      shotPlan: diversePlan,
    });
    assert.ok(plannedBatchPrompt.includes('[Planned Shot:'), 'buildVideoBatchPrompt must embed Shot Plan hints');
    assert.ok(plannedBatchPrompt.includes('visualProof="Concrete visual proof 2"'));
    assert.ok(plannedBatchPrompt.includes('stateNotes="lantern lit"'));
    console.log('PASS: Phase 2 Shot Plan integration, canonical normalization, diversity, and fallback');
  }

  // 3) ZERO maxItems/minItems in Video Gemini schemas
  {
    const findForbiddenBounds = (obj: unknown, path = '$'): string[] => {
      if (!obj || typeof obj !== 'object') return [];
      const hits: string[] = [];
      for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
        if (k === 'maxItems' || k === 'minItems') hits.push(`${path}.${k}`);
        hits.push(...findForbiddenBounds(v, `${path}.${k}`));
      }
      return hits;
    };
    assert.deepEqual(findForbiddenBounds(VIDEO_BATCH_SCHEMA), [], 'VIDEO_BATCH_SCHEMA must have ZERO maxItems/minItems');
    assert.deepEqual(
      findForbiddenBounds(STORY_SHOT_PLAN_RESPONSE_SCHEMA),
      [],
      'STORY_SHOT_PLAN_RESPONSE_SCHEMA must have ZERO maxItems/minItems'
    );
    console.log('PASS: Phase 2 ZERO maxItems/minItems in Video Gemini schemas');
  }

  // 4) thinkingLevel >= 'low' for Bible and Shot Plan across Flash / Flash-Lite / Pro / Hydrogen / Neon
  {
    const rank: Record<string, number> = { minimal: 0, low: 1, medium: 2, high: 3 };
    for (const modelId of [
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite-preview',
      'gemini-3.8-flash',
      'gemini-helium',
      'gemini-4-hydrogen',
      'gemini-4-neon',
    ]) {
      const bibleLvl = resolveThinkingLevelForStage(modelId, 'bible');
      const shotPlanLvl = resolveThinkingLevelForStage(modelId, 'shotPlan');
      assert.ok(rank[bibleLvl] >= rank.low, `${modelId} bible thinkingLevel must be >= low, got ${bibleLvl}`);
      assert.ok(rank[shotPlanLvl] >= rank.low, `${modelId} shotPlan thinkingLevel must be >= low, got ${shotPlanLvl}`);
    }
    console.log('PASS: Phase 2 thinkingLevel >= low for Bible & Shot Plan across all models');
  }

  // 5) End-to-end quotaSaverMode skips Judge pass & stays within 3 calls (Bible + Shot Plan + 1 Batch) with no temperature sent
  {
    const originalFetch = globalThis.fetch;
    const capturedCalls: Array<{ thinkingLevel?: string; hasTemp: boolean; hasTopP: boolean }> = [];
    const makeSseResponse = (payload: unknown) =>
      new Response(
        `data: ${JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] }, finishReason: 'STOP' }],
        })}\n\n`,
        { status: 200, headers: { 'content-type': 'text/event-stream' } }
      );
    const mockBible = {
      title: 'Quota Saver Video Test',
      archetype: 'character_narrative',
      artStyle: 'Hand-painted gouache with bright even lighting',
      colorPalette: 'ochre and slate',
      lighting: 'warm desk lamp',
      era: '1930s',
      setting: 'Clock Workshop',
      worldStyle: 'Hand-painted gouache',
      cast: [{ id: 'clara', name: 'Clara', role: 'Watchmaker', shortLock: 'red coat', visualLock: 'Woman in red coat', firstSceneIndex: 1 }],
      locations: [{ id: 'workshop', name: 'Clock Workshop', locationType: 'interior', shortLock: 'oak desk', visualLock: 'Interior workshop', firstSceneIndex: 1 }],
    };
    const mockShotPlan = {
      beats: [
        {
          beatIndex: 1,
          sceneIndex: 1,
          beatInScene: 1,
          narrationSpan: 'Clara opened the brass watch inside the workshop.',
          locationId: 'workshop',
          castIds: ['clara'],
          propIds: [],
          shotSize: 'Medium Shot',
          cameraAngle: 'Low-Angle',
          cameraMove: 'Slow Push-In',
          visualProof: 'Hands lifting open brass watch cover',
          stateNotes: null,
        },
      ],
    };
    const mockBatch = {
      scenes: [
        {
          sceneIndex: 1,
          beats: [
            {
              beatIndex: 1,
              shotType: 'Medium Shot',
              cameraAngle: 'Low-Angle',
              cameraMovement: 'Slow Push-In',
              locationId: 'workshop',
              castIds: ['clara'],
              startFramePrompt: 'Medium low-angle shot of Clara opening a brass watch inside Clock Workshop. --ar 9:16',
              // Deliberately leave out Audio/motion to create continuity issues that WOULD trigger Judge if quotaSaverMode didn't skip it
              i2vMotionPrompt: 'Desk.',
              ambientSfx: 'quiet tick',
            },
          ],
        },
      ],
    };
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}'));
      const genCfg = body.generationConfig || {};
      capturedCalls.push({
        thinkingLevel: genCfg.thinkingConfig?.thinkingLevel,
        hasTemp: 'temperature' in genCfg,
        hasTopP: 'topP' in genCfg,
      });
      if (capturedCalls.length === 1) return makeSseResponse(mockBible);
      if (capturedCalls.length === 2) return makeSseResponse(mockShotPlan);
      return makeSseResponse(mockBatch);
    }) as typeof globalThis.fetch;
    try {
      const qsResult = await executeVideoStoryboardPipeline(
        {
          story: 'Clara opened the brass watch inside the workshop.',
          characterStyle: 'Hand-painted gouache with bright even lighting',
          format: 'short',
          platform: 'TikTok',
          durationMode: 'automatic',
          generationMode: 'video',
          videoWorkflow: 'i2v',
          targetVideoDuration: 5,
          quotaSaverMode: true,
          modelQuality: 'lite',
        },
        'test-key'
      );
      assert.equal(capturedCalls.length, 3, `Expected Bible + ShotPlan + Batch (Judge skipped), got ${capturedCalls.length} calls`);
      assert.ok(capturedCalls.every((c) => !c.hasTemp && !c.hasTopP), `No temperature/topP should be sent: ${JSON.stringify(capturedCalls)}`);
      assert.equal(capturedCalls[0].thinkingLevel, 'low', 'Bible call must use thinkingLevel >= low');
      assert.equal(capturedCalls[1].thinkingLevel, 'low', 'Shot Plan call must use thinkingLevel >= low');
      assert.ok(!/bright even lighting/i.test(qsResult.styleProfile.artStyle), `Result artStyle must be lighting-free: ${qsResult.styleProfile.artStyle}`);
      assert.ok(!/--ar\s+\d+:\d+/i.test(qsResult.scenes[0].beats[0].i2vMotionPrompt || ''), 'Result i2vMotionPrompt must not include --ar');
      console.log('PASS: Phase 2 quotaSaverMode skips Judge pass, omits temperature, and keeps artStyle lighting-free');
    } finally {
      globalThis.fetch = originalFetch;
    }
  }

  // 6) Checkpoint persistence/reuse of Stage 2 shotPlan skips re-calling Shot Plan on resume
  {
    const originalFetch = globalThis.fetch;
    const story = 'Clara wound the pocket watch beside the lantern.';
    const req: GenerateStoryRequest = {
      story,
      characterStyle: 'Hand-painted gouache',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'video',
      videoWorkflow: 'i2v',
      targetVideoDuration: 5,
      quotaSaverMode: true,
      modelQuality: 'lite',
    };
    const plan = planNarrationClips(req);
    const ckptKey = buildCheckpointKey(
      plan.cleanNarration,
      plan.authorNotes,
      req.format || 'short',
      'video',
      req.modelQuality || 'standard',
      req.characterStyle,
      5,
      'i2v',
      false,
      {
        beatMode: req.beatMode,
        customScenes: req.customScenes,
        yearStamp: req.yearStamp,
        storyMode: req.storyMode,
        loopEndingToHook: req.loopEndingToHook,
        platform: req.platform,
        durationMode: req.durationMode,
        durationSeconds: req.durationSeconds,
        quotaSaverMode: req.quotaSaverMode,
        autoSubtitles: req.autoSubtitles,
      }
    );
    saveGroundedCheckpoint({
      key: ckptKey,
      totalWords: plan.totalWords,
      updatedAt: Date.now(),
      bible: abVidBible,
      shotPlan: {
        beats: [
          {
            beatIndex: 1,
            sceneIndex: 1,
            beatInScene: 1,
            narrationSpan: story,
            locationId: 'workshop',
            castIds: ['clara'],
            propIds: [],
            shotSize: 'Close-Up',
            cameraAngle: 'High-Angle',
            cameraMove: 'Slow Push-In',
            visualProof: 'SAVED_CKPT_VISUAL_PROOF',
            stateNotes: null,
          },
        ],
        diversityAdjustments: [],
      },
      plannedScenes: plan.plannedScenes,
      completedScenes: [],
    });

    const capturedPrompts: string[] = [];
    const statusMsgs: string[] = [];
    const makeSseResponse = (payload: unknown) =>
      new Response(
        `data: ${JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] }, finishReason: 'STOP' }],
        })}\n\n`,
        { status: 200, headers: { 'content-type': 'text/event-stream' } }
      );
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}'));
      capturedPrompts.push(JSON.stringify(body.contents || ''));
      return makeSseResponse({
        scenes: [
          {
            sceneIndex: 1,
            beats: [
              {
                beatIndex: 1,
                shotType: 'Close-Up',
                cameraAngle: 'High-Angle',
                cameraMovement: 'Slow Push-In',
                locationId: 'workshop',
                castIds: ['clara'],
                startFramePrompt: 'Close-up high-angle shot of Clara winding the pocket watch. Hand-painted gouache. --ar 9:16',
                i2vMotionPrompt: 'Clara winds the crown slowly while the camera pushes in.',
                ambientSfx: 'crisp watch ticking',
              },
            ],
          },
        ],
      });
    }) as typeof globalThis.fetch;

    try {
      await executeVideoStoryboardPipeline(req, 'test-key', undefined, (msg) => statusMsgs.push(msg));
      assert.equal(capturedPrompts.length, 1, `Expected ONLY 1 batch call when Bible + shotPlan are checkpointed, got ${capturedPrompts.length}`);
      assert.ok(capturedPrompts[0].includes('SAVED_CKPT_VISUAL_PROOF'), 'Batch prompt must reuse saved checkpoint shotPlan');
      assert.ok(statusMsgs.some((m) => /Resuming saved shot plan/i.test(m)), `Expected resume status message, got: ${JSON.stringify(statusMsgs)}`);
      console.log('PASS: Phase 2 checkpoint reuses saved shotPlan without re-calling Shot Plan');
    } finally {
      globalThis.fetch = originalFetch;
      clearGroundedCheckpoint(ckptKey);
    }
  }

  // 7) Live-fix checks: solid-backdrop stripping (default vs explicit flat style), checkpoint resume cleanup, redundant structure prop filtering, and natural-sky/crowd-scale/concise-crowd-cue prompt guidance
  {
    assert.equal(userExplicitlyRequestsSolidBackdrop('Stylized 2D animation'), false);
    assert.equal(userExplicitlyRequestsSolidBackdrop('stickman whiteboard'), true);
    assert.equal(userExplicitlyRequestsSolidBackdrop('minimalist infographic with solid-color background'), true);

    const sampleBackdrop = 'Hand-painted gouache, high-contrast, saturated solid-color background, crisp ink outlines';
    const strippedDefault = stripSolidBackdropPhrases(sampleBackdrop, false);
    assert.ok(!/solid-color background/i.test(strippedDefault), `Expected solid-color background stripped: "${strippedDefault}"`);
    assert.ok(/Hand-painted gouache/i.test(strippedDefault) && /crisp ink outlines/i.test(strippedDefault));
    assert.equal(stripSolidBackdropPhrases(sampleBackdrop, true), sampleBackdrop);

    const sysInstLive = buildVideoBatchSystemInstruction({
      styleProfile: abVidStyle,
      aspectFlag: '--ar 9:16',
      clipSec: 5,
      includeVoiceover: false,
      bible: abVidBible,
    });
    assert.ok(/natural skies and distant horizon depth/i.test(sysInstLive), 'System instruction must require natural skies + horizon depth');
    assert.ok(/solid-color background/i.test(sysInstLive) && /plain backdrop/i.test(sysInstLive), 'System instruction must forbid solid-color/plain exterior backdrops');
    assert.ok(/clean studio backdrops are ONLY for Character reference plates/i.test(sysInstLive), 'System instruction must scope clean studio backdrops to Character plates');
    assert.ok(/crowd-scale escalations/i.test(sysInstLive) && /until narration explicitly says the crowd disperses/i.test(sysInstLive), 'System instruction must enforce persistent crowd-scale continuity');
    assert.ok(/plural crowd cast entries/i.test(sysInstLive), 'System instruction must keep plural crowd cues concise');
    assert.ok(sysInstLive.includes('ZERO --ar flags'), 'System instruction must preserve zero --ar on Flow Motion Prompt');

    // Checkpoint resume strips solid-backdrop phrases on styleProfile & exterior locations (leaves interior untouched)
    const originalFetch = globalThis.fetch;
    const story = 'Townspeople gathered in the sunlit square while Clara checked her watch.';
    const reqResume: GenerateStoryRequest = {
      story,
      characterStyle: 'Stylized 2D animation',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'video',
      videoWorkflow: 'i2v',
      targetVideoDuration: 5,
      quotaSaverMode: true,
      modelQuality: 'lite',
    };
    const planResume = planNarrationClips(reqResume);
    const ckptKeyResume = buildCheckpointKey(
      planResume.cleanNarration,
      planResume.authorNotes,
      reqResume.format || 'short',
      'video',
      reqResume.modelQuality || 'standard',
      reqResume.characterStyle,
      5,
      'i2v',
      false,
      {
        beatMode: reqResume.beatMode,
        customScenes: reqResume.customScenes,
        yearStamp: reqResume.yearStamp,
        storyMode: reqResume.storyMode,
        loopEndingToHook: reqResume.loopEndingToHook,
        platform: reqResume.platform,
        durationMode: reqResume.durationMode,
        durationSeconds: reqResume.durationSeconds,
        quotaSaverMode: reqResume.quotaSaverMode,
        autoSubtitles: reqResume.autoSubtitles,
      }
    );
    const dirtyBible: StoryBible = {
      ...abVidBible,
      styleTag: 'Stylized 2D animation, saturated blue solid background sky',
      worldStyle: 'Stylized 2D animation, high-contrast, saturated solid-color background',
      locations: [
        {
          id: 'square',
          name: 'Town Square Stage',
          locationType: 'exterior',
          visualLock: 'Cobblestone square with a plain backdrop and solid-color background sky',
          exteriorLock: 'Open square with solid background sky and timber stage',
          fixedElements: ['timber platform', 'plain backdrop'],
          moodTag: 'midday sunlight',
          firstSceneIndex: 1,
        },
        {
          id: 'workshop',
          name: 'Clock Workshop',
          locationType: 'interior',
          visualLock: 'Warm oak room with plain backdrop curtain behind bench',
          moodTag: 'warm lamp glow',
          firstSceneIndex: 1,
        },
      ],
    };
    saveGroundedCheckpoint({
      key: ckptKeyResume,
      totalWords: planResume.totalWords,
      updatedAt: Date.now(),
      bible: dirtyBible,
      shotPlan: {
        beats: [
          {
            beatIndex: 1,
            sceneIndex: 1,
            beatInScene: 1,
            narrationSpan: story,
            locationId: 'square',
            castIds: ['clara'],
            propIds: [],
            shotSize: 'Wide Shot',
            cameraAngle: 'Low-Angle',
            cameraMove: 'Lateral Parallax Truck',
            visualProof: 'Crowd filling square',
            stateNotes: 'dense crowd filling square',
          },
        ],
        diversityAdjustments: [],
      },
      plannedScenes: planResume.plannedScenes,
      completedScenes: [],
    });
    const makeSseResponse = (payload: unknown) =>
      new Response(
        `data: ${JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] }, finishReason: 'STOP' }],
        })}\n\n`,
        { status: 200, headers: { 'content-type': 'text/event-stream' } }
      );
    globalThis.fetch = (async () =>
      makeSseResponse({
        scenes: [
          {
            sceneIndex: 1,
            beats: [
              {
                beatIndex: 1,
                shotType: 'Wide Shot',
                cameraAngle: 'Low-Angle',
                cameraMovement: 'Lateral Parallax Truck',
                locationId: 'square',
                castIds: ['clara'],
                startFramePrompt: 'Wide low-angle shot of Clara and dense crowd at Town Square Stage under bright clouds. --ar 9:16',
                i2vMotionPrompt: 'Clara looks across the swaying crowd while the camera trucks laterally.',
                ambientSfx: 'murmuring crowd and footsteps',
              },
            ],
          },
        ],
      })) as typeof globalThis.fetch;
    try {
      const resumed = await executeVideoStoryboardPipeline(reqResume, 'test-key');
      assert.ok(!/solid-color background|solid background sky/i.test(resumed.styleProfile.artStyle), `Resumed artStyle must strip solid-backdrop phrases: ${resumed.styleProfile.artStyle}`);
      assert.ok(!/solid background sky/i.test(resumed.styleProfile.styleTag || ''), `Resumed styleTag must strip solid-backdrop phrases: ${resumed.styleProfile.styleTag}`);
      const extLoc = resumed.storyBible?.locations.find((l) => l.id === 'square');
      assert.ok(extLoc && !/plain backdrop|solid-color background|solid background sky/i.test(extLoc.visualLock || ''), `Resumed exterior visualLock must strip solid-backdrop phrases: ${extLoc?.visualLock}`);
      assert.ok(extLoc && !/solid background sky/i.test(extLoc.exteriorLock || ''), `Resumed exteriorLock must strip solid-backdrop phrases: ${extLoc?.exteriorLock}`);
      const intLoc = resumed.storyBible?.locations.find((l) => l.id === 'workshop');
      assert.ok(intLoc && /plain backdrop/i.test(intLoc.visualLock || ''), 'Interior location must not be altered by exterior backdrop filter');
    } finally {
      globalThis.fetch = originalFetch;
      clearGroundedCheckpoint(ckptKeyResume);
    }

    // Redundant structure prop filtering via normalizeCompactBible
    const dedupedBible = normalizeCompactBible(
      {
        title: 'Square Stage Test',
        artStyle: 'Stylized 2D animation, solid-color background',
        colorPalette: 'ochre and teal',
        lighting: 'bright daylight',
        era: '1518',
        setting: 'Town Square Stage',
        worldStyle: 'Stylized 2D animation',
        cast: [{ id: 'clara', name: 'Clara', role: 'Baker', shortLock: 'linen apron', visualLock: 'Woman in linen apron', firstSceneIndex: 1 }],
        locations: [
          {
            id: 'square_stage',
            name: 'Town Square Stage',
            locationType: 'exterior',
            visualLock: 'Open cobblestone square with wooden stage and solid background sky',
            firstSceneIndex: 1,
          },
        ],
        props: [
          { id: 'wooden_stage', name: 'Wooden Stage', shortLock: 'raised oak platform', firstSceneIndex: 1 },
          { id: 'wooden_flute', name: 'Wooden Flute', shortLock: 'carved reed flute', firstSceneIndex: 1 },
        ],
      },
      {
        story: 'Clara stood near the Town Square Stage holding a wooden flute.',
        characterStyle: 'Stylized 2D animation',
        format: 'short',
        platform: 'TikTok',
        durationMode: 'automatic',
        generationMode: 'video',
        videoWorkflow: 'i2v',
        targetVideoDuration: 5,
      }
    );
    const propNames = (dedupedBible.bible.props || []).map((p) => p.name);
    assert.ok(!propNames.includes('Wooden Stage'), `Redundant structure prop "Wooden Stage" must be dropped: ${JSON.stringify(propNames)}`);
    assert.ok(propNames.includes('Wooden Flute'), `Distinct portable prop "Wooden Flute" must be kept: ${JSON.stringify(propNames)}`);
    console.log('PASS: Live-fix checks (solid-backdrop stripping, checkpoint resume cleanup, redundant structure prop filter, natural-sky/crowd-scale/concise-crowd-cue rules)');
  }

  // 8) Cutaway-aware location_whiplash & concise wardrobe/cutaway prompt rules
  {
    const cutBible: StoryBible = {
      ...abVidBible,
      locations: [
        {
          id: 'loc_a',
          name: 'Town Square',
          locationType: 'exterior',
          visualLock: 'Open cobblestone town square with clock tower and market stalls',
          moodTag: 'midday daylight',
          firstSceneIndex: 1,
        },
        {
          id: 'loc_b',
          name: 'City Council Hall',
          locationType: 'interior',
          visualLock: 'Stone council chamber with long oak table and arched windows',
          moodTag: 'warm daylight',
          firstSceneIndex: 1,
        },
      ],
    };

    const makeBeat = (beatIndex: number, locationId: string, shotType: string, cameraAngle: string, cameraMovement: string) => ({
      beatIndex,
      textSpan: `Beat ${beatIndex} narration.`,
      estimatedSeconds: 5,
      locationId,
      castIds: ['clara'],
      shotType,
      cameraAngle,
      cameraMovement,
      startFramePrompt: `${shotType} ${cameraAngle.toLowerCase()} shot of Clara standing calmly at the ${locationId === 'loc_b' ? 'City Council Hall' : 'Town Square'}, Stylized 2D animation. --ar 9:16`,
      i2vMotionPrompt: '(~5s clip) Clara shifts her weight and glances across the space as the camera moves gently.',
      imagePrompt: '(~5s clip) Clara shifts her weight and glances across the space as the camera moves gently.',
      ambientSfx: 'soft room ambience',
    });

    // 8a. Single clean cutaway (A -> B -> A) with registered B must NOT emit location_whiplash
    const cleanCutawayIssues = findVideoContinuityIssues(
      [
        {
          index: 1,
          narratorLine: 'Clara watched the square, officials debated inside, then the square grew quiet.',
          estimatedSeconds: 15,
          beats: [
            makeBeat(1, 'loc_a', 'Wide Shot', 'Low-Angle', 'Slow Push-In'),
            makeBeat(2, 'loc_b', 'Medium Shot', 'High-Angle', 'Lateral Parallax Truck'),
            makeBeat(3, 'loc_a', 'Close-Up', 'Overhead', 'Subtle 30-Degree Arc'),
          ],
        },
      ],
      cutBible
    );
    assert.ok(
      !cleanCutawayIssues.some((i) => i.code === 'location_whiplash'),
      `Single clean cutaway A -> B -> A with registered B must NOT emit location_whiplash, got: ${JSON.stringify(cleanCutawayIssues.filter((i) => i.code === 'location_whiplash'))}`
    );

    // 8b. Rapid ping-pong (A -> B -> A -> B) MUST emit location_whiplash
    const pingPongIssues = findVideoContinuityIssues(
      [
        {
          index: 1,
          narratorLine: 'The camera kept bouncing back and forth rapidly.',
          estimatedSeconds: 20,
          beats: [
            makeBeat(1, 'loc_a', 'Wide Shot', 'Low-Angle', 'Slow Push-In'),
            makeBeat(2, 'loc_b', 'Medium Shot', 'High-Angle', 'Lateral Parallax Truck'),
            makeBeat(3, 'loc_a', 'Close-Up', 'Overhead', 'Subtle 30-Degree Arc'),
            makeBeat(4, 'loc_b', 'Medium Shot', 'Dutch Angle', 'Handheld POV'),
          ],
        },
      ],
      cutBible
    );
    assert.ok(
      pingPongIssues.some((i) => i.code === 'location_whiplash'),
      `Rapid ping-pong A -> B -> A -> B MUST emit location_whiplash, got: ${pingPongIssues.map((i) => i.code).join(', ')}`
    );

    // 8c. Unregistered jump (A -> unknown -> A) MUST emit location_whiplash
    const unregisteredIssues = findVideoContinuityIssues(
      [
        {
          index: 1,
          narratorLine: 'Clara watched the square, cut to nowhere, and returned.',
          estimatedSeconds: 15,
          beats: [
            makeBeat(1, 'loc_a', 'Wide Shot', 'Low-Angle', 'Slow Push-In'),
            makeBeat(2, 'unregistered_nowhere', 'Medium Shot', 'High-Angle', 'Lateral Parallax Truck'),
            makeBeat(3, 'loc_a', 'Close-Up', 'Overhead', 'Subtle 30-Degree Arc'),
          ],
        },
      ],
      cutBible
    );
    assert.ok(
      unregisteredIssues.some((i) => i.code === 'location_whiplash'),
      `Unregistered jump A -> unknown -> A MUST emit location_whiplash, got: ${unregisteredIssues.map((i) => i.code).join(', ')}`
    );

    // 8d. buildVideoBatchSystemInstruction includes concise wardrobe anchor, owner-gated prop, and documentary cutaway rules
    const cutSysInst = buildVideoBatchSystemInstruction({
      styleProfile: abVidStyle,
      aspectFlag: '--ar 9:16',
      clipSec: 5,
      includeVoiceover: false,
      bible: cutBible,
    });
    assert.ok(
      /When a Cast\/Group reference is attached, keep repeated wardrobe reminders concise/i.test(cutSysInst),
      'System instruction must instruct concise repeated wardrobe reminders when Cast/Group reference is attached'
    );
    assert.ok(
      /Only attach character-owned props when that owner or the scene context actually brings the prop/i.test(cutSysInst),
      'System instruction must gate character-owned props on owner/scene context'
    );
    assert.ok(
      /primary default, not a rigid lock/i.test(cutSysInst) && /1-2 beat documentary cutaways/i.test(cutSysInst),
      'System instruction must allow 1-2 beat documentary cutaways to established Story Bible locations'
    );

    console.log('PASS: Cutaway-aware location_whiplash & concise wardrobe/cutaway prompt rules');
  }

  // --- Post-a4947b8 Video-mode smoke test: year-stamp overlay stripping & duplicate-word cleanup ---
  {
    const req: GenerateStoryRequest = {
      story: 'Alex Mercer crossed the rain-slicked tarmac in 1971.',
      characterStyle: '3D stylized low-poly',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'video',
      videoWorkflow: 'i2v',
      videoVoiceoverAudio: false,
      targetVideoDuration: 5,
      yearStamp: true,
    };
    const { bible, styleProfile } = normalizeCompactBible(
      {
        title: 'Tarmac Departure',
        archetype: 'historical_documentary',
        artStyle: '3D stylized low-poly',
        colorPalette: 'slate blue and warm amber',
        lighting: 'overcast dusk',
        era: '1971',
        setting: 'Regional Airfield',
        worldStyle: '3D stylized low-poly',
        cast: [
          {
            id: 'alex',
            name: 'Alex Mercer',
            role: 'Courier',
            visualLock: 'Man in dark grey trench coat.',
            firstSceneIndex: 1,
          },
        ],
        locations: [
          {
            id: 'tarmac',
            name: 'Regional Airfield',
            locationType: 'exterior',
            visualLock: 'Rain-slicked concrete tarmac.',
            firstSceneIndex: 1,
          },
        ],
      },
      req
    );

    const validated = validateAndPolishVideoScenes(
      [
        {
          sceneIndex: 1,
          beats: [
            {
              beatIndex: 1,
              shotType: 'Wide Shot',
              cameraAngle: 'Eye-Level',
              cameraMovement: 'Slow Push-In',
              locationId: 'tarmac',
              castIds: ['alex'],
              // No yearStamp on this beat -> leaked overlay MUST be stripped
              startFramePrompt:
                'Wide eye-level shot of Alex Mercer crossing the Tarmac tarmac at Regional Airfield in 1971. A translucent corner bar displays 1971. Rendered in 3D stylized low-poly. --ar 9:16',
              i2vMotionPrompt:
                'Alex Mercer walks across the Tarmac tarmac as rain falls gently while camera performs a slow push-in. Audio: Soft rain, no spoken dialogue.',
              ambientSfx: 'soft rain on concrete',
            },
          ],
        },
      ],
      [
        {
          index: 1,
          narratorLine: 'Alex Mercer crossed the rain-slicked tarmac.',
          estimatedSeconds: 5,
          beats: [
            {
              beatIndex: 1,
              textSpan: 'Alex Mercer crossed the rain-slicked tarmac.',
              estimatedSeconds: 5,
            },
          ],
        },
      ],
      bible,
      styleProfile,
      '--ar 9:16',
      5,
      false
    );

    const beat = validated[0].beats[0];
    assert.ok(!beat.yearStamp, `Beat without explicit year text should not carry a yearStamp, got: ${beat.yearStamp}`);
    assert.ok(
      !/translucent corner bar displays 1971/i.test(beat.startFramePrompt || ''),
      `Leaked year-stamp overlay must be stripped from startFramePrompt: ${beat.startFramePrompt}`
    );
    assert.ok(
      /in 1971/i.test(beat.startFramePrompt || ''),
      `Normal scene prose "in 1971" must be preserved in startFramePrompt: ${beat.startFramePrompt}`
    );
    assert.ok(
      !/\btarmac\s+tarmac\b/i.test(beat.startFramePrompt || ''),
      `Duplicate words must be collapsed in startFramePrompt: ${beat.startFramePrompt}`
    );
    assert.ok(
      !/\btarmac\s+tarmac\b/i.test(beat.i2vMotionPrompt || ''),
      `Duplicate words must be collapsed in i2vMotionPrompt: ${beat.i2vMotionPrompt}`
    );
    assert.ok(
      !/--ar\s+\d+:\d+/i.test(beat.i2vMotionPrompt || ''),
      `Video i2vMotionPrompt must NOT contain --ar flag: ${beat.i2vMotionPrompt}`
    );

    console.log('PASS: Video-mode year-stamp overlay stripping, duplicate-word cleanup, and zero --ar on motion prompt');
  }

  // Test: Multi-scene Video storyboard planned-location fallback never leaks locations[0]
  {
    const req: GenerateStoryRequest = {
      story: 'The reporter began at Harbor Dock. Next she entered Broadcast Studio. Finally she locked the tape inside Archive Vault.',
      characterStyle: '3D stylized low-poly',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'video',
      videoWorkflow: 'i2v',
      targetVideoDuration: 5,
    };
    const { bible, styleProfile } = normalizeCompactBible(
      {
        title: 'Broadcast Mystery',
        archetype: 'character_narrative',
        artStyle: '3D stylized low-poly',
        colorPalette: 'slate blue and warm amber',
        lighting: 'crisp dusk light',
        era: '1984',
        setting: 'Harbor Dock',
        worldStyle: '3D stylized low-poly',
        cast: [
          {
            id: 'maya_chen',
            name: 'Maya Chen',
            role: 'Reporter',
            visualLock: 'Woman in navy rain parka carrying a leather satchel.',
            firstSceneIndex: 1,
          },
        ],
        locations: [
          {
            id: 'harbor_dock',
            name: 'Harbor Dock',
            locationType: 'exterior',
            visualLock: 'Foggy timber pier beside dark water.',
            firstSceneIndex: 1,
          },
          {
            id: 'broadcast_studio',
            name: 'Broadcast Studio',
            locationType: 'interior',
            visualLock: 'Dim radio control booth with glass window.',
            firstSceneIndex: 2,
          },
          {
            id: 'archive_vault',
            name: 'Archive Vault',
            locationType: 'interior',
            visualLock: 'Steel shelving room lined with tape canisters.',
            firstSceneIndex: 3,
          },
        ],
        props: [
          {
            id: 'reel_tape',
            name: 'Reel Tape',
            shortLock: 'scuffed silver magnetic reel tape',
            firstSceneIndex: 1,
          },
        ],
        scenePlan: [
          { sceneIndex: 1, locationId: 'harbor_dock', timeOfDay: 'dusk', lightingMood: 'cool mist' },
          { sceneIndex: 2, locationId: 'broadcast_studio', timeOfDay: 'night', lightingMood: 'amber desk glow' },
          { sceneIndex: 3, locationId: 'archive_vault', timeOfDay: 'night', lightingMood: 'cool overhead beam' },
        ],
      },
      req
    );

    const shotPlanByKey = new Map([
      [
        '2:1',
        {
          beatIndex: 2,
          sceneIndex: 2,
          beatInScene: 1,
          narrationSpan: 'Next she entered Broadcast Studio.',
          shotSize: 'Medium Shot' as const,
          cameraAngle: 'Eye-Level' as const,
          cameraMove: 'Slow Push-In',
          locationId: 'broadcast_studio',
          castIds: ['maya_chen'],
          propIds: ['reel_tape'],
          visualProof: '',
          stateNotes: '',
        },
      ],
      [
        '3:1',
        {
          beatIndex: 3,
          sceneIndex: 3,
          beatInScene: 1,
          narrationSpan: 'Finally she locked the tape inside Archive Vault.',
          shotSize: 'Wide Shot' as const,
          cameraAngle: 'Low-Angle' as const,
          cameraMove: 'Lateral Parallax Truck',
          locationId: 'archive_vault',
          castIds: ['maya_chen'],
          propIds: ['reel_tape'],
          visualProof: '',
          stateNotes: '',
        },
      ],
    ]);

    const plannedScenes = [
      {
        index: 1,
        narratorLine: 'The reporter began at Harbor Dock.',
        estimatedSeconds: 5,
        beats: [{ beatIndex: 1, textSpan: 'The reporter began at Harbor Dock.', estimatedSeconds: 5 }],
      },
      {
        index: 2,
        narratorLine: 'Next she entered Broadcast Studio.',
        estimatedSeconds: 5,
        beats: [{ beatIndex: 1, textSpan: 'Next she entered Broadcast Studio.', estimatedSeconds: 5 }],
      },
      {
        index: 3,
        narratorLine: 'Finally she locked the tape inside Archive Vault.',
        estimatedSeconds: 5,
        beats: [{ beatIndex: 1, textSpan: 'Finally she locked the tape inside Archive Vault.', estimatedSeconds: 5 }],
      },
    ];

    const validated = validateAndPolishVideoScenes(
      [
        {
          sceneIndex: 1,
          beats: [
            {
              beatIndex: 1,
              shotType: 'Wide Shot',
              cameraAngle: 'Eye-Level',
              cameraMovement: 'Slow Push-In',
              locationId: 'harbor_dock',
              castIds: ['maya_chen'],
              startFramePrompt: 'Wide eye-level shot of Maya Chen standing on Harbor Dock at dusk. 3D stylized low-poly.',
              i2vMotionPrompt: 'Maya Chen adjusts her satchel while camera performs a slow push-in.',
              ambientSfx: 'gentle lapping water',
            },
          ],
        },
        {
          sceneIndex: 2,
          beats: [
            {
              beatIndex: 1,
              shotType: 'Medium Shot',
              cameraAngle: 'Eye-Level',
              cameraMovement: 'Slow Push-In',
              locationId: 'nonexistent_hallway', // invalid ID -> MUST resolve to plannedBeatLoc broadcast_studio
              castIds: [],
              startFramePrompt: 'Medium eye-level shot of the reporter leaning over a glowing console. 3D stylized low-poly.',
              i2vMotionPrompt: 'The reporter reaches for a brass dial as camera performs a slow push-in. --ar 9:16',
              ambientSfx: 'quiet studio hum',
            },
          ],
        },
        {
          sceneIndex: 3,
          beats: [
            {
              beatIndex: 1,
              shotType: 'Wide Shot',
              cameraAngle: 'Low-Angle',
              cameraMovement: 'Lateral Parallax Truck',
              // missing locationId -> MUST resolve to archive_vault, NEVER harbor_dock
              castIds: ['maya_chen'],
              startFramePrompt: 'Wide low-angle shot of a figure sliding a canister onto steel shelving. 3D stylized low-poly.',
              i2vMotionPrompt: 'The canister slides shut as the camera trucks sideways. --ar 9:16',
              ambientSfx: 'metallic latch click',
            },
          ],
        },
      ],
      plannedScenes,
      bible,
      styleProfile,
      '--ar 9:16',
      5,
      false,
      undefined,
      shotPlanByKey
    );

    assert.equal(validated[0].beats[0].locationId, 'harbor_dock');
    assert.equal(validated[1].beats[0].locationId, 'broadcast_studio', 'Scene 2 invalid locationId must resolve to Broadcast Studio, never locations[0]');
    assert.equal(validated[2].beats[0].locationId, 'archive_vault', 'Scene 3 missing locationId must resolve to Archive Vault, never locations[0]');
    assert.ok(validated[1].beats[0].startFramePrompt?.includes('Broadcast Studio'), `Expected Broadcast Studio anchored: ${validated[1].beats[0].startFramePrompt}`);
    assert.ok(validated[1].beats[0].startFramePrompt?.includes('Maya Chen'), `Expected Maya Chen anchored via shotPlanByKey castIds: ${validated[1].beats[0].startFramePrompt}`);
    assert.ok(validated[2].beats[0].startFramePrompt?.includes('Archive Vault'), `Expected Archive Vault anchored: ${validated[2].beats[0].startFramePrompt}`);
    assert.ok(validated[2].beats[0].startFramePrompt?.includes('Maya Chen'), `Expected Maya Chen anchored: ${validated[2].beats[0].startFramePrompt}`);
    assert.ok(!/--ar\s+\d+:\d+/i.test(validated[1].beats[0].i2vMotionPrompt || ''), 'i2vMotionPrompt must stay free of --ar');
    assert.ok(!/--ar\s+\d+:\d+/i.test(validated[2].beats[0].i2vMotionPrompt || ''), 'i2vMotionPrompt must stay free of --ar');
    console.log('PASS: Multi-scene Video storyboard planned-location resolution and exact name anchoring');

    // Test: buildVideoBatchPrompt prints exact Continuity Sheet names alongside IDs in Shot Plan hints
    const batchPrompt = buildVideoBatchPrompt({
      batchScenes: [plannedScenes[1]],
      bible,
      styleProfile,
      aspectFlag: '--ar 9:16',
      clipSec: 5,
      includeVoiceover: false,
      shotPlan: {
        beats: Array.from(shotPlanByKey.values()),
        diversityAdjustments: [],
      },
    });
    assert.ok(batchPrompt.includes('loc=Broadcast Studio (broadcast_studio)'), `Expected exact location name in Shot Plan hint:\n${batchPrompt}`);
    assert.ok(batchPrompt.includes('cast=[Maya Chen (maya_chen)]'), `Expected exact cast name in Shot Plan hint:\n${batchPrompt}`);
    assert.ok(batchPrompt.includes('props=[Reel Tape (reel_tape)]'), `Expected exact prop name in Shot Plan hint:\n${batchPrompt}`);
    console.log('PASS: buildVideoBatchPrompt prints exact Continuity Sheet names in Shot Plan hints');

    // Test: buildVideoPolishPrompt includes explicit target location & exact cast names for repair
    const polishPrompt = buildVideoPolishPrompt(
      [
        {
          sceneIndex: 2,
          beatIndex: 1,
          code: 'missing_exact_reference_name',
          message: 'Missing exact Continuity Sheet name "Broadcast Studio".',
        },
        {
          sceneIndex: 2,
          beatIndex: 1,
          code: 'scene_setting_mismatch',
          message: 'Beat drifts from Broadcast Studio.',
        },
      ],
      validated,
      bible,
      styleProfile,
      '--ar 9:16',
      5,
      undefined,
      shotPlanByKey
    );
    assert.ok(polishPrompt.includes('Target Location: "Broadcast Studio" (id=broadcast_studio)'), `Expected target location in polish prompt:\n${polishPrompt}`);
    assert.ok(polishPrompt.includes('Required Exact Cast Names: "Maya Chen"'), `Expected required exact cast names in polish prompt:\n${polishPrompt}`);
    console.log('PASS: buildVideoPolishPrompt passes explicit target location and exact cast names for repair');
  }

  // Test: Parenthetical sheet-dump & Exterior prefix stripping, pre-style-suffix location anchor, Close-Up cast skip, pure motion prompt
  {
    const req: GenerateStoryRequest = {
      story: 'The courier stepped onto the wet cobblestones. A brass compass trembled in a gloved hand.',
      characterStyle: '3D stylized low-poly',
      format: 'short',
      platform: 'TikTok',
      durationMode: 'automatic',
      generationMode: 'video',
      videoWorkflow: 'i2v',
      targetVideoDuration: 5,
    };
    const { bible, styleProfile } = normalizeCompactBible(
      {
        title: 'Clocktower Signal',
        archetype: 'character_narrative',
        artStyle: '3D stylized low-poly',
        colorPalette: 'slate gray and brass gold',
        lighting: 'cool overcast dusk',
        era: '1932',
        setting: 'Cobblestone Plaza',
        worldStyle: '3D stylized low-poly',
        cast: [
          {
            id: 'nora_vale',
            name: 'Nora Vale',
            role: 'Courier',
            visualLock: 'Woman in ochre wool coat carrying a canvas satchel.',
            firstSceneIndex: 1,
          },
        ],
        locations: [
          {
            id: 'cobblestone_plaza',
            name: 'Cobblestone Plaza',
            locationType: 'exterior',
            visualLock: 'Wide open square lined with stone arches and iron lamps.',
            firstSceneIndex: 1,
          },
          {
            id: 'signal_tower',
            name: 'Signal Tower',
            locationType: 'exterior',
            visualLock: 'Weathered brick clocktower overlooking the plaza.',
            firstSceneIndex: 2,
          },
        ],
        props: [
          {
            id: 'brass_compass',
            name: 'Brass Compass',
            shortLock: 'scuffed circular brass compass with cracked glass cover',
            firstSceneIndex: 1,
          },
        ],
      },
      req
    );

    const validated = validateAndPolishVideoScenes(
      [
        {
          sceneIndex: 1,
          beats: [
            {
              beatIndex: 1,
              shotType: 'Wide Shot',
              cameraAngle: 'Eye-Level',
              cameraMovement: 'Slow Push-In',
              locationId: 'cobblestone_plaza',
              castIds: ['nora_vale'],
              startFramePrompt:
                'Wide eye-level shot of Nora Vale (Woman in ochre wool coat carrying a canvas satchel) holding Brass Compass (scuffed circular brass compass with cracked glass cover), set on Exterior wet cobblestones, [Exterior] at dusk, rendered in 3D stylized low-poly.',
              i2vMotionPrompt: 'Nora Vale strides across the slick stones as camera performs a slow push-in. --ar 9:16',
              ambientSfx: 'steady footsteps on wet stone',
            },
          ],
        },
        {
          sceneIndex: 2,
          beats: [
            {
              beatIndex: 1,
              shotType: 'Close-Up',
              cameraAngle: 'High-Angle',
              cameraMovement: 'Locked-Off Static',
              locationId: 'signal_tower',
              castIds: ['nora_vale'],
              startFramePrompt:
                'Close-up high-angle shot of a brass compass resting on a damp stone ledge at Signal Tower, rendered in 3D stylized low-poly.',
              i2vMotionPrompt: 'The compass needle trembles slightly while camera holds steady. --ar 9:16',
              ambientSfx: 'soft metallic ticking',
            },
          ],
        },
      ],
      [
        {
          index: 1,
          narratorLine: 'The courier stepped onto the wet cobblestones.',
          estimatedSeconds: 5,
          beats: [{ beatIndex: 1, textSpan: 'The courier stepped onto the wet cobblestones.', estimatedSeconds: 5 }],
        },
        {
          index: 2,
          narratorLine: 'A brass compass trembled in a gloved hand.',
          estimatedSeconds: 5,
          beats: [{ beatIndex: 1, textSpan: 'A brass compass trembled in a gloved hand.', estimatedSeconds: 5 }],
        },
      ],
      bible,
      styleProfile,
      '--ar 9:16',
      5,
      false
    );

    const sf1 = validated[0].beats[0].startFramePrompt || '';
    const mot1 = validated[0].beats[0].i2vMotionPrompt || '';
    assert.ok(!sf1.includes('Woman in ochre wool coat carrying a canvas satchel'), `Parenthetical cast dump must be stripped: ${sf1}`);
    assert.ok(!sf1.includes('scuffed circular brass compass with cracked glass cover'), `Parenthetical prop dump must be stripped: ${sf1}`);
    assert.ok(!/\[Exterior\]|\bExterior\s+/i.test(sf1), `Leaked Exterior tag/prefix must be stripped: ${sf1}`);
    const locIdx = sf1.indexOf('Cobblestone Plaza');
    const styleIdx = sf1.toLowerCase().indexOf('3d stylized low-poly');
    assert.ok(locIdx !== -1 && styleIdx !== -1 && locIdx < styleIdx, `Missing location must anchor BEFORE art style suffix: ${sf1}`);
    assert.ok(!/--ar\s+\d+:\d+/i.test(mot1), `i2vMotionPrompt must stay free of --ar: ${mot1}`);

    const sf2 = validated[1].beats[0].startFramePrompt || '';
    const mot2 = validated[1].beats[0].i2vMotionPrompt || '';
    assert.ok(!sf2.includes('Nora Vale'), `Close-Up shot must skip blind cast insertion: ${sf2}`);
    assert.ok(!/--ar\s+\d+:\d+/i.test(mot2), `i2vMotionPrompt must stay free of --ar: ${mot2}`);
    console.log('PASS: Video startFramePrompt strips sheet dumps/Exterior prefixes, anchors before style suffix, skips Close-Up cast insertion, and keeps motion prompt free of --ar');

    // Test: buildVideoBatchSystemInstruction forbids parenthetical dumps & metadata prefixes and reinforces chronological per-beat progression
    const sys = buildVideoBatchSystemInstruction({
      styleProfile,
      aspectFlag: '--ar 9:16',
      clipSec: 5,
      includeVoiceover: false,
      bible,
    });
    assert.ok(!sys.includes('<Exact Name> (<brief visual cue>)'), 'Must remove inline <Exact Name> (<brief visual cue>) syntax');
    assert.ok(/NEVER dump parenthetical/i.test(sys), 'Must explicitly forbid parenthetical sheet dumps');
    assert.ok(/\[Exterior\].*\[Interior\]/i.test(sys), 'Must explicitly forbid [Exterior]/[Interior] tags');
    assert.ok(/strictly in chronological order/i.test(sys), 'Must reinforce strict chronological order');
    assert.ok(/distinct visual moment/i.test(sys), 'Must reinforce distinct visual moments across consecutive beats');
    console.log('PASS: buildVideoBatchSystemInstruction forbids parenthetical dumps & metadata prefixes and reinforces chronological per-beat progression');
  }

  console.log('\nAll Text-to-Video pipeline tests passed!');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
