import assert from 'node:assert/strict';
import { hasInvalidSplitEnding } from '../services/beatSplitting';
import {
  buildSubtitleStyleSpec,
  extractExplicitYearStamp,
  normalizeCompactBible,
  stripPromptMetaLeaksAndIds,
} from '../services/imageStoryboardPipeline';
import { planNarrationClips } from '../services/pipeline/lockSanitizers';
import { buildSceneStateGraph } from '../services/pipeline/sceneStateGraph';
import { formatEntityDisplayName } from '../services/textSanitizers';
import { generateProductionMarkdown } from '../services/markdownExport';
import {
  buildVideoBatchPrompt,
  buildVideoPolishPrompt,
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
          startFramePrompt: `${idx % 2 === 0 ? 'Close-up high-angle' : 'Medium eye-level'} shot of brass gears inside a wooden harbor workshop, painterly oil illustration. --ar 9:16`,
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
        bt.i2vMotionPrompt?.endsWith(' --ar 9:16'),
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
  const batchPrompt = buildVideoBatchPrompt({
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
  assert.ok(batchPrompt.includes('SPEAKER & EMOTION TRACKING:'));
  assert.ok(batchPrompt.includes('IDIOMATIC ACTIONS & PROP STATES:'));
  assert.ok(batchPrompt.includes('LOCATION CONTINUITY:'));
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

  const batchPrompt = buildVideoBatchPrompt({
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
  assert.ok(batchPrompt.includes('NEVER teleport'));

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

console.log('\nAll Text-to-Video pipeline tests passed!');
