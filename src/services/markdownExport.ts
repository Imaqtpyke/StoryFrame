import { Beat, Scene, StoryFormat, StoryGenerationResult } from '../types';

export function resolveBeatClipSeconds(
  beat: Beat,
  scene: Scene,
  resultTargetVideoDuration?: number
): number {
  const raw =
    resultTargetVideoDuration ||
    scene.estimatedSeconds ||
    beat.estimatedSeconds ||
    5;
  return Math.max(1, Math.round(raw));
}

export function getDisplayPromptForBeat(
  beat: Beat,
  result: StoryGenerationResult
): { primaryPrompt: string; startFramePrompt?: string } {
  const isI2V = result.generationMode === 'video' && result.videoWorkflow === 'i2v';
  if (isI2V) {
    const startFramePrompt = beat.startFramePrompt || '';
    const primaryPrompt = beat.i2vMotionPrompt || beat.imagePrompt || '';
    return { primaryPrompt, startFramePrompt };
  }
  return { primaryPrompt: beat.imagePrompt || '' };
}

export function generateProductionMarkdown(
  result: StoryGenerationResult,
  format: StoryFormat,
  platform: string
): string {
  const isVideo = result.generationMode === 'video';
  const isI2V = isVideo && result.videoWorkflow === 'i2v';
  const lines: string[] = [];

  lines.push('# Production Storyboard & Shot List');
  lines.push('');
  lines.push(`- **Platform:** ${platform} (${format === 'long' ? '16:9 Widescreen' : '9:16 Vertical'})`);
  lines.push(
    `- **Mode:** ${isVideo ? (isI2V ? 'Text to Video (Google Flow Start Frame + Motion)' : 'Text to Video') : 'Text to Image'}`
  );
  if (isVideo) {
    lines.push(`- **Clip Duration:** ${result.targetVideoDuration || 5}s per clip`);
  } else if (result.yearStamp !== undefined) {
    lines.push(`- **Year Stamp:** ${result.yearStamp ? 'On' : 'Off'}`);
  }
  lines.push(`- **Total Duration:** ${result.totalDurationSeconds}s across ${result.scenes.length} scenes`);
  lines.push('');

  if (result.styleProfile) {
    lines.push('## Visual Style Profile');
    lines.push(`- **Art Style:** ${result.styleProfile.artStyle}`);
    lines.push(`- **Color Palette:** ${result.styleProfile.colorPalette}`);
    lines.push(`- **Lighting:** ${result.styleProfile.lighting}`);
    const locFallback = Object.keys(result.locationSheet || {}).join(', ');
    const eraVal = (result.styleProfile.era || '').trim();
    const settingVal = (result.styleProfile.setting || locFallback || '').trim();
    if (eraVal) {
      lines.push(`- **Era:** ${eraVal}`);
    }
    if (settingVal) {
      lines.push(`- **Setting:** ${settingVal}`);
    } else if (!eraVal && result.styleProfile.eraAndSetting) {
      lines.push(`- **Setting:** ${result.styleProfile.eraAndSetting}`);
    }
    lines.push('');
  }

  const charEntries = Object.entries(result.characterSheet || {});
  if (charEntries.length > 0) {
    lines.push('## Cast Continuity Sheet');
    for (const [name, desc] of charEntries) {
      lines.push(`- **${name}:** ${desc}`);
    }
    lines.push('');
  }

  const locEntries = Object.entries(result.locationSheet || {});
  if (locEntries.length > 0) {
    lines.push('## Location Continuity Sheet');
    for (const [name, desc] of locEntries) {
      lines.push(`- **${name}:** ${desc}`);
    }
    lines.push('');
  }

  lines.push('## Director Shot List Breakdown');
  lines.push('');

  for (const scene of result.scenes) {
    const clipSec = isVideo
      ? result.targetVideoDuration || scene.estimatedSeconds || 5
      : scene.estimatedSeconds;
    lines.push(`### SCENE ${scene.index} (${clipSec}s)`);
    lines.push(`> **Narration:** "${scene.narratorLine}"`);
    lines.push('');

    for (const beat of scene.beats || []) {
      const { primaryPrompt, startFramePrompt } = getDisplayPromptForBeat(beat, result);
      const beatDur = isVideo
        ? resolveBeatClipSeconds(beat, scene, result.targetVideoDuration)
        : Math.round((beat.estimatedSeconds || 0.8) * 10) / 10;
      lines.push(
        `#### Beat ${beat.beatIndex} (${beatDur}s) (${beat.shotType || 'Medium Shot'} · ${beat.cameraAngle || 'eye-level'} · ${beat.cameraMovement || (isVideo ? 'Smooth Push-In' : 'Static')})`
      );
      if (beat.textSpan) {
        lines.push(`- **Voiceover Line:** "${beat.textSpan}"`);
      }
      if (beat.claimText) {
        lines.push(`- **Claim:** ${beat.claimText}`);
      }
      if (beat.proofElements && beat.proofElements.length > 0) {
        lines.push(
          `- **Proof:** ${beat.proofElements.join(', ')}${beat.proofSymbolic ? ' (symbolic)' : ''}`
        );
      }
      if (beat.yearStamp) {
        lines.push(`- **Year Stamp:** ${beat.yearStamp}`);
      }
      if (beat.overlayText) {
        lines.push(
          `- **Overlay Text:** ${beat.overlayText.text} (${beat.overlayText.suggestedFont}, ${beat.overlayText.position}, ${beat.overlayText.duration}s)`
        );
      }
      if (isI2V && startFramePrompt) {
        lines.push(`- **Start Frame (Still):** \`${startFramePrompt}\``);
        lines.push(`- **Flow Motion Prompt:** \`${primaryPrompt}\``);
      } else {
        lines.push(`- **Prompt:** \`${primaryPrompt}\``);
      }
      lines.push('');
    }
  }

  return lines.join('\n').trim() + '\n';
}

export function buildCopyAllPromptsText(result: StoryGenerationResult): string {
  const isVideo = result.generationMode === 'video';
  const isI2V = isVideo && result.videoWorkflow === 'i2v';
  const blocks: string[] = [];

  for (const scene of result.scenes) {
    for (const beat of scene.beats || []) {
      const { primaryPrompt, startFramePrompt } = getDisplayPromptForBeat(beat, result);
      const beatDur = isVideo
        ? resolveBeatClipSeconds(beat, scene, result.targetVideoDuration)
        : Math.round((beat.estimatedSeconds || 0.8) * 10) / 10;
      const claimLine = beat.claimText ? `\nClaim: ${beat.claimText}` : '';
      const proofLine =
        beat.proofElements && beat.proofElements.length > 0
          ? `\nProof: ${beat.proofElements.join(', ')}${beat.proofSymbolic ? ' (symbolic)' : ''}`
          : '';
      const yearStampLine = beat.yearStamp ? `\nYear Stamp: ${beat.yearStamp}` : '';
      const overlayLine = beat.overlayText
        ? `\nOverlay Text: ${beat.overlayText.text} (${beat.overlayText.suggestedFont}, ${beat.overlayText.position}, ${beat.overlayText.duration}s)`
        : '';
      if (isI2V && startFramePrompt) {
        blocks.push(
          `[Scene ${scene.index} · Beat ${beat.beatIndex} · ${beatDur}s]\nVoiceover: "${beat.textSpan}"${claimLine}${proofLine}${yearStampLine}${overlayLine}\nStart Frame:\n${startFramePrompt}\n\nFlow Motion:\n${primaryPrompt}`
        );
      } else {
        blocks.push(
          `[Scene ${scene.index} · Beat ${beat.beatIndex} · ${beatDur}s]\nVoiceover: "${beat.textSpan}"${claimLine}${proofLine}${yearStampLine}${overlayLine}\nPrompt:\n${primaryPrompt}`
        );
      }
    }
  }

  return blocks.join('\n\n---\n\n');
}
