import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInitialProjectFromStoryboard,
  buildWordTimingsFromText,
  clampWordCount,
  createDemoStoryboardResult,
  detectSilenceRanges,
  enforceMotionVariety,
  getActiveBeatAtTime,
  getTotalDuration,
  groupWordsForKaraoke,
  springProgress,
  syncTextFromStoryboardPreservingMedia,
} from './blueprintUtils';
import { VideoStudioProjectSchema } from './types';

test('buildInitialProjectFromStoryboard produces a valid Zod-compliant project', () => {
  const demo = createDemoStoryboardResult();
  const project = buildInitialProjectFromStoryboard(demo, { platform: 'TikTok' });
  const parsed = VideoStudioProjectSchema.safeParse(project);
  assert.equal(parsed.success, true, parsed.success ? '' : parsed.error.message);
  assert.equal(project.aspectRatio, '9:16');
  assert.equal(project.stylePreset, 'dark_saas_glass');
  assert.equal(project.beats.length, 6);
  const uniqueTemplates = new Set(project.beats.map((b) => b.template));
  assert.equal(uniqueTemplates.size, 6, `Expected 6 distinct templates, got: ${[...uniqueTemplates].join(', ')}`);
  assert.ok(getTotalDuration(project) > 15);
});

test('enforceMotionVariety prevents 3 identical templates in a row and clamps word counts', () => {
  const demo = createDemoStoryboardResult();
  const project = buildInitialProjectFromStoryboard(demo);
  const repetitive = project.beats.map((b) => ({
    ...b,
    template: 'stripe_revenue' as const,
    headline: 'One two three four five six seven eight nine ten eleven twelve',
    cameraMove: 'zoom_in' as const,
    transition: 'fade' as const,
  }));

  const fixed = enforceMotionVariety(repetitive);
  for (let i = 2; i < fixed.length; i += 1) {
    const threeSame =
      fixed[i].template === fixed[i - 1].template &&
      fixed[i - 1].template === fixed[i - 2].template;
    assert.equal(threeSame, false, `Three identical templates at index ${i}`);
  }
  assert.ok(fixed[0].headline.split(/\s+/).length <= 9);
});

test('clampWordCount strips em dashes and caps words cleanly', () => {
  const out = clampWordCount('Fast launch — zero friction — one clean export tool now', 6);
  assert.equal(out.includes('\u2014'), false);
  assert.ok(out.split(/\s+/).length <= 6);
});

test('buildWordTimingsFromText and groupWordsForKaraoke stay monotonic and within bounds', () => {
  const words = buildWordTimingsFromText('Ship clean videos faster every single week.', 4.0);
  assert.equal(words.length, 7);
  for (let i = 0; i < words.length; i += 1) {
    assert.ok(words[i].startSec >= 0);
    assert.ok(words[i].endSec >= words[i].startSec);
    assert.ok(words[i].endSec <= 4.05);
    if (i > 0) assert.ok(words[i].startSec >= words[i - 1].startSec - 0.001);
  }
  const group = groupWordsForKaraoke(words, 2.0, 3);
  assert.ok(group !== null);
  assert.ok(group.words.length >= 1 && group.words.length <= 3);
  assert.ok(group.activeWordIndex >= 0 && group.activeWordIndex < group.words.length);
});

test('getActiveBeatAtTime resolves beat start, end, and local progress accurately', () => {
  const demo = createDemoStoryboardResult();
  const project = buildInitialProjectFromStoryboard(demo);
  const first = getActiveBeatAtTime(project.beats, 0.5);
  assert.equal(first.index, 0);
  assert.ok(first.localTimeSec > 0 && first.localTimeSec < first.beat.durationSec);

  const last = getActiveBeatAtTime(project.beats, getTotalDuration(project) + 5);
  assert.equal(last.index, project.beats.length - 1);
  assert.equal(last.progress, 1);
});

test('springProgress starts at 0 and settles near 1', () => {
  assert.equal(springProgress(0), 0);
  assert.ok(springProgress(0.15) > 0.5);
  const settled = springProgress(2.0);
  assert.ok(settled > 0.98 && settled <= 1.02);
});

test('detectSilenceRanges finds long silent gaps without false positives on tone', () => {
  const sr = 1000;
  const data = new Float32Array(sr * 3);
  // 0.0..1.0 active tone
  for (let i = 0; i < sr; i += 1) data[i] = Math.sin(i * 0.2) * 0.5;
  // 1.0..2.0 silence (1.0s)
  // 2.0..3.0 active tone
  for (let i = sr * 2; i < sr * 3; i += 1) data[i] = Math.sin(i * 0.2) * 0.5;

  const ranges = detectSilenceRanges(data, sr, 0.02, 0.45);
  assert.equal(ranges.length, 1);
  assert.ok(ranges[0].startSec >= 0.95 && ranges[0].startSec <= 1.08);
  assert.ok(ranges[0].endSec >= 1.95 && ranges[0].endSec <= 2.05);
});

test('syncTextFromStoryboardPreservingMedia updates text while keeping attached media refs', () => {
  const demo = createDemoStoryboardResult();
  const project = buildInitialProjectFromStoryboard(demo);
  project.beats[0].media = {
    mediaId: 'm-123',
    kind: 'image',
    name: 'hero.png',
    mimeType: 'image/png',
    width: 1080,
    height: 1920,
  };
  const updatedDemo = createDemoStoryboardResult();
  updatedDemo.scenes[0].beats[0].textSpan = 'Fresh headline copy synced from storyboard.';

  const synced = syncTextFromStoryboardPreservingMedia(project, updatedDemo);
  assert.equal(synced.beats[0].media?.mediaId, 'm-123');
  assert.ok(synced.beats[0].narration.includes('Fresh headline copy'));
});
