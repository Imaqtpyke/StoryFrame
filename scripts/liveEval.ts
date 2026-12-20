import fs from 'fs';
import path from 'path';
import type { GeminiModelQuality } from '../src/types';
import {
  UNSEEN_EVAL_CORPUS,
  formatEvalReportMarkdown,
  runLiveEvalSuite,
  type EvalModeSelection,
} from '../src/services/pipeline/liveEvalHarness';

const VALID_MODELS = new Set<GeminiModelQuality>([
  'lite',
  'flash35lite',
  'flash38',
  'hydrogen',
  'standard',
  'high',
]);

function readArgValue(args: string[], prefix: string): string | undefined {
  const hit = args.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length).trim() : undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const noJudge = args.includes('--no-judge');
  const rawMode = (readArgValue(args, '--mode=') || 'both').toLowerCase();
  const modeSelection: EvalModeSelection =
    rawMode === 'on' || rawMode === 'off' || rawMode === 'both' ? rawMode : 'both';
  const rawModel = readArgValue(args, '--model=') || 'standard';
  const modelQuality: GeminiModelQuality = VALID_MODELS.has(rawModel as GeminiModelQuality)
    ? (rawModel as GeminiModelQuality)
    : 'standard';
  const scriptFilter = readArgValue(args, '--script=');
  const limitRaw = readArgValue(args, '--limit=');
  const outPath = readArgValue(args, '--out=');

  let selected = scriptFilter
    ? UNSEEN_EVAL_CORPUS.filter((s) => s.id === scriptFilter)
    : [...UNSEEN_EVAL_CORPUS];

  if (limitRaw) {
    const parsedLimit = parseInt(limitRaw, 10);
    if (Number.isFinite(parsedLimit) && parsedLimit > 0) {
      selected = selected.slice(0, parsedLimit);
    }
  }

  if (selected.length === 0) {
    console.error(
      `No matching corpus scripts found. Available IDs: ${UNSEEN_EVAL_CORPUS.map((s) => s.id).join(', ')}`
    );
    process.exit(1);
  }

  if (dryRun) {
    console.log(`\n=== STORYFRAME PHASE C — LIVE EVAL DRY RUN ===`);
    console.log(
      `Scripts: ${selected.length} | Modes: ${modeSelection} | Model: ${modelQuality} | Blind Judge: ${!noJudge}`
    );
    for (const s of selected) {
      const words = s.story.split(/\s+/).filter(Boolean).length;
      console.log(
        `- [${s.id}] (${s.genre}) "${s.title}" — ${words} words | tags: ${s.stressTags.join(', ')}`
      );
    }
    console.log(
      `\nTo run live against Gemini (BYOK): GEMINI_API_KEY="YOUR_KEY" npm run eval:live -- --mode=${modeSelection} --limit=${selected.length}`
    );
    return;
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    console.error(
      'Missing GEMINI_API_KEY env var. Run with --dry-run to preview the corpus, or set GEMINI_API_KEY in your shell to run live.'
    );
    process.exit(1);
  }

  const report = await runLiveEvalSuite({
    apiKey,
    scripts: selected,
    modeSelection,
    modelQuality,
    includeBlindJudge: !noJudge,
    onProgress: (msg) => console.log(msg),
  });

  const markdown = formatEvalReportMarkdown(report);
  console.log('\n' + markdown);

  if (outPath) {
    const resolved = path.resolve(process.cwd(), outPath);
    fs.writeFileSync(resolved, markdown, 'utf8');
    console.log(`Saved Markdown scorecard to ${resolved}`);
  }
}

main().catch((err) => {
  console.error('Live eval failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
