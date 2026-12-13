# StoryFrame: Architecture Digest

> **Document Purpose:** Reference summary of StoryFrame's lightweight client-side architecture, 3-step Direct Pipeline, Flow I2V workflow, Google Gemini BYOK integration, and browser-local persistence.

---

## 1. Product Overview

StoryFrame converts raw scripts and stories into production-ready visual storyboards and prompt blueprints for:
1. **Text-to-Image Generators:** Midjourney, Flux, Ideogram, Leonardo, Imagen, and compatible diffusion/image models.
2. **Text-to-Video & Image-to-Video Workflows:** Google Flow & Veo (including Start Frame + Flow Motion I2V pairs), Kling AI, Runway, Luma Dream Machine, Hailuo, Pika, and Sora.
3. **Portable Storyboards:** Clean Markdown (`.md`) storyboard export/import and `.json` workspace backups.

---

## 2. Core Functional Pillars

### 2.1 Lightweight 3-Step Direct Pipeline (`src/services/directPipeline.ts`)
- **Step 1 (`planNarrationClips`, `stage0Prepare.ts`):** Normalizes scripts, preserves author `NOTES:`, strips manual `(beat N)` tags before word counting, and splits narration cleanly to match Image beat cadence or exact Video clip durations (`3s` ~8 words max, `4s` ~11 words, `5s` ~14 words, or custom `1s-60s`).
- **Step 2 (`generateStoryBible`):** Single Gemini schema call locking `styleFamily` (`minimalist_flat`, `illustration_2d`, `stop_motion`, `stylized_3d`, `photoreal`), `worldStyle`, `colorPalette`, `lighting`, `cast` (`visualLock` 30-55 words + `firstSceneIndex`), `locations` (`visualLock` 25-50 words), `events`, `withheld` secrets, and `forbidden` elements.
- **Step 3 (`generateSceneBatch` + `validateAndSanitizeBeat`):** Batched visual prompt writing with a lightweight 5-rule sanitizer (`textSanitizers.ts`) that swaps snake_case IDs, strips `[template]` placeholders, removes camera motion/audio leaks from frozen still frames, enforces `--ar` on stills vs `(~Xs clip)` on video prompts, and flags Close-Up contradictions.
- **Checkpointing (`groundedCheckpoint.ts`):** Saves the locked Story Bible and completed scene batches in `localStorage` so interrupted runs can resume cleanly.

### 2.2 Visual & Video Output Workflows (`directPipeline.ts`, `characterContinuity.ts`)
- **Text to Image:** Frozen still-frame prompts ending with `--ar 9:16` or `--ar 16:9` with zero motion or audio cues.
- **Standard Text to Video:** Single motion prompt per beat starting with `(~Xs clip) ` and trailing `Audio: ...` cues (no `--ar` flag).
- **Flow I2V (Start + Motion):** Pairs a frozen silent `Start Frame` (`--ar 9:16` / `--ar 16:9`) with a `Flow Motion` prompt (`(~Xs clip) ` + motion + camera move + `Audio: ...`, no `--ar`).
- **Reference Plates (`CharacterReferenceModal.tsx`):** Generates style-faithful 3-angle **Character Reference Packets** and empty **Location Master Plates** for Google Flow ingredient uploads.

### 2.3 Gemini BYOK & Workspace Tools
- **Google Gemini Only (`geminiApi.ts`):** Supports Gemini 4 Hydrogen (Standard), Gemini 3.1 Flash Lite (Lite / fallback), and Gemini 3.1 Pro Preview (Pro Reasoning) with client-side `AbortController` cancellation and quota-safe pacing.
- **Interactive Assistant (`AssistantChatDrawer.tsx`, `assistantChatService.ts`):** Multimodal creative co-pilot with reference image/video style extraction, live beat/style edits, and one-click **Write Thumbnail Prompt** / **Write CTA Outro Prompt** cards (`[COPYABLE_PROMPT]`).
- **Single-Beat Quick Rewrite (`beatRewriteService.ts`):** Rewrites individual beats with locked Story Bible continuity and 1-step Undo.
- **Local-First Storage (`indexedDbStore.ts`, `workspaceStorage.ts`):** IndexedDB-backed history, style presets, copied beat tracking, AI token usage stats, and `.md` / `.json` export and import.
