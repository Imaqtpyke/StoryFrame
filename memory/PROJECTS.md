# Project Architecture & Stack

## StoryFrame
- **Description:** Story to Image Prompt & Narrator Script Generator / Story to Video Prompt & Production Script Generator.
- **Framework:** React SPA (Vite)
- **Language:** TypeScript
- **Styling:** Tailwind CSS v4 (Obsidian dark editorial aesthetic with amber/emerald semantic accents)
- **Backend / API Model:** Client-side Bring Your Own Key (BYOK) dual-provider architecture:
  - **Google Gemini:** Direct browser execution via Google Generative Language API (`gemini-4-hydrogen` Standard, `gemini-3.1-flash-lite` Free Tier Lite, `gemini-3.1-pro-preview` Pro).
  - **Groq Cloud:** Direct browser execution to Groq Cloud OpenAI-compatible endpoint (`https://api.groq.com/openai/v1/chat/completions`) supporting `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, `openai/gpt-oss-20b`, and custom IDs.
  - Keys stay strictly in browser sessionStorage/memory with zero server telemetry.

## System Modes & Capabilities
1. **Unified 5-Stage Grounded Pipeline (`groundedPipeline.ts`):**
   - **Stage 0 (`stage0Prepare.ts`):** Word indexing, inline `(beat N)` stripping, and optional NOTES parsing.
   - **Stage 1 (`stage1StoryBible.ts`):** Extracts locked `styleProfile`, cast visual/wardrobe/anatomy locks, locations, motifs, referents, withheld secrets, forbidden anachronisms, and lighting arc.
   - **Stage 2 (`stage2BeatPlan.ts`):** Picture-grounded beat planning with sequential `1..N` repair, 100% narration word coverage, Option B Image Phrase Cuts (`2-6` words), Video clip alignment (`3s-15s`), and optional Opening 3s Visual Hook contrast.
   - **Stage 3 (`stage3PromptWriter.ts`):** Progressive beat-by-beat visual prompt authoring with tactile style-matched surface textures and physical details, zero quoted speech in visual prose, and zero em dashes.
   - **Stage 4 (`stage4VerifyRepair.ts`):** Deterministic structural/continuity checks with targeted repair and `groundedCheckpoint.ts` resume support.
2. **Text to Image Mode:**
   - Frozen still-frame prompts (`Generate a single still image of:`) with camera framing, `--ar 9:16` or `--ar 16:9`, sanitized motion verbs (`beatProgressionEngine.ts`), and zero audio cues.
3. **Text to Video Mode (Standard & Flow I2V):**
   - **Standard Video:** Standalone progressive video beats aligned to `targetVideoDuration` (`1s-60s`) with zero `--ar`.
   - **Flow I2V (`Start Frame + Motion`):** Compiles frozen caption-safe Start Frame stills (`--ar` at end) paired with concise Flow Motion prompts (`Animate from the Start Frame`) and 3s-15s duration clamping.
   - **Narrator Voiceover Audio & Pace Guard:** Video-only toggle (default ON) embedding `beat.textSpan` cleanly inside trailing `Audio:` cues (`formatVoiceoverAudioCue`) while keeping Start Frames frozen and silent, paired with automatic tight-pace warnings (`evaluateVideoClipVoiceoverPace`).
4. **AI Assistant & Continuity Tools:**
   - Dedicated `AssistantChatDrawer.tsx` + `assistantChatService.ts` for story ideation, beat/thumbnail/CTA revisions (`[REVISE_BEAT]`, `[REVISE_THUMBNAIL]`, `[REVISE_CTA]`), multi-image references (`imageAttachment.ts`), and style-only reference video extraction (`videoAttachment.ts`).
   - Single-Beat Quick Rewrite (`beatRewriteService.ts`), Saveable Style Presets (`stylePresetStorage.ts`), Reference Plates (`characterContinuity.ts`), Cover Thumbnail & Story-Adaptive CTA blueprints (`promptCompiler.ts`), and EDL/SRT/CSV/MD/JSON exports (`timelineExport.ts`).
