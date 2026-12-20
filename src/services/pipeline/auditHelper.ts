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
  issues: ContinuityIssueRecord[],
  options?: { replaceAuditFlags?: boolean; previousAuditMessages?: Iterable<string> }
): Scene[] {
  const replaceAuditFlags = Boolean(options?.replaceAuditFlags);
  if (issues.length === 0 && !replaceAuditFlags) return scenes;
  const knownAuditMessages = new Set<string>(
    Array.from(options?.previousAuditMessages || [])
      .map((m) => (m || '').trim())
      .filter(Boolean)
  );
  return scenes.map((sc) => ({
    ...sc,
    beats: (sc.beats || []).map((b) => {
      const matches = issues.filter(
        (iss) => iss.sceneIndex === sc.index && iss.beatIndex === b.beatIndex
      );
      const rawFlag = (b.flaggedIssue || '').trim();
      const baseParts = rawFlag
        ? rawFlag
            .split(/\s*;\s*/)
            .map((part) => part.trim())
            .filter(Boolean)
        : [];
      const retainedBaseParts = replaceAuditFlags
        ? baseParts.filter((part) => !knownAuditMessages.has(part))
        : baseParts;
      if (matches.length === 0 && !replaceAuditFlags) return b;
      const additions: string[] = [];
      const seenMessages = new Set<string>(retainedBaseParts);
      for (const m of matches) {
        const msg = (m.message || '').trim();
        if (!msg || seenMessages.has(msg)) continue;
        seenMessages.add(msg);
        additions.push(msg);
      }
      const nextFlag = [...retainedBaseParts, ...additions].filter(Boolean).join('; ');
      if (nextFlag === rawFlag) return b;
      return nextFlag
        ? { ...b, flaggedIssue: nextFlag }
        : { ...b, flaggedIssue: undefined };
    }),
  }));
}
