import assert from 'node:assert/strict';
import { hasInvalidSplitEnding } from '../services/beatSplitting';
import { extractExplicitYearStamp, normalizeCompactBible } from '../services/imageStoryboardPipeline';
import { planNarrationClips } from '../services/pipeline/lockSanitizers';
import { buildSceneStateGraph } from '../services/pipeline/sceneStateGraph';
import { formatEntityDisplayName } from '../services/textSanitizers';
import {
  clampVideoBibleFirstScenes,
  findVideoContinuityIssues,
  splitVideoScenesEvenly,
  syncShotMetadataWithStartFrame,
  validateAndPolishVideoScenes,
} from '../services/videoStoryboardPipeline';
import { GenerateStoryRequest } from '../types';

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
    assert.ok(plan.plannedScenes.length >= 2, `${label} should split into multiple clips`);
    for (let i = 0; i < plan.plannedScenes.length - 1; i++) {
      const cur = plan.plannedScenes[i].narratorLine;
      const next = plan.plannedScenes[i + 1].narratorLine;
      const bad = hasInvalidSplitEnding(cur, next);
      assert.equal(
        bad.invalid,
        false,
        `${label} clip ${i + 1} has bad split: "${cur}" | "${next}" (${bad.reason})`
      );
    }
    const joined = plan.plannedScenes.map((s) => s.narratorLine).join(' ').replace(/\s+/g, ' ').trim();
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
  assert.ok(beat.i2vMotionPrompt?.endsWith(' --ar 9:16'), `Motion prompt must end with --ar 9:16: ${beat.i2vMotionPrompt}`);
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
        shotType: 'Medium Shot',
        cameraAngle: 'Eye-Level',
        cameraMovement: 'Slow Pan Right',
        locationId: 'lab',
        startFramePrompt: 'Medium eye-level shot inside a cluttered 3M Laboratory desk, rendered in PS1 retro low-poly 3D. --ar 9:16',
        i2vMotionPrompt: 'Hands turn the brass focus knob while the camera pans slowly right. Audio: Voiceover says: "Should disappear". soft ticking.',
      },
    ],
    [{ index: 1, narratorLine: 'He adjusted the focus knob.', estimatedSeconds: 5, beats: [{ beatIndex: 1, textSpan: 'He adjusted the focus knob.', estimatedSeconds: 5 }] }],
    bible,
    styleProfile,
    '--ar 9:16',
    5,
    false
  );
  assert.ok(silentScenes[0].beats[0].i2vMotionPrompt?.endsWith('no spoken dialogue. --ar 9:16'));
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
      {
        sceneIndex: 2,
        shotType: 'Medium Shot',
        cameraAngle: 'Eye-Level',
        cameraMovement: 'Static',
        locationId: 'lab',
        startFramePrompt: 'Medium eye-level shot of a prism on a bench. PS1 retro low-poly 3D. --ar 9:16',
        i2vMotionPrompt: 'Dust settles softly over the glass prisms on the metal bench.',
        ambientSfx: 'quiet room hum',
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
    const lines = plan.plannedScenes.map((s) => s.narratorLine);
    console.log(`  [${label} clips]: ${lines.map((l, i) => `S${i + 1}="${l}"`).join(' | ')}`);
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
        shotType: 'Medium Shot',
        cameraAngle: 'Eye-Level',
        cameraMovement: 'slow push-in',
        locationId: 'lab',
        startFramePrompt: 'Medium eye-level shot inside a DuPont chemistry lab with overhead diffuse lighting. PS1 retro low-poly 3D. --ar 9:16',
        i2vMotionPrompt: 'Hands lift a glass flask as the camera pushes in slowly.',
        ambientSfx: 'soft glass clink',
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
    const wc = sc.narratorLine.split(/\s+/).filter(Boolean).length;
    assert.ok(wc <= 8, `3s clip exceeded 8 words (${wc}): "${sc.narratorLine}"`);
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
        shotType: 'Medium Shot',
        cameraAngle: 'Eye-Level',
        cameraMovement: 'Static',
        locationId: 'ibm',
        startFramePrompt: 'Medium eye-level shot inside a clean shipping office. PS1 retro low-poly 3D. --ar 9:16',
        i2vMotionPrompt: 'The camera remains completely static as dust settles on the crate.',
        ambientSfx: 'quiet office hum',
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
    assert.ok(!/\.\s+[A-Z]/.test(sc.narratorLine), `Cross-sentence merge leaked in: "${sc.narratorLine}"`);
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

console.log('\nAll Text-to-Video pipeline tests passed!');
