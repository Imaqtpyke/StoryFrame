import { normalizeUnicodeAndDashes } from "../textSanitizers";

/**
 * Pure lock-grammar, curved-prop shape, clause-completeness, and fragment validators
 * extracted from lockSanitizers.ts for maintainability.
 * Re-exported from lockSanitizers.ts for full backwards compatibility.
 */

export const CURVED_PROP_NAME_RE =
  /\b(?:violin|cello|viola|guitar|lute|mandolin|banjo|fiddle|bow|violin\s+case|instrument\s+case|cello\s+case|guitar\s+case|lantern|orb|globe|bottle|vase|(?<!suction\s)cup|bowl|watch|pocket\s+watch|clock|arch|dome|wheel|ring|moon|pearl|(?<!hard-|soft-)shell|crown|helmet)\b/i;

export const CURVED_SHAPE_BANNED_RE =
  /\b(?:blocky|rectangular|prismatic|jagged|cube[-\s]?shaped|square[-\s]?shaped|box[-\s]?shaped)\b/gi;

export function sanitizeCurvedPropShapeWords(text: string): string {
  return (text || '')
    .replace(/\brectangular\b/gi, 'contoured')
    .replace(/\bblocky\b/gi, 'curved')
    .replace(/\bprismatic\b/gi, 'sculpted')
    .replace(/\bjagged\b/gi, 'beveled')
    .replace(/\b(?:cube|square|box)[-\s]?shaped\b/gi, 'contoured')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function cleanCompleteLock(rawText: string | undefined, maxWords = 12): string {
  const cleaned = normalizeUnicodeAndDashes(String(rawText || ''))
    .replace(/[()]/g, '')
    .replace(/\b(dark|light|warm|cool|deep|pale|soft|mid|short|long)-\s+/gi, '$1 ')
    .replace(/\b(small|large|tiny|huge|red|blue|yellow|green|white|black|dark|light|bright|blocky|plastic|neutral|glossy|smooth|flat|rigid|wooden|clear)\s+\1\b/gi, '$1')
    .replace(/\s+(?:with|and|or|of|in|on|at|to|from)\s*,/gi, ',')
    .replace(/^(?:and|or|with|of)\s+/i, '')
    .replace(/[,;:.\s]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleaned) return '';

  const stripDanglingTail = (val: string): string =>
    val
      .replace(
        /\b(?:with|in|on|at|under|by|and|or)\s+(?:a|an|the)\s+(?:neutral|simple|plain|small|large|dark|light|bright|drab|blocky|serious|wide|calm|stern|nervous|intense|warm|cold|gentle|fierce|determined|pale|messy|short|tall|thin|thick|heavy|focused)\s*$/i,
        ''
      )
      .replace(/\b(?:and|or|with|in|on|at|to|from|of|by|a|an|the)\s*$/i, '')
      .replace(/[,;:.\s]+$/, '')
      .trim();

  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) {
    return stripDanglingTail(cleaned);
  }

  const firstSentence = cleaned.split(/(?<=[.!?])\s+/)[0]?.replace(/[.!?]+$/, '').trim() || '';
  const firstSentenceWords = firstSentence ? firstSentence.split(/\s+/).filter(Boolean) : [];
  if (firstSentenceWords.length >= 3 && firstSentenceWords.length <= maxWords) {
    return stripDanglingTail(firstSentence);
  }

  // Never cut inside a phrase: drop whole trailing clauses at commas (or semicolons) while keeping at least the first complete clause intact
  const clauses = cleaned
    .split(/\s*[,;]\s*/)
    .map((c) => c.trim())
    .filter(Boolean);
  if (clauses.length > 1) {
    const kept: string[] = [];
    let count = 0;
    for (const clause of clauses) {
      const cw = clause.split(/\s+/).filter(Boolean).length;
      if (kept.length === 0 || count + cw <= maxWords) {
        kept.push(clause);
        count += cw;
      } else {
        break;
      }
    }
    return stripDanglingTail(kept.join(', '));
  }

  // Single clause with no comma: keep intact so we never cut mid-phrase
  return stripDanglingTail(cleaned);
}

const KNOWN_ACTION_OR_LINKING_VERB_RE =
  /\b(?:stands?|stood|sits?|sat|crouch(?:es|ed)?|kneels?|knelt|leans?|leaned|holds?|held|grips?|gripped|grasps?|grasped|clutches?|clutched|shapes?|shaped|chips?|chipped|knaps?|knapped|strikes?|struck|carves?|carved|presses?|pressed|paints?|painted|stamps?|stamped|cooks?|cooked|roasts?|roasted|turns?|turned|tends?|tended|stokes?|stoked|gathers?|gathered|huddles?|huddled|steps?|stepped|walks?|walked|runs?|ran|reaches?|reached|lifts?|lifted|lowers?|lowered|places?|placed|sets?|rests?|rested|watches?|watched|covers?|covered|blankets?|blanketed|drifts?|drifted|sweeps?|swept|swirls?|swirled|glows?|glowed|flickers?|flickered|crackles?|crackled|casts?|rises?|rose|spreads?|spread|forms?|formed|emerges?|emerged|hangs?|hung|towers?|towered|spans?|spanned|waits?|waited|works?|worked|reads?|writes?|wrote|opens?|opened|closes?|closed|unlocks?|unlocked|locks?|locked|draws?|drew|pulls?|pulled|pushes?|pushed|raises?|raised|drops?|dropped|falls?|fell|flies?|flew|descends?|descended|lands?|landed|arrives?|arrived|departs?|departed|withdraws?|withdrew|retreats?|retreated|fires?|fired|aims?|aimed|dodges?|dodged|scatters?|scattered|sprints?|sprinted|examines?|examined|inspects?|inspected|studies?|studied|points?|pointed|hands?|handed|passes?|passed|shows?|showed|reveals?|revealed|marks?|marked|wears?|wore|straps?|strapped|buckles?|buckled|moves?|moved|shifts?|shifted|bends?|bent|scoops?|scooped|pours?|poured|cuts?|scrapes?|scraped|rubs?|rubbed|smears?|smeared|knocks?|knocked|balances?|balanced|tilts?|tilted|rotates?|rotated|spins?|spun|whirls?|whirled|sways?|swayed|flashes?|flashed|illuminates?|illuminated|bathes?|bathed|breaks?|broke|cracks?|cracked|crumbles?|crumbled|weathers?|weathered|overgrows?|overgrew|surrounds?|surrounded|frames?|framed|fills?|filled|lines?|lined|borders?|bordered|hovers?|hovered|floats?|floated|glides?|glided|sails?|sailed|crosses?|crossed|enters?|entered|exits?|exited|appears?|appeared|materializes?|materialized|flattens?|flattened|warms?|warmed|hugs?|hugged|carries?|carried|braces?|braced|steadies?|steadied|extends?|extended|inserts?|inserted|pins?|pinned|tucks?|tucked|spears?|speared|skews?|skewered|is|are|was|were|has|have|had)\b/i;

export function hasFiniteOrActionVerb(text: string): boolean {
  const cleaned = (text || '')
    .replace(/\b(?:foreground|midground|background)\s+(?:left|center|right)\b/gi, ' ')
    .replace(/,\s*(?:left|center|right)\b/gi, ' ')
    .replace(/\b(?:facing|gazing|looking|staring|peering|angled)\s+(?:toward|at|into|across|down|up|forward|ahead|away|inward|outward|the)\b[^,.]*/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleaned) return false;
  if (KNOWN_ACTION_OR_LINKING_VERB_RE.test(cleaned)) return true;
  // Fallback: check regular 3rd-person singular/past verb after a noun phrase (excluding non-verb words like left/right/center/fg/mg/bg and noun endings -ss/-us/-is/-as/-os like grass/glass/brass/moss)
  return /\b(?:[A-Za-z]+)\s+(?!(?:left|right|center|foreground|midground|background|flames?|stones?|walls?|trees?|tools?|hands?|faces?|bodies?|eyes?|rocks?|embers?|logs?|chairs?|desks?|books?|windows?|doors?|fences?|pipes?|wires?|tiles?|bricks?|planks?|clouds?|waves?|birds?|cars?|houses?|streets?|roads?|yards?|parks?)\b)(?![a-z]*(?:ss|us|is|as|os)\b)[a-z]{3,}(?:s|es|ed)\b/.test(cleaned);
}

export const NON_VERB_ING_WORDS = new Set([
  'ring', 'wing', 'sling', 'spring', 'string', 'thing', 'king', 'lining', 'clothing',
  'marking', 'markings', 'ceiling', 'rigging', 'railing', 'padding', 'piping', 'stitching',
  'webbing', 'striping', 'trimming', 'lettering', 'shading', 'rendering', 'lighting',
  'steering', 'paneling', 'flooring', 'casing', 'backing', 'binding', 'bedding', 'sheeting',
  'netting', 'fencing', 'wiring', 'tubing', 'grating', 'molding', 'plating', 'coating',
  'glazing', 'covering', 'framing', 'fitting', 'matching', 'unblinking', 'unyielding',
  'interlocking', 'freestanding', 'surrounding', 'underlying', 'overlapping', 'recurring',
  'clearing', 'morning', 'evening', 'wedding', 'building', 'painting', 'carving',
  'landing', 'homing', 'sterling', 'silvering', 'edging',
  'glowing', 'decaying', 'decomposing', 'rotting', 'gleaming', 'glinting', 'shimmering',
  'flickering', 'glistening', 'rusting', 'tarnishing', 'fraying', 'curving', 'arching',
  'flowing', 'winding', 'steaming', 'smoking', 'crackling', 'pulsing', 'whirring',
  'ticking', 'blazing', 'burning', 'towering', 'looming', 'sweeping',
]);

const NON_VERB_ING_COMPOUND_RE =
  /^(?:loose|tight|close|form|snug|well|ill|free|hard|long|easy|far|low|high|never|flat|wide|narrow|fast|slow|deep|soft|sharp|heavy|light|full|half|self|forward|upward|downward|inward|outward)-[a-z]{3,}ing$/;

export function hasVerbEndingInIng(text: string): boolean {
  const tokens = (text || '').toLowerCase().match(/\b(?:[a-z]+-)?[a-z]{3,}ing\b/g) || [];
  for (const tok of tokens) {
    if (NON_VERB_ING_COMPOUND_RE.test(tok)) {
      continue;
    }
    const base = tok.includes('-') ? tok.slice(tok.lastIndexOf('-') + 1) : tok;
    if (!NON_VERB_ING_WORDS.has(tok) && !NON_VERB_ING_WORDS.has(base)) {
      return true;
    }
  }
  return false;
}

export function fixBrokenArticleLockGrammar(rawText: string | undefined): string {
  if (!rawText) return '';
  const coordAdjRx =
    /\b(translucent|glowing|dense|hollow|jagged|small|large|tiny|massive|thick|thin|viscous|smooth|rough|gaunt|gnarled|knotted|twisted|compacted|weathered|pale|dark|ashen|sunken|decaying|rotting|decomposing|tattered|heavy|dull|matted|muddy|torn|stained|rusted|mechanical|clockwork|wooden|blocky|cubic|faceted|boxy|pixelated|low-poly|low-polygon|chunky|simple|sleek|minimalist|stylized|ancient|dusty|sealed|earthenware)\s*,\s+(?=[a-z0-9-]+\s+[a-z0-9-]+)/gi;
  return String(rawText)
    .replace(/\b[^,;.]*\bcast\s+sheet\b[^,;.]*/gi, '')
    .replace(/^(?:the|this|an?)\s+(?:figure|model|character)\s*,\s*(?=[a-z0-9-]+\s+[a-z0-9-]+)/i, '')
    .replace(coordAdjRx, '$1 ')
    .replace(coordAdjRx, '$1 ')
    .replace(/\b(eye\s+sockets?)\s+(thick|viscous|amber|glowing|knotted)\b/gi, '$1, $2')
    .replace(
      /\b(?!(?:the|a|an|and|or|with|in|on|at|to|from|by|of|for|wears|wearing|features|has|having|under|over|into|onto|beside)\b)([a-z]{3,})\s+(Transparent|Translucent|Decaying|Rotting|Decomposing|Mechanical|Clockwork|Weathered|Wooden|Skeletal|Glowing|Subtle|Hollow|Metallic|Bubble-like|Wireframe)\b/g,
      '$1, $2'
    )
    .replace(
      /\b(pale|ashen|sunken|hollow|decaying|rotting|decomposing|weathered|gaunt|tattered|heavy|dull|matted|dark|muddy|blocky|cubic|chunky|dusty|sealed)\s*,\s+(?=(?:skin|eyes?|hands?|face|hair|coat|tunic|uniform|helmet|boots?|features?|jaw|cheeks?|shoulders?|limbs?|fingers?|low-polygon)\b)/gi,
      '$1 '
    )
    .replace(
      /\b((?:the\s+|an?\s+)?(?:man|woman|boy|girl|gentleman|lady|human|humanoid|astronaut|commander|pilot|engineer|soldier|officer|figure|character|person|crewmember|explorer|scientist|worker|specialist|suspect|survivor|tourist|homeowner|faller|reader|troll|traveler|protagonist|antagonist|proprietor|villager|citizen|avatar))\s+(?:is|are)\s+wearing\s+(an?|the)\b/gi,
      '$1 wears $2'
    )
    .replace(
      /\b((?:the\s+|an?\s+)?(?:man|woman|boy|girl|gentleman|lady|human|humanoid|astronaut|commander|pilot|engineer|soldier|officer|figure|character|person|crewmember|explorer|scientist|worker|specialist|suspect|survivor|tourist|homeowner|faller|reader|troll|traveler|protagonist|antagonist|proprietor|villager|citizen|avatar))\s+wearing\s+(an?|the)\b/gi,
      (_m, subj: string, art: string, offset: number, full: string) => {
        const beforeClause = full.slice(0, offset).split(/[,.;]/).pop() || '';
        return /\b(?:is|are|was|were)\b/i.test(beforeClause) ? `${subj} in ${art}` : `${subj} wears ${art}`;
      }
    )
    .replace(
      /\b((?:the\s+|an?\s+)?(?:man|woman|boy|girl|gentleman|lady|human|humanoid|astronaut|commander|pilot|engineer|soldier|officer|figure|character|person|crewmember|explorer|scientist|worker|specialist|suspect|survivor|tourist|homeowner|faller|reader|troll|traveler|protagonist|antagonist|proprietor|villager|citizen|avatar))\s+(a|an)\s+(?=[a-z])/gi,
      (_m, subj: string, art: string, offset: number, full: string) => {
        const beforeClause = full.slice(0, offset).split(/[,.;]/).pop() || '';
        return /\b(?:is|are|was|were)\b/i.test(beforeClause) ? `${subj} in ${art} ` : `${subj} wears ${art} `;
      }
    )
    .replace(/\b(small|large|tiny|huge|red|blue|yellow|green|white|black|dark|light|bright|blocky|plastic|neutral|glossy|smooth|flat|rigid|wooden|clear)\s+\1\b/gi, '$1')
    .replace(/\s+\b(?:and|or)\b(?=\s*(?:[,.;]|$))/gi, '')
    .replace(/,\s*,+/g, ',')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,;.:]+|[\s,;.:]+$/g, '')
    .trim();
}

export function isCastLockMalformedOrIncomplete(lockText: string | undefined): boolean {
  const s = String(lockText || '').trim();
  if (!s) return true;
  if (/^[,\s.;:-]/.test(s)) return true;
  if (/\b(?:a|an|the|and|or|with|in|on|at|of|to|from|by)\s*[,.]*$/i.test(s)) return true;
  if (
    /\b(?:with|in|on|at|under|by|and|or)\s+(?:a|an|the)\s+(?:neutral|simple|plain|small|large|dark|light|bright|drab|blocky|serious|wide|calm|stern|nervous|intense|warm|cold|gentle|fierce|determined|pale|messy|short|tall|thin|thick|heavy|focused)\s*[,.]*$/i.test(
      s
    )
  ) {
    return true;
  }
  if (
    /\b(?:pale|ashen|sunken|hollow|decaying|rotting|weathered|gaunt|tattered|heavy|dull|matted|dark|muddy)\s*,\s+(?:skin|eyes?|hands?|face|hair|coat|tunic|uniform|helmet|boots?|features?)\b/i.test(
      s
    )
  ) {
    return true;
  }
  const tokens = s.split(/\s+/).filter(Boolean);
  return tokens.length < 3;
}

const BASE_ARCHETYPE_CLAUSE_RE =
  /^(?:(?:a|an|the)\s+)?(?:[a-z-]+\s+){0,2}(?:humanoid|human|citizen|person|figure|man|woman|boy|girl|entity|being|creature|alien|robot|android|cyborg|astronaut|soldier|scientist|pilot|worker|scholar|archivist|commuter|planner|shopkeeper|officer)(?:\s+figure)?$/i;

export function ensureArchetypeClauseFirst(rawLock: string | undefined): string {
  const s = String(rawLock || '').trim();
  if (!s) return '';
  const clauses = s.split(/\s*,\s*/).map((c) => c.trim()).filter(Boolean);
  if (clauses.length <= 1) return s;
  if (BASE_ARCHETYPE_CLAUSE_RE.test(clauses[0])) return clauses.join(', ');
  const archIdx = clauses.findIndex((c) => BASE_ARCHETYPE_CLAUSE_RE.test(c));
  if (archIdx <= 0) return clauses.join(', ');
  const archClause = clauses[archIdx];
  const rest = clauses.filter((_, i) => i !== archIdx);
  const leadingArch =
    /^[a-z]/.test(archClause) && /^[A-Z]/.test(clauses[0])
      ? archClause.charAt(0).toUpperCase() + archClause.slice(1)
      : archClause;
  return [leadingArch, ...rest].join(', ');
}

export const CUTOFF_TAIL_WORDS_RE =
  /^(?:a|an|the|and|or|but|with|in|on|at|to|for|of|by|from|into|onto|upon|under|over|through|across|toward|towards|around|about|against|beneath|beside|between|behind|near|out|away|apart|his|her|their|its|this|that|these|those|sharp|long|tall|wide|dark|bright|pale|cold|warm|soft|harsh|deep|heavy|thin|thick|small|large|tiny|massive|giant|silver|white|black|gray|grey|crisp|stark|still|faint|dim|muted|dull|rough|smooth|jagged|ragged|ancient|weathered|broken|cracked|wooden|iron|stone|metal|metallic|brushed|polished|earthy|moss|wet|dry|muddy|bloody|distant|nearby|shallow|icy|frozen|diffuse|spectral|rusted|tarnished|splintered|empty|vacant|abandoned|sterile|barren|hollow|sunken|gaunt|fragile|delicate|chipped|frayed|tangled|twisted|gnarled|knotted|craggy|blinding|sickly|translucent|flat|grid-like|blocky|pixelated|cubic|geometric|rectangular|faceted|recognizable|uniform|constant|steady|continuous|seamless|intense|vibrant|quiet|hazy)$/i;

const PREDICATIVE_SAFE_ADJ_RE =
  /^(?:empty|vacant|abandoned|sterile|barren|hollow|still|dark|cold|warm|soft|pale|broken|cracked|wet|dry|icy|frozen|distant|nearby|quiet|silent|flat|uniform|apart|seamless|vibrant|intense|hazy)$/i;

const LINKING_VERB_CLAUSE_RE =
  /\b(?:is|are|was|were|remains?|remained|stands?|stood|lies?|lay|looks?|looked|appears?|appeared|seems?|seemed|stays?|stayed|grows?|grew|becomes?|became|falls?|fell|turns?|turned|left|breaks?|broke|splits?|split)\b/i;

export function isCutoffTailClause(clause: string): boolean {
  const sansPunct = (clause || '').replace(/[.!?]+$/, '').trim();
  const toks = sansPunct.split(/\s+/).filter(Boolean);
  if (toks.length === 0) return true;
  const lastTok = toks[toks.length - 1] || '';
  if (!CUTOFF_TAIL_WORDS_RE.test(lastTok)) return false;
  if (
    /^(?:away|out|apart)$/i.test(lastTok) &&
    /\b(?:roll|rolls|rolled|rolling|drift|drifts|drifted|drifting|walk|walks|walked|walking|fade|fades|faded|fading|pull|pulls|pulled|pulling|slip|slips|slipped|slipping|run|runs|ran|running|step|steps|stepped|stepping|move|moves|moved|moving|turn|turns|turned|turning|fall|falls|fell|falling|back|backs|backed|backing|float|floats|floated|floating|fly|flies|flew|flying|sweep|sweeps|swept|sweeping|wash|washes|washed|washing|melt|melts|melted|melting|burn|burns|burned|burning|peel|peels|peeled|peeling|break|breaks|broke|breaking|tear|tears|tore|tearing|drive|drives|drove|driving|carry|carries|carried|carrying|blow|blows|blew|blowing|push|pushes|pushed|pushing|shove|shoves|shoved|shoving|spread|spreads|spreading|stand|stands|stood|standing|stretch|stretches|stretched|stretching|billow|billows|billowed|billowing|pour|pours|poured|pouring|spill|spills|spilled|spilling|stream|streams|streamed|streaming|flow|flows|flowed|flowing|waft|wafts|wafted|wafting|plume|plumes|plumed|pluming|curl|curls|curled|curling|burst|bursts|bursting|flare|flares|flared|flaring|radiate|radiates|radiated|radiating|emanate|emanates|emanated|emanating|ooze|oozes|oozed|oozing|seep|seeps|seeped|seeping|leak|leaks|leaked|leaking|bleed|bleeds|bled|bleeding|fan|fans|fanned|fanning|reach|reaches|reached|reaching|jut|juts|jutted|jutting|hang|hangs|hung|hanging|stare|stares|stared|staring|peer|peers|peered|peering|look|looks|looked|looking|point|points|pointed|pointing|die|dies|died|dying|clear|clears|cleared|clearing|thin|thins|thinned|thinning|fizzle|fizzles|fizzled|fizzling|flatten|flattens|flattened|flattening|smooth|smooths|smoothed|smoothing|taper|tapers|tapered|tapering|bow|bows|bowed|bowing|bend|bends|bent|bending|curve|curves|curved|curving)\s+(?:away|out|apart)$/i.test(
      sansPunct
    )
  ) {
    return false;
  }
  if (
    PREDICATIVE_SAFE_ADJ_RE.test(lastTok) &&
    LINKING_VERB_CLAUSE_RE.test(sansPunct) &&
    !/\b(?:of|in|on|at|with|by|from|to|for|into|onto|under|over)\s+(?:the|a|an|his|her|their|its)?\s*$/i.test(
      toks.slice(0, -1).join(' ')
    )
  ) {
    return false;
  }
  return true;
}

export const TRAILING_DANGLING_PREP_ADJ_RE =
  /\s+(?:of|in|on|at|with|by|from|to|for|into|onto|toward|towards|under|over|through|against|beside|beneath|behind|between|above|below|near|upon|around|across|amid|among)\s+(?:(?:the|a|an|his|her|their|its|this|that|these|those)\s+)?(?:sharp|long|tall|wide|dark|bright|pale|cold|warm|soft|harsh|deep|heavy|thin|thick|small|large|tiny|massive|giant|crisp|stark|faint|dim|muted|dull|rough|smooth|jagged|ragged|ancient|weathered|broken|cracked|wooden|brushed|polished|earthy|wet|dry|muddy|bloody|distant|nearby|shallow|icy|frozen|diffuse|spectral|rusted|tarnished|splintered|empty|vacant|abandoned|sterile|barren|hollow|sunken|gaunt|fragile|delicate|chipped|frayed|tangled|twisted|gnarled|knotted|craggy|blinding|sickly|translucent|flat|grid-like|blocky|pixelated|cubic|geometric|rectangular|faceted|recognizable|uniform|intense|vibrant|quiet|hazy|fading|dying|dimming|crumbling|drifting|glowing|flickering|shimmering|sinking|rising|falling|gr[ae]y|bleak|desolate)\s*[,.;!?]*$|\s+(?:(?:and|or)\s+)?(?:rows|piles|stacks|clusters|lines|columns|sheets|layers|shards|pieces|heaps|mounds|scattered)\s+of\s+(?:(?:the|a|an|his|her|their|its)\s+)?(?:empty|vacant|abandoned|sterile|barren|hollow|broken|cracked|rusted|weathered|dark|pale|cold|faint|dim|heavy|sharp|jagged|tattered|chipped|frayed|tangled|twisted|gnarled|knotted|fading|dying|crumbling)\s*[,.;!?]*$/i;

export const ENVIRONMENTAL_PLURAL_LOCK_NOUNS = new Set([
  'ribbons', 'spires', 'streams', 'crystals', 'stars', 'nebulae', 'clouds',
  'pillars', 'columns', 'arches', 'rafters', 'trunks', 'trees', 'waves',
  'rocks', 'cliffs', 'vines', 'roots', 'flames', 'sparks', 'embers',
  'towers', 'ruins', 'motes', 'pods', 'seating', 'floors', 'walls',
  'curtains', 'blinds', 'drapes', 'rugs', 'carpets', 'shelves', 'bookshelves',
  'books', 'chairs', 'tables', 'desks', 'lamps', 'pipes', 'wires', 'cables',
  'stairs', 'steps', 'railings', 'tiles', 'bricks', 'drawers', 'mirrors',
  'frames', 'papers', 'boxes', 'crates', 'bottles', 'jars', 'cabinets',
  'counters', 'countertops', 'appliances', 'windows', 'doors', 'outlets',
  'switches', 'dials', 'gauges', 'benches', 'stools', 'cushions', 'pillows',
  'blankets', 'plants', 'leaves', 'branches', 'stones', 'pebbles', 'shadows',
  'hieroglyphics', 'glyphs', 'friezes', 'panels', 'grates', 'ledges', 'drifts',
  'snowdrifts', 'counter', 'sink', 'stove', 'fridge', 'table', 'chair', 'desk',
  'mirror', 'bed', 'lamp', 'rug', 'door', 'window', 'wall', 'floor', 'ceiling',
  'shelf', 'cabinet', 'drawer', 'toilet', 'tub', 'sofa', 'couch', 'bench',
  'stool', 'console', 'countertop', 'backsplash', 'drain', 'faucet', 'island',
  'hearth', 'fireplace', 'staircase', 'hallway', 'carpet', 'mat',
  'flooring', 'ceiling', 'paneling', 'siding', 'pavement', 'asphalt', 'cobblestone', 'gravel',
  'linoleum', 'shelving', 'brickwork', 'woodwork', 'masonry', 'railing', 'foliage', 'undergrowth',
  'grass', 'skyline', 'terrain',
  'streetlamp', 'streetlamps', 'streetlight', 'streetlights', 'lamppost', 'lampposts',
  'mailbox', 'mailboxes', 'sidewalk', 'sidewalks', 'driveway', 'driveways', 'curb', 'curbs',
  'lawn', 'lawns', 'yard', 'yards', 'porch', 'porches', 'fence', 'fences', 'gate', 'gates',
  'signpost', 'signposts', 'sign', 'signs', 'verge', 'verges', 'hedge', 'hedges', 'shrub', 'shrubs',
  'armchair', 'armchairs', 'bookshelf', 'bookshelves', 'bookcase', 'wallpaper', 'doorway', 'crossroads',
  'road', 'roads', 'alley', 'path', 'paths', 'kettle', 'stove', 'oven', 'debris', 'rivets',
  'computer', 'monitor', 'keyboard', 'window', 'windows', 'door', 'doors', 'roof', 'shingles',
  'bench', 'benches', 'pillar', 'pillars', 'column', 'columns', 'stair',
  'room', 'rooms', 'kitchen', 'bedroom', 'bathroom', 'office', 'attic', 'basement',
  'garage', 'hall', 'lobby', 'parlor', 'studio', 'cabin', 'closet', 'foyer', 'corridor',
]);

export const SINGLE_WORD_WEARABLE_ALLOWLIST = new Set([
  'hood', 'eyes', 'hair', 'beard', 'cloak', 'apron', 'boots', 'pale', 'sharp', 'tall', 'dark', 'face', 'astronaut',
  'trousers', 'pants', 'jeans', 'shorts', 'shirt', 'blouse', 'skirt', 'dress', 'coat', 'jacket', 'blazer', 'vest',
  'sweater', 'gloves', 'shoes', 'sneakers', 'loafers', 'sandals', 'hat', 'cap', 'visor', 'helmet', 'glasses',
  'spectacles', 'tie', 'scarf', 'belt', 'satchel', 'backpack', 'mask', 'goggles',
  'earpiece', 'earpieces', 'watch', 'watches', 'ring', 'rings', 'badge', 'badges', 'cufflinks', 'holster',
  'heels', 'collar', 'cuffs', 'pockets', 'buttons', 'earrings', 'necklace', 'bracelet', 'watchband',
  'lanyard', 'headset', 'brooch', 'pin', 'pins', 'slippers',
  'smoke', 'unsettling', 'dusty', 'mist', 'fog', 'steam',
]);

const DANGLING_SINGLE_WORD_LOCK_FRAGMENTS = new Set([
  'slender', 'pale', 'sharp', 'tall', 'dark', 'face', 'astronaut',
  'gaze', 'expression', 'posture', 'stunted', 'weathered', 'broken',
  'cracked', 'faded', 'worn', 'muted', 'bright', 'soft', 'harsh',
  'cold', 'warm', 'heavy', 'light', 'thin', 'thick', 'small', 'large',
  'tiny', 'huge', 'giant', 'massive', 'hollow', 'sunken', 'gaunt',
  'empty', 'vacant', 'quiet', 'still', 'rigid', 'smooth', 'rough',
  'jagged', 'ragged', 'dirty', 'clean', 'shiny', 'dull', 'glossy',
  'matte', 'flat', 'round', 'square', 'wooden', 'metallic', 'plastic',
  'leather', 'glass', 'metal', 'stone', 'iron', 'brass', 'steel',
  'gold', 'golden', 'silver', 'white', 'black', 'grey', 'gray',
  'red', 'blue', 'green', 'yellow', 'orange', 'brown', 'purple',
  'violet', 'pink', 'cyan', 'beige', 'tan', 'olive', 'khaki', 'navy',
  'a', 'an', 'the', 'and', 'or', 'but', 'with', 'without', 'in', 'on',
  'at', 'of', 'to', 'from', 'by', 'for', 'into', 'onto', 'over', 'under',
  'near', 'this', 'that', 'these', 'those', 'his', 'her', 'their', 'its',
]);

export function hasMalformedLockFragment(lock: string): boolean {
  if (!lock) return false;
  const low = lock.toLowerCase();
  if (low === 'slender' || low === 'pale sharp') return true;
  if (/(?:^|,\s*)(?:gaze|expression|posture)\s*[,.]*$/i.test(lock.trim())) return true;
  if (
    /\b(?:pale|ashen|sunken|hollow|decaying|rotting|weathered|gaunt|tattered|heavy|dull|matted|dark|muddy)\s*,\s+(?:skin|eyes?|hands?|face|hair|coat|tunic|uniform|helmet|boots?|features?)\b/i.test(
      lock
    )
  ) {
    return true;
  }
  if (/\b(?:a|an|the|and|or|with|in|on|at|of|to|from|by)\s*[,.]*$/i.test(lock.trim())) return true;
  const parts = lock.split(',').map((p) => p.trim()).filter(Boolean);
  return parts.some((p, idx) => {
    const pl = p.toLowerCase();
    if (pl.split(/\s+/).length >= 2) return false;
    if (SINGLE_WORD_WEARABLE_ALLOWLIST.has(pl) && !/^(?:pale|sharp|tall|dark|face|astronaut)$/i.test(pl)) {
      return false;
    }
    if (parts.length >= 2 && ENVIRONMENTAL_PLURAL_LOCK_NOUNS.has(pl)) return false;
    const isKnownDanglingSingle = DANGLING_SINGLE_WORD_LOCK_FRAGMENTS.has(pl);
    const hasMultiWordAnchor = parts.length >= 2 && parts.some((pt) => pt.split(/\s+/).length >= 2);
    const isStandaloneLockDescriptor =
      /^(?:white|black|grey|gray|red|blue|green|yellow|orange|brown|purple|violet|pink|cyan|beige|tan|olive|khaki|navy|gold|golden|silver|soft|bright|muted|harsh|cold|warm|shiny|dull|glossy|matte|flat|round|square|smooth|rough|wooden|metallic|plastic|leather|glass|metal|stone|iron|brass|steel)$/i.test(
        pl
      );
    if (hasMultiWordAnchor && isStandaloneLockDescriptor) {
      return false;
    }
    if (!isKnownDanglingSingle) {
      // Single non-dangling word (e.g., "brim", "backyard", "clasp", "dock", "spires") or descriptive appearance participle ("glowing", "shimmering") is valid when part of a multi-part lock
      const isDescriptiveLockParticiple =
        /^(?:glowing|shimmering|gleaming|sparkling|flowing|swirling|floating|smiling|pulsing|steaming|smoking|dripping|billowing|rippling|glistening|hovering|flickering|radiating|fading|humming|crumbling|iridescent)$/i.test(
          pl
        );
      if (parts.length >= 2 && (isDescriptiveLockParticiple || (/^[a-z][a-z-]{2,}$/.test(pl) && !/(?:ing|ly)$/i.test(pl)))) {
        return false;
      }
      if (idx < parts.length - 1) {
        const restPhrase = parts.slice(idx + 1).join(', ');
        if (hasMultiWordAnchor && !/\b(?:a|an|the)\s+[a-z]+\s+object\b/i.test(restPhrase)) {
          return false;
        }
      }
    }
    return true;
  });
}

export function dropMalformedLockFragments(lock: string): string {
  if (!lock) return '';
  const parts = lock.split(',').map((p) => p.trim()).filter(Boolean);
  return parts
    .filter((p, idx) => {
      const low = p.toLowerCase();
      if (low === 'slender' || low === 'pale sharp' || low === 'pale' || low.includes('pale hand a metallic object')) return false;
      if (p.split(/\s+/).length >= 2) return true;
      if (SINGLE_WORD_WEARABLE_ALLOWLIST.has(low) && !['pale', 'sharp', 'tall', 'dark', 'face', 'astronaut'].includes(low)) {
        return true;
      }
      if (
        idx < parts.length - 1 &&
        !/^(?:slender|pale|sharp|tall|dark|face|astronaut)$/i.test(low) &&
        parts[parts.length - 1].split(/\s+/).length >= 2
      ) {
        return true;
      }
      return parts.length >= 2 && ENVIRONMENTAL_PLURAL_LOCK_NOUNS.has(low);
    })
    .join(', ');
}
