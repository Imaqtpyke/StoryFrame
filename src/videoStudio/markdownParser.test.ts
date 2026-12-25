import assert from 'node:assert/strict';
import test from 'node:test';
import { generateProductionMarkdown } from '../services/markdownExport';
import { createDemoStoryboardResult } from './blueprintUtils';
import {
  buildCustomThemeFromColors,
  compactMarkdownForDirector,
  inferSceneMoodFromText,
  inferThemeFromMarkdownOrStyle,
  parseStoryFrameMarkdown,
} from './markdownParser';

test('parseStoryFrameMarkdown parses StoryFrame exported markdown round-trip', () => {
  const demo = createDemoStoryboardResult();
  const md = generateProductionMarkdown(demo, 'short', 'TikTok');
  const parsed = parseStoryFrameMarkdown(md);

  assert.ok(parsed.scenes.length >= 1, 'Expected at least 1 parsed scene');
  const totalBeats = parsed.scenes.reduce((sum, s) => sum + s.beats.length, 0);
  assert.ok(totalBeats >= 1, 'Expected at least 1 parsed beat');
  assert.ok(parsed.styleProfile.artStyle.length > 0, 'Expected art style to be preserved');
  assert.ok(parsed.styleProfile.colorPalette.length > 0, 'Expected color palette to be preserved');
});

test('parseStoryFrameMarkdown handles explicit StoryFrame headings with year stamp and sound cue', () => {
  const md = `# The Deep Sea Discovery

- **Art Style:** Cinematic archival documentary
- **Color Palette:** Deep ocean cyan and slate #38BDF8
- **Lighting:** Moody underwater rim light
- **Era & Setting:** 1977 Pacific Ocean

## Scene 1 (8s)
**Narration:** In 1977, engineers lowered a camera into total darkness.

### Beat 1 (4s)
**Shot Type:** Wide Establishing
**Year Stamp:** 1977
**Sound Cue:** low sonar ping
**Narration:** In 1977, engineers lowered a camera.
**Image Prompt:**
\`\`\`
Submersible lights piercing dark abyssal water, archival film grain
\`\`\`

### Beat 2 (4s)
**Narration:** What they saw broke every biology textbook.
**Image Prompt:**
\`\`\`
Glowing hydrothermal vent chimney surrounded by tube worms
\`\`\`
`;

  const parsed = parseStoryFrameMarkdown(md);
  assert.equal(parsed.title, 'The Deep Sea Discovery');
  assert.equal(parsed.scenes.length, 1);
  assert.equal(parsed.scenes[0].beats.length, 2);
  assert.equal(parsed.scenes[0].beats[0].yearStamp, '1977');
  assert.equal(parsed.scenes[0].beats[0].soundCue, 'low sonar ping');
  assert.equal(parsed.scenes[0].beats[0].shotType, 'Wide Establishing');
  assert.match(parsed.scenes[0].beats[0].imagePrompt, /Submersible lights/i);
});

test('parseStoryFrameMarkdown falls back to paragraphs for plain scripts and rejects empty text', () => {
  assert.throws(() => parseStoryFrameMarkdown('   \n  '), /empty/i);

  const plain = `First paragraph introduces the mystery in vivid detail.

Second paragraph explains how the hidden vault was finally discovered.`;
  const parsed = parseStoryFrameMarkdown(plain);
  assert.equal(parsed.scenes.length, 1);
  assert.equal(parsed.scenes[0].beats.length, 2);
});

test('buildCustomThemeFromColors and inferThemeFromMarkdownOrStyle keep readable contrast', () => {
  const darkTheme = buildCustomThemeFromColors('dark_saas_glass', '#38BDF8', '#091015');
  assert.equal(darkTheme.accent, '#38BDF8');
  assert.equal(darkTheme.ink, '#F5F5F0');

  const lightTheme = buildCustomThemeFromColors('minimal_clean_light', '#0F766E', '#F5F5F0');
  assert.equal(lightTheme.ink, '#121312');

  const fromHex = inferThemeFromMarkdownOrStyle('Palette: obsidian and #EF4444', 'dark_saas_glass');
  assert.equal(fromHex?.accent, '#EF4444');

  const fromKeyword = inferThemeFromMarkdownOrStyle('Ancient brass candle library', 'warm_editorial');
  assert.equal(fromKeyword?.accent, '#E09F5A');
});

test('inferSceneMoodFromText maps atmosphere keywords accurately', () => {
  assert.equal(inferSceneMoodFromText('Heavy rain and thunder over London'), 'rain_streaks');
  assert.equal(inferSceneMoodFromText('Deep space galaxy orbit'), 'starfield');
  assert.equal(inferSceneMoodFromText('Sparks flying inside a volcano forge'), 'sparks');
  assert.equal(inferSceneMoodFromText('Data grid signal across the network'), 'grid_pulse');
  assert.equal(inferSceneMoodFromText('Golden hour sunset over the horizon'), 'horizon_glow');
  assert.equal(inferSceneMoodFromText('Dust floating in an old library'), 'dust_motes');
});

test('compactMarkdownForDirector preserves start and end of oversized markdown', () => {
  const big = 'START_MARKER ' + 'x'.repeat(25000) + ' END_MARKER';
  const compacted = compactMarkdownForDirector(big, 4000);
  assert.ok(compacted.length < 4200);
  assert.ok(compacted.includes('START_MARKER'));
  assert.ok(compacted.includes('END_MARKER'));
  assert.ok(compacted.includes('middle section trimmed'));
});
