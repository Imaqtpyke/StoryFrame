import { StoryBible } from '../../types';
import { normalizeUnicodeAndDashes } from '../textSanitizers';
import {
  escapeRegExp,
  isCutoffTailClause,
  stripTrailingCutoffFragment,
} from './lockSanitizers';

export const CAMEL_CASE_ALLOWLIST = new Set([
  'iOS',
  'iPad',
  'iPhone',
  'iMac',
  'macOS',
  'eBay',
  'TikTok',
  'YouTube',
  'OpenAI',
  'StoryFrame',
  'midShip',
  'LiDAR',
  'WiFi',
]);

function splitCamelCaseWords(token: string): string {
  if (CAMEL_CASE_ALLOWLIST.has(token)) return token;
  return token
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .trim();
}

function toCamelCaseKey(name: string): string {
  const words = (name || '').trim().split(/[^a-zA-Z0-9]+/).filter(Boolean);
  if (words.length < 2) return '';
  return (
    words[0].toLowerCase() +
    words
      .slice(1)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join('')
  );
}

export function replaceInternalTokensAndCamelCase(txt: string, bible: StoryBible): string {
  let out = (txt || '')
    .replace(/\bLi\s+DAR\b/g, 'LiDAR')
    .replace(/\bWi\s+Fi\b/g, 'WiFi');
  const entities: Array<{ id?: string; name: string }> = [
    ...bible.cast.map((c) => ({ id: c.id, name: c.name })),
    ...(bible.props || []).map((p) => ({ id: p.id, name: p.name })),
    ...bible.locations.map((l) => ({ id: l.id, name: l.name })),
  ];
  for (const ent of entities) {
    if (ent.id && (ent.id.includes('_') || /[a-z][A-Z]/.test(ent.id))) {
      out = out.replace(new RegExp(`\\b${escapeRegExp(ent.id)}\\b`, 'gi'), ent.name);
    }
    const cc = toCamelCaseKey(ent.name);
    if (cc) {
      out = out.replace(new RegExp(`\\b${escapeRegExp(cc)}\\b`, 'gi'), ent.name);
    }
  }
  // Explicitly humanize common camelCase & snake_case internal identifiers missed by Bible lookup
  out = out.replace(/\b([a-z]{2,}[A-Z][a-zA-Z0-9]*)\b/g, (full) => {
    if (CAMEL_CASE_ALLOWLIST.has(full)) return full;
    return splitCamelCaseWords(full).toLowerCase();
  });
  out = out.replace(/\b([a-z]{2,}(?:_[a-z0-9]{2,})+)\b/g, (full) => full.replace(/_/g, ' '));
  out = out.replace(/\bunder\s+beat[-\s]?specific\s+light(?:ing)?\b/gi, 'under natural light');
  out = out.replace(/\[[a-z0-9 _-]{3,40}\]/gi, '').replace(/\s{2,}/g, ' ').trim();
  return normalizeUnicodeAndDashes(out);
}

export function stripInteriorOfAndEmbeddedShots(text: string): string {
  let out = text || '';
  // Remove "Interior of <location>." or "Interior of <location>," or "Exterior of <location>."
  out = out.replace(/\b(?:Interior|Exterior)\s+of\s+(?:the\s+)?[^.,;]+(?:[.,;]\s*)?/gi, '');
  // Remove embedded copies of shot label + camera angle anywhere in body (with or without comma separator)
  out = out.replace(
    /(?:^|[.,]\s*)\b(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)[\s,]+(?:eye-level|low-angle|high-angle|overhead|dutch-angle|over-the-shoulder)\b\s*[,.:]?\s*/gi,
    ' '
  );
  // Remove bare repeated shot labels preceded by a comma inside body
  out = out.replace(
    /,\s*\b(?:Wide Establishing|Wide Shot|Medium Shot|Close-Up|Extreme Close-Up)\s*,\s*/gi,
    ', '
  );
  return out.replace(/\s{2,}/g, ' ').replace(/^[,\s.]+/, '').trim();
}

export function normalizeWordTokensForOverlap(text: string): string[] {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9'\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

export function computeTokenOverlapRatio(tokensA: string[], tokensB: string[]): number {
  if (tokensA.length === 0 || tokensB.length === 0) return 0;
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let overlap = 0;
  for (const t of setA) {
    if (setB.has(t)) overlap++;
  }
  const union = setA.size + setB.size - overlap;
  const jaccard = union > 0 ? overlap / union : 0;
  const containment = overlap / Math.min(setA.size, setB.size);
  return Math.max(jaccard, containment * 0.92);
}

/**
 * Repairs period+comma collisions and mid-sentence periods before participial/continuative tails.
 */
export function repairBrokenPeriodPunctuation(text: string): string {
  return (text || '')
    .replace(/([.!?])\s*,+\s*/g, '$1 ')
    .replace(/,\s*\./g, '.')
    .replace(/(\d),\s+(\d{3})\b/g, '$1,$2')
    .replace(/\bcandle\s+light\b/gi, 'candlelight')
    .replace(/\binside\s+the\s+(street|road|courtyard|plaza|square|alley|field|forest|meadow|desert)\b/gi, 'in the $1')
    .replace(/\bfocused\s+on\s+(?=(?:The|A|An)\s+[a-z]+\s+(?:turns?|shows?|reveals?|sits?|rests?|stands?|lies?|opens?|closes?|moves?)\b)/g, '')
    .replace(/\bThe\s+which\s+remains\b/g, 'The ground remains')
    .replace(/\b(the)\s+(?:a|an)\b/gi, '$1')
    .replace(/\b(with|in|of)\s+(?:a|an)\s+((?:[a-z-]+\s+)?(?:eyes|hands|fingers|feet|boots|shoes|glasses|spectacles|legs|arms|ears|lips|shoulders))\b(?!\s+(?:case|frame|pair|box|rack|bag|mark|print|outline|shadow|reflection|shape|size|color|lens))/gi, '$1 $2')
    .replace(/,\s+(?:side|front|back)\s*,/gi, ',')
    .replace(
      /\.\s+(casting|marking|merging|leaving|revealing|exposing|illuminating|projecting|creating|forming|reflecting|reacting|sending|drifting|rippling|swirling|glowing|shimmering|their|its|his|her)\b/gi,
      (_, tok: string) => `, ${tok.toLowerCase()}`
    )
    .replace(/\.\s+([a-z])/g, (_, ch: string) => `. ${ch.toUpperCase()}`)
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Repairs mid-sentence periods before participial/continuative tails and removes duplicate or overlapping sentences & clauses inside a prompt body.
 */
export function deduplicatePromptSentences(text: string): string {
  const normalizedPeriods = repairBrokenPeriodPunctuation(text);

  const rawSentences = normalizedPeriods
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const keptSentences: string[] = [];
  const seenSentenceTokens: string[][] = [];
  const seenClauseNorms: string[] = [];
  const seenClauseTokens: string[][] = [];

  for (const sent of rawSentences) {
    // First deduplicate repeated comma-separated clauses (within and across sentences, including 2-clause & 3-clause adjacent spans)
    const rawClauses = sent
      .split(/\s*,\s*/)
      .map((c) => c.trim())
      .filter(Boolean);
    const dedupClauses: string[] = [];
    const isOrphanedDetModifier = (c: string): boolean => {
      const cleanC = c.replace(/[.,!?]+$/, '').trim();
      if (!cleanC) return true;
      if (
        /^(?:a|an|the|one|another|such|his|her|their|its|this|that)\s+(?:single|lone|small|large|tiny|massive|glowing|faint|bright|dark|jagged|heavy|thin|tall|wide|solid-colored|[a-z-]+)$/i.test(
          cleanC
        )
      ) {
        return true;
      }
      const toks = cleanC.split(/\s+/);
      return toks.length <= 3 && isCutoffTailClause(cleanC);
    };

    for (let i = 0; i < rawClauses.length; i++) {
      // Check if three or two consecutive clauses together duplicate the immediately preceding span
      if (i + 2 < rawClauses.length && dedupClauses.length >= 3) {
        const prevThree = `${dedupClauses[dedupClauses.length - 3]} ${dedupClauses[dedupClauses.length - 2]} ${dedupClauses[dedupClauses.length - 1]}`;
        const nextThree = `${rawClauses[i]} ${rawClauses[i + 1]} ${rawClauses[i + 2]}`;
        const prevToks3 = normalizeWordTokensForOverlap(prevThree);
        const nextToks3 = normalizeWordTokensForOverlap(nextThree);
        if (
          prevToks3.length >= 6 &&
          nextToks3.length >= 6 &&
          computeTokenOverlapRatio(prevToks3, nextToks3) > 0.7
        ) {
          i += 2;
          continue;
        }
      }
      if (i + 1 < rawClauses.length && dedupClauses.length >= 2) {
        const prevTwo = `${dedupClauses[dedupClauses.length - 2]} ${dedupClauses[dedupClauses.length - 1]}`;
        const nextTwo = `${rawClauses[i]} ${rawClauses[i + 1]}`;
        const prevToks = normalizeWordTokensForOverlap(prevTwo);
        const nextToks = normalizeWordTokensForOverlap(nextTwo);
        if (
          prevToks.length >= 4 &&
          nextToks.length >= 4 &&
          computeTokenOverlapRatio(prevToks, nextToks) > 0.7
        ) {
          i += 1;
          continue;
        }
      }

      const clause = rawClauses[i];
      const normClause = clause.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
      const clauseToks = normalizeWordTokensForOverlap(clause);

      let isDupClause = false;
      if (clauseToks.length >= 2 && seenClauseNorms.includes(normClause)) {
        isDupClause = true;
      } else if (clauseToks.length >= 3) {
        const isRestatedBubbleClause =
          /\b(?:thought\s+(?:bubble|cube)|cube\s+bubble|glowing\s+(?:neon\s+)?(?:cyan|magenta)?\s*(?:cube|block)|geometric\s+block)\b/i.test(
            clause
          ) &&
          /\b(?:hovers?|floats?|looms?|materializes?|above)\b/i.test(clause);
        for (const earlier of seenClauseTokens) {
          const threshold = clauseToks.length >= 6 && earlier.length >= 6 ? 0.62 : 0.7;
          const bothDescribeLightOrRepetition =
            /\b(?:light|glow|illuminat|hits?|rising|stack(?:ed|ing)?|piled|toast|slices?)\b/i.test(clause) &&
            earlier.some((t) => /^(?:light|glow|illuminat\w*|hits?|rising|stack\w*|piled|toast|slices?)$/.test(t));
          const effectiveThreshold =
            bothDescribeLightOrRepetition && earlier.length >= 4 && clauseToks.length >= 4 ? 0.54 : threshold;
          const earlierSet = new Set(earlier);
          const selfCoverage = clauseToks.filter((t) => earlierSet.has(t)).length / Math.max(1, clauseToks.length);
          if (earlier.length >= 4 && clauseToks.length >= 4 && selfCoverage >= 0.45 && computeTokenOverlapRatio(earlier, clauseToks) > effectiveThreshold) {
            isDupClause = true;
            break;
          }
          if (
            isRestatedBubbleClause &&
            earlier.some((t) => /^(?:bubble|cube|block|thought)$/.test(t)) &&
            earlier.some((t) => /^(?:hovers?|floats?|looms?|materializes?|above|head)$/.test(t)) &&
            computeTokenOverlapRatio(earlier, clauseToks) >= 0.42
          ) {
            isDupClause = true;
            break;
          }
        }
      }
      if (isDupClause) {
        while (dedupClauses.length > 0 && isOrphanedDetModifier(dedupClauses[dedupClauses.length - 1])) {
          dedupClauses.pop();
        }
      } else {
        dedupClauses.push(clause);
        seenClauseNorms.push(normClause);
        seenClauseTokens.push(clauseToks);
      }
    }

    if (dedupClauses.length === 0) continue;
    const joinedSentence = dedupClauses.join(', ').replace(/\s+([.,!?])/g, '$1').trim();
    const cleanedSentence = stripTrailingCutoffFragment(joinedSentence);
    if (!cleanedSentence) continue;

    const sentTokens = normalizeWordTokensForOverlap(cleanedSentence);
    const stemToken = (t: string): string =>
      t.length > 5
        ? t.replace(/(?:ing|ed|es|s)$/, '')
        : t.length > 4 && t.endsWith('s') && !t.endsWith('ss')
          ? t.slice(0, -1)
          : t;
    const STEM_STOPWORDS = new Set([
      'with', 'from', 'into', 'over', 'under', 'through', 'outside', 'inside',
      'across', 'beside', 'around', 'toward', 'towards', 'between', 'behind',
      'above', 'below', 'against', 'along', 'near', 'this', 'that', 'these',
      'those', 'their', 'there', 'where', 'while', 'when', 'which', 'what',
      'both', 'each', 'some', 'such', 'only', 'just', 'still', 'then',
    ]);
    const sentStems = new Set(
      sentTokens
        .filter((t) => t.length >= 4 && !STEM_STOPWORDS.has(t))
        .map(stemToken)
    );
    let isDupSentence = false;
    for (let prevIdx = 0; prevIdx < seenSentenceTokens.length; prevIdx++) {
      const prevTokens = seenSentenceTokens[prevIdx];
      if (sentTokens.length >= 3 && prevTokens.length >= 3 && computeTokenOverlapRatio(prevTokens, sentTokens) > 0.7) {
        isDupSentence = true;
        break;
      }
      const prevIsCanonicalHeader =
        prevIdx === 0 &&
        keptSentences.length > 0 &&
        /^(?:wide\s+establishing|wide\s+shot|medium\s+shot|close[-\s]?up|extreme\s+close[-\s]?up|establishing\s+shot)\b/i.test(
          keptSentences[0]
        );
      if (prevIsCanonicalHeader) continue;
      if (sentTokens.length >= 5 && prevTokens.length >= 5) {
        const prevStems = new Set(
          prevTokens
            .filter((t) => t.length >= 4 && !STEM_STOPWORDS.has(t))
            .map(stemToken)
        );
        let sharedStems = 0;
        for (const st of sentStems) {
          if (prevStems.has(st)) sharedStems++;
        }
        const minStemCount = Math.min(sentStems.size, prevStems.size);
        const stemContainment = minStemCount > 0 ? sharedStems / minStemCount : 0;
        const ratio = computeTokenOverlapRatio(prevTokens, sentTokens);
        if ((sharedStems >= 4 && ratio >= 0.54) || (sharedStems >= 5 && stemContainment >= 0.38)) {
          isDupSentence = true;
          break;
        }
      }
    }
    if (!isDupSentence) {
      keptSentences.push(cleanedSentence);
      seenSentenceTokens.push(sentTokens);
    }
  }

  return keptSentences
    .map((s, idx) => (idx < keptSentences.length - 1 && !/[.!?]$/.test(s) ? `${s}.` : s))
    .join(' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const DETAIL_ABBREV_RE = /^(?:st|mt|ft|dr|mr|mrs|ms|prof|jr|sr|rev|gen|col|lt|sgt|capt|no|fig|vol|vs|etc)$/i;

/**
 * Splits a compiled `Details:` string into entity entries without splitting after
 * dotted abbreviations (St., Dr., Mr., Mt.) or initials (D.B., J.K., U.S.).
 */
export function splitDetailEntriesPreservingAbbreviations(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  const dotSpaceRe = /\.\s+/g;
  let m: RegExpExecArray | null;
  while ((m = dotSpaceRe.exec(text || '')) !== null) {
    const before = (text || '').slice(start, m.index).trimEnd();
    const lastTok = (before.split(/[\s,;:("']+/).pop() || '').replace(/\.$/, '');
    const isDottedInitial =
      (/^(?:[A-Za-z]\.)*[A-Za-z]$/.test(lastTok) && lastTok.length === 1) ||
      /^(?:[A-Za-z]\.)+[A-Za-z]$/.test(lastTok);
    if (DETAIL_ABBREV_RE.test(lastTok) || isDottedInitial) {
      continue;
    }
    const chunk = (text || '').slice(start, m.index).replace(/\.$/, '').trim();
    if (chunk) out.push(chunk);
    start = m.index + m[0].length;
  }
  const tail = (text || '').slice(start).replace(/\.$/, '').trim();
  if (tail) out.push(tail);
  return out;
}
