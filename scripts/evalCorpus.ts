import fs from 'fs';
import path from 'path';
import { stage0PrepareNarration } from '../src/services/stage0Prepare';

const BASELINE_CEILINGS = {
  maxGrammar: 12,
  maxOrphans: 5,
  maxFalseLocks: 60,
  maxFalseCurved: 0,
};

const CORPUS_DIR = path.resolve(process.cwd(), 'eval-corpus');

interface StoryScore {
  file: string;
  beats: number;
  flagged: number;
  grammarHits: number;
  orphanQuotes: number;
  falseLockFlags: number;
  falseCurvedFlags: number;
}

const GRAMMAR_CORRUPTION_RE =
  /mid-surging forward|lowers brow while staring at\s+(?:for|by)|in a opens mouth wide|mouth open wide with one arm raised expression|wearing a dark,|occupies the with|cluttered The protagonist|\bMummy facing the Mummy\b/gi;

function scanCorpus(): void {
  if (!fs.existsSync(CORPUS_DIR)) {
    console.log('No eval-corpus directory found.');
    return;
  }
  const files = fs
    .readdirSync(CORPUS_DIR)
    .filter((f) => f.endsWith('.md'))
    .sort();

  const scores: StoryScore[] = [];
  let totalBeats = 0;
  let totalFullBoardBeats = 0;
  let totalFullBoardFlagged = 0;
  let issueOnlyFiles = 0;
  let totalFlagged = 0;
  let totalGrammar = 0;
  let totalOrphans = 0;
  let totalFalseLocks = 0;
  let totalFalseCurved = 0;

  for (const file of files) {
    const content = fs.readFileSync(path.join(CORPUS_DIR, file), 'utf8');
    const fullBoardBeats = (content.match(/^#### Beat \d+/gm) || []).length;
    const issueSheetBeats = (content.match(/^### Scene \d+\s*[·-]\s*Beat \d+/gm) || []).length;
    const isIssueOnlyFile = fullBoardBeats === 0 && issueSheetBeats > 0;
    const beats = isIssueOnlyFile ? issueSheetBeats : fullBoardBeats;
    const flaggedMatch = content.match(/\*\*Flagged Beats:\*\*\s*(\d+)/);
    const flagged = flaggedMatch ? parseInt(flaggedMatch[1], 10) : 0;
    const grammarHits = (content.match(GRAMMAR_CORRUPTION_RE) || []).length;
    const orphanQuotes = (content.match(/\*\*Voiceover Line:\*\*\s*">\s*"/g) || []).length;
    const falseLockFlags = (
      content.match(/repeats duplicate items or contains a malformed fragment \("(?:[^"]*(?:streetlamps|rug))"\)/gi) || []
    ).length;
    const falseCurvedFlags = (
      content.match(/curved[^\n]*suitcase/gi) || []
    ).length;

    totalBeats += beats;
    if (isIssueOnlyFile) {
      issueOnlyFiles++;
    } else {
      totalFullBoardBeats += fullBoardBeats;
      totalFullBoardFlagged += flagged;
    }
    totalFlagged += flagged;
    totalGrammar += grammarHits;
    totalOrphans += orphanQuotes;
    totalFalseLocks += falseLockFlags;
    totalFalseCurved += falseCurvedFlags;

    if (grammarHits > 0 || orphanQuotes > 0 || falseLockFlags > 0 || falseCurvedFlags > 0 || flagged >= 10) {
      scores.push({ file, beats, flagged, grammarHits, orphanQuotes, falseLockFlags, falseCurvedFlags });
    }
  }

  console.log('\n=== STORYFRAME CORPUS EVAL SCORECARD ===');
  console.log(
    `Storyboards: ${files.length} (${files.length - issueOnlyFiles} full, ${issueOnlyFiles} issue-only) | Total Beats Parsed: ${totalBeats}`
  );
  console.log(
    `Full-Board Flagged: ${totalFullBoardFlagged}/${totalFullBoardBeats} (${totalFullBoardBeats > 0 ? ((totalFullBoardFlagged / totalFullBoardBeats) * 100).toFixed(1) : '0.0'}%) | All Flagged Beats: ${totalFlagged} (${totalBeats > 0 ? ((totalFlagged / totalBeats) * 100).toFixed(1) : '0.0'}%)`
  );
  console.log(
    `Grammar Corruptions: ${totalGrammar} | Orphan ">": ${totalOrphans} | False Lock Flags: ${totalFalseLocks} | False Curved Suitcase: ${totalFalseCurved}`
  );
  if (scores.length > 0) {
    console.log(`\nTop hot files (${Math.min(5, scores.length)} of ${scores.length}):`);
    for (const s of scores.sort((a, b) => b.flagged - a.flagged).slice(0, 5)) {
      console.log(`- ${s.file}: ${s.flagged}/${s.beats} flagged (grammar=${s.grammarHits}, locks=${s.falseLockFlags})`);
    }
  }

  // Verify live pipeline fixes against the 3 analyzed storyboard regression cases
  const checks: Array<{ name: string; pass: boolean; detail?: string }> = [];

  const daleStage0 = stage0PrepareNarration('> You just want to be left alone.\n> So you bake a pie.\n>');
  checks.push({
    name: 'Stage 0 strips leading & orphan ">" blockquote markers',
    pass: !daleStage0.cleanNarration.includes('>'),
    detail: daleStage0.cleanNarration,
  });

  // Legacy regression checks removed with deprecated pipeline modules in Phase 1 cleanup.

  const isStrict = process.argv.includes('--strict');
  if (isStrict) {
    const strictFailures: string[] = [];
    if (totalGrammar > BASELINE_CEILINGS.maxGrammar) strictFailures.push(`grammar=${totalGrammar} > ${BASELINE_CEILINGS.maxGrammar}`);
    if (totalOrphans > BASELINE_CEILINGS.maxOrphans) strictFailures.push(`orphans=${totalOrphans} > ${BASELINE_CEILINGS.maxOrphans}`);
    if (totalFalseLocks > BASELINE_CEILINGS.maxFalseLocks) strictFailures.push(`falseLocks=${totalFalseLocks} > ${BASELINE_CEILINGS.maxFalseLocks}`);
    if (totalFalseCurved > BASELINE_CEILINGS.maxFalseCurved) strictFailures.push(`falseCurved=${totalFalseCurved} > ${BASELINE_CEILINGS.maxFalseCurved}`);
    checks.push({
      name: 'Historical corpus metrics stay at or below baseline ceilings (--strict)',
      pass: strictFailures.length === 0,
      detail: strictFailures.join(', ') || `grammar=${totalGrammar}, orphans=${totalOrphans}, falseLocks=${totalFalseLocks}, falseCurved=${totalFalseCurved}`,
    });
  }

  console.log('\n=== LIVE FIX VERIFICATION ===');
  let failed = 0;
  for (const c of checks) {
    console.log(`[${c.pass ? 'PASS' : 'FAIL'}] ${c.name}${!c.pass && c.detail ? ` -> ${c.detail}` : ''}`);
    if (!c.pass) failed++;
  }
  console.log(`Live checks: ${checks.length - failed}/${checks.length} passed\n`);
  if (failed > 0) process.exit(1);
}

scanCorpus();
