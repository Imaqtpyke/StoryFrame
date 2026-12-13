# Memory Index

Directory of persistent memory files for StoryFrame.

## Memory Structure
- [MEMORY.md](./MEMORY.md) - User profile, design preferences, communication style, and recurring needs.
- [PROJECTS.md](./PROJECTS.md) - Active projects, architecture, tech stack, and system capabilities.
- [DECISIONS.md](./DECISIONS.md) - Approved technical, design, product, and architectural decisions.
- [KNOWLEDGE.md](./KNOWLEDGE.md) - Reusable lessons, procedures, references, and troubleshooting notes.
- [TASKS.md](./TASKS.md) - Current tasks, priorities, completed milestones, and follow-ups.

## Current Priorities
1. Maintain the lightweight Gemini-only 3-step Direct Pipeline (`directPipeline.ts`: `planNarrationClips` -> single Story Bible JSON lock -> batched prompt writing + 5-rule `validateAndSanitizeBeat`) with zero regex prompt reconstruction loops.
2. Honor every visual style family natively (`minimalist_flat`, `illustration_2d`, `stop_motion`, `stylized_3d`, `photoreal`) without leaking camera-lens jargon onto stickman or 2D drawn styles (`visualLock` cast 30 to 55 words, locations 25 to 50 words in `STORY_BIBLE_SCHEMA`).
3. Keep Text to Image (frozen stills with `--ar` flag and zero motion/audio cues) strictly isolated from Text to Video (Standard Video or Flow I2V Start Frame + Motion pairs with `(~Xs clip)` pacing and zero `--ar` on motion prompts).
4. Keep exports and UX minimal: Clean Markdown (`.md`) storyboard export/import, History `.json` backup/import, Single-Beat Quick Rewrite, Reference Plates, and Assistant one-click Thumbnail & CTA prompt cards (`[COPYABLE_PROMPT]`).

