# Project Architecture & Stack

## StoryFrame
- **Description:** Lightweight Story to Image & Story to Video Prompt Breakdown Generator.
- **Framework:** React SPA (Vite)
- **Language:** TypeScript
- **Styling:** Tailwind CSS v4 (Obsidian dark editorial aesthetic with amber/emerald semantic accents)
- **Backend / API Model:** Client-side Bring Your Own Key (BYOK) **Google Gemini only** (`geminiApi.ts`):
  - `gemini-4-hydrogen` (Standard)
  - `gemini-3.1-flash-lite` (Free Tier Lite / fallback)
  - `gemini-3.1-pro-preview` (Pro Reasoning)
  - API keys stay strictly in browser sessionStorage/memory with zero server telemetry.

## System Modes & Capabilities
1. **3-Step Direct Pipeline (`directPipeline.ts`):**
   - **Step 1 (`planNarrationClips` + `stage0Prepare.ts`):** Normalizes input text, extracts optional `NOTES:`, strips inline `(beat N)` tags, and deterministically splits narration into Image scenes (1 sentence per scene, 1-2 beats) or Video clips calibrated to exact clip length (`3s` ~8 words max, `4s` ~11 words, `5s` ~14 words, or custom `1s-60s`).
   - **Step 2 (`generateStoryBible`):** Single Gemini JSON schema call locking `styleFamily` (`minimalist_flat`, `illustration_2d`, `stop_motion`, `stylized_3d`, `photoreal`), `worldStyle`, `colorPalette`, `lighting`, `cast` (`visualLock` 30-55 words + `firstSceneIndex`), `locations` (`visualLock` 25-50 words), `events`, `withheld` secrets, and `forbidden` elements.
   - **Step 3 (`generateSceneBatch` + `validateAndSanitizeBeat`):** Batched shot & prompt writing (2 scenes/batch for 16:9, 4 scenes/batch for 9:16) with progressive UI updates, `groundedCheckpoint.ts` resume support, and a clean 5-rule sanitizer (`textSanitizers.ts`).
2. **Text to Image Mode:**
   - Frozen still-frame prompts ending with `--ar 9:16` or `--ar 16:9`. Strips camera movement words and audio cues via `sanitizeMotionForStillFrame`.
3. **Text to Video Mode (Standard & Flow I2V):**
   - **Standard Video:** Single self-contained clip prompt starting with `(~Xs clip) ` and trailing `Audio: ...` cue (spoken voiceover + SFX when enabled, or ambient SFX only), zero `--ar` flag.
   - **Flow I2V (`Start Frame + Motion`):** Pairs a frozen silent `startFramePrompt` (ending with `--ar 9:16` / `--ar 16:9`) with an `i2vMotionPrompt` (`(~Xs clip) ` + motion + camera move + trailing `Audio: ...`, zero `--ar`).
   - **Speaking-Pace Guard (`timelineExport.ts`):** Flags tight spoken word counts (`evaluateVideoClipVoiceoverPace`) for short clips.
4. **Assistant & Workspace Tools:**
   - `AssistantChatDrawer.tsx` + `assistantChatService.ts` for story ideation, beat edits (`[REVISE_BEAT]`), character style sync (`[APPLY_CHARACTER_STYLE]`), reference image/video style extraction, and one-click **"Write Thumbnail Prompt"** / **"Write CTA Outro Prompt"** (`[COPYABLE_PROMPT]` cards).
   - Single-Beat Quick Rewrite (`beatRewriteService.ts`), Saveable Style Presets (`stylePresetStorage.ts`), Reference Plates (`characterContinuity.ts`), Clean Markdown (`.md`) storyboard export/import (`markdownExport.ts`, `markdownImport.ts`), and History `.json` workspace backup/restore (`workspaceStorage.ts`).
