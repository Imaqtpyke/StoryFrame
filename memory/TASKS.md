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

## Active Tasks
- [ ] **Phrase-Level Image Beats, Input Hardening & Prompt Quality Upgrades:** Upgrade Text to Image beat segmentation (`beatSplitting.ts`), fix sentence splitting & automatic-mode `(N)` marker collisions, strengthen Story Bible & beat prompt validation, tighten Gemini security/reliability (`x-goog-api-key` header, `DEV`-only env key, explicit Flash Lite retry), and clean up repo/bundle hygiene.
