import fs from 'fs';
import path from 'path';
import { stage0PrepareNarration } from '../src/services/stage0Prepare';
import {
  CURVED_PROP_NAME_RE,
  clampStyleTag,
  hasMalformedLockFragment,
  isSentenceBrokenOrCutoff,
} from '../src/services/pipeline/lockSanitizers';
import {
  repairBrokenPeriodPunctuation,
  splitDetailEntriesPreservingAbbreviations,
} from '../src/services/pipeline/promptTextUtils';
import { hybridResolveArchetype } from '../src/services/storyAdapter';
import {
  sanitizeSoundWordsForImagePrompt,
  sanitizeMentalStatesToVisibleCues,
} from '../src/services/pipeline/promptCompiler';
import { collectStateGraphErrorIssues } from '../src/services/pipeline/repairEngine';
import type { Scene, StoryBible } from '../src/types';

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

  checks.push({
    name: 'hasMalformedLockFragment accepts streetlamps & rug',
    pass:
      !hasMalformedLockFragment('Concrete sidewalk, snow-covered lawn, streetlamps') &&
      !hasMalformedLockFragment('room, sofa, armchair, rug'),
  });

  checks.push({
    name: 'CURVED_PROP_NAME_RE excludes bare suitcase / hard-shell case',
    pass: !CURVED_PROP_NAME_RE.test('Suitcase: Leather rectangular hard-shell case, metal latches'),
  });

  const arthurArchetype = hybridResolveArchetype(
    'character_narrative',
    'science_anatomy_explainer',
    'auto',
    'Arthur stands on his front porch with a notepad and serves the swirling vortex with a legal summons.'
  );
  checks.push({
    name: 'hybridResolveArchetype blocks deadpan comedy -> science_anatomy_explainer misfire',
    pass: arthurArchetype === 'character_narrative',
    detail: arthurArchetype,
  });

  const roarFixed = sanitizeSoundWordsForImagePrompt('The wind stops mid-roar while Dale reacts in a shout with a shouting expression.');
  checks.push({
    name: 'sanitizeSoundWordsForImagePrompt avoids mid-surging / in-a-opens / mouth-open-expression breaks',
    pass:
      !/mid-surging forward/i.test(roarFixed) &&
      !/in a opens mouth wide/i.test(roarFixed) &&
      !/mouth open wide with one arm raised expression/i.test(roarFixed),
    detail: roarFixed,
  });

  const contemplateFixed = sanitizeMentalStatesToVisibleCues(
    'The storm being contemplated for legal intervention, contemplating the summons.'
  );
  checks.push({
    name: 'sanitizeMentalStatesToVisibleCues avoids "being lowers brow while staring at for"',
    pass: !/lowers brow while staring at\s+(?:for|by)/i.test(contemplateFixed),
    detail: contemplateFixed,
  });

  const sampleBible: StoryBible = {
    cast: [{ id: 'c_a', name: 'Arthur', role: 'Lead', visualLock: 'Man in gray coat', shortLock: 'Man in gray coat' }],
    locations: [
      { id: 'loc_porch', name: 'Front Porch', locationType: 'exterior', visualLock: 'Wooden porch with railing' },
      { id: 'loc_street', name: 'Suburban Street', locationType: 'exterior', visualLock: 'Paved curb with trees' },
    ],
    props: [],
    threat: '',
    events: [],
    withheld: [],
    forbidden: [],
    worldStyle: 'Editorial ink',
    colorPalette: 'Warm amber and slate',
    lighting: 'Warm dusk',
    styleFamily: 'illustration_2d',
    assumptions: [],
  };
  const sampleScenes: Scene[] = [
    {
      index: 1,
      narratorLine: 'Arthur bounces back to the porch.',
      estimatedSeconds: 6,
      beats: [
        { beatIndex: 1, textSpan: 'On porch.', imagePrompt: 'Wide Shot at Front Porch.', estimatedSeconds: 2, locationId: 'loc_porch', view: 'exterior', shotType: 'Wide Shot', lighting: 'warm sunset', castIds: ['c_a'] },
        { beatIndex: 2, textSpan: 'On street.', imagePrompt: 'Medium Shot at Suburban Street.', estimatedSeconds: 2, locationId: 'loc_street', view: 'exterior', shotType: 'Medium Shot', cameraAngle: 'low-angle', lighting: 'warm sunset', castIds: ['c_a'] },
        { beatIndex: 3, textSpan: 'Back on porch.', imagePrompt: 'Medium Shot at Front Porch with overhead perspective and low-angle framing.', estimatedSeconds: 2, locationId: 'loc_porch', view: 'exterior', shotType: 'Medium Shot', cameraAngle: 'low-angle', lighting: 'warm sunset', castIds: ['c_a'] },
      ],
    },
  ];
  const graphIssues = collectStateGraphErrorIssues(sampleScenes, sampleBible, 'image');
  const graphCodes = new Set(graphIssues.map((i) => i.code));
  checks.push({
    name: 'collectStateGraphErrorIssues surfaces location whiplash & camera contradiction errors',
    pass: graphIssues.length >= 2 && graphCodes.has('missing_location') && graphCodes.has('state_ledger_violation'),
    detail: JSON.stringify(graphIssues.map((i) => ({ beat: `S${i.sceneIndex}B${i.beatIndex}`, code: i.code }))),
  });

  checks.push({
    name: 'isSentenceBrokenOrCutoff catches missing-noun placement, cutoff garment adj, and self-facing duplicate entities',
    pass:
      isSentenceBrokenOrCutoff('The sedan occupies the with the driver visible.') &&
      isSentenceBrokenOrCutoff('A male driver wearing a dark, grips the wheel.') &&
      isSentenceBrokenOrCutoff('Mummy facing the Mummy, the hero backs away.') &&
      !isSentenceBrokenOrCutoff('The sedan occupies the lane with the driver visible.'),
  });

  const styleTagCheck = clampStyleTag('Low-poly 3D models with vertex-heavy jagged geometry', 'Low-poly 3D');
  const punctCheck = repairBrokenPeriodPunctuation(
    'Warm candle light fills the desk while dancers move inside the street. focused on The page turns to reveal stars. The which remains flat.'
  );
  const splitDetailsCheck = splitDetailEntriesPreservingAbbreviations(
    'D.B. Cooper: Dark suit. St. Louis Marathon Course: Dirt road.'
  );
  checks.push({
    name: 'Universal post-assembly invariants hold (complete styleTag, clean grammar joins, abbrev-safe Details split)',
    pass:
      !/vertex-heavy$/i.test(styleTagCheck) &&
      !/\bwith$/i.test(styleTagCheck) &&
      punctCheck.includes('candlelight') &&
      punctCheck.includes('in the street') &&
      !punctCheck.includes('focused on The page') &&
      !punctCheck.includes('The which remains') &&
      splitDetailsCheck.length === 2 &&
      splitDetailsCheck[0].startsWith('D.B. Cooper:') &&
      splitDetailsCheck[1].startsWith('St. Louis Marathon Course:'),
    detail: JSON.stringify({ styleTagCheck, punctCheck, splitDetailsCheck }),
  });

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
