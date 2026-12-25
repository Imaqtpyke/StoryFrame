import type { Beat, Scene, StoryGenerationResult, StyleProfile } from '../types';
import { STYLE_PRESETS, type CustomThemeColors, type SceneMoodLayer, type StylePresetId } from './types';

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const clean = hex.trim().replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${[clamp(r), clamp(g), clamp(b)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function shiftBrightness(hex: string, delta: number): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  return rgbToHex(rgb.r + delta, rgb.g + delta, rgb.b + delta);
}

function luminance(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0.1;
  return (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255;
}

/**
 * Builds a custom story-matched color theme from an accent and/or base hex color
 * while preserving readable foreground contrast.
 */
export function buildCustomThemeFromColors(
  basePresetId: StylePresetId,
  accentHex?: string,
  bgBaseHex?: string
): CustomThemeColors {
  const base = STYLE_PRESETS[basePresetId] || STYLE_PRESETS.dark_saas_glass;
  const safeAccent = accentHex && /^#[0-9a-fA-F]{6}$/.test(accentHex) ? accentHex : base.accent;
  const safeBg = bgBaseHex && /^#[0-9a-fA-F]{6}$/.test(bgBaseHex) ? bgBaseHex : base.bgBase;
  const isLight = luminance(safeBg) > 0.62;
  const acRgb = hexToRgb(safeAccent) || { r: 34, g: 197, b: 94 };

  return {
    bgBase: safeBg,
    bgGradientA: isLight ? shiftBrightness(safeBg, 10) : shiftBrightness(safeBg, 18),
    bgGradientB: isLight ? shiftBrightness(safeBg, -18) : shiftBrightness(safeBg, -8),
    accent: safeAccent,
    accentSoft: `rgba(${acRgb.r}, ${acRgb.g}, ${acRgb.b}, ${isLight ? '0.14' : '0.20'})`,
    ink: isLight ? '#121312' : '#F5F5F0',
    inkMuted: isLight ? '#555852' : '#B2B2AA',
    surface: isLight ? 'rgba(255, 255, 255, 0.90)' : 'rgba(20, 20, 19, 0.88)',
    surfaceBorder: isLight ? 'rgba(18, 20, 18, 0.14)' : 'rgba(255, 255, 255, 0.16)',
  };
}

const KEYWORD_ACCENT_MAP: Array<{ pattern: RegExp; accent: string; bg: string }> = [
  { pattern: /\b(crimson|blood|danger|horror|warning|mars|lava|fire|ember)\b/i, accent: '#EF4444', bg: '#140B0B' },
  { pattern: /\b(gold|amber|brass|copper|vintage|antique|candle|parchment|sepia)\b/i, accent: '#E09F5A', bg: '#16110D' },
  { pattern: /\b(cyan|ice|arctic|ocean|sea|submarine|neon|cyber|hologram)\b/i, accent: '#38BDF8', bg: '#091015' },
  { pattern: /\b(teal|turquoise|science|medical|lab|biology|mint)\b/i, accent: '#14B8A6', bg: '#081211' },
  { pattern: /\b(emerald|forest|jungle|nature|money|revenue|stripe|growth)\b/i, accent: '#22C55E', bg: '#0B100D' },
  { pattern: /\b(yellow|solar|sun|electric|desert|sand|history|documentary)\b/i, accent: '#F59E0B', bg: '#12100A' },
];

export function inferThemeFromMarkdownOrStyle(
  text: string,
  basePresetId: StylePresetId
): CustomThemeColors | undefined {
  const explicitHex = text.match(/#[0-9a-fA-F]{6}\b/);
  if (explicitHex) {
    return buildCustomThemeFromColors(basePresetId, explicitHex[0]);
  }
  for (const entry of KEYWORD_ACCENT_MAP) {
    if (entry.pattern.test(text)) {
      return buildCustomThemeFromColors(basePresetId, entry.accent, entry.bg);
    }
  }
  return undefined;
}

export function inferSceneMoodFromText(text: string): SceneMoodLayer {
  const lower = (text || '').toLowerCase();
  if (/\b(rain|storm|downpour|drizzle|thunder|wet|monsoon)\b/.test(lower)) return 'rain_streaks';
  if (/\b(space|orbit|galaxy|star|moon|planet|cosmos|night sky|astronom)\b/.test(lower)) return 'starfield';
  if (/\b(fire|spark|ember|explosion|forge|weld|volcan|lava|furnace|lightning)\b/.test(lower)) return 'sparks';
  if (/\b(dust|attic|museum|sunbeam|library|archive|tomb|desert|ruins|fog|smoke)\b/.test(lower)) return 'dust_motes';
  if (/\b(code|grid|matrix|network|server|data|cyber|algorithm|radar|signal)\b/.test(lower)) return 'grid_pulse';
  if (/\b(sunrise|sunset|dawn|horizon|sky|ocean|golden hour|morning|glow)\b/.test(lower)) return 'horizon_glow';
  return 'dust_motes';
}

function extractField(block: string, label: string): string {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const bulletRegex = new RegExp(`^\\s*[-*]?\\s*\\*\\*${escaped}:\\*\\*\\s*(.+)$`, 'im');
  const match = block.match(bulletRegex);
  if (match) return match[1].trim();
  const plainRegex = new RegExp(`^\\s*${escaped}:\\s*(.+)$`, 'im');
  const plain = block.match(plainRegex);
  return plain ? plain[1].trim() : '';
}

function extractCodeBlockAfter(block: string, labelPattern: RegExp): string {
  const match = labelPattern.exec(block);
  if (!match) return '';
  const tail = block.slice(match.index + match[0].length);
  const fenced = tail.match(/```(?:[a-zA-Z]*)\n([\s\S]*?)```/);
  return fenced ? fenced[1].trim() : '';
}

/**
 * Parses a StoryFrame Markdown storyboard (.md) back into a structured StoryGenerationResult
 * so the autonomous Video Agent can read imported .md files the same way as live results.
 */
export function parseStoryFrameMarkdown(markdown: string): StoryGenerationResult {
  const raw = (markdown || '').replace(/\r\n/g, '\n').trim();
  if (!raw) {
    throw new Error('Markdown file is empty.');
  }

  const titleMatch = raw.match(/^#\s+(.+)$/m);
  const title = (titleMatch?.[1] || 'Imported Storyboard')
    .replace(/\bStoryboard\b/i, '')
    .replace(/[-:]+\s*$/, '')
    .trim() || 'Imported Storyboard';

  const artStyle = extractField(raw, 'Art Style') || extractField(raw, 'Style') || 'Editorial dark glass';
  const colorPalette = extractField(raw, 'Color Palette') || extractField(raw, 'Palette') || 'Obsidian and alabaster';
  const lighting = extractField(raw, 'Lighting') || 'Soft directional lighting';
  const eraAndSetting = extractField(raw, 'Era & Setting') || extractField(raw, 'Setting') || 'Contemporary';

  const modeRaw = extractField(raw, 'Mode').toLowerCase();
  const isVideo = /\bvideo\b|\bi2v\b|\bclip\b/.test(modeRaw) || /i2v\s*motion/i.test(raw);
  const aspectText = extractField(raw, 'Aspect Ratio') || extractField(raw, 'Platform') || '';
  const styleProfile: StyleProfile = {
    artStyle,
    colorPalette,
    lighting,
    eraAndSetting,
  };

  // Extract scenes via "## Scene N" headings
  const sceneHeadingRegex = /^##\s+(?:Scene|Clip)\s+(\d+|[IVXLCDM]+)\b.*$/gim;
  const sceneMatches = Array.from(raw.matchAll(sceneHeadingRegex));
  const scenes: Scene[] = [];

  const parseRomanOrNum = (token: string, fallback: number): number => {
    const asNum = Number(token);
    if (Number.isFinite(asNum) && asNum > 0) return Math.floor(asNum);
    const map: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100 };
    let total = 0;
    const upper = token.toUpperCase();
    for (let i = 0; i < upper.length; i += 1) {
      const val = map[upper[i]] || 0;
      const next = map[upper[i + 1]] || 0;
      total += val < next ? -val : val;
    }
    return total > 0 ? total : fallback;
  };

  if (sceneMatches.length > 0) {
    sceneMatches.forEach((m, sIdx) => {
      const start = m.index ?? 0;
      const end = sIdx + 1 < sceneMatches.length ? (sceneMatches[sIdx + 1].index ?? raw.length) : raw.length;
      const section = raw.slice(start, end);
      const sceneNum = parseRomanOrNum(m[1], sIdx + 1);
      const headerDurMatch = m[0].match(/(\d+(?:\.\d+)?)\s*s\b/i);
      const sceneDur = headerDurMatch ? Number(headerDurMatch[1]) : 4;
      const narratorLine =
        extractField(section, 'Narration') ||
        extractField(section, 'Voiceover') ||
        extractField(section, 'Line') ||
        '';

      // Extract beats via "### Beat N" or "#### Beat N" headings inside the scene
      const beatRegex = /^#{3,4}\s+(?:Beat|Shot|Clip)\s+(\d+)\b.*$/gim;
      const beatMatches = Array.from(section.matchAll(beatRegex));
      const beats: Beat[] = [];

      if (beatMatches.length > 0) {
        beatMatches.forEach((bm, bIdx) => {
          const bStart = bm.index ?? 0;
          const bEnd = bIdx + 1 < beatMatches.length ? (beatMatches[bIdx + 1].index ?? section.length) : section.length;
          const bBlock = section.slice(bStart, bEnd);
          const beatNum = Number(bm[1]) || bIdx + 1;
          const bDurMatch = bm[0].match(/(\d+(?:\.\d+)?)\s*s\b/i) || bBlock.match(/Duration:\*?\*?\s*(\d+(?:\.\d+)?)\s*s/i);
          const estSec = bDurMatch ? Math.max(1.5, Math.min(12, Number(bDurMatch[1]))) : Math.max(2, sceneDur / beatMatches.length);
          const textSpan =
            extractField(bBlock, 'Voiceover') ||
            extractField(bBlock, 'Text') ||
            extractField(bBlock, 'Narration') ||
            extractField(bBlock, 'Script') ||
            bBlock.match(/>\s*"?([^"\n]+)"?/)?.[1]?.trim() ||
            narratorLine ||
            `Beat ${beatNum}`;
          const promptFromFence =
            extractCodeBlockAfter(bBlock, /Image Prompt|Motion Prompt|Start Frame Prompt|Prompt/i) ||
            extractField(bBlock, 'Image Prompt') ||
            extractField(bBlock, 'Start Frame Prompt') ||
            '';
          const shotType = extractField(bBlock, 'Shot Type') || extractField(bBlock, 'Framing') || undefined;
          const cameraAngle = extractField(bBlock, 'Camera Angle') || undefined;
          const cameraMovement = extractField(bBlock, 'Camera Movement') || undefined;
          const yearStamp = extractField(bBlock, 'Year Stamp') || extractField(bBlock, 'Title Card') || undefined;
          const soundCue = extractField(bBlock, 'Sound Cue') || extractField(bBlock, 'Audio') || undefined;

          beats.push({
            beatIndex: beatNum,
            textSpan: textSpan.replace(/^["']|["']$/g, '').trim(),
            imagePrompt: promptFromFence || textSpan,
            estimatedSeconds: Number(estSec.toFixed(2)),
            shotType,
            cameraAngle,
            cameraMovement,
            yearStamp,
            soundCue,
          });
        });
      } else {
        const promptFallback =
          extractCodeBlockAfter(section, /Image Prompt|Motion Prompt|Start Frame Prompt|Prompt/i) ||
          narratorLine ||
          title;
        const cleanLine = narratorLine || section.replace(/^#.*$/gm, '').replace(/```[\s\S]*?```/g, '').trim().split('\n').filter(Boolean)[0] || title;
        beats.push({
          beatIndex: 1,
          textSpan: cleanLine.slice(0, 260),
          imagePrompt: promptFallback,
          estimatedSeconds: Math.max(2, Math.min(10, sceneDur)),
          yearStamp: extractField(section, 'Year Stamp') || undefined,
          soundCue: extractField(section, 'Sound Cue') || undefined,
        });
      }

      scenes.push({
        index: sceneNum,
        narratorLine: narratorLine || beats.map((b) => b.textSpan).join(' '),
        estimatedSeconds: beats.reduce((sum, b) => sum + b.estimatedSeconds, 0),
        beats,
      });
    });
  } else {
    // Generic markdown / plain script fallback: split non-empty paragraphs into beats
    const paragraphs = raw
      .replace(/```[\s\S]*?```/g, '')
      .split(/\n{2,}/)
      .map((p) => p.replace(/^#+\s*/, '').replace(/^[-*]\s+/, '').trim())
      .filter((p) => p.length > 8)
      .slice(0, 18);

    if (paragraphs.length === 0) {
      throw new Error('No scenes or narration lines were found in that Markdown file.');
    }

    scenes.push({
      index: 1,
      narratorLine: paragraphs.join(' '),
      estimatedSeconds: paragraphs.length * 3.5,
      beats: paragraphs.map((line, i) => ({
        beatIndex: i + 1,
        textSpan: line.slice(0, 280),
        imagePrompt: line.slice(0, 280),
        estimatedSeconds: 3.5,
      })),
    });
  }

  const totalDurationSeconds = Number(
    scenes.reduce((sum, s) => sum + s.beats.reduce((bs, b) => bs + b.estimatedSeconds, 0), 0).toFixed(2)
  );

  return {
    title,
    totalDurationSeconds: Math.max(3, totalDurationSeconds),
    styleProfile,
    characterSheet: {},
    locationSheet: {},
    scenes,
    generationMode: isVideo ? 'video' : 'image',
    autoSubtitles: /auto\s*subtitles.*?(on|enabled|true|yes)/i.test(raw) ? true : undefined,
    assumptions: aspectText ? [`Imported aspect/platform hint: ${aspectText}`] : [],
  };
}

/**
 * Truncates long markdown safely while keeping Story Bible / Style Profile header
 * and all beat blocks readable for the free-tier Gemini Flash Lite director.
 */
export function compactMarkdownForDirector(markdown: string, maxChars = 18000): string {
  const clean = (markdown || '').trim();
  if (clean.length <= maxChars) return clean;
  const head = clean.slice(0, Math.round(maxChars * 0.45));
  const tail = clean.slice(clean.length - Math.round(maxChars * 0.5));
  return `${head}\n\n[...middle section trimmed for prompt budget...]\n\n${tail}`;
}
