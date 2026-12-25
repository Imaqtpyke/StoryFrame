import { z } from 'zod';

export const MOTION_TEMPLATE_IDS = [
  'notification_stack',
  'stripe_revenue',
  'map_stat_counter',
  'checklist_progress',
  'scrolling_mobile',
  'glass_vault_reveal',
  'terminal_typing',
  'comment_follow_cta',
  'full_bleed_media',
  'split_before_after',
  'bold_stat_slam',
  'kinetic_quote',
] as const;

export type MotionTemplateId = (typeof MOTION_TEMPLATE_IDS)[number];

export interface MotionTemplateMeta {
  id: MotionTemplateId;
  label: string;
  pack: 'Promo & UI' | 'Story & Viral';
  description: string;
  defaultSfx: SfxType;
}

export const MOTION_TEMPLATE_CATALOG: MotionTemplateMeta[] = [
  {
    id: 'notification_stack',
    label: 'Notification Stack',
    pack: 'Promo & UI',
    description: 'Layered mobile alert cards snapping in on beat.',
    defaultSfx: 'notification',
  },
  {
    id: 'stripe_revenue',
    label: 'Revenue Alert Card',
    pack: 'Promo & UI',
    description: 'Payout and metric alert card with counting balance.',
    defaultSfx: 'chime',
  },
  {
    id: 'map_stat_counter',
    label: 'Radar Stat Counter',
    pack: 'Promo & UI',
    description: 'Animated pin-grid map with rising regional counter.',
    defaultSfx: 'tick',
  },
  {
    id: 'checklist_progress',
    label: 'Checklist Progress',
    pack: 'Promo & UI',
    description: 'Step-by-step checks with animated progress bar.',
    defaultSfx: 'pop',
  },
  {
    id: 'scrolling_mobile',
    label: 'Mobile Feed Preview',
    pack: 'Promo & UI',
    description: 'Minimal phone bezel with smooth vertical feed scroll.',
    defaultSfx: 'whoosh',
  },
  {
    id: 'glass_vault_reveal',
    label: 'Vault Lock Reveal',
    pack: 'Promo & UI',
    description: 'Frosted lock card unlocking into a bold headline.',
    defaultSfx: 'chime',
  },
  {
    id: 'terminal_typing',
    label: 'Command Log Card',
    pack: 'Promo & UI',
    description: 'Typewriter console lines with blinking caret.',
    defaultSfx: 'tick',
  },
  {
    id: 'comment_follow_cta',
    label: 'Comment & Follow CTA',
    pack: 'Promo & UI',
    description: 'Outro card with comment bubble and follow prompt.',
    defaultSfx: 'pop',
  },
  {
    id: 'full_bleed_media',
    label: 'Full-Bleed Media',
    pack: 'Story & Viral',
    description: 'Full-frame photo or clip with Ken Burns motion.',
    defaultSfx: 'whoosh',
  },
  {
    id: 'split_before_after',
    label: 'Before / After Split',
    pack: 'Story & Viral',
    description: 'Animated divider comparing two states side by side.',
    defaultSfx: 'whoosh',
  },
  {
    id: 'bold_stat_slam',
    label: 'Bold Stat Slam',
    pack: 'Story & Viral',
    description: 'Oversized number or year slamming into center stage.',
    defaultSfx: 'riser',
  },
  {
    id: 'kinetic_quote',
    label: 'Kinetic Quote',
    pack: 'Story & Viral',
    description: 'Editorial pull-quote with staggered word reveal.',
    defaultSfx: 'pop',
  },
];

export const STYLE_PRESET_IDS = [
  'dark_saas_glass',
  'warm_editorial',
  'high_contrast_doc',
  'minimal_clean_light',
] as const;

export type StylePresetId = (typeof STYLE_PRESET_IDS)[number];

export interface StylePresetTokens {
  id: StylePresetId;
  label: string;
  bgBase: string;
  bgGradientA: string;
  bgGradientB: string;
  surface: string;
  surfaceBorder: string;
  ink: string;
  inkMuted: string;
  accent: string;
  accentSoft: string;
  captionActiveBg: string;
  captionActiveInk: string;
  captionInactiveInk: string;
  grainAlpha: number;
  vignetteAlpha: number;
  fontDisplay: string;
  fontBody: string;
  fontMono: string;
}

export const STYLE_PRESETS: Record<StylePresetId, StylePresetTokens> = {
  dark_saas_glass: {
    id: 'dark_saas_glass',
    label: 'Dark Glass',
    bgBase: '#0C0C0B',
    bgGradientA: '#181A18',
    bgGradientB: '#090909',
    surface: 'rgba(24, 24, 22, 0.88)',
    surfaceBorder: 'rgba(255, 255, 255, 0.16)',
    ink: '#F5F5F0',
    inkMuted: '#A8A8A0',
    accent: '#22C55E',
    accentSoft: 'rgba(34, 197, 94, 0.18)',
    captionActiveBg: '#FFFFFF',
    captionActiveInk: '#0C0C0B',
    captionInactiveInk: '#F5F5F0',
    grainAlpha: 0.045,
    vignetteAlpha: 0.42,
    fontDisplay: '"Newsreader", Georgia, "Times New Roman", serif',
    fontBody: '"Inter", system-ui, -apple-system, sans-serif',
    fontMono: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  },
  warm_editorial: {
    id: 'warm_editorial',
    label: 'Warm Editorial',
    bgBase: '#181310',
    bgGradientA: '#2D211A',
    bgGradientB: '#100D0B',
    surface: 'rgba(36, 28, 23, 0.90)',
    surfaceBorder: 'rgba(245, 224, 195, 0.22)',
    ink: '#F8F1E7',
    inkMuted: '#C7B6A2',
    accent: '#E09F5A',
    accentSoft: 'rgba(224, 159, 90, 0.20)',
    captionActiveBg: '#E09F5A',
    captionActiveInk: '#140F0B',
    captionInactiveInk: '#F8F1E7',
    grainAlpha: 0.055,
    vignetteAlpha: 0.46,
    fontDisplay: '"Newsreader", Georgia, "Times New Roman", serif',
    fontBody: '"Inter", system-ui, -apple-system, sans-serif',
    fontMono: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  },
  high_contrast_doc: {
    id: 'high_contrast_doc',
    label: 'Documentary',
    bgBase: '#07080A',
    bgGradientA: '#161B22',
    bgGradientB: '#050607',
    surface: 'rgba(18, 21, 26, 0.92)',
    surfaceBorder: 'rgba(255, 255, 255, 0.20)',
    ink: '#FFFFFF',
    inkMuted: '#AEB6C2',
    accent: '#F59E0B',
    accentSoft: 'rgba(245, 158, 11, 0.18)',
    captionActiveBg: '#F59E0B',
    captionActiveInk: '#07080A',
    captionInactiveInk: '#FFFFFF',
    grainAlpha: 0.06,
    vignetteAlpha: 0.52,
    fontDisplay: '"Newsreader", Georgia, "Times New Roman", serif',
    fontBody: '"Inter", system-ui, -apple-system, sans-serif',
    fontMono: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  },
  minimal_clean_light: {
    id: 'minimal_clean_light',
    label: 'Clean Light',
    bgBase: '#ECEDE8',
    bgGradientA: '#F5F6F2',
    bgGradientB: '#DCDFD7',
    surface: 'rgba(255, 255, 255, 0.92)',
    surfaceBorder: 'rgba(18, 20, 18, 0.14)',
    ink: '#121312',
    inkMuted: '#585B56',
    accent: '#0F766E',
    accentSoft: 'rgba(15, 118, 110, 0.14)',
    captionActiveBg: '#121312',
    captionActiveInk: '#FFFFFF',
    captionInactiveInk: '#1A1C19',
    grainAlpha: 0.025,
    vignetteAlpha: 0.16,
    fontDisplay: '"Newsreader", Georgia, "Times New Roman", serif',
    fontBody: '"Inter", system-ui, -apple-system, sans-serif',
    fontMono: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  },
};

export const BACKDROP_3D_MODES = [
  'none',
  'neon_grid',
  'floating_panels',
  'orbital_rings',
] as const;

export type Backdrop3DMode = (typeof BACKDROP_3D_MODES)[number];

export const CAMERA_MOVES = [
  'zoom_in',
  'zoom_out',
  'pan_left',
  'pan_right',
  'static_drift',
] as const;

export type CameraMove = (typeof CAMERA_MOVES)[number];

export const TRANSITION_TYPES = [
  'whip_left',
  'zoom_cut',
  'fade',
  'slide_up',
] as const;

export type TransitionType = (typeof TRANSITION_TYPES)[number];

export const SFX_TYPES = [
  'none',
  'pop',
  'tick',
  'whoosh',
  'chime',
  'notification',
  'riser',
] as const;

export type SfxType = (typeof SFX_TYPES)[number];

export type AspectRatioMode = '9:16' | '16:9';

export type CaptionStyleMode = 'karaoke_pop' | 'clean_bottom' | 'off';

export type GeminiTtsVoice = 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr';

export const GEMINI_TTS_VOICES: GeminiTtsVoice[] = [
  'Puck',
  'Charon',
  'Kore',
  'Fenrir',
  'Zephyr',
];

export const WordTimestampSchema = z.object({
  word: z.string(),
  startSec: z.number().min(0),
  endSec: z.number().min(0),
});

export type WordTimestamp = z.infer<typeof WordTimestampSchema>;

export const BeatMediaRefSchema = z.object({
  mediaId: z.string(),
  kind: z.enum(['image', 'video']),
  name: z.string(),
  mimeType: z.string(),
  width: z.number().optional(),
  height: z.number().optional(),
  durationSec: z.number().optional(),
  trimStartSec: z.number().min(0).optional(),
  fit: z.enum(['cover', 'contain']).optional(),
});

export type BeatMediaRef = z.infer<typeof BeatMediaRefSchema>;

export const AMBIENT_MUSIC_PRESETS = [
  'none',
  'documentary_pulse',
  'warm_pad',
  'tech_pulse',
] as const;

export type AmbientMusicPreset = (typeof AMBIENT_MUSIC_PRESETS)[number];

export const SCENE_MOOD_LAYERS = [
  'none',
  'dust_motes',
  'rain_streaks',
  'sparks',
  'horizon_glow',
  'starfield',
  'grid_pulse',
] as const;

export type SceneMoodLayer = (typeof SCENE_MOOD_LAYERS)[number];

export const BEAT_AGENT_STATUSES = [
  'idle',
  'analyzing',
  'audio',
  'subtitles',
  'ready',
  'failed',
] as const;

export type BeatAgentStatus = (typeof BEAT_AGENT_STATUSES)[number];

export const CustomThemeColorsSchema = z.object({
  bgBase: z.string(),
  bgGradientA: z.string(),
  bgGradientB: z.string(),
  accent: z.string(),
  accentSoft: z.string(),
  ink: z.string(),
  inkMuted: z.string(),
  surface: z.string(),
  surfaceBorder: z.string(),
});

export type CustomThemeColors = z.infer<typeof CustomThemeColorsSchema>;

export const BeatAudioRefSchema = z.object({
  mediaId: z.string(),
  name: z.string(),
  mimeType: z.string(),
  durationSec: z.number().min(0.1),
  source: z.enum(['tts', 'upload']),
});

export type BeatAudioRef = z.infer<typeof BeatAudioRefSchema>;

export const AgentRunConfigSchema = z.object({
  generateAudio: z.boolean(),
  generateSubtitles: z.boolean(),
  captionStyle: z.enum(['karaoke_pop', 'clean_bottom', 'off']),
  ttsVoice: z.enum(['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr']),
  ambientMusicPreset: z.enum(AMBIENT_MUSIC_PRESETS),
  sfxEnabled: z.boolean(),
  autoExport: z.boolean(),
  paceDelayMs: z.number().min(0).max(5000),
});

export type AgentRunConfig = z.infer<typeof AgentRunConfigSchema>;

export const VideoStudioBeatSchema = z.object({
  id: z.string(),
  sceneIndex: z.number().int().min(1),
  beatIndex: z.number().int().min(1),
  durationSec: z.number().min(1).max(20),
  template: z.enum(MOTION_TEMPLATE_IDS),
  headline: z.string(),
  subline: z.string(),
  statValue: z.string().optional(),
  statLabel: z.string().optional(),
  items: z.array(z.string()).max(5),
  narration: z.string(),
  captionWords: z.array(WordTimestampSchema),
  cameraMove: z.enum(CAMERA_MOVES),
  transition: z.enum(TRANSITION_TYPES),
  backdrop3D: z.enum(BACKDROP_3D_MODES),
  sceneMood: z.enum(SCENE_MOOD_LAYERS).optional(),
  sfx: z.enum(SFX_TYPES),
  sfxOffsetSec: z.number().min(0).max(2).optional(),
  accentOverride: z.string().optional(),
  media: BeatMediaRefSchema.optional(),
  audio: BeatAudioRefSchema.optional(),
  agentStatus: z.enum(BEAT_AGENT_STATUSES).optional(),
  agentError: z.string().optional(),
  promptHint: z.string().optional(),
  yearStamp: z.string().optional(),
  soundCue: z.string().optional(),
  shotType: z.string().optional(),
});

export type VideoStudioBeat = z.infer<typeof VideoStudioBeatSchema>;

export const AudioTrackRefSchema = z.object({
  mediaId: z.string(),
  name: z.string(),
  mimeType: z.string(),
  durationSec: z.number().min(0),
  volume: z.number().min(0).max(1.5),
  muted: z.boolean(),
});

export type AudioTrackRef = z.infer<typeof AudioTrackRefSchema>;

export const VideoStudioProjectSchema = z.object({
  id: z.string(),
  storyboardId: z.string(),
  title: z.string(),
  aspectRatio: z.enum(['9:16', '16:9']),
  fps: z.literal(30),
  stylePreset: z.enum(STYLE_PRESET_IDS),
  customTheme: CustomThemeColorsSchema.optional(),
  captionStyle: z.enum(['karaoke_pop', 'clean_bottom', 'off']),
  captionWordsPerGroup: z.number().int().min(2).max(4),
  sfxEnabled: z.boolean(),
  sfxVolume: z.number().min(0).max(1),
  ambientMusicPreset: z.enum(AMBIENT_MUSIC_PRESETS).optional(),
  ambientMusicVolume: z.number().min(0).max(1).optional(),
  musicDucking: z.boolean(),
  filmGrain: z.boolean(),
  showSafeZone: z.boolean(),
  ttsVoice: z.enum(['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr']),
  voiceover: AudioTrackRefSchema.optional(),
  music: AudioTrackRefSchema.optional(),
  beats: z.array(VideoStudioBeatSchema).min(1),
  updatedAt: z.number(),
  blueprintSource: z.enum(['deterministic', 'gemini']).optional(),
  sourceMarkdown: z.string().optional(),
  agentConfig: AgentRunConfigSchema.optional(),
});

export type VideoStudioProject = z.infer<typeof VideoStudioProjectSchema>;

// Compact schema sent to Gemini when planning a blueprint (no binary refs)
export const PlannedBeatSchema = z.object({
  sceneIndex: z.number().int().min(1),
  beatIndex: z.number().int().min(1),
  durationSec: z.number().min(1).max(12),
  template: z.enum(MOTION_TEMPLATE_IDS),
  headline: z.string().max(120),
  subline: z.string().max(220),
  statValue: z.string().max(24).optional(),
  statLabel: z.string().max(48).optional(),
  items: z.array(z.string().max(80)).max(5).optional(),
  cameraMove: z.enum(CAMERA_MOVES),
  transition: z.enum(TRANSITION_TYPES),
  backdrop3D: z.enum(BACKDROP_3D_MODES).optional(),
  sceneMood: z.enum(SCENE_MOOD_LAYERS).optional(),
  sfx: z.enum(SFX_TYPES),
  yearStamp: z.string().max(20).optional(),
});

export const PlannedBlueprintSchema = z.object({
  stylePreset: z.enum(STYLE_PRESET_IDS),
  accentHex: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  bgBaseHex: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  beats: z.array(PlannedBeatSchema).min(1),
});

export type PlannedBlueprint = z.infer<typeof PlannedBlueprintSchema>;

export const AlignedTimestampResponseSchema = z.object({
  words: z.array(
    z.object({
      word: z.string().min(1),
      startSec: z.number().min(0),
      endSec: z.number().min(0),
    })
  ),
  beatSplits: z
    .array(
      z.object({
        beatIndex: z.number().int().min(1),
        startSec: z.number().min(0),
        endSec: z.number().min(0),
      })
    )
    .optional(),
});

export type ExportResolutionPreset = '720p' | '1080p';

export interface ExportCapabilities {
  webCodecsSupported: boolean;
  canEncodeH264: boolean;
  canEncodeVp9: boolean;
  canEncodeAac: boolean;
  canEncodeOpus: boolean;
  recommendedFormat: 'mp4' | 'webm' | 'unsupported';
  message: string;
}

export interface ExportProgress {
  phase: 'preparing' | 'audio' | 'rendering' | 'finalizing' | 'done' | 'cancelled' | 'error';
  currentFrame: number;
  totalFrames: number;
  percent: number;
  etaSec: number | null;
  message: string;
}
