/**
 * Pure deterministic phrase-level beat segmentation for Text to Image mode.
 * Zero LLM calls. Guarantees exact word-for-word preservation of each scene's narration.
 */

const CLAUSE_END_PUNCT_RE = /[,;:]["'”’)\]]*$/;

const SENTENCE_ABBREVIATIONS = new Set([
  'dr',
  'mr',
  'mrs',
  'ms',
  'prof',
  'sr',
  'jr',
  'st',
  'mt',
  'rev',
  'gen',
  'col',
  'lt',
  'sgt',
  'capt',
  'vs',
  'etc',
  'no',
  'fig',
  'vol',
  'ch',
  'e.g',
  'i.e',
  'a.m',
  'p.m',
  'u.s',
  'u.k',
  'u.n',
]);

/**
 * Splits prose into natural sentences while preserving abbreviations (Dr., St., e.g.),
 * single-letter initials (J. K.), decimals (3.5), and mid-sentence ellipses (...).
 */
export function splitTextIntoSentences(text: string): string[] {
  const normalized = (text || '').replace(/\r\n?/g, '\n').replace(/[ \t\n]+/g, ' ').trim();
  if (!normalized) return [];

  const words = normalized.split(' ').filter(Boolean);
  const sentences: string[] = [];
  let buffer: string[] = [];

  for (let i = 0; i < words.length; i++) {
    const token = words[i];
    buffer.push(token);

    if (i === words.length - 1) {
      sentences.push(buffer.join(' '));
      buffer = [];
      continue;
    }

    const nextToken = words[i + 1];
    // Must end with sentence-ending punctuation (optionally followed by closing quotes/parens)
    const endMatch = token.match(/([.!?]+)(["'”’)\]]*)$/);
    if (!endMatch) continue;

    const punct = endMatch[1];

    // Multi-dot ellipsis (...) or unicode ellipsis: only break if next token begins a new capitalized sentence
    if (punct.length > 1 && /^\.+$/.test(punct)) {
      const nextStartsUpper = /^["'“‘(\[]?[A-Z]/.test(nextToken);
      if (!nextStartsUpper) {
        continue;
      }
      sentences.push(buffer.join(' '));
      buffer = [];
      continue;
    }

    if (punct === '.') {
      // Strip leading quotes/parens and trailing quotes/parens + final dot
      const core = token
        .replace(/^["'“‘(\[]+/, '')
        .replace(/["'”’)\]]+$/, '')
        .replace(/\.$/, '');
      const coreLower = core.toLowerCase();

      // Protect known abbreviations (Dr., St., Mr., Mrs., etc., e.g., a.m., U.S.)
      if (SENTENCE_ABBREVIATIONS.has(coreLower) || /^(?:[a-z]\.)+[a-z]$/i.test(core)) {
        continue;
      }

      // Protect single-letter initials (J., F.) except standalone pronoun I.
      if (/^[A-Z]$/.test(core) && core !== 'I') {
        continue;
      }

      // Protect numbered list prefixes / section decimals if next starts lowercase (rare edge)
      if (/^\d+$/.test(core) && /^[a-z]/.test(nextToken)) {
        continue;
      }
    }

    sentences.push(buffer.join(' '));
    buffer = [];
  }

  if (buffer.length > 0) {
    sentences.push(buffer.join(' '));
  }

  return sentences.map((s) => s.trim()).filter(Boolean);
}

const CONJUNCTIONS = new Set([
  'and',
  'but',
  'then',
  'while',
  'as',
  'when',
  'until',
  'because',
  'or',
  'so',
]);

const CUT_PREPOSITIONS = new Set([
  'from',
  'with',
  'into',
  'toward',
  'towards',
  'across',
  'through',
  'over',
  'to',
  'for',
  'in',
  'on',
  'at',
  'by',
  'under',
  'above',
  'after',
  'before',
  'behind',
  'beneath',
  'beside',
  'around',
  'against',
]);

const STRANDED_FUNCTION_WORDS = new Set([
  'the',
  'a',
  'an',
  'of',
  'to',
  'with',
  'and',
  'in',
  'on',
  'at',
  'for',
]);

const WEAK_TRAILING_MODIFIERS = new Set([
  'his',
  'her',
  'my',
  'our',
  'your',
  'their',
  'its',
  'this',
  'that',
  'these',
  'those',
  'no',
  'not',
]);

function cleanWordToken(token: string): string {
  return token.toLowerCase().replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, '');
}

function hasClausePunctuation(token: string): boolean {
  return CLAUSE_END_PUNCT_RE.test(token);
}

/**
 * Splits a single narration sentence into natural phrase-level beats (2 to 5 words target,
 * hard max 6 words). Sentences of 4 words or fewer remain a single beat; sentences of 5+ words
 * always yield at least 2 beats without stranding function words or creating 1-word tails.
 */
export function splitSentenceIntoPhraseBeats(sentence: string): string[] {
  const normalized = (sentence || '').trim().replace(/\s+/g, ' ');
  if (!normalized) return [];

  const tokens = normalized.split(' ').filter(Boolean);
  if (tokens.length <= 4) {
    return [tokens.join(' ')];
  }

  const n = tokens.length;
  const dp: number[] = new Array(n + 1).fill(Number.POSITIVE_INFINITY);
  const nextIndex: number[] = new Array(n + 1).fill(-1);
  dp[n] = 0;

  for (let i = n - 2; i >= 0; i--) {
    const maxJ = Math.min(n, i + 6);
    for (let j = i + 2; j <= maxJ; j++) {
      // Never produce a 1-word tail
      if (j < n && n - j < 2) continue;
      // Sentences of 5+ words must produce at least 2 beats
      if (i === 0 && j === n) continue;

      if (!Number.isFinite(dp[j])) continue;

      const len = j - i;
      const lastToken = tokens[j - 1];
      const lastClean = cleanWordToken(lastToken);
      const endsWithClausePunct = hasClausePunctuation(lastToken);

      // Base beat cost + length preference (target 2 to 5 words, prefer 3-4, penalize 6)
      let chunkCost = 22;
      if (len === 2) chunkCost += 8;
      else if (len === 3 || len === 4) chunkCost -= 8;
      else if (len === 5) chunkCost += 2;
      else if (len === 6) chunkCost += 45;

      // Never end a non-final beat on a stranded function word
      if (j < n && !endsWithClausePunct) {
        if (STRANDED_FUNCTION_WORDS.has(lastClean)) {
          chunkCost += 1200;
        } else if (WEAK_TRAILING_MODIFIERS.has(lastClean)) {
          chunkCost += 450;
        }
      }

      // Cut priority (lower cost = stronger preference)
      if (j < n) {
        const nextClean = cleanWordToken(tokens[j]);

        // 1. After comma, semicolon, or colon
        if (endsWithClausePunct) {
          chunkCost -= 120;
        }

        // 2. Before coordinating/subordinating conjunctions
        if (CONJUNCTIONS.has(nextClean)) {
          chunkCost -= 90;
        }

        // 3. Before preposition phrase when chunk + prep phrase would exceed 4 words
        if (CUT_PREPOSITIONS.has(nextClean)) {
          const remainingAfterCut = n - j;
          // If keeping the prep phrase attached makes this chunk > 4 words, prefer splitting here
          if (len + Math.min(remainingAfterCut, 2) > 4 || len >= 3) {
            chunkCost -= 55;
          }
        }
      }

      const candidate = chunkCost + dp[j];
      if (candidate < dp[i]) {
        dp[i] = candidate;
        nextIndex[i] = j;
      }
    }
  }

  const beats: string[] = [];
  let cursor = 0;
  while (cursor < n && nextIndex[cursor] !== -1) {
    const end = nextIndex[cursor];
    beats.push(tokens.slice(cursor, end).join(' '));
    cursor = end;
  }

  if (beats.length === 0 || cursor < n) {
    // Mathematical fallback for edge lengths ensuring 2..5 chunks with no 1-word tail
    const fallback: string[] = [];
    let pos = 0;
    while (pos < n) {
      const rem = n - pos;
      if (rem <= 5 && (fallback.length > 0 || rem <= 4)) {
        fallback.push(tokens.slice(pos).join(' '));
        break;
      }
      const step = rem === 6 || rem === 5 ? Math.floor(rem / 2) : rem === 7 ? 3 : 4;
      fallback.push(tokens.slice(pos, pos + step).join(' '));
      pos += step;
    }
    return fallback;
  }

  return beats;
}

/**
 * Verifies that all beat textSpans joined with single spaces match the scene narration word-for-word.
 */
export function verifySceneBeatsJoinToNarration(
  narratorLine: string,
  beats: Array<string | { textSpan: string }>
): { valid: boolean; expected: string; actual: string } {
  const expected = (narratorLine || '').trim().replace(/\s+/g, ' ');
  const actual = (beats || [])
    .map((b) => (typeof b === 'string' ? b : b.textSpan || '').trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    valid: expected === actual,
    expected,
    actual,
  };
}

export function assertSceneBeatsJoinToNarration(
  narratorLine: string,
  beats: Array<string | { textSpan: string }>
): void {
  const check = verifySceneBeatsJoinToNarration(narratorLine, beats);
  if (!check.valid) {
    throw new Error(
      `Scene beat textSpan mismatch.\nExpected: "${check.expected}"\nActual:   "${check.actual}"`
    );
  }
}
