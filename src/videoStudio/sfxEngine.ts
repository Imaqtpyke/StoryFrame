import { getTotalDuration } from './blueprintUtils';
import type { AmbientMusicPreset, SfxType, VideoStudioProject } from './types';

function scheduleSfxSynth(
  ctx: BaseAudioContext,
  type: SfxType,
  startTime: number,
  volume: number,
  destination: AudioNode
): void {
  if (type === 'none' || volume <= 0.001) return;
  const t0 = Math.max(0, startTime);

  if (type === 'pop') {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220, t0);
    osc.frequency.exponentialRampToValueAtTime(580, t0 + 0.045);
    osc.frequency.exponentialRampToValueAtTime(160, t0 + 0.11);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(volume * 0.45, t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.12);
    osc.connect(gain);
    gain.connect(destination);
    osc.start(t0);
    osc.stop(t0 + 0.14);
    return;
  }

  if (type === 'tick') {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1400, t0);
    osc.frequency.exponentialRampToValueAtTime(600, t0 + 0.03);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(volume * 0.3, t0 + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.035);
    osc.connect(gain);
    gain.connect(destination);
    osc.start(t0);
    osc.stop(t0 + 0.04);
    return;
  }

  if (type === 'chime') {
    [523.25, 659.25, 783.99].forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const offset = idx * 0.045;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t0 + offset);
      gain.gain.setValueAtTime(0.0001, t0 + offset);
      gain.gain.linearRampToValueAtTime(volume * 0.22, t0 + offset + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + offset + 0.42);
      osc.connect(gain);
      gain.connect(destination);
      osc.start(t0 + offset);
      osc.stop(t0 + offset + 0.45);
    });
    return;
  }

  if (type === 'notification') {
    [740, 1108.73].forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const offset = idx * 0.075;
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t0 + offset);
      gain.gain.setValueAtTime(0.0001, t0 + offset);
      gain.gain.linearRampToValueAtTime(volume * 0.26, t0 + offset + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + offset + 0.22);
      osc.connect(gain);
      gain.connect(destination);
      osc.start(t0 + offset);
      osc.stop(t0 + offset + 0.25);
    });
    return;
  }

  if (type === 'whoosh') {
    const duration = 0.28;
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const noiseBuffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const channel = noiseBuffer.getChannelData(0);
    let seed = 1337;
    for (let i = 0; i < sampleCount; i += 1) {
      seed = (seed * 16807) % 2147483647;
      channel[i] = seed / 1073741823.5 - 1;
    }
    const source = ctx.createBufferSource();
    source.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(2.4, t0);
    filter.frequency.setValueAtTime(320, t0);
    filter.frequency.exponentialRampToValueAtTime(2400, t0 + duration * 0.55);
    filter.frequency.exponentialRampToValueAtTime(480, t0 + duration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(volume * 0.28, t0 + duration * 0.35);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(destination);
    source.start(t0);
    source.stop(t0 + duration + 0.02);
    return;
  }

  if (type === 'riser') {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(75, t0);
    osc.frequency.exponentialRampToValueAtTime(190, t0 + 0.45);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(240, t0);
    filter.frequency.exponentialRampToValueAtTime(900, t0 + 0.45);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(volume * 0.28, t0 + 0.26);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.5);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(destination);
    osc.start(t0);
    osc.stop(t0 + 0.52);
  }
}

/**
 * Free procedural ambient music beds synthesized directly in OfflineAudioContext.
 * Zero licensing fees, zero downloads, deterministic across repeated exports.
 */
function scheduleAmbientMusicBed(
  ctx: BaseAudioContext,
  preset: AmbientMusicPreset,
  totalSec: number,
  volume: number,
  destination: AudioNode
): void {
  if (preset === 'none' || volume <= 0.001 || totalSec <= 0.2) return;

  const bedGain = ctx.createGain();
  bedGain.gain.setValueAtTime(0.0001, 0);
  bedGain.gain.linearRampToValueAtTime(volume, Math.min(1.0, totalSec * 0.2));
  if (totalSec > 1.5) {
    bedGain.gain.setValueAtTime(volume, Math.max(0, totalSec - 1.1));
    bedGain.gain.linearRampToValueAtTime(0.0001, totalSec);
  }
  bedGain.connect(destination);

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(preset === 'tech_pulse' ? 680 : 480, 0);
  filter.connect(bedGain);

  if (preset === 'warm_pad') {
    const chords = [
      [130.81, 164.81, 196.0], // C
      [110.0, 164.81, 196.0],  // Am7
      [146.83, 174.61, 220.0], // Dm
      [123.47, 146.83, 196.0], // G/B
    ];
    const chordDur = 4.0;
    for (let t = 0, ci = 0; t < totalSec; t += chordDur, ci += 1) {
      const notes = chords[ci % chords.length];
      const segDur = Math.min(chordDur + 0.5, totalSec - t);
      notes.forEach((freq) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, t);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.11, t + 0.9);
        g.gain.setValueAtTime(0.1, Math.max(t + 0.9, t + segDur - 0.9));
        g.gain.linearRampToValueAtTime(0.0001, t + segDur);
        osc.connect(g);
        g.connect(filter);
        osc.start(t);
        osc.stop(t + segDur + 0.05);
      });
    }
    return;
  }

  if (preset === 'documentary_pulse') {
    const bassNotes = [73.42, 73.42, 65.41, 55.0]; // D2, D2, C2, A1
    const barDur = 2.0;
    for (let t = 0, idx = 0; t < totalSec; t += barDur, idx += 1) {
      const freq = bassNotes[idx % bassNotes.length];
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.28, t + 0.3);
      g.gain.exponentialRampToValueAtTime(0.06, t + Math.min(barDur, totalSec - t));
      osc.connect(g);
      g.connect(filter);
      osc.start(t);
      osc.stop(t + Math.min(barDur, totalSec - t) + 0.05);

      // Soft clock-like documentary pulse
      for (let sub = 0; sub < 4; sub += 1) {
        const pt = t + sub * 0.5;
        if (pt >= totalSec) break;
        const pOsc = ctx.createOscillator();
        const pGain = ctx.createGain();
        pOsc.type = 'triangle';
        pOsc.frequency.setValueAtTime(sub === 0 ? 220 : 185, pt);
        pGain.gain.setValueAtTime(0.0001, pt);
        pGain.gain.linearRampToValueAtTime(sub === 0 ? 0.07 : 0.04, pt + 0.015);
        pGain.gain.exponentialRampToValueAtTime(0.0001, pt + 0.16);
        pOsc.connect(pGain);
        pGain.connect(filter);
        pOsc.start(pt);
        pOsc.stop(pt + 0.18);
      }
    }
    return;
  }

  // tech_pulse
  const seq = [110, 110, 146.83, 130.81, 98, 98, 123.47, 130.81];
  const stepDur = 0.5;
  for (let t = 0, i = 0; t < totalSec; t += stepDur, i += 1) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(seq[i % seq.length], t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.11, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.min(0.42, totalSec - t));
    osc.connect(g);
    g.connect(filter);
    osc.start(t);
    osc.stop(t + Math.min(0.45, totalSec - t));
  }
}

export async function decodeBlobToAudioBuffer(
  blob: Blob,
  targetSampleRate = 48000
): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, targetSampleRate, targetSampleRate);
  const arrayBuffer = await blob.arrayBuffer();
  return ctx.decodeAudioData(arrayBuffer.slice(0));
}

export function playSfxPreview(type: SfxType, volume = 0.45): void {
  if (type === 'none' || typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    scheduleSfxSynth(ctx, type, ctx.currentTime + 0.005, volume, ctx.destination);
    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 700);
  } catch {
    // Ignore audio autoplay blocks cleanly.
  }
}

/**
 * Renders the full mixed soundtrack (per-beat audio clips, optional full-track voiceover,
 * uploaded or synthesized free ambient music bed with auto-ducking, and beat-synced SFX)
 * into a single 48kHz stereo AudioBuffer for zero-drift MP4 export.
 */
export async function renderMixedAudioTrack(params: {
  project: VideoStudioProject;
  voiceoverBlob?: Blob | null;
  musicBlob?: Blob | null;
  beatAudioBlobs?: Map<string, Blob>;
  sampleRate?: number;
}): Promise<AudioBuffer> {
  const { project, voiceoverBlob, musicBlob, beatAudioBlobs, sampleRate = 48000 } = params;
  const totalSec = Math.max(1, getTotalDuration(project));
  const frameCount = Math.ceil(totalSec * sampleRate);
  const offline = new OfflineAudioContext(2, frameCount, sampleRate);

  const master = offline.createGain();
  master.gain.setValueAtTime(0.92, 0);
  master.connect(offline.destination);

  let hasVoiceover = false;

  // 1. Per-beat generated or uploaded audio clips placed at exact beat start offsets
  if (beatAudioBlobs && beatAudioBlobs.size > 0) {
    let cursor = 0;
    for (const beat of project.beats) {
      if (beat.audio) {
        const blob = beatAudioBlobs.get(beat.audio.mediaId);
        if (blob) {
          try {
            const buf = await decodeBlobToAudioBuffer(blob, sampleRate);
            const src = offline.createBufferSource();
            src.buffer = buf;
            const g = offline.createGain();
            g.gain.setValueAtTime(1.0, cursor);
            src.connect(g);
            g.connect(master);
            src.start(cursor);
            hasVoiceover = true;
          } catch (err) {
            console.warn(`Could not decode beat audio for ${beat.id}:`, err);
          }
        }
      }
      cursor += Math.max(0.5, beat.durationSec);
    }
  }

  // 2. Optional single full-track voiceover upload
  if (!hasVoiceover && voiceoverBlob && project.voiceover && !project.voiceover.muted) {
    try {
      const voBuffer = await decodeBlobToAudioBuffer(voiceoverBlob, sampleRate);
      const src = offline.createBufferSource();
      src.buffer = voBuffer;
      const gain = offline.createGain();
      gain.gain.setValueAtTime(Math.max(0, Math.min(1.5, project.voiceover.volume)), 0);
      src.connect(gain);
      gain.connect(master);
      src.start(0);
      hasVoiceover = true;
    } catch (err) {
      console.warn('Could not decode voiceover track for mix:', err);
    }
  }

  // 3. Uploaded music bed OR free synthesized ambient music bed
  if (musicBlob && project.music && !project.music.muted) {
    try {
      const musicBuffer = await decodeBlobToAudioBuffer(musicBlob, sampleRate);
      const src = offline.createBufferSource();
      src.buffer = musicBuffer;
      src.loop = musicBuffer.duration < totalSec;
      const gain = offline.createGain();
      const baseVol = Math.max(0, Math.min(1, project.music.volume));
      const duckedVol = hasVoiceover && project.musicDucking ? baseVol * 0.28 : baseVol;
      gain.gain.setValueAtTime(duckedVol, 0);
      if (totalSec > 1.2) {
        gain.gain.setValueAtTime(duckedVol, Math.max(0, totalSec - 0.8));
        gain.gain.linearRampToValueAtTime(0.0001, totalSec);
      }
      src.connect(gain);
      gain.connect(master);
      src.start(0);
    } catch (err) {
      console.warn('Could not decode music track for mix:', err);
    }
  } else if (project.ambientMusicPreset && project.ambientMusicPreset !== 'none') {
    const baseVol = project.ambientMusicVolume ?? 0.35;
    const targetVol = hasVoiceover && project.musicDucking ? baseVol * 0.34 : baseVol;
    scheduleAmbientMusicBed(offline, project.ambientMusicPreset, totalSec, targetVol, master);
  }

  // 4. Beat-synced procedural SFX cues
  if (project.sfxEnabled && project.sfxVolume > 0.01) {
    let cursor = 0;
    for (const beat of project.beats) {
      const sfxTime = cursor + (beat.sfxOffsetSec ?? 0.08);
      if (sfxTime < totalSec) {
        scheduleSfxSynth(offline, beat.sfx, sfxTime, project.sfxVolume, master);
      }
      cursor += Math.max(0.5, beat.durationSec);
    }
  }

  return offline.startRendering();
}
