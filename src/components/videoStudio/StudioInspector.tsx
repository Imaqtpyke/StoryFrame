import React, { useState } from 'react';
import {
  Sparkles,
  Upload,
  Trash2,
  Volume2,
  RefreshCw,
  Download,
  HardDrive,
  Mic,
  X,
} from 'lucide-react';
import { formatBytes } from '../../videoStudio/blueprintUtils';
import { playSfxPreview } from '../../videoStudio/sfxEngine';
import {
  AMBIENT_MUSIC_PRESETS,
  BACKDROP_3D_MODES,
  CAMERA_MOVES,
  GEMINI_TTS_VOICES,
  MOTION_TEMPLATE_CATALOG,
  SCENE_MOOD_LAYERS,
  SFX_TYPES,
  STYLE_PRESETS,
  TRANSITION_TYPES,
  type AmbientMusicPreset,
  type Backdrop3DMode,
  type CameraMove,
  type CaptionStyleMode,
  type GeminiTtsVoice,
  type MotionTemplateId,
  type SceneMoodLayer,
  type SfxType,
  type StylePresetId,
  type TransitionType,
  type VideoStudioBeat,
  type VideoStudioProject,
} from '../../videoStudio/types';

type InspectorTab = 'visual' | 'captions' | 'audio';

interface StudioInspectorProps {
  project: VideoStudioProject;
  beat: VideoStudioBeat;
  beatIndex: number;
  storageBytes: number;
  storageMediaCount: number;
  hasStoryboardSource: boolean;
  isBusyTts: boolean;
  isBusyAlign: boolean;
  isBusyBeatAudio?: boolean;
  onUpdateProject: (patch: Partial<VideoStudioProject>) => void;
  onUpdateBeat: (index: number, patch: Partial<VideoStudioBeat>) => void;
  onUploadBeatMedia: (index: number, file: File) => void;
  onClearBeatMedia: (index: number) => void;
  onRegenerateBeatAudio?: (index: number) => void;
  onClearBeatAudio?: (index: number) => void;
  onUploadVoiceover: (file: File) => void;
  onClearVoiceover: () => void;
  onGenerateTts: () => void;
  onAlignTimestamps: () => void;
  onUploadMusic: (file: File) => void;
  onClearMusic: () => void;
  onSyncTextFromStoryboard: () => void;
  onDownloadRemotionBundle: () => void;
  onClearStudioStorage: () => void;
  onCloseDrawer?: () => void;
}

const BACKDROP_LABELS: Record<Backdrop3DMode, string> = {
  none: 'Off',
  neon_grid: '3D Grid',
  floating_panels: 'Floating Panels',
  orbital_rings: 'Orbital Rings',
};

const CAMERA_LABELS: Record<CameraMove, string> = {
  zoom_in: 'Zoom In',
  zoom_out: 'Zoom Out',
  pan_left: 'Pan Left',
  pan_right: 'Pan Right',
  static_drift: 'Gentle Drift',
};

const TRANSITION_LABELS: Record<TransitionType, string> = {
  whip_left: 'Whip Left',
  zoom_cut: 'Zoom Cut',
  fade: 'Fade',
  slide_up: 'Slide Up',
};

const SFX_LABELS: Record<SfxType, string> = {
  none: 'None',
  pop: 'Pop',
  tick: 'Tick',
  whoosh: 'Whoosh',
  chime: 'Chime',
  notification: 'Alert Ping',
  riser: 'Bass Riser',
};

const SCENE_MOOD_LABELS: Record<SceneMoodLayer, string> = {
  none: 'None',
  dust_motes: 'Dust Motes',
  rain_streaks: 'Rain Streaks',
  sparks: 'Sparks',
  horizon_glow: 'Horizon Glow',
  starfield: 'Starfield',
  grid_pulse: 'Grid Pulse',
};

const AMBIENT_MUSIC_LABELS: Record<AmbientMusicPreset, string> = {
  none: 'Off',
  documentary_pulse: 'Documentary Pulse',
  warm_pad: 'Warm Pad',
  tech_pulse: 'Tech Pulse',
};

export const StudioInspector: React.FC<StudioInspectorProps> = ({
  project,
  beat,
  beatIndex,
  storageBytes,
  storageMediaCount,
  hasStoryboardSource,
  isBusyTts,
  isBusyAlign,
  isBusyBeatAudio = false,
  onUpdateProject,
  onUpdateBeat,
  onUploadBeatMedia,
  onClearBeatMedia,
  onRegenerateBeatAudio,
  onClearBeatAudio,
  onUploadVoiceover,
  onClearVoiceover,
  onGenerateTts,
  onAlignTimestamps,
  onUploadMusic,
  onClearMusic,
  onSyncTextFromStoryboard,
  onDownloadRemotionBundle,
  onClearStudioStorage,
  onCloseDrawer,
}) => {
  const [tab, setTab] = useState<InspectorTab>('visual');

  const inputClass =
    'w-full px-2.5 py-1.5 bg-[#0C0C0B] border border-white/14 focus:border-white/45 rounded-[4px] text-xs text-[#F5F5F0] placeholder:text-[#70706A] focus:outline-none';
  const labelClass = 'block text-[11px] font-medium text-[#B8B8B2] mb-1';

  return (
    <div className="flex flex-col h-full bg-[#10100F] border-l border-white/10">
      <div className="flex items-center justify-between border-b border-white/10 px-2 pt-2 shrink-0">
        <div className="flex items-center gap-1" role="tablist" aria-label="Inspector sections">
          {(['visual', 'captions', 'audio'] as InspectorTab[]).map((t) => {
            const active = tab === t;
            const title = t === 'visual' ? 'Visual' : t === 'captions' ? 'Captions' : 'Audio';
            return (
              <button
                key={t}
                type="button"
                role="tab"
                data-testid={`inspector-tab-${t}`}
                aria-selected={active}
                onClick={() => setTab(t)}
                className={`px-3 py-2 text-xs font-display font-medium border-b-2 transition-colors cursor-pointer ${
                  active
                    ? 'border-white text-white'
                    : 'border-transparent text-[#9C9C96] hover:text-[#E0E0DA]'
                }`}
              >
                {title}
              </button>
            );
          })}
        </div>
        {onCloseDrawer && (
          <button
            type="button"
            onClick={onCloseDrawer}
            aria-label="Close inspector"
            className="p-1.5 mb-1 text-[#9C9C96] hover:text-white rounded-[4px] hover:bg-white/5 cursor-pointer"
          >
            <X size={16} />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {tab === 'visual' && (
          <>
            <div>
              <label htmlFor="studio-style-preset" className={labelClass}>
                Style Preset
              </label>
              <div className="grid grid-cols-2 gap-1.5" id="studio-style-preset">
                {(Object.keys(STYLE_PRESETS) as StylePresetId[]).map((presetId) => {
                  const preset = STYLE_PRESETS[presetId];
                  const active = project.stylePreset === presetId;
                  return (
                    <button
                      key={presetId}
                      type="button"
                      onClick={() => onUpdateProject({ stylePreset: presetId })}
                      className={`px-2.5 py-1.5 text-left text-xs rounded-[4px] border transition-colors cursor-pointer flex items-center gap-2 ${
                        active
                          ? 'bg-[#1D1D1A] border-white/45 text-white'
                          : 'bg-[#121211] border-white/10 text-[#B8B8B2] hover:border-white/25'
                      }`}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-[2px] border border-white/25 shrink-0"
                        style={{ backgroundColor: preset.accent }}
                      />
                      <span className="truncate">{preset.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label htmlFor="studio-template-select" className={labelClass}>
                Beat {beatIndex + 1} Template
              </label>
              <select
                id="studio-template-select"
                data-testid="studio-template-select"
                value={beat.template}
                onChange={(e) =>
                  onUpdateBeat(beatIndex, { template: e.target.value as MotionTemplateId })
                }
                className={inputClass}
              >
                <optgroup label="Promo & UI">
                  {MOTION_TEMPLATE_CATALOG.filter((t) => t.pack === 'Promo & UI').map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Story & Viral">
                  {MOTION_TEMPLATE_CATALOG.filter((t) => t.pack === 'Story & Viral').map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="studio-backdrop-select" className={labelClass}>
                  3D Backdrop
                </label>
                <select
                  id="studio-backdrop-select"
                  data-testid="studio-backdrop-select"
                  value={beat.backdrop3D}
                  onChange={(e) =>
                    onUpdateBeat(beatIndex, { backdrop3D: e.target.value as Backdrop3DMode })
                  }
                  className={inputClass}
                >
                  {BACKDROP_3D_MODES.map((mode) => (
                    <option key={mode} value={mode}>
                      {BACKDROP_LABELS[mode]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="studio-scene-mood-select" className={labelClass}>
                  Scene Atmosphere
                </label>
                <select
                  id="studio-scene-mood-select"
                  data-testid="studio-scene-mood-select"
                  value={beat.sceneMood ?? 'none'}
                  onChange={(e) =>
                    onUpdateBeat(beatIndex, { sceneMood: e.target.value as SceneMoodLayer })
                  }
                  className={inputClass}
                >
                  {SCENE_MOOD_LAYERS.map((mood) => (
                    <option key={mood} value={mood}>
                      {SCENE_MOOD_LABELS[mood]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="studio-headline-input" className={labelClass}>
                Headline
              </label>
              <input
                id="studio-headline-input"
                type="text"
                value={beat.headline}
                onChange={(e) => onUpdateBeat(beatIndex, { headline: e.target.value })}
                placeholder="Short punchy headline"
                className={inputClass}
              />
            </div>

            <div>
              <label htmlFor="studio-subline-input" className={labelClass}>
                Subline (Optional)
              </label>
              <textarea
                id="studio-subline-input"
                rows={2}
                value={beat.subline}
                onChange={(e) => onUpdateBeat(beatIndex, { subline: e.target.value })}
                placeholder="Supporting context line"
                className={inputClass}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="studio-stat-input" className={labelClass}>
                  Highlight Number
                </label>
                <input
                  id="studio-stat-input"
                  type="text"
                  value={beat.statValue || ''}
                  onChange={(e) => onUpdateBeat(beatIndex, { statValue: e.target.value })}
                  placeholder="$14,820"
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="studio-stat-label" className={labelClass}>
                  Number Label
                </label>
                <input
                  id="studio-stat-label"
                  type="text"
                  value={beat.statLabel || ''}
                  onChange={(e) => onUpdateBeat(beatIndex, { statLabel: e.target.value })}
                  placeholder="Monthly Revenue"
                  className={inputClass}
                />
              </div>
            </div>

            <div>
              <label htmlFor="studio-items-input" className={labelClass}>
                Card Lines (one per line)
              </label>
              <textarea
                id="studio-items-input"
                rows={3}
                value={beat.items.join('\n')}
                onChange={(e) =>
                  onUpdateBeat(beatIndex, {
                    items: e.target.value
                      .split('\n')
                      .slice(0, 5),
                  })
                }
                placeholder="First alert or step"
                className={inputClass}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="studio-camera-select" className={labelClass}>
                  Camera Move
                </label>
                <select
                  id="studio-camera-select"
                  value={beat.cameraMove}
                  onChange={(e) =>
                    onUpdateBeat(beatIndex, { cameraMove: e.target.value as CameraMove })
                  }
                  className={inputClass}
                >
                  {CAMERA_MOVES.map((move) => (
                    <option key={move} value={move}>
                      {CAMERA_LABELS[move]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="studio-transition-select" className={labelClass}>
                  Transition
                </label>
                <select
                  id="studio-transition-select"
                  value={beat.transition}
                  onChange={(e) =>
                    onUpdateBeat(beatIndex, { transition: e.target.value as TransitionType })
                  }
                  className={inputClass}
                >
                  {TRANSITION_TYPES.map((tr) => (
                    <option key={tr} value={tr}>
                      {TRANSITION_LABELS[tr]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="pt-2 border-t border-white/10 space-y-2">
              <div className="flex items-center justify-between">
                <span className={labelClass + ' mb-0'}>Beat Media</span>
                {beat.media && (
                  <button
                    type="button"
                    onClick={() => onClearBeatMedia(beatIndex)}
                    className="inline-flex items-center gap-1 text-[11px] text-red-300 hover:text-red-200 cursor-pointer"
                  >
                    <Trash2 size={11} />
                    <span>Remove</span>
                  </button>
                )}
              </div>
              <label className="flex items-center justify-center gap-2 px-3 py-2 border border-dashed border-white/20 hover:border-white/40 rounded-[4px] text-xs text-[#C4C4BE] hover:text-white cursor-pointer">
                <Upload size={13} />
                <span className="truncate">
                  {beat.media ? beat.media.name : 'Upload Image or Video Clip'}
                </span>
                <input
                  type="file"
                  accept="image/*,video/*"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onUploadBeatMedia(beatIndex, file);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>

            <label className="flex items-center gap-2 text-xs text-[#C4C4BE] pt-1 cursor-pointer">
              <input
                type="checkbox"
                className="editorial-checkbox"
                checked={project.filmGrain}
                onChange={(e) => onUpdateProject({ filmGrain: e.target.checked })}
              />
              <span>Subtle film grain overlay</span>
            </label>
          </>
        )}

        {tab === 'captions' && (
          <>
            <div>
              <span className={labelClass}>Caption Style</span>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'karaoke_pop', label: 'Karaoke' },
                    { id: 'clean_bottom', label: 'Clean' },
                    { id: 'off', label: 'Off' },
                  ] as Array<{ id: CaptionStyleMode; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdateProject({ captionStyle: opt.id })}
                    className={`px-2 py-1.5 text-xs rounded-[4px] border cursor-pointer ${
                      project.captionStyle === opt.id
                        ? 'bg-white text-black border-white font-semibold'
                        : 'bg-[#121211] border-white/12 text-[#C4C4BE] hover:border-white/30'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="studio-words-group" className={labelClass}>
                Words Per Caption Group: {project.captionWordsPerGroup}
              </label>
              <input
                id="studio-words-group"
                type="range"
                min={2}
                max={4}
                step={1}
                value={project.captionWordsPerGroup}
                onChange={(e) =>
                  onUpdateProject({ captionWordsPerGroup: Number(e.target.value) })
                }
                className="w-full accent-white cursor-pointer"
              />
            </div>

            <div>
              <label htmlFor="studio-narration-edit" className={labelClass}>
                Beat {beatIndex + 1} Spoken Narration
              </label>
              <textarea
                id="studio-narration-edit"
                rows={4}
                value={beat.narration}
                onChange={(e) => onUpdateBeat(beatIndex, { narration: e.target.value })}
                placeholder="Type narration to drive word timing"
                className={inputClass}
              />
              <p className="text-[11px] text-[#8C8C86] mt-1">
                Word highlights recalculate cleanly across the beat duration when you edit narration.
              </p>
            </div>
          </>
        )}

        {tab === 'audio' && (
          <>
            <div className="space-y-2 pb-3 border-b border-white/10">
              <div className="flex items-center justify-between">
                <span className="text-xs font-display font-medium text-[#F5F5F0]">
                  Beat {beatIndex + 1} Audio
                </span>
                {beat.audio && onClearBeatAudio && (
                  <button
                    type="button"
                    onClick={() => onClearBeatAudio(beatIndex)}
                    className="text-[11px] text-red-300 hover:text-red-200 cursor-pointer"
                  >
                    Remove
                  </button>
                )}
              </div>
              <p className="text-[11px] text-[#9C9C96]">
                {beat.audio
                  ? `Saved clip: ${beat.audio.name} (${beat.audio.durationSec.toFixed(1)}s)`
                  : 'No per-beat voice clip yet. Use Video Agent or generate just this beat.'}
              </p>
              {onRegenerateBeatAudio && (
                <button
                  type="button"
                  disabled={isBusyBeatAudio}
                  onClick={() => onRegenerateBeatAudio(beatIndex)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-[#1E1E1B] hover:bg-[#292925] disabled:opacity-50 border border-white/18 rounded-[4px] text-xs text-white cursor-pointer"
                >
                  <Mic size={12} />
                  <span>
                    {isBusyBeatAudio
                      ? 'Generating...'
                      : beat.audio
                        ? 'Regenerate Beat Audio'
                        : 'Generate Beat Audio'}
                  </span>
                </button>
              )}
            </div>

            <div className="space-y-2 pb-3 border-b border-white/10">
              <div className="flex items-center justify-between">
                <span className="text-xs font-display font-medium text-[#F5F5F0]">
                  Full-Track Voiceover
                </span>
                {project.voiceover && (
                  <button
                    type="button"
                    onClick={onClearVoiceover}
                    className="text-[11px] text-red-300 hover:text-red-200 cursor-pointer"
                  >
                    Remove
                  </button>
                )}
              </div>

              <label className="flex items-center justify-center gap-2 px-3 py-2 border border-white/15 hover:border-white/35 bg-[#121211] rounded-[4px] text-xs text-[#E5E5DF] cursor-pointer">
                <Upload size={13} />
                <span className="truncate">
                  {project.voiceover ? project.voiceover.name : 'Upload Voiceover (MP3 / WAV)'}
                </span>
                <input
                  type="file"
                  accept="audio/*"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onUploadVoiceover(file);
                    e.target.value = '';
                  }}
                />
              </label>

              <div className="flex items-center gap-2">
                <select
                  aria-label="Voiceover voice"
                  value={project.ttsVoice}
                  onChange={(e) =>
                    onUpdateProject({ ttsVoice: e.target.value as GeminiTtsVoice })
                  }
                  className={inputClass}
                >
                  {GEMINI_TTS_VOICES.map((voice) => (
                    <option key={voice} value={voice}>
                      {voice}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={isBusyTts}
                  onClick={onGenerateTts}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#1E1E1B] hover:bg-[#292925] disabled:opacity-50 border border-white/18 rounded-[4px] text-xs text-white whitespace-nowrap cursor-pointer"
                >
                  <Mic size={12} />
                  <span>{isBusyTts ? 'Generating...' : 'Generate Voice'}</span>
                </button>
              </div>

              {project.voiceover && (
                <button
                  type="button"
                  disabled={isBusyAlign}
                  onClick={onAlignTimestamps}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-[#181815] hover:bg-[#242420] disabled:opacity-50 border border-white/15 rounded-[4px] text-xs text-[#E5E5DF] cursor-pointer"
                >
                  <Sparkles size={12} />
                  <span>{isBusyAlign ? 'Aligning...' : 'Sync Beats to Audio'}</span>
                </button>
              )}
            </div>

            <div className="space-y-2 pb-3 border-b border-white/10">
              <div className="flex items-center justify-between">
                <span className="text-xs font-display font-medium text-[#F5F5F0]">
                  Background Music
                </span>
                {project.music && (
                  <button
                    type="button"
                    onClick={onClearMusic}
                    className="text-[11px] text-red-300 hover:text-red-200 cursor-pointer"
                  >
                    Remove
                  </button>
                )}
              </div>

              <label className="flex items-center justify-center gap-2 px-3 py-2 border border-white/15 hover:border-white/35 bg-[#121211] rounded-[4px] text-xs text-[#E5E5DF] cursor-pointer">
                <Upload size={13} />
                <span className="truncate">
                  {project.music ? project.music.name : 'Upload Music Bed (Optional)'}
                </span>
                <input
                  type="file"
                  accept="audio/*"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onUploadMusic(file);
                    e.target.value = '';
                  }}
                />
              </label>

              <div>
                <label htmlFor="studio-ambient-music-select" className={labelClass}>
                  Built-in Ambient Music Bed
                </label>
                <select
                  id="studio-ambient-music-select"
                  data-testid="studio-ambient-music-select"
                  value={project.ambientMusicPreset ?? 'none'}
                  onChange={(e) =>
                    onUpdateProject({
                      ambientMusicPreset: e.target.value as AmbientMusicPreset,
                    })
                  }
                  className={inputClass}
                >
                  {AMBIENT_MUSIC_PRESETS.map((preset) => (
                    <option key={preset} value={preset}>
                      {AMBIENT_MUSIC_LABELS[preset]}
                    </option>
                  ))}
                </select>
              </div>

              {(project.ambientMusicPreset ?? 'none') !== 'none' && (
                <div>
                  <label htmlFor="studio-ambient-volume" className={labelClass}>
                    Ambient Bed Level: {Math.round((project.ambientMusicVolume ?? 0.28) * 100)}%
                  </label>
                  <input
                    id="studio-ambient-volume"
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={project.ambientMusicVolume ?? 0.28}
                    onChange={(e) =>
                      onUpdateProject({ ambientMusicVolume: Number(e.target.value) })
                    }
                    className="w-full accent-white cursor-pointer"
                  />
                </div>
              )}

              <label className="flex items-center gap-2 text-xs text-[#C4C4BE] cursor-pointer">
                <input
                  type="checkbox"
                  className="editorial-checkbox"
                  checked={project.musicDucking}
                  onChange={(e) => onUpdateProject({ musicDucking: e.target.checked })}
                />
                <span>Lower music under voiceover</span>
              </label>
            </div>

            <div className="space-y-2.5">
              <label className="flex items-center gap-2 text-xs text-[#F5F5F0] font-medium cursor-pointer">
                <input
                  type="checkbox"
                  className="editorial-checkbox"
                  checked={project.sfxEnabled}
                  onChange={(e) => onUpdateProject({ sfxEnabled: e.target.checked })}
                />
                <span>Built-in motion sound effects</span>
              </label>

              <div>
                <label htmlFor="studio-sfx-volume" className={labelClass}>
                  Sound Effect Level: {Math.round(project.sfxVolume * 100)}%
                </label>
                <input
                  id="studio-sfx-volume"
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={project.sfxVolume}
                  onChange={(e) => onUpdateProject({ sfxVolume: Number(e.target.value) })}
                  className="w-full accent-white cursor-pointer"
                />
              </div>

              <div>
                <label htmlFor="studio-beat-sfx" className={labelClass}>
                  Beat {beatIndex + 1} Sound Cue
                </label>
                <div className="flex items-center gap-1.5">
                  <select
                    id="studio-beat-sfx"
                    value={beat.sfx}
                    onChange={(e) => onUpdateBeat(beatIndex, { sfx: e.target.value as SfxType })}
                    className={inputClass}
                  >
                    {SFX_TYPES.map((s) => (
                      <option key={s} value={s}>
                        {SFX_LABELS[s]}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => playSfxPreview(beat.sfx, project.sfxVolume)}
                    title="Preview sound effect"
                    className="p-2 border border-white/15 hover:border-white/35 rounded-[4px] text-[#C4C4BE] hover:text-white cursor-pointer"
                  >
                    <Volume2 size={13} />
                  </button>
                </div>
              </div>
            </div>
          </>
        )}

        {/* Secondary actions and storage */}
        <div className="pt-3 mt-4 border-t border-white/10 space-y-2">
          {hasStoryboardSource && (
            <button
              type="button"
              onClick={onSyncTextFromStoryboard}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-[#141412] hover:bg-[#1E1E1B] border border-white/15 rounded-[4px] text-xs text-[#E5E5DF] cursor-pointer"
            >
              <RefreshCw size={12} />
              <span>Sync Text from Storyboard</span>
            </button>
          )}

          <button
            type="button"
            data-testid="download-remotion-btn"
            onClick={onDownloadRemotionBundle}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-[#141412] hover:bg-[#1E1E1B] border border-white/15 rounded-[4px] text-xs text-[#E5E5DF] cursor-pointer"
          >
            <Download size={12} />
            <span>Download Remotion Project</span>
          </button>

          <div className="flex items-center justify-between pt-1 text-[11px] text-[#8C8C86]">
            <span className="inline-flex items-center gap-1">
              <HardDrive size={11} />
              <span>
                {storageMediaCount} files ({formatBytes(storageBytes)})
              </span>
            </span>
            {storageMediaCount > 0 && (
              <button
                type="button"
                onClick={onClearStudioStorage}
                className="text-red-300 hover:text-red-200 cursor-pointer"
              >
                Clear Local Media
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
