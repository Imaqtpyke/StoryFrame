import test from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from 'fflate';
import { buildInitialProjectFromStoryboard, createDemoStoryboardResult } from './blueprintUtils';
import { buildRemotionBundleFiles, createRemotionProjectZip } from './remotionExport';

test('buildRemotionBundleFiles generates all expected starter files and references remotion-dev/skills', () => {
  const project = buildInitialProjectFromStoryboard(createDemoStoryboardResult(), {
    platform: 'TikTok',
  });
  const files = buildRemotionBundleFiles(project);

  const required = [
    'package.json',
    'src/index.ts',
    'src/Root.tsx',
    'src/Composition.tsx',
    'src/storyboard.json',
    'CLAUDE_CODE_PROMPT.md',
    'README.md',
  ];
  for (const name of required) {
    assert.ok(name in files && files[name].length > 20, `Missing or empty file: ${name}`);
  }

  assert.ok(files['CLAUDE_CODE_PROMPT.md'].includes('remotion-dev/skills'));
  const storyboard = JSON.parse(files['src/storyboard.json']) as {
    width: number;
    height: number;
    fps: number;
    beats: unknown[];
  };
  assert.equal(storyboard.width, 1080);
  assert.equal(storyboard.height, 1920);
  assert.equal(storyboard.fps, 30);
  assert.equal(storyboard.beats.length, project.beats.length);
});

test('createRemotionProjectZip returns a valid zip archive matching bundle files', () => {
  const project = buildInitialProjectFromStoryboard(createDemoStoryboardResult(), {
    aspectRatio: '16:9',
  });
  const zipBytes = createRemotionProjectZip(project);
  assert.ok(zipBytes.length > 500);

  const unpacked = unzipSync(zipBytes);
  assert.ok('src/storyboard.json' in unpacked);
  const storyboard = JSON.parse(strFromU8(unpacked['src/storyboard.json'])) as {
    width: number;
    height: number;
  };
  assert.equal(storyboard.width, 1920);
  assert.equal(storyboard.height, 1080);
});
