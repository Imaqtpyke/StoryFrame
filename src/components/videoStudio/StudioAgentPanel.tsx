import React from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileUp,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import type { AgentProgressEvent } from '../../videoStudio/autonomousAgent';
import {
  AMBIENT_MUSIC_PRESETS,
  GEMINI_TTS_VOICES,
  type AgentRunConfig,
  type AmbientMusicPreset,
  type CaptionStyleMode,
  type GeminiTtsVoice,
  type VideoStudioBeat,
  type VideoStudioProject,
} from '../../videoStudio/types';

interface StudioAgentPanelProps {
  isOpen: boolean;
  project: VideoStudioProject;
  config: AgentRunConfig;
  hasApiKey: boolean;
  hasFullMarkdown: boolean;
  isRunning: boolean;
  progress: AgentProgressEvent | null;
  retryingBeatIndex: number | null;
  onUpdateConfig: (patch: Partial<AgentRunConfig>) => void;
  onStartRun: (resumeOnlyIncomplete: boolean) => void;
  onStopRun: () => void;
  onRetryBeatAudio: (beatIndex: number) => void;
  onImportMarkdownFile: (file: File) => void;
  onClose: () => void;
}

const AMBIENT_LABELS: Record<AmbientMusicPreset, string> = {
  none: 'Off',
  documentary_pulse: 'Documentary Pulse',
  warm_pad: 'Warm Pad',
  tech_pulse: 'Tech Pulse',
};

function beatStatusLabel(beat: VideoStudioBeat): string {
  switch (beat.agentStatus) {
    case 'analyzing':
      return 'Analyzing';
    case 'audio':
      return 'Generating Audio';
    case 'subtitles':
      return 'Syncing Subtitles';
    case 'ready':
      return beat.audio ? `Ready (${beat.audio.durationSec.toFixed(1)}s)` : 'Ready';
    case 'failed':
      return 'Failed';
    default:
      return beat.audio ? `Audio (${beat.audio.durationSec.toFixed(1)}s)` : 'Pending';
  }
}

export const StudioAgentPanel: React.FC<StudioAgentPanelProps> = ({
  isOpen,
  project,
  config,
  hasApiKey,
  hasFullMarkdown,
  isRunning,
  progress,
  retryingBeatIndex,
  onUpdateConfig,
  onStartRun,
  onStopRun,
  onRetryBeatAudio,
  onImportMarkdownFile,
  onClose,
}) => {
  if (!isOpen) return null;

  const readyCount = project.beats.filter((b) => b.agentStatus === 'ready').length;
  const failedCount = project.beats.filter((b) => b.agentStatus === 'failed').length;
  const hasIncomplete = project.beats.some(
    (b) => b.agentStatus !== 'ready' || (config.generateAudio && !b.audio)
  );
  const canResume = !isRunning && (readyCount > 0 || failedCount > 0) && hasIncomplete;
  const percent =
    progress && progress.totalBeats > 0
      ? Math.round((progress.completedBeats / progress.totalBeats) * 100)
      : Math.round((readyCount / Math.max(1, project.beats.length)) * 100);

  const inputClass =
    'w-full px-2.5 py-1.5 bg-[#0C0C0B] border border-white/14 focus:border-white/45 rounded-[4px] text-xs text-[#F5F5F0] focus:outline-none disabled:opacity-50';
  const labelClass = 'block text-[11px] font-medium text-[#B8B8B2] mb-1';

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/72 flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="video-agent-title"
      data-testid="studio-agent-panel"
    >
      <div className="w-full max-w-2xl max-h-[88vh] flex flex-col bg-[#121211] border border-white/18 rounded-[6px] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-white/10 shrink-0">
          <div className="space-y-0.5 min-w-0">
            <h2
              id="video-agent-title"
              className="font-display text-base font-semibold text-white flex items-center gap-2"
            >
              <Sparkles size={15} className="text-[#E09F5A] shrink-0" />
              <span>Video Agent</span>
            </h2>
            <p className="text-xs text-[#A8A8A0]">
              Reads your full storyboard breakdown and builds every beat automatically: theme, pacing, voiceover, and subtitles.
            </p>
          </div>
          <button
            type="button"
            disabled={isRunning}
            onClick={onClose}
            aria-label="Close Video Agent"
            className="p-1.5 text-[#9C9C96] hover:text-white disabled:opacity-40 rounded-[4px] hover:bg-white/5 cursor-pointer shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Source summary + Markdown import */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 bg-[#0C0C0B] border border-white/12 rounded-[4px]">
            <div className="min-w-0">
              <div className="text-xs font-medium text-[#F5F5F0] truncate">
                {project.title}
              </div>
              <div className="text-[11px] text-[#9C9C96]">
                {project.beats.length} beats loaded
                {hasFullMarkdown ? ' with full Markdown breakdown' : ''}
              </div>
            </div>
            <label
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-[#191917] hover:bg-[#232320] border border-white/16 rounded-[4px] text-xs text-[#F5F5F0] whitespace-nowrap shrink-0 cursor-pointer ${
                isRunning ? 'opacity-50 pointer-events-none' : ''
              }`}
            >
              <FileUp size={13} />
              <span>Import .md Storyboard</span>
              <input
                type="file"
                accept=".md,.markdown,.txt"
                data-testid="agent-import-md-input"
                className="sr-only"
                disabled={isRunning}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onImportMarkdownFile(file);
                  e.target.value = '';
                }}
              />
            </label>
          </div>

          {!hasApiKey && (
            <div className="p-3 bg-[#1A1610] border border-amber-500/30 rounded-[4px] text-xs text-amber-100 leading-relaxed">
              No Gemini API key is set yet. You can still run built-in smart scene direction, music beds, and subtitle timing offline. Add a free Gemini key in Settings whenever you want AI voiceover and full Markdown direction.
            </div>
          )}

          {/* Controls grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3 bg-[#151513] border border-white/10 rounded-[4px] space-y-2.5">
              <label className="flex items-center gap-2 text-xs font-medium text-[#F5F5F0] cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="agent-toggle-audio"
                  className="editorial-checkbox"
                  checked={config.generateAudio}
                  disabled={isRunning}
                  onChange={(e) => onUpdateConfig({ generateAudio: e.target.checked })}
                />
                <span>Generate Beat Audio</span>
              </label>

              <div>
                <label htmlFor="agent-voice-select" className={labelClass}>
                  Voiceover Voice
                </label>
                <select
                  id="agent-voice-select"
                  value={config.ttsVoice}
                  disabled={isRunning || !config.generateAudio}
                  onChange={(e) =>
                    onUpdateConfig({ ttsVoice: e.target.value as GeminiTtsVoice })
                  }
                  className={inputClass}
                >
                  {GEMINI_TTS_VOICES.map((voice) => (
                    <option key={voice} value={voice}>
                      {voice}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="p-3 bg-[#151513] border border-white/10 rounded-[4px] space-y-2.5">
              <label className="flex items-center gap-2 text-xs font-medium text-[#F5F5F0] cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="agent-toggle-subtitles"
                  className="editorial-checkbox"
                  checked={config.generateSubtitles}
                  disabled={isRunning}
                  onChange={(e) => onUpdateConfig({ generateSubtitles: e.target.checked })}
                />
                <span>Generate Subtitles</span>
              </label>

              <div>
                <label htmlFor="agent-caption-style" className={labelClass}>
                  Subtitle Style
                </label>
                <select
                  id="agent-caption-style"
                  value={config.captionStyle === 'off' ? 'karaoke_pop' : config.captionStyle}
                  disabled={isRunning || !config.generateSubtitles}
                  onChange={(e) =>
                    onUpdateConfig({ captionStyle: e.target.value as CaptionStyleMode })
                  }
                  className={inputClass}
                >
                  <option value="karaoke_pop">Karaoke Pop</option>
                  <option value="clean_bottom">Clean Bottom</option>
                </select>
              </div>
            </div>

            <div className="p-3 bg-[#151513] border border-white/10 rounded-[4px] space-y-2">
              <label htmlFor="agent-ambient-music" className={labelClass}>
                Ambient Music Bed (Free Built-in)
              </label>
              <select
                id="agent-ambient-music"
                data-testid="agent-ambient-music-select"
                value={config.ambientMusicPreset}
                disabled={isRunning}
                onChange={(e) =>
                  onUpdateConfig({ ambientMusicPreset: e.target.value as AmbientMusicPreset })
                }
                className={inputClass}
              >
                {AMBIENT_MUSIC_PRESETS.map((preset) => (
                  <option key={preset} value={preset}>
                    {AMBIENT_LABELS[preset]}
                  </option>
                ))}
              </select>
            </div>

            <div className="p-3 bg-[#151513] border border-white/10 rounded-[4px] flex flex-col justify-center gap-2.5">
              <label className="flex items-center gap-2 text-xs text-[#E5E5DF] cursor-pointer">
                <input
                  type="checkbox"
                  className="editorial-checkbox"
                  checked={config.sfxEnabled}
                  disabled={isRunning}
                  onChange={(e) => onUpdateConfig({ sfxEnabled: e.target.checked })}
                />
                <span>Motion Sound Effects</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-[#E5E5DF] cursor-pointer">
                <input
                  type="checkbox"
                  className="editorial-checkbox"
                  checked={config.autoExport}
                  disabled={isRunning}
                  onChange={(e) => onUpdateConfig({ autoExport: e.target.checked })}
                />
                <span>Auto-Export MP4 When Finished</span>
              </label>
            </div>
          </div>

          {/* Status Banner */}
          {progress && (
            <div
              data-testid="agent-status-banner"
              className={`p-3 border rounded-[4px] space-y-2 text-xs ${
                progress.stage === 'paused' || progress.stage === 'error'
                  ? 'bg-[#211514] border-red-500/35 text-red-100'
                  : progress.stage === 'done'
                    ? 'bg-[#121D15] border-emerald-500/35 text-emerald-100'
                    : 'bg-[#161614] border-white/15 text-[#E5E5DF]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="leading-snug">{progress.message}</span>
                <span className="tabular-nums text-[11px] shrink-0">{percent}%</span>
              </div>
              <div className="w-full h-1.5 bg-white/10 rounded-[2px] overflow-hidden">
                <div
                  className="h-full bg-white transition-all duration-200"
                  style={{ width: `${Math.max(0, Math.min(100, percent))}%` }}
                />
              </div>
            </div>
          )}

          {/* Per-beat checklist */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[#9C9C96]">
              <span className="font-medium text-[#C4C4BE]">Beat Checklist</span>
              <span className="tabular-nums">
                {readyCount} of {project.beats.length} ready
              </span>
            </div>

            <div className="border border-white/10 rounded-[4px] divide-y divide-white/8 bg-[#0C0C0B]">
              {project.beats.map((beat, idx) => {
                const status = beat.agentStatus ?? 'idle';
                const busyThis =
                  retryingBeatIndex === idx ||
                  (isRunning &&
                    (status === 'analyzing' || status === 'audio' || status === 'subtitles'));
                return (
                  <div
                    key={beat.id}
                    data-testid={`agent-beat-row-${idx}`}
                    className="px-3 py-2.5 flex items-start justify-between gap-3"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div className="mt-0.5 shrink-0">
                        {busyThis ? (
                          <Loader2 size={14} className="text-[#E09F5A] animate-spin" />
                        ) : status === 'ready' ? (
                          <CheckCircle2 size={14} className="text-emerald-400" />
                        ) : status === 'failed' ? (
                          <AlertCircle size={14} className="text-red-400" />
                        ) : (
                          <span className="block w-3.5 h-3.5 rounded-[2px] border border-white/25" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs text-[#F5F5F0]">
                          <span className="font-medium tabular-nums shrink-0">
                            S{beat.sceneIndex} B{beat.beatIndex}
                          </span>
                          <span className="truncate text-[#D4D4CE]">{beat.headline}</span>
                        </div>
                        <div className="flex items-center gap-2 text-[11px] text-[#9C9C96] mt-0.5">
                          <span>{beatStatusLabel(beat)}</span>
                          {beat.audio && (
                            <span className="inline-flex items-center gap-1 text-[#B8B8B2]">
                              <Volume2 size={10} />
                              <span>Clip saved</span>
                            </span>
                          )}
                        </div>
                        {beat.agentError && (
                          <p className="text-[11px] text-red-300 mt-1 leading-snug">
                            {beat.agentError}
                          </p>
                        )}
                      </div>
                    </div>

                    {config.generateAudio && hasApiKey && !isRunning && (
                      <button
                        type="button"
                        disabled={retryingBeatIndex !== null}
                        onClick={() => onRetryBeatAudio(idx)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-[#C4C4BE] hover:text-white border border-white/14 hover:border-white/30 rounded-[4px] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <RotateCcw size={11} />
                        <span>{beat.audio ? 'Redo Audio' : 'Retry Audio'}</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 px-5 py-3.5 border-t border-white/10 bg-[#10100F] shrink-0">
          <div className="text-[11px] text-[#8C8C86]">
            Progress saves locally after each beat.
          </div>
          <div className="flex items-center gap-2">
            {isRunning ? (
              <button
                type="button"
                data-testid="agent-stop-btn"
                onClick={onStopRun}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-red-950/70 hover:bg-red-900/70 border border-red-500/40 text-xs font-display font-medium text-red-100 rounded-[4px] cursor-pointer"
              >
                <Pause size={13} />
                <span>Pause</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 bg-transparent hover:bg-white/5 border border-white/15 text-xs font-display text-[#C4C4BE] rounded-[4px] cursor-pointer"
                >
                  Close
                </button>
                {canResume && (
                  <button
                    type="button"
                    data-testid="agent-resume-btn"
                    onClick={() => onStartRun(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#1D1D1A] hover:bg-[#272723] border border-white/25 text-xs font-display font-medium text-white rounded-[4px] cursor-pointer"
                  >
                    <Play size={13} />
                    <span>Resume Incomplete Beats</span>
                  </button>
                )}
                <button
                  type="button"
                  data-testid="agent-start-btn"
                  onClick={() => onStartRun(false)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-white text-black hover:bg-[#EAEAE5] text-xs font-display font-semibold rounded-[4px] cursor-pointer"
                >
                  <Sparkles size={13} />
                  <span>{readyCount > 0 ? 'Run Again' : 'Start Agent'}</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
