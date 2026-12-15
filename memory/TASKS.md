# Active & Completed Tasks

One-line task history reflecting the current codebase in `src/`.

## Completed Tasks
- [x] **2026-10-08 | Request Abort & Error Boundaries:** Implemented `AbortController` cancellation, `ErrorBoundary.tsx`, and `Forbidden403View.tsx`.
- [x] **2026-10-15 | Exponential Backoff Fetch:** Added `fetchWithExponentialBackoff` and `abortableSleep` in `src/utils/retryFetch.ts`.
- [x] **2026-11-13 | Dark Editorial UI & Design Discipline:** Unified dark palette, `CustomDropdown.tsx`, desktop Beat Inspector, and mobile `BeatBottomSheet.tsx` with zero em dashes, emojis, or pill buttons.
- [x] **2026-11-20 | Workspace Persistence & AI Usage:** Added IndexedDB storage (`indexedDbStore.ts`, `workspaceStorage.ts`), `historyStorage.ts`, `copiedBeatsStorage.ts`, `stylePresetStorage.ts`, and `aiUsageStorage.ts` (`AiUsageView.tsx`).
- [x] **2026-11-27 | Single-Beat Quick Rewrite:** Built `src/services/beatRewriteService.ts` with Story Bible locking and 1-step Undo.
- [x] **2026-12-02 | Multimodal Reference Attachments:** Added image resizing (`imageAttachment.ts`) and HTML5 video frame sampling (`videoAttachment.ts`) for `AssistantChatDrawer.tsx`.
- [x] **2026-12-05 | Google Flow I2V & Speaking-Pace Guard:** Added Start Frame + Motion pairs, `characterContinuity.ts` Reference Plates, Voiceover-in-Audio toggle, and `evaluateVideoClipVoiceoverPace` (`timelineExport.ts`).
- [x] **2026-12-13 | Lightweight Gemini-Only 3-Step Direct Pipeline:** Replaced 5-stage pipeline, Groq, Series Roadmap, EDL/SRT/CSV, and auto Thumbnail/CTA panels with `directPipeline.ts`, `geminiApi.ts`, `textSanitizers.ts`, `.md`/`.json` import/export, and 62 passing tests in `src/tests/systemTestSuite.ts`.

- [x] **2026-12-13 | Phrase-Level Image Beats, Input Hardening & Prompt Quality Upgrades:** Upgraded Text to Image beat segmentation (`beatSplitting.ts`), hardened Gemini security/retry (`x-goog-api-key`, `DEV`-only env key, Flash Lite one-click retry), and added regression hardening for Stop-Motion, Documentary, and 2D Cartoon pipelines.
- [x] **2026-12-15 | Series Continuity Lock, SRT Captions, Rich Reference Plates & Batch Repair:** Added reusable Series Story Bible lock in `GeneratorForm`, wired StoryBible-backed Character/Location/Prop Reference Plates (`CharacterReferenceModal.tsx`), added `.srt` timed caption export (`timelineExport.ts`), and added one-click `Fix Flagged Beats` batch repair in `ResultsView.tsx`.

## Active Tasks
- [ ] **Optional Future Architecture Cleanup:** Modularize oversized UI components (`ResultsView.tsx`, `GeneratorForm.tsx`, `AssistantChatDrawer.tsx`) and pipeline submodules when prioritized.
