import assert from 'node:assert/strict';
import { hasInvalidSplitEnding } from '../services/beatSplitting';
import { normalizeCompactBible } from '../services/imageStoryboardPipeline';
import { planNarrationClips } from '../services/pipeline/lockSanitizers';
import { buildSceneStateGraph } from '../services/pipeline/sceneStateGraph';
import { formatEntityDisplayName } from '../services/textSanitizers';
import {
  findVideoContinuityIssues,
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
  assert.ok(!beat.i2vMotionPrompt?.includes('--ar'), 'Motion prompt must not contain --ar');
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
  assert.ok(silentScenes[0].beats[0].i2vMotionPrompt?.endsWith('no spoken dialogue.'));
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

console.log('\nAll Text-to-Video pipeline tests passed!');
