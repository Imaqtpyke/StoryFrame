import fs from 'fs';
import path from 'path';
import { stage0PrepareNarration } from '../src/services/stage0Prepare';
import { stripLightingFromArtStyle } from '../src/services/textSanitizers';

const BASELINE_CEILINGS = {
  maxGrammar: 12,
  maxOrphans: 5,
  maxFalseLocks: 60,
  maxFalseCurved: 0,
};

const CORPUS_DIR = path.resolve(process.cwd(), 'eval-corpus');

const FLOW_HEADERS = [
  '## Visual Style Profile',
  '## Cast Continuity Sheet',
  '## Location Continuity Sheet',
  '## Prop Continuity Sheet',
] as const;

interface StoryScore {
  file: string;
  format: 'current' | 'legacy' | 'issue-only';
  beats: number;
  flagged: number;
  grammarHits: number;
  orphanQuotes: number;
  falseLockFlags: number;
  falseCurvedFlags: number;
  videoArLeaks: number;
  artStyleLightingLeaks: number;
  missingFlowHeaders: number;
}

export const GRAMMAR_CORRUPTION_RE =
  /mid-(?:surging|running|walking|rushing|advancing|moving) forward|tilted forward(?:\s+through|\s+across|\s+into|\s+along|\s+toward)|\blowers brow while staring at\s+(?:for|by)\b|\bin a opens mouth wide\b|\bmouth open wide with one arm raised expression\b|\bwearing a dark,|\boccupies the with\b|\bcluttered The protagonist\b|\bMummy facing the Mummy\b|\b(\w+)\s+facing the\s+\1\b|\b(with|wearing|holding|carrying|standing)\s+,\s|\b(?:a|an|the)\s+(?:a|an|the)\b/gi;

function detectVideoMotionArLeaks(content: string): number {
  let leaks = 0;
  const lineRe = /^\s*-\s*\*\*Flow Motion Prompt:\*\*\s*(.+)$/gim;
  let match: RegExpExecArray | null;
  while ((match = lineRe.exec(content)) !== null) {
    if (/--ar\s+\d+:\d+/i.test(match[1])) {
      leaks++;
    }
  }
  const blockRe = /Flow Motion:\s*\n([^\n]+)/gi;
  while ((match = blockRe.exec(content)) !== null) {
    if (/--ar\s+\d+:\d+/i.test(match[1])) {
      leaks++;
    }
  }
  return leaks;
}

function detectArtStyleLightingLeaks(content: string): number {
  const match = content.match(/^\s*-\s*\*\*Art Style:\*\*\s*(.+)$/im);
  if (!match) return 0;
  const raw = match[1].trim().replace(/^`+|`+$/g, '');
  if (!raw) return 0;
  const cleaned = stripLightingFromArtStyle(raw);
  return cleaned !== raw ? 1 : 0;
}

function countMissingFlowHeaders(content: string): number {
  let missing = 0;
  for (const header of FLOW_HEADERS) {
    if (!content.includes(header)) missing++;
  }
  return missing;
}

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
  let currentFormatFiles = 0;
  let legacyFormatFiles = 0;
  let totalFlagged = 0;
  let totalGrammar = 0;
  let totalOrphans = 0;
  let totalFalseLocks = 0;
  let totalFalseCurved = 0;
  let totalVideoArLeaks = 0;
  let totalArtStyleLightingLeaks = 0;

  for (const file of files) {
    const content = fs.readFileSync(path.join(CORPUS_DIR, file), 'utf8');
    const fullBoardBeats = (content.match(/^#### Beat \d+/gm) || []).length;
    const issueSheetBeats = (content.match(/^### Scene \d+\s*[·-]\s*Beat \d+/gm) || []).length;
    const isIssueOnlyFile = fullBoardBeats === 0 && issueSheetBeats > 0;
    const hasFlowContinuity =
      content.includes('## Cast Continuity Sheet') ||
      content.includes('## Location Continuity Sheet') ||
      content.includes('## Prop Continuity Sheet') ||
      content.includes('## Visual Style Profile');
    const format: StoryScore['format'] = isIssueOnlyFile
      ? 'issue-only'
      : hasFlowContinuity
        ? 'current'
        : 'legacy';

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
    const videoArLeaks = format === 'current' ? detectVideoMotionArLeaks(content) : 0;
    const artStyleLightingLeaks = format === 'current' ? detectArtStyleLightingLeaks(content) : 0;
    const missingFlowHeaders = format === 'current' ? countMissingFlowHeaders(content) : 0;

    totalBeats += beats;
    if (isIssueOnlyFile) {
      issueOnlyFiles++;
    } else {
      totalFullBoardBeats += fullBoardBeats;
      totalFullBoardFlagged += flagged;
      if (format === 'current') currentFormatFiles++;
      else legacyFormatFiles++;
    }
    totalFlagged += flagged;
    totalGrammar += grammarHits;
    totalOrphans += orphanQuotes;
    totalFalseLocks += falseLockFlags;
    totalFalseCurved += falseCurvedFlags;
    totalVideoArLeaks += videoArLeaks;
    totalArtStyleLightingLeaks += artStyleLightingLeaks;

    if (
      grammarHits > 0 ||
      orphanQuotes > 0 ||
      falseLockFlags > 0 ||
      falseCurvedFlags > 0 ||
      videoArLeaks > 0 ||
      artStyleLightingLeaks > 0 ||
      missingFlowHeaders > 0 ||
      flagged >= 10
    ) {
      scores.push({
        file,
        format,
        beats,
        flagged,
        grammarHits,
        orphanQuotes,
        falseLockFlags,
        falseCurvedFlags,
        videoArLeaks,
        artStyleLightingLeaks,
        missingFlowHeaders,
      });
    }
  }

  console.log('\n=== STORYFRAME CORPUS EVAL SCORECARD ===');
  console.log(
    `Storyboards: ${files.length} (current=${currentFormatFiles}, legacy=${legacyFormatFiles}, issue-only=${issueOnlyFiles}) | Total Beats Parsed: ${totalBeats}`
  );
  console.log(
    `Full-Board Flagged: ${totalFullBoardFlagged}/${totalFullBoardBeats} (${totalFullBoardBeats > 0 ? ((totalFullBoardFlagged / totalFullBoardBeats) * 100).toFixed(1) : '0.0'}%) | All Flagged Beats: ${totalFlagged} (${totalBeats > 0 ? ((totalFlagged / totalBeats) * 100).toFixed(1) : '0.0'}%)`
  );
  console.log(
    `Grammar Corruptions: ${totalGrammar} | Orphan ">": ${totalOrphans} | False Lock Flags: ${totalFalseLocks} | False Curved Suitcase: ${totalFalseCurved}`
  );
  console.log(
    `Current-Format Flow Leaks -> Video Motion --ar: ${totalVideoArLeaks} | Lighting in Art Style: ${totalArtStyleLightingLeaks}`
  );
  if (scores.length > 0) {
    console.log(`\nTop hot files (${Math.min(5, scores.length)} of ${scores.length}):`);
    for (const s of scores.sort((a, b) => b.flagged - a.flagged).slice(0, 5)) {
      console.log(
        `- [${s.format}] ${s.file}: ${s.flagged}/${s.beats} flagged (grammar=${s.grammarHits}, locks=${s.falseLockFlags}, arLeaks=${s.videoArLeaks}, lightLeaks=${s.artStyleLightingLeaks})`
      );
    }
  }

  const checks: Array<{ name: string; pass: boolean; detail?: string }> = [];

  const daleStage0 = stage0PrepareNarration('> You just want to be left alone.\n> So you bake a pie.\n>');
  checks.push({
    name: 'Stage 0 strips leading & orphan ">" blockquote markers',
    pass: !daleStage0.cleanNarration.includes('>'),
    detail: daleStage0.cleanNarration,
  });

  checks.push({
    name: 'Video Motion --ar leak detector catches trailing --ar flag',
    pass: detectVideoMotionArLeaks('- **Flow Motion Prompt:** `Slow pan left --ar 9:16`') === 1,
  });

  checks.push({
    name: 'Art Style lighting detector catches baked-in lighting phrase',
    pass:
      detectArtStyleLightingLeaks('- **Art Style:** Hand-painted gouache with soft even lighting') === 1 &&
      detectArtStyleLightingLeaks('- **Art Style:** Hand-painted gouache, warm palette') === 0,
  });

  const isStrict = process.argv.includes('--strict');
  if (isStrict) {
    const strictFailures: string[] = [];
    if (totalGrammar > BASELINE_CEILINGS.maxGrammar) strictFailures.push(`grammar=${totalGrammar} > ${BASELINE_CEILINGS.maxGrammar}`);
    if (totalOrphans > BASELINE_CEILINGS.maxOrphans) strictFailures.push(`orphans=${totalOrphans} > ${BASELINE_CEILINGS.maxOrphans}`);
    if (totalFalseLocks > BASELINE_CEILINGS.maxFalseLocks) strictFailures.push(`falseLocks=${totalFalseLocks} > ${BASELINE_CEILINGS.maxFalseLocks}`);
    if (totalFalseCurved > BASELINE_CEILINGS.maxFalseCurved) strictFailures.push(`falseCurved=${totalFalseCurved} > ${BASELINE_CEILINGS.maxFalseCurved}`);
    if (totalVideoArLeaks > 0) strictFailures.push(`videoArLeaks=${totalVideoArLeaks} > 0`);
    if (totalArtStyleLightingLeaks > 0) strictFailures.push(`artStyleLightingLeaks=${totalArtStyleLightingLeaks} > 0`);
    checks.push({
      name: 'Historical corpus metrics stay at or below baseline ceilings (--strict)',
      pass: strictFailures.length === 0,
      detail:
        strictFailures.join(', ') ||
        `grammar=${totalGrammar}, orphans=${totalOrphans}, falseLocks=${totalFalseLocks}, falseCurved=${totalFalseCurved}, videoArLeaks=${totalVideoArLeaks}, artStyleLightingLeaks=${totalArtStyleLightingLeaks}`,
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
