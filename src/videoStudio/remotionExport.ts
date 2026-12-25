import { strToU8, zipSync } from 'fflate';
import { getTotalDuration } from './blueprintUtils';
import type { VideoStudioProject } from './types';

export interface RemotionBundleFiles {
  [path: string]: string;
}

export function buildRemotionBundleFiles(project: VideoStudioProject): RemotionBundleFiles {
  const width = project.aspectRatio === '16:9' ? 1920 : 1080;
  const height = project.aspectRatio === '16:9' ? 1080 : 1920;
  const fps = project.fps;
  const totalSec = Math.max(1, getTotalDuration(project));
  const durationInFrames = Math.ceil(totalSec * fps);

  const exportStoryboard = {
    title: project.title,
    aspectRatio: project.aspectRatio,
    width,
    height,
    fps,
    stylePreset: project.stylePreset,
    captionStyle: project.captionStyle,
    beats: project.beats.map((beat) => ({
      id: beat.id,
      sceneIndex: beat.sceneIndex,
      beatIndex: beat.beatIndex,
      durationSec: beat.durationSec,
      durationInFrames: Math.round(beat.durationSec * fps),
      template: beat.template,
      headline: beat.headline,
      subline: beat.subline,
      statValue: beat.statValue,
      statLabel: beat.statLabel,
      items: beat.items,
      narration: beat.narration,
      captionWords: beat.captionWords,
      cameraMove: beat.cameraMove,
      transition: beat.transition,
      backdrop3D: beat.backdrop3D,
      sfx: beat.sfx,
    })),
  };

  const packageJson = JSON.stringify(
    {
      name: 'storyframe-remotion-export',
      version: '1.0.0',
      private: true,
      scripts: {
        start: 'remotion studio',
        build: 'remotion render Main out/video.mp4',
      },
      dependencies: {
        react: '^19.0.0',
        'react-dom': '^19.0.0',
        remotion: '^4.0.0',
        '@remotion/cli': '^4.0.0',
      },
      devDependencies: {
        typescript: '^5.7.0',
        '@types/react': '^19.0.0',
      },
    },
    null,
    2
  );

  const rootTsx = `import React from 'react';
import { Composition } from 'remotion';
import { StoryFrameVideo } from './Composition';

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="Main"
      component={StoryFrameVideo}
      durationInFrames={${durationInFrames}}
      fps={${fps}}
      width={${width}}
      height={${height}}
    />
  );
};
`;

  const compositionTsx = `import React from 'react';
import {
  AbsoluteFill,
  Sequence,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import storyboard from './storyboard.json';

interface StoryBeat {
  id: string;
  durationInFrames: number;
  template: string;
  headline: string;
  subline: string;
  statValue?: string;
  items: string[];
}

const BeatCard: React.FC<{ beat: StoryBeat }> = ({ beat }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const scale = spring({ frame, fps, config: { damping: 16, stiffness: 200 } });

  return (
    <AbsoluteFill
      style={{
        backgroundColor: '#0C0C0B',
        color: '#F5F5F0',
        justifyContent: 'center',
        alignItems: 'center',
        padding: 80,
        fontFamily: 'system-ui, sans-serif',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: 920,
          backgroundColor: 'rgba(24, 24, 22, 0.92)',
          border: '1px solid rgba(255, 255, 255, 0.16)',
          borderRadius: 16,
          padding: 48,
          transform: \`scale(\${0.92 + 0.08 * scale})\`,
          opacity: Math.min(1, frame / 6),
        }}
      >
        <div style={{ fontSize: 22, color: '#22C55E', marginBottom: 16 }}>
          {beat.template.replace(/_/g, ' ')}
        </div>
        {beat.statValue ? (
          <div style={{ fontSize: 96, fontWeight: 700, marginBottom: 12 }}>
            {beat.statValue}
          </div>
        ) : null}
        <h1 style={{ fontSize: 58, fontWeight: 700, margin: 0, lineHeight: 1.12 }}>
          {beat.headline}
        </h1>
        {beat.subline ? (
          <p style={{ fontSize: 30, color: '#B4B4AC', marginTop: 20, lineHeight: 1.4 }}>
            {beat.subline}
          </p>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};

export const StoryFrameVideo: React.FC = () => {
  let cursor = 0;
  return (
    <AbsoluteFill style={{ backgroundColor: '#0C0C0B' }}>
      {(storyboard.beats as StoryBeat[]).map((beat) => {
        const from = cursor;
        cursor += beat.durationInFrames;
        return (
          <Sequence key={beat.id} from={from} durationInFrames={beat.durationInFrames}>
            <BeatCard beat={beat} />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
`;

  const indexTs = `import { registerRoot } from 'remotion';
import { RemotionRoot } from './Root';

registerRoot(RemotionRoot);
`;

  const claudePromptMd = `# Remotion Expansion Prompt

Use this prompt inside your local coding agent after installing \`remotion-dev/skills\`:

\`\`\`bash
npm install
npx skills add remotion-dev/skills
\`\`\`

Then paste:

> Upgrade \`src/Composition.tsx\` using \`src/storyboard.json\` (${width}x${height} at ${fps}fps, ${project.beats.length} beats).
> Follow \`remotion-dev/skills\` best practices:
> - Replace the starter \`BeatCard\` with dedicated spring-animated components for every \`template\` ID in \`storyboard.json\`.
> - Add word-by-word karaoke captions driven by \`captionWords\` inside vertical safe zones (12% top, 18% bottom).
> - Add whip-pan and zoom transitions between sequences with subtle film grain and radial vignette.
> - Keep all assets local inside \`public/\` and verify \`npm run build\` renders \`out/video.mp4\`.
`;

  return {
    'package.json': packageJson,
    'src/index.ts': indexTs,
    'src/Root.tsx': rootTsx,
    'src/Composition.tsx': compositionTsx,
    'src/storyboard.json': JSON.stringify(exportStoryboard, null, 2),
    'CLAUDE_CODE_PROMPT.md': claudePromptMd,
    'README.md': `# ${project.title}\n\nRun \`npm install\` then \`npm start\` to preview, or \`npm run build\` to render \`out/video.mp4\`.\nSee \`CLAUDE_CODE_PROMPT.md\` for upgrading templates with \`remotion-dev/skills\`.\n`,
  };
}

export function createRemotionProjectZip(project: VideoStudioProject): Uint8Array {
  const files = buildRemotionBundleFiles(project);
  const zippedInput: Record<string, Uint8Array> = {};
  for (const [path, contents] of Object.entries(files)) {
    zippedInput[path] = strToU8(contents);
  }
  return zipSync(zippedInput, { level: 6 });
}
