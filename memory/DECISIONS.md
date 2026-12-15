# Approved Decisions

One-line decision log for StoryFrame. Features retired during the lightweight Direct Pipeline consolidation are marked `Removed` and must not be recreated.

## Active Architectural & Product Decisions
- **2026-09-27 | Mode & Duration Separation | Status: Active:** Isolate Image pacing (`planNarrationClips` in `src/services/directPipeline.ts`) from Video clip lengths (`targetVideoDuration`, 1s-60s standard or 3s-15s Flow I2V).
- **2026-10-08 | Abort Control & Adaptive Timeouts | Status: Active:** Every Gemini request supports `AbortController` cancellation (`src/utils/retryFetch.ts`, `src/App.tsx`, `src/components/ResultsView.tsx`).
- **2026-10-15 | Exponential Backoff for 503 / 429 | Status: Active:** Retry transient 503/429 responses with exponential backoff in `src/utils/retryFetch.ts` while immediately failing on `limit: 0` or daily quota exhaustion.
- **2026-10-25 | Direct Aspect Ratio Enforcement | Status: Active:** Still prompts embed `--ar 9:16` or `--ar 16:9`; video motion prompts omit `--ar` (`src/services/directPipeline.ts`).
- **2026-10-28 | Top-Nav Assistant & 403 View | Status: Active:** `Header.tsx` places `AI Assistant` beside `History`, and `Forbidden403View.tsx` handles HTTP 403 permission diagnostics.
- **2026-11-13 | UI/UX System Unification | Status: Active:** Dark obsidian palette (`#0C0C0B` / `#121211`), zero purple gradients, Title Case buttons, zero pill buttons, and zero em dashes or emojis.
- **2026-11-13 | Gemini Thinking Extraction & Single-Model Tiers | Status: Active:** Default to `gemini-4-hydrogen`, filter `thought` parts in `extractGeminiResponseText` (`src/services/geminiApi.ts`), and support single-model tiers (`gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-3.1-pro-preview`).
- **2026-11-20 | Real AI Token Usage Tracking | Status: Active:** Track Gemini token usage locally via `src/services/aiUsageStorage.ts` and display stats in `src/components/AiUsageView.tsx`.
- **2026-11-27 | Single-Beat Quick Rewrite & Style Presets | Status: Active:** `src/services/beatRewriteService.ts` rewrites single beats with 1-step Undo, `src/services/stylePresetStorage.ts` saves style presets, and `src/services/copiedBeatsStorage.ts` tracks copied hashes.
- **2026-12-02 | Pure Visual-Style Reference Extraction | Status: Active:** `assistantChatService.ts`, `imageAttachment.ts`, and `videoAttachment.ts` extract reusable rendering style phrases without story objects unless requested.
- **2026-12-05 | Google Flow I2V & Voiceover Audio Toggle | Status: Active:** Support Standard Video and Flow I2V (`startFramePrompt` + `i2vMotionPrompt`), Voiceover-in-Audio toggle (`videoVoiceoverAudio`), and `evaluateVideoClipVoiceoverPace` (`src/services/timelineExport.ts`).
- **2026-12-13 | Lightweight 3-Step Gemini Direct Pipeline | Status: Active:** Replace legacy multi-stage files with `src/services/directPipeline.ts` (Step 1 `planNarrationClips`, Step 2 `generateStoryBible`, Step 3 `generateSceneBatch` + `validateAndSanitizeBeat`), `src/services/textSanitizers.ts`, and `src/services/geminiApi.ts`.
- **2026-12-13 | Clean Markdown Export & Assistant Thumbnail/CTA | Status: Active:** Export and round-trip import `.md` storyboards (`markdownExport.ts`, `markdownImport.ts`) and `.json` workspace backups (`universalImport.ts`), with Thumbnail & CTA prompts generated on demand inside `AssistantChatDrawer.tsx`.
- **2026-12-15 | Series Continuity Lock, SRT Captions & Batch Repair | Status: Active:** Added optional Series Continuity Lock from History (`applyLockedSeriesBible`), lightweight `.srt` caption export (`generateSrtCaptions`), and one-click `Fix Flagged Beats` batch repair (`ResultsView.tsx`). Reference Plates modal removed from `ResultsView.tsx` since StoryBible continuity locks are already embedded in beat prompts and exports.

## Removed Features (Do Not Recreate)
- **2026-12-13 | Multi-Stage Pipeline (`stage1StoryBible`, `stage2BeatPlan`, `stage3PromptWriter`, `stage4VerifyRepair`, `groundedPipeline`, `enhanceStoryArchitect`, `bibleCache`) | Status: Removed:** Replaced by the 3-step `src/services/directPipeline.ts`.
- **2026-12-13 | Regex Prompt Reconstruction (`promptCompiler`, `beatProgressionEngine`, `pipelineSchemas`) | Status: Removed:** Replaced by lightweight `validateAndSanitizeBeat` and `src/services/textSanitizers.ts`.
- **2026-12-13 | Groq Dual-Provider (`groqClient`, `unifiedAiService`, `VITE_GROQ_API_KEY`) | Status: Removed:** StoryFrame is strictly Google Gemini BYOK (`src/services/geminiApi.ts`).
- **2026-12-13 | Auto Thumbnail Card & CTA Outro Engine | Status: Removed:** Replaced by one-click `[COPYABLE_PROMPT]` cards in `AssistantChatDrawer.tsx`.
- **2026-12-13 | Series Roadmap & Manuscript Parser (`SeriesRoadmapModal`, `scriptParser`) | Status: Removed:** Removed to keep StoryFrame focused on direct script-to-storyboard generation.
- **2026-12-13 | EDL & CSV Exports | Status: Removed:** Replaced by clean `.md` export/import, `.json` History backups, and lightweight `.srt` timed voiceover captions (`timelineExport.ts`).
