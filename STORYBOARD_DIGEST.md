# StoryFrame: Architecture Digest

> **Document Purpose:** Reference summary of StoryFrame's current client-side architecture, 5-stage grounded storyboard pipeline, Flow I2V workflow, multi-provider AI layer (Google Gemini + Groq Cloud), and browser-local persistence.

---

## 1. Product Overview

StoryFrame converts raw scripts, concepts, and structured outlines into production-ready visual storyboards and prompt blueprints for:
1. **Text-to-Image Generators:** Midjourney, Flux, Ideogram, Leonardo, Imagen, and compatible diffusion/image models.
2. **Text-to-Video & Image-to-Video Workflows:** Google Flow & Veo (including Start Frame + Flow Motion I2V pairs), Kling AI, Runway, Luma Dream Machine, Hailuo, Pika, and Sora.
3. **Narration & Editing Pipelines:** Direct exports for Premiere/DaVinci EDL, SRT subtitles, CSV shot lists, Markdown production bibles, and JSON workspace backups.

---

## 2. Core Functional Pillars

### 2.1 Grounded 5-Stage Storyboard Pipeline (`src/services/`)
- **Stage 0 (`stage0Prepare.ts`):** Normalizes input scripts, preserves author notes, strips manual beat markers for clean spoken word counts, and computes narration pace targets (~130–150 WPM).
- **Stage 1 (`stage1StoryBible.ts`):** Extracts locked visual identity rules: global `StyleProfile`, biometric/wardrobe `characterSheet`, architectural/lighting `locationSheet`, core threat/prop rules, and spatial layout.
- **Stage 2 (`stage2BeatPlan.ts`):** Splits narration into timed scenes and beat cuts (`Automatic` pacing or `Manual Beats` via `(beat N)` tags, plus `Opening 3s Visual Hook Priority`).
- **Stage 3 (`stage3PromptWriter.ts`):** Generates self-contained visual prompts per beat (or batched scenes) with strict entity and style grounding.
- **Stage 4 (`stage4VerifyRepair.ts`):** Runs deterministic checks (text/quote leaks, shingle overlap, forbidden elements, entity whitelist, grammar, and story flow), repairs failing beats, and executes a scene-level critic pass.
- **Checkpointing (`groundedCheckpoint.ts`):** Saves completed stages and scenes in IndexedDB/localStorage so interrupted runs can resume without re-running completed scenes.

### 2.2 Visual & Video Output Compilation (`promptCompiler.ts`, `characterContinuity.ts`)
- **Text-to-Image & Standard Video:** Compiles universal beat prompts with locked framing, optics, and lighting cues plus platform aspect ratios (`9:16` Short / `16:9` Long).
- **Flow I2V Mode:** Generates paired frozen **Start Frame** prompts (silent, text-free initial state) and **Flow Motion** prompts (camera movement, action dynamics, and optional narrator voiceover audio cues).
- **Reference Plates (`CharacterReferenceModal.tsx`):** Produces multi-angle **Character Plates** and empty **Location Plates** for image-to-video reference workflows.
- **Cover & Engagement Prompts:** Compiles adaptive **Hero Thumbnail** and **Call-to-Action Outro** prompts (Video Loop or Still Frame) with platform safe-zone guidance.

### 2.3 Multi-Provider AI & Workspace Tools
- **BYOK Dual-Provider Engine (`unifiedAiService.ts`, `geminiClient.ts`, `groqClient.ts`):**
  - **Google Gemini:** Gemini 3.1 Flash Lite, Gemini 4 Hydrogen, Gemini 3.1 Pro Preview (with automatic fallback chains and client-side `AbortController` cancellation).
  - **Groq Cloud:** OpenAI GPT-OSS 120B, Qwen 3.8 27B (vision-capable), OpenAI GPT-OSS 20B, or custom Groq model IDs.
- **Interactive Assistant (`AssistantChatDrawer.tsx`, `assistantChatService.ts`):** Multimodal story brainstormer and prompt editor supporting reference images/videos, character style syncing, and live prompt updates.
- **Single-Beat Quick Rewrite (`beatRewriteService.ts`):** Rewrites individual beats on demand with instant undo support.
- **Series Continuity (`SeriesRoadmapModal.tsx`, `seriesContinuityStorage.ts`):** Plans multi-episode arcs and carries locked cast/location/style rules into sequential episode drafts.
- **Local-First Storage (`indexedDbStore.ts`, `workspaceStorage.ts`):** IndexedDB-backed history, style presets, copied beat tracking, AI token usage stats, and full `.json` workspace export/import.
