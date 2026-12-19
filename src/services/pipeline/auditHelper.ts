import { Scene, StoryBible } from '../../types';
import {
  ContinuityIssueRecord,
  isErrorSeverityIssue,
  validateContinuityAndLedger,
} from './continuityAuditor';
import { collectStateGraphErrorIssues } from './repairEngine';

/**
 * Runs deterministic continuity validation + scene state-graph anomaly checks
 * and returns a deduplicated list of error-severity issues (zero API calls).
 */
export function collectCombinedErrorIssues(
  scenes: Scene[],
  bible: StoryBible,
  options?: {
    validationOptions?: Parameters<typeof validateContinuityAndLedger>[3];
    scopeSceneIndices?: Set<number>;
    includeStateGraph?: boolean;
  }
): ContinuityIssueRecord[] {
  const scope = options?.scopeSceneIndices;
  const issues = validateContinuityAndLedger(
    scenes,
    bible,
    'image',
    options?.validationOptions
  ).filter((iss) => isErrorSeverityIssue(iss) && (!scope || scope.has(iss.sceneIndex)));

  if (options?.includeStateGraph === false) {
    return issues;
  }

  const seen = new Set(issues.map((i) => `${i.sceneIndex}:${i.beatIndex}:${i.code}`));
  for (const graphIssue of collectStateGraphErrorIssues(scenes, bible, 'image')) {
    if (scope && !scope.has(graphIssue.sceneIndex)) continue;
    const key = `${graphIssue.sceneIndex}:${graphIssue.beatIndex}:${graphIssue.code}`;
    if (!seen.has(key)) {
      seen.add(key);
      issues.push(graphIssue);
    }
  }

  return issues;
}

/**
 * Stamps error-severity audit messages onto matching beats' `flaggedIssue` field
 * without mutating prompts or making any API call.
 */
export function stampFlaggedIssuesOnScenes(
  scenes: Scene[],
  issues: ContinuityIssueRecord[]
): Scene[] {
  if (issues.length === 0) return scenes;
  return scenes.map((sc) => ({
    ...sc,
    beats: (sc.beats || []).map((b) => {
      const matches = issues.filter(
        (iss) => iss.sceneIndex === sc.index && iss.beatIndex === b.beatIndex
      );
      if (matches.length === 0) return b;
      const baseFlag = (b.flaggedIssue || '').trim();
      const additions: string[] = [];
      const seenMessages = new Set<string>();
      for (const m of matches) {
        const msg = (m.message || '').trim();
        if (!msg || baseFlag.includes(msg) || seenMessages.has(msg)) continue;
        seenMessages.add(msg);
        additions.push(msg);
      }
      const nextFlag = [baseFlag, ...additions].filter(Boolean).join('; ');
      return nextFlag === baseFlag ? b : { ...b, flaggedIssue: nextFlag };
    }),
  }));
}
