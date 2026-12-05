# StoryFrame

**Cinematic Story, Shot Taxonomy, and Narrator Script Breakdown Generator**

StoryFrame transforms raw story ideas, narrator scripts, and structured manuscripts into scene-by-scene production blueprints for generative image and AI video workflows, complete with camera shot taxonomies, continuity sheets, Flow I2V pairs, and timed narrator scripts.

---

## Key Features

- **Unified Grounded 5-Stage Pipeline**: Locks character anatomy, wardrobe, locations, lighting arcs, and visual style before generating beats, repairing continuity drift automatically.
- **Text to Image & Text to Video Modes**: Produces frozen single-still Image prompts (with `--ar 9:16` / `--ar 16:9`) or Standard Video and **Flow I2V** pairs (caption-safe frozen Start Frame + progressive Flow Motion prompt).
- **Narrator Voiceover Audio & Pace Guard**: Video mode toggle (default ON) embeds each beat's spoken narration cleanly inside trailing `Audio:` cues while keeping Start Frames silent, and warns automatically when spoken word counts run tight for 3s+ clips.
- **Tactile Visual Craft & Continuity**: Matches optical lenses and physical surface textures (wear, grain, fabric, patina) strictly to the chosen style family without leaking camera jargon onto 2D, pixel, or clay styles.
- **AI Assistant & Style Extraction**: Co-pilot drawer for story drafting, beat/thumbnail/CTA revisions, reference image analysis, and style-only reference video extraction.
- **Production Exports**: One-click batch prompt copy, Reference Plates, CMX 3600 `.edl` timelines, `.srt` subtitles, `.csv` shot lists, `.md` storyboards, and `.json` payloads.

---

## Tech Stack

- **Framework**: [React 19](https://react.dev/) + [TypeScript](https://www.typescriptlang.org/)
- **Bundler & Dev Server**: [Vite](https://vitejs.dev/)
- **Styling**: [Tailwind CSS v4](https://tailwindcss.com/)
- **Icons**: [Lucide React](https://lucide.dev/)
- **AI Providers (Client-Side BYOK)**: Google Gemini (`gemini-4-hydrogen`, `gemini-3.1-flash-lite`, `gemini-3.1-pro-preview`) and Groq Cloud (`openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, `openai/gpt-oss-20b`)

---

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) (version 18 or higher recommended)
- `npm`, `pnpm`, or `bun`
- A [Google Gemini API Key](https://aistudio.google.com/) or [Groq API Key](https://console.groq.com/keys)

### Installation

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Configure optional environment variables**:
   See `.env.example` for optional `VITE_GEMINI_API_KEY` defaults, or enter your API key directly in the browser under **Model & API Settings** (session-scoped BYOK).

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
- `npx tsx src/tests/systemTestSuite.ts` - Executes the automated system verification suite.

---

## License

This project is open-source under the [MIT License](LICENSE).
