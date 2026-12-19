# StoryFrame

**Story to Image & Story to Video Prompt Breakdown Generator**

StoryFrame turns raw stories and narrator scripts into scene-by-scene visual prompt blueprints for generative image models and AI video tools (including Google Flow), with locked cast/location continuity, Start Frame + Motion I2V pairs, and clean Markdown exports.

---

## Key Features

- **Lightweight 3-Step Direct Pipeline**: Splits narration to match your exact clip timing, locks a unified Story Bible (cast, locations, events, secrets, visual style), and writes self-contained visual prompts in batches with automatic 5-rule cleanup.
- **Style-Native Fidelity**: Honors your exact visual style (from minimalist stickman and 2D illustration to claymation, stylized 3D, or photoreal cinema) without forcing unwanted camera-lens jargon onto flat or drawn styles.
- **Text to Image & Flow I2V Video Modes**: Produces frozen single-still Image prompts (`--ar 9:16` / `--ar 16:9`) or **Flow I2V** pairs (frozen Start Frame `--ar` + Flow Motion prompt).
- **Narrator Voiceover Audio & Pace Guard**: Video mode toggle (default ON) weaves spoken narration into trailing `Audio:` cues while keeping Start Frames frozen and silent, flagging tight spoken word counts on short clips.
- **AI Assistant & Quick Rewrite**: Co-pilot drawer for story drafting, beat revisions, reference image/video style extraction, and one-click **Write Thumbnail Prompt** / **Write CTA Outro Prompt** cards, plus inline per-beat Quick Rewrite.
- **Clean `.md` Exports & Local History**: One-click beat copy, Copy All Prompts, enriched Markdown (`.md`) storyboard export/import (including detailed cast, location, prop, hero-object, state-timeline, color-script, overlay, and continuity notes), and `.json` History backups stored locally in your browser.

---

## Tech Stack

- **Framework**: [React 19](https://react.dev/) + [TypeScript](https://www.typescriptlang.org/)
- **Bundler & Dev Server**: [Vite](https://vitejs.dev/)
- **Styling**: [Tailwind CSS v4](https://tailwindcss.com/)
- **Icons**: [Lucide React](https://lucide.dev/)
- **AI Provider (Client-Side BYOK)**: Google Gemini (`gemini-helium`, `gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-3.1-pro-preview`)

---

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) (version 18 or higher recommended)
- `npm`
- A [Google Gemini API Key](https://aistudio.google.com/)

### Installation

1. **Install dependencies**:
   ```bash
   npm ci
   ```

2. **Configure optional local-development environment variables**:
   See `.env.example` for optional local-dev `VITE_GEMINI_API_KEY` defaults (ignored in production builds), or enter your API key directly in the browser under **Model & API Settings** (session-scoped BYOK).

3. **Start the development server**:
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000`.

---

## Available Scripts

- `npm run dev` - Starts the Vite development server on port 3000.
- `npm run build` - Compiles TypeScript and builds static assets into `dist/`.
- `npm run preview` - Previews the production build locally.
- `npm run lint` - Runs TypeScript type-checking (`tsc --noEmit`).
- `npm test` - Runs the automated verification suite (`tsx src/tests/systemTestSuite.ts`).
- `npm run eval:corpus` - Scans `eval-corpus/` storyboards and runs live regression checks.
- `npm run eval:corpus:strict` - Same as `eval:corpus`, failing if metrics exceed baseline ceilings.

---

## License

This project is open-source under the [MIT License](LICENSE).
