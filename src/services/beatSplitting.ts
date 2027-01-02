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

    // Keep inline quoted/exclaimed fragments attached when the sentence continues in lowercase
    // (e.g. 'scrawled Wow! in red ink.').
    if ((punct === '!' || punct === '?') && /^[a-z]/.test(nextToken)) {
      continue;
    }

    sentences.push(buffer.join(' '));
    buffer = [];
  }

  if (buffer.length > 0) {
    sentences.push(buffer.join(' '));
  }

  return sentences.map((s) => s.trim()).filter(Boolean);
}

const COMPARATIVE_TOKENS = new Set([
  'more', 'less', 'better', 'worse', 'greater', 'fewer', 'taller', 'shorter', 'bigger', 'smaller',
  'older', 'younger', 'faster', 'slower', 'higher', 'lower', 'deeper', 'wider', 'heavier', 'lighter',
  'stronger', 'weaker', 'most', 'least',
]);

const UNIT_TOKENS = new Set([
  'feet', 'foot', 'meters', 'meter', 'miles', 'mile', 'kilometers', 'kilometer', 'yards', 'yard',
  'inches', 'inch', 'pounds', 'pound', 'kilograms', 'kilogram', 'grams', 'gram', 'tons', 'ton',
  'seconds', 'second', 'minutes', 'minute', 'hours', 'hour', 'days', 'day', 'weeks', 'week',
  'months', 'month', 'years', 'year', 'percent', 'percentage', 'degrees', 'degree', 'rounds', 'round',
  'dollars', 'dollar', 'cents', 'cent', 'units', 'unit', 'pieces', 'piece', 'items', 'item',
  'people', 'persons', 'soldiers', 'troops', 'steps', 'step', 'times', 'time',
]);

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
  'where',
  'why',
  'whence',
  'whereby',
  'wherein',
  'who',
  'whom',
  'whose',
  'which',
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
  'despite',
  'during',
  'without',
  'beyond',
  'throughout',
  'along',
]);

const STRUCTURAL_DETERMINERS = new Set([
  'a',
  'an',
  'the',
  'his',
  'her',
  'their',
  'its',
  'my',
  'our',
  'this',
  'that',
  'these',
  'those',
]);

const STRUCTURAL_PREPOSITIONS = new Set([
  ...CUT_PREPOSITIONS,
  'of',
  'onto',
  'below',
  'between',
  'near',
  'upon',
  'about',
  'since',
  'alongside',
  'inside',
  'outside',
  'within',
  'past',
  'off',
  'among',
  'amongst',
  'till',
  'via',
  'underneath',
  'amid',
]);

function isPrepositionToken(cleanWord: string): boolean {
  return STRUCTURAL_PREPOSITIONS.has(cleanWord);
}

function isInvalidSplitBeforeDeterminer(
  lastClean: string,
  nextClean: string,
  endsWithClausePunct: boolean
): boolean {
  if (!STRUCTURAL_DETERMINERS.has(nextClean)) return false;
  if (endsWithClausePunct) return false;
  if (CONJUNCTIONS.has(lastClean)) return false;
  if (isPrepositionToken(lastClean)) return false;
  return true;
}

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
  'from',
  'into',
  'onto',
  'toward',
  'towards',
  'across',
  'through',
  'over',
  'under',
  'above',
  'below',
  'behind',
  'beneath',
  'beside',
  'between',
  'around',
  'against',
  'near',
  'until',
  'upon',
  'by',
  'as',
  'or',
  'but',
  'so',
  'while',
  'when',
  'than',
  'despite',
  'during',
  'before',
  'after',
  'about',
  'without',
  'since',
  'beyond',
  'throughout',
  'along',
  'alongside',
  'same',
  'inside',
  'outside',
  'within',
  'past',
  'off',
  'regarding',
  'concerning',
  'among',
  'amongst',
  'till',
  'via',
  'except',
  'excluding',
  'including',
  'plus',
  'per',
  'underneath',
  'where',
  'why',
  'whence',
  'whereby',
  'wherein',
  'who',
  'whom',
  'whose',
  'which',
  'how',
  'because',
  'although',
  'though',
  'unless',
  'whereas',
  'whether',
  'if',
  'they',
  'we',
  'he',
  'she',
  'i',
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
  'some',
  'any',
  'every',
  'each',
  'several',
  'many',
  'few',
  'most',
  'all',
  'both',
  'no',
  'not',
]);

const TRAILING_ADJECTIVES = new Set([
  'abandoned',
  'useful',
  'failed',
  'bumpy',
  'automated',
  'liquid',
  'metal',
  'independent',
  'human',
  'borrowed',
  'gentle',
  'exact',
  'steady',
  'old',
  'new',
  'historical',
  'nearest',
  'secret',
  'dark',
  'bright',
  'heavy',
  'soft',
  'faint',
  'deep',
  'small',
  'smaller',
  'large',
  'larger',
  'big',
  'little',
  'tiny',
  'minuscule',
  'huge',
  'vast',
  'long',
  'short',
  'wide',
  'narrow',
  'cramped',
  'empty',
  'full',
  'broken',
  'wooden',
  'velvet',
  'velvet-lined',
  'golden',
  'gold',
  'silver',
  'bronze',
  'brass',
  'amber',
  'blue',
  'red',
  'crimson',
  'emerald',
  'green',
  'yellow',
  'orange',
  'purple',
  'violet',
  'neon',
  'black',
  'white',
  'grey',
  'gray',
  'brown',
  'warm',
  'cold',
  'cool',
  'wet',
  'dry',
  'quiet',
  'silent',
  'strange',
  'mysterious',
  'otherworldly',
  'polished',
  'dusty',
  'rusty',
  'ancient',
  'young',
  'elderly',
  'infinite',
  'star-filled',
  'cosmic',
  'electric',
  'vibrant',
  'muted',
  'harsh',
  'final',
  'first',
  'last',
  'next',
  'other',
  'hidden',
  'lost',
  'lone',
  'weathered',
  'weather-beaten',
  'cracked',
  'swirling',
  'churning',
  'jagged',
  'sharp',
  'pale',
  'dim',
  'flat',
  'blocky',
  'crystalline',
  'metallic',
  'glass',
  'iron',
  'stone',
  'silk',
  'paper',
  'concert',
  'violin',
  'dust',
  'soil',
  'lunar',
  'space',
  'command',
  'signal',
  'massive',
  'glowing',
  'frosted',
  'desperate',
  'lonely',
  'translucent',
  'bioluminescent',
  'milky',
  'tarnished',
  'rusted',
  'pitted',
  'coarse',
  'viscous',
  'salty',
  'ragged',
  'tattered',
  'curious',
  'damp',
  'mechanical',
  'rotating',
  'frozen',
  'motionless',
  'corroded',
  'oily',
  'thin',
  'thick',
  'stark',
  'abyssal',
  'iridescent',
  'gargantuan',
  'circular',
  'steep',
  'crashing',
  'dripping',
  'trembling',
  'deafening',
  'blinding',
  'icy',
  'frigid',
  'stormy',
  'slick',
  'hazy',
  'spectral',
  'ethereal',
  'ghostly',
  'shimmering',
  'unnatural',
  'specific',
  'worn',
  'stale',
  'oppressive',
  'stagnant',
  'desolate',
  'towering',
  'dilapidated',
  'opaque',
  'peeling',
  'wilted',
  'forgotten',
  'crooked',
  'overgrown',
  'liver-spotted',
  'threadbare',
  'skeletal',
  'faded',
  'antik',
  'antique',
  'bizarre',
  'flightless',
  'sheer',
  'hungry',
  'fake',
  'gourmet',
  'internal',
  'sunlit',
  'fragile',
  'own',
  'live',
  'crystal',
  'copper',
  'steel',
  'oak',
  'mahogany',
  'cedar',
  'brick',
  'concrete',
  'ceramic',
  'porcelain',
  'leather',
  'marble',
  'granite',
  'limestone',
  'sandstone',
  'slate',
  'bamboo',
  'canvas',
  'linen',
  'denim',
  'chrome',
  'dense',
  'sole',
  'annual',
  'vital',
  'survival',
  'life-saving',
  'zoologist',
  'christmas',
  'peruvian',
  'arctic',
  'remote',
  'frozen',
  'icy',
  'german',
  'british',
  'chinese',
  'american',
  'french',
  'norwegian',
  'cargo',
  'underwater',
  'pressurized',
  'explosive',
  'initial',
  'near-complete',
  'deep-sea',
  'capsized',
  'overturned',
  'flooded',
  'sunken',
  'single-engine',
  'plastic',
  'midday',
  'dull',
  'strict',
  'glacial',
  'shattered',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
  'makeshift',
  'severe',
  'canned',
  'industrial',
  'custom',
  'chemical',
  'active',
  'dead',
  'spongy',
  'loose',
  'unanchored',
  'rigid',
  'loud',
  'collective',
  'glossy',
  'crowded',
  'burnt',
  'sweet',
  'rubber',
  'clear',
  'solar',
  'violent',
  'bruised',
  'calm',
  'olive',
  'speckled',
  'rebuilt',
  'clean',
  'locked',
  'waxed',
  'overcast',
  'cobalt',
  'ochre',
  'boiled',
  'neat',
  'sleepy',
  'molten',
  'vertical',
  'cooled',
  'pregnant',
]);

const TRAILING_LINKING_OR_AUX_VERBS = new Set([
  'is',
  'are',
  'was',
  'were',
  'am',
  'be',
  'been',
  'being',
  'has',
  'have',
  'had',
  'can',
  'could',
  'will',
  'would',
  'shall',
  'should',
  'may',
  'might',
  'must',
  'do',
  'does',
  'did',
  'seems',
  'appears',
  'becomes',
  'remains',
  'stay',
  'stays',
  'remain',
  "wouldn't",
  "couldn't",
  "shouldn't",
  "can't",
  "won't",
  "didn't",
  "doesn't",
  "don't",
  "wasn't",
  "weren't",
  "isn't",
  "aren't",
  "hasn't",
  "haven't",
  "hadn't",
]);

const TRAILING_ADVERBS = new Set([
  'aside',
  'away',
  'back',
  'very',
  'too',
  'quite',
  'almost',
  'nearly',
  'just',
  'even',
  'only',
  'still',
  'already',
  'sometimes',
  'often',
  'always',
  'never',
  'usually',
  'seldom',
  'rarely',
  'forward',
  'backward',
  'upward',
  'downward',
  'inward',
  'outward',
  'ahead',
  'overhead',
  'instead',
  'forever',
  'now',
  'then',
  'here',
  'there',
  'soon',
  'later',
  'twice',
  'once',
  'again',
  'also',
  'perhaps',
  'maybe',
  'alone',
  'together',
  'slightly',
  'unnaturally',
  'simply',
  'finally',
]);

const PHRASAL_CONJUNCTION_OK_PARTICLES = new Set([
  'aside',
  'away',
  'back',
  'forward',
  'behind',
  'together',
  'alone',
]);

const TRAILING_TRANSITIVE_VERBS = new Set([
  'push',
  'pushes',
  'pushed',
  'pushing',
  'open',
  'opens',
  'opened',
  'opening',
  'close',
  'closes',
  'closed',
  'closing',
  'grab',
  'grabs',
  'grabbed',
  'grabbing',
  'grip',
  'grips',
  'gripped',
  'gripping',
  'hold',
  'holds',
  'held',
  'holding',
  'drop',
  'drops',
  'dropped',
  'dropping',
  'reveal',
  'reveals',
  'revealed',
  'revealing',
  'illuminate',
  'illuminates',
  'illuminated',
  'illuminating',
  'catch',
  'catches',
  'caught',
  'catching',
  'draw',
  'draws',
  'drew',
  'drawing',
  'fill',
  'fills',
  'filled',
  'filling',
  'chase',
  'chases',
  'chased',
  'chasing',
  'leave',
  'leaves',
  'leaving',
  'take',
  'takes',
  'took',
  'make',
  'makes',
  'made',
  'see',
  'sees',
  'saw',
  'cradle',
  'cradles',
  'cradled',
  'cradling',
  'lift',
  'lifts',
  'lifted',
  'lifting',
  'find',
  'finds',
  'found',
  'bring',
  'brings',
  'brought',
  'put',
  'puts',
  'set',
  'sets',
  'touch',
  'touches',
  'touched',
  'touching',
  'pull',
  'pulls',
  'pulled',
  'pulling',
  'meet',
  'meets',
  'met',
  'claim',
  'claims',
  'claimed',
  'claiming',
  'reach',
  'reaches',
  'reached',
  'reaching',
  'tuck',
  'tucked',
  'tucking',
  'swallow',
  'swallows',
  'swallowed',
  'swallowing',
  'collect',
  'collects',
  'collected',
  'collecting',
  'deploy',
  'deploys',
  'deployed',
  'deploying',
  'plant',
  'plants',
  'planted',
  'planting',
  'carry',
  'carries',
  'carried',
  'carrying',
  'declare',
  'declares',
  'declared',
  'declaring',
  'step',
  'steps',
  'stepped',
  'stepping',
  'wind',
  'winds',
  'wound',
  'winding',
  'point',
  'points',
  'pointed',
  'pointing',
  'smell',
  'smells',
  'smelled',
  'smelling',
  'begin',
  'begins',
  'began',
  'beginning',
  'visit',
  'visits',
  'visited',
  'visiting',
  'fix',
  'fixes',
  'fixed',
  'fixing',
  'play',
  'plays',
  'played',
  'playing',
  'look',
  'looks',
  'looked',
  'looking',
  'dissolve',
  'dissolves',
  'dissolving',
  'meant',
  'mean',
  'means',
  'contained',
  'contain',
  'contains',
  'containing',
  'understood',
  'understand',
  'understands',
  'knew',
  'know',
  'knows',
  'belong',
  'belongs',
  'belonged',
  'clutch',
  'clutches',
  'clutched',
  'clutching',
  'considered',
  'consider',
  'considers',
  'considering',
  'deemed',
  'deem',
  'deems',
  'called',
  'call',
  'calls',
  'named',
  'name',
  'names',
  'dubbed',
  'labeled',
  'known',
  'believed',
  'believe',
  'thought',
  'viewed',
  'regarded',
  'proved',
  'became',
  'remained',
  'seemed',
  'appeared',
  'felt',
  'suffered',
  'caused',
  'flashed',
  'trusted',
  'ignored',
  'guided',
  'features',
  'featured',
  'feature',
  'try',
  'tries',
  'tried',
  'trying',
  'stop',
  'stops',
  'stopped',
  'stopping',
  'use',
  'uses',
  'used',
  'show',
  'shows',
  'showed',
  'showing',
  'board',
  'boards',
  'boarded',
  'strike',
  'strikes',
  'struck',
  'remember',
  'remembers',
  'remembered',
  'brave',
  'braves',
  'braved',
  'deliver',
  'delivers',
  'delivered',
  'lead',
  'leads',
  'led',
  'knocked',
  'torpedoed',
  'rescued',
  'survived',
  'sank',
  'trapped',
  'spotted',
  'stumbled',
  'stumble',
  'stumbles',
  'crashed',
  'capsized',
  'flipped',
  'designed',
  'spread',
  'spreads',
  'stick',
  'sticks',
  'stuck',
  'ship',
  'ships',
  'shipped',
  'shipping',
  'cure',
  'cures',
  'cured',
  'curing',
  'replace',
  'replaces',
  'replaced',
  'replacing',
  'tighten',
  'tightens',
  'tightened',
  'tightening',
  'etch',
  'etches',
  'etched',
  'etching',
  'shred',
  'shreds',
  'shredded',
  'shredding',
  'hear',
  'hears',
  'tear',
  'tears',
  'tore',
  'tearing',
  'heard',
  'hearing',
  'bolt',
  'bolts',
  'bolted',
  'bolting',
]);

const COMPOUND_NOUN_PAIRS = new Set([
  'pocket:watch',
  'bottle:glass',
  'zoning:laws',
  'radio:telephone',
  'ocean:winds',
  'distress:call',
  'first:kiss',
  'hot:pavement',
  'hanging:lamp',
  'music:box',
  'wool:cloak',
  'wool:mantle',
  'iron:headband',
  'leather:apron',
  'tool:pouches',
  'grain:of',
  'lunar:module',
  'command:module',
  'antique:shop',
  'moon:landing',
  'computer:error',
  'budget:cuts',
  'cultural:priorities',
  'military:conflicts',
  'tragic:fire',
  'gradual:decline',
  'great:library',
  'voynich:manuscript',
  'unidentified:script',
  'strange:illustrations',
  'error:code',
  'guidance:computer',
  'fuel:gauge',
  'title:card',
  'warning:lights',
  'tax:returns',
  'utility:bills',
  'fitted:sheets',
  'dirty:dishes',
  'household:chores',
  'property:zoning',
  'alien:mothership',
  'urban:legend',
  'split:second',
  'black:hole',
  'time:travel',
  'event:horizon',
  'ski:pass',
  'lease:renewal',
  'clock:tower',
  'butterfly:effect',
  'one:star',
  'star:review',
  'safety:standards',
  'stone:slabs',
  'souvenir:stand',
  'business:card',
  'warning:signs',
  'broadcast:address',
  'plot:twists',
  'open:house',
  'living:room',
  'apartment:door',
  'five:minutes',
  'door:seal',
  'helmet:glass',
  'security:guards',
  'board:meeting',
  'cryptic:code',
  'deep:sea',
  'space:station',
  'space:suit',
  'field:director',
  'exhibit:hall',
  'floor:polish',
  'metal:sink',
  'memory:parasite',
  'rental:company',
  'leather:wallet',
  'high:stakes',
  'velvet:pillow',
  'royal:decrees',
  'vacation:package',
  'airlock:door',
  'hostile:takeovers',
  'quarterly:projections',
  'eye:contact',
  'eye:line',
  'marketing:presentation',
  'credit:card',
  'time:traveler',
  'time:travelers',
  'historical:reenactment',
  'flight:path',
  'flight:paths',
  'chess:final',
  'championship:chess',
  'world:championship',
  'percussion:division',
  'get:up',
  'step:down',
  'sit:down',
  'stand:up',
  'blend:in',
  'zoom:in',
  'zooms:in',
  'live:feed',
  'live:feeds',
  'gourmet:meal',
  'gourmet:meals',
  'crystal:lens',
  'internal:rhythm',
  'sunlit:surface',
  'fragile:beauty',
  'own:birth',
  'spin:by',
  'spins:by',
  'turn:around',
  'turns:around',
  'turned:around',
  'sound:of',
  'edge:of',
  'mess:steward',
  'cargo:ship',
  'explosive:decompression',
  'diving:bell',
  'pressure:chamber',
  'living:chamber',
  'life:raft',
  'water:tank',
  'rain:water',
  'air:pocket',
  'up:to',
  'tug:boat',
  'air:bubbles',
  'dive:suit',
  'morning:dew',
  'slot:canyon',
  'snow:anchor',
  'rather:than',
  'cave:divers',
  'cave:diver',
  'rock:shelf',
  'monsoon:rains',
  'monsoon:rain',
  'monsoon:storms',
  'monsoon:storm',
  'years:old',
  'shift:foreman',
  'one:by',
  'peanut:cluster',
  'microwave:radiation',
  'burdock:burrs',
  'burdock:burr',
  'throw:out',
  'threw:out',
  'throws:out',
  'throwing:out',
  'traffic:jams',
  'traffic:jam',
  'flour:bin',
  'flour:bins',
  'plaster:walls',
  'plaster:wall',
  'quartz:sand',
  'jasper:stone',
  'dark:roast',
  'roast:coffee',
  'out:there',
  'science:museum',
  'history:museum',
  'art:museum',
  'bronze:relief',
  'warning:glyph',
  'parademon:silhouettes',
  'oilskin:raincoat',
  'oilskin:coat',
  'stood:still',
  'stand:still',
  'standing:still',
  'storm:wave',
  'storm:waves',
  'barn:owl',
  'barn:owls',
  'switch:gate',
  'switch:gates',
  'wool:sling',
  'wool:cape',
  'wool:coat',
  'wool:coats',
  'wool:shawl',
  'railway:platform',
  'railway:platforms',
  'lit:only',
  'lit:by',
  'paid:for',
  'pay:for',
  'pays:for',
  'paying:for',
  'went:dead',
  'go:dead',
  'goes:dead',
  'going:dead',
  'ceiling:beam',
  'ceiling:beams',
  'burst:outward',
  'burst:upward',
  'burst:open',
  'burst:through',
  'storm:cloud',
  'storm:clouds',
  'kerosene:wick',
  'kerosene:lamp',
  'kerosene:lantern',
  'rush:of',
  'lying:bent',
  'clipped:above',
  'right:knuckles',
  'left:knuckles',
  'tight:around',
  'low:hiss',
  'whispered:promise',
  'carved:limestone',
  'stray:dog',
  'left:brow',
  'right:brow',
  'vermilion:obi',
  'low:glass',
  'stoneware:jar',
  'cold:tidal',
  'tidal:mud',
  'soot-stained:apron',
  'rusted:copper',
  'copper:ladle',
  'calico:cat',
  'stray:fox',
]);

const QUANTITY_NUMBER_WORD_RE =
  /^(?:\d{1,3}(?:,\d{3})+|\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|hundred|thousand|million|billion|half|quarter|single|double|several|few)$/;
const QUANTITY_UNIT_WORD_RE =
  /^(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|decades?|centuries|miles?|feet|foot|inches?|meters?|kilometers?|pounds?|tons?|dollars?|cents?|percent|degrees?|stars?|stories|floors?|am|pm)$/;

function isCompoundNounSplit(lastClean: string, nextClean: string): boolean {
  if (!lastClean || !nextClean) return false;
  if (COMPOUND_NOUN_PAIRS.has(`${lastClean}:${nextClean}`)) return true;
  if (lastClean === 'age' && /^\d+$/.test(nextClean)) return true;
  if (QUANTITY_NUMBER_WORD_RE.test(lastClean) && QUANTITY_UNIT_WORD_RE.test(nextClean)) return true;
  return false;
}

const ORDINAL_SECOND_NOUN_RE =
  /^(?:day|night|man|woman|time|chance|floor|half|try|attempt|wave|storm|ship|boat|person|member|climber|hour|minute|week|month|year|step|round|shot|look|thought|breath|pair|leg|arm|hand)$/i;

function isSplitSecondOrdinal(prevClean: string, lastClean: string, nextClean: string): boolean {
  return lastClean === 'second' && prevClean !== 'split' && ORDINAL_SECOND_NOUN_RE.test(nextClean);
}

function isProperNameBeforeNumber(lastToken: string, nextClean: string): boolean {
  if (!lastToken || !nextClean) return false;
  const bare = lastToken.replace(/^["'“‘(\[]+/, '');
  if (!/^\d+$/.test(nextClean)) return false;
  if (/^[A-Z][a-z]+$/.test(bare)) return true;
  if (/^[A-Z]{2,6}$/.test(bare) && !/^(?:IN|ON|AT|BY|OF|TO|AS|OR|IF|IS|IT|NO|SO|UP|VS|THE|AND|BUT|FOR|NOR|YET|FROM|INTO|NEAR|OVER|PAST|YEAR)$/.test(bare)) {
    return true;
  }
  return false;
}

function isMultiWordPrepositionSplit(prevClean: string, lastClean: string, nextClean: string): boolean {
  if (!lastClean || !nextClean) return false;
  if (lastClean === 'due' && nextClean === 'to') return true;
  if (lastClean === 'because' && nextClean === 'of') return true;
  if (lastClean === 'instead' && nextClean === 'of') return true;
  if (lastClean === 'out' && nextClean === 'of') return true;
  if (lastClean === 'ahead' && nextClean === 'of') return true;
  if (lastClean === 'outside' && nextClean === 'of') return true;
  if (lastClean === 'inside' && nextClean === 'of') return true;
  if (lastClean === 'in' && nextClean === 'order') return true;
  if (prevClean === 'in' && lastClean === 'order' && nextClean === 'to') return true;
  if (lastClean === 'high' && nextClean === 'above') return true;
  if (lastClean === 'far' && nextClean === 'above') return true;
  if (lastClean === 'straight' && /^(?:out|toward|towards|into|back|through|past)$/.test(nextClean)) return true;
  if (lastClean === 'right' && /^(?:across|through|into|onto|behind|beside|under|over|past)$/.test(nextClean)) return true;
  if (/^(?:hunched|bent|doubled|slumped|leaned|tipped|knocked)$/.test(lastClean) && nextClean === 'over') return true;
  if (/^(?:turned|shut|switched)$/.test(lastClean) && /^(?:off|on|down|out)$/.test(nextClean)) return true;
  return false;
}

function isPossessiveEnding(cleanWord: string): boolean {
  if (!cleanWord) return false;
  return (
    /[a-z]['’]s$/i.test(cleanWord) &&
    !["it's", "he's", "she's", "that's", "there's", "what's", "it’s", "he’s", "she’s", "that’s"].includes(cleanWord)
  );
}

const NON_PARTICIPLE_ING_WORDS = new Set([
  'ring', 'wing', 'sling', 'spring', 'string', 'thing', 'king', 'lining', 'clothing',
  'marking', 'markings', 'ceiling', 'railing', 'grating', 'padding', 'piping', 'stitching',
  'webbing', 'striping', 'trimming', 'lettering', 'shading', 'rendering', 'lighting',
  'clearing', 'morning', 'evening', 'wedding', 'building', 'painting', 'carving',
  'landing', 'homing', 'sterling', 'silvering', 'edging', 'nothing', 'anything',
  'everything', 'something', 'being', 'housing', 'rigging', 'poisoning',
]);

const NON_ADJECTIVE_SUFFIX_NOUNS = new Set([
  'table', 'cable', 'stable', 'fable', 'gable', 'sable', 'marble', 'pebble', 'bible',
  'thimble', 'handful', 'spoonful', 'pocketful', 'bucketful', 'armful',
]);

const NON_ADVERB_LY_WORDS = new Set([
  'family', 'belly', 'jelly', 'rally', 'tally', 'ally', 'apply', 'reply', 'supply',
  'fly', 'july', 'lily', 'folly', 'jolly', 'bully', 'holy',
]);

export function isParticipleIng(cleanWord: string): boolean {
  return /^[a-z]{3,}ing$/.test(cleanWord) && !NON_PARTICIPLE_ING_WORDS.has(cleanWord);
}

export function isAdjectiveLike(cleanWord: string): boolean {
  if (TRAILING_ADJECTIVES.has(cleanWord)) return true;
  if (NON_ADJECTIVE_SUFFIX_NOUNS.has(cleanWord)) return false;
  if (/^(?:\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty)-(?:mile|foot|feet|inch|meter|kilometer|hour|minute|second|day|week|month|year|story|floor|person|man|dog)s?(?:-old)?$/i.test(cleanWord)) {
    return true;
  }
  if (/^[a-z]+-(?:saving|infested|driven|powered|built|made|based|free|old|long|wide|deep|high|low|lined|beaten|filled|shaded|drawn|motion|covered|pressure|collared|buckled|streaked|framed|rimmed|plated|stitched|woven|carved|etched|winged)$/i.test(cleanWord)) {
    return true;
  }
  return /^[a-z]{4,}(?:ous|ful|less|able|ible)$/.test(cleanWord);
}

export function isAdverbLike(cleanWord: string): boolean {
  if (TRAILING_ADVERBS.has(cleanWord)) return true;
  if (NON_ADVERB_LY_WORDS.has(cleanWord)) return false;
  return /^[a-z]{3,}ly$/.test(cleanWord);
}

function cleanWordToken(token: string): string {
  // Handle em-dash / en-dash glued tokens such as "delivery—an" so trailing articles/modifiers are detected
  const dashSplit = token.split(/[\u2014\u2013]|--/);
  const tail = dashSplit.length > 1 ? dashSplit[dashSplit.length - 1] : token;
  const candidate = tail.trim() || token;
  return candidate.toLowerCase().replace(/^[^a-z0-9'-]+|[^a-z0-9'-]+$/g, '');
}

const MONTH_NAMES_RE =
  /^(?:january|february|march|april|may|june|july|august|september|october|november|december)$/i;

function isSplitMonthDayBeforeYear(prevClean: string, lastToken: string, nextToken: string): boolean {
  if (!prevClean || !lastToken || !nextToken) return false;
  if (!MONTH_NAMES_RE.test(prevClean)) return false;
  const dayClean = lastToken.replace(/^[^0-9]+|[^0-9a-z]+$/gi, '');
  if (!/^\d{1,2}(?:st|nd|rd|th)?$/i.test(dayClean)) return false;
  const nextBare = nextToken.replace(/^["'“‘(\[]+/, '');
  return /^(?:1[0-9]{3}|20[0-9]{2})\b/.test(nextBare);
}

function hasClausePunctuation(token: string): boolean {
  return CLAUSE_END_PUNCT_RE.test(token);
}

function isModifierOrPrepToken(cleanWord: string, nextClean = '', endsWithClausePunct = false): boolean {
  if (
    PHRASAL_CONJUNCTION_OK_PARTICLES.has(cleanWord) &&
    (CONJUNCTIONS.has(nextClean) || endsWithClausePunct)
  ) {
    return false;
  }
  return (
    STRANDED_FUNCTION_WORDS.has(cleanWord) ||
    WEAK_TRAILING_MODIFIERS.has(cleanWord) ||
    isAdjectiveLike(cleanWord) ||
    isAdverbLike(cleanWord) ||
    isParticipleIng(cleanWord) ||
    TRAILING_LINKING_OR_AUX_VERBS.has(cleanWord)
  );
}

/**
 * Checks if a non-final beat ends on a forbidden trailing token (determiner, adjective,
 * adverb, participle, or a transitive/preposition-expecting verb whose object comes next).
 */
export function hasInvalidSplitEnding(
  beatText: string,
  nextBeatText?: string
): { invalid: boolean; token: string; reason: string } {
  const tokens = (beatText || '').trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return { invalid: false, token: '', reason: '' };
  const lastTok = tokens[tokens.length - 1];
  if (/[.!?]["'”’)\]]*$/.test(lastTok) && !nextBeatText) {
    return { invalid: false, token: '', reason: '' };
  }
  const lastClean = cleanWordToken(lastTok);
  const prevClean = tokens.length >= 2 ? cleanWordToken(tokens[tokens.length - 2]) : '';
  const endsWithClausePunct = hasClausePunctuation(lastTok);
  const nextTokens = (nextBeatText || '').trim().split(/\s+/).filter(Boolean);
  const nextClean = nextTokens.length > 0 ? cleanWordToken(nextTokens[0]) : '';

  if (
    PHRASAL_CONJUNCTION_OK_PARTICLES.has(lastClean) &&
    (CONJUNCTIONS.has(nextClean) || endsWithClausePunct || !nextBeatText)
  ) {
    return { invalid: false, token: lastClean, reason: '' };
  }
  if (nextBeatText && isMultiWordPrepositionSplit(prevClean, lastClean, nextClean)) {
    return { invalid: true, token: `${lastClean} ${nextClean}`, reason: `splits multi-word preposition "${lastClean} ${nextClean}"` };
  }
  if (nextBeatText && (/^\d+(?:st|nd|rd|th)$/i.test(lastClean) || isSplitSecondOrdinal(prevClean, lastClean, nextClean))) {
    return { invalid: true, token: `${lastClean} ${nextClean}`, reason: `splits ordinal modifier "${lastClean}" from noun` };
  }
  if (nextBeatText && isProperNameBeforeNumber(lastTok, nextClean)) {
    return { invalid: true, token: `${lastTok} ${nextClean}`, reason: `splits proper name "${lastTok}" from number "${nextClean}"` };
  }
  if (nextBeatText && isSplitMonthDayBeforeYear(prevClean, lastTok, nextTokens[0] || '')) {
    return { invalid: true, token: `${lastTok} ${nextTokens[0] || ''}`.trim(), reason: 'splits month/day from year' };
  }
  if (nextBeatText && isCompoundNounSplit(lastClean, nextClean)) {
    return { invalid: true, token: `${lastClean} ${nextClean}`, reason: `splits compound noun "${lastClean} ${nextClean}"` };
  }
  if (nextBeatText && isPossessiveEnding(lastClean)) {
    return { invalid: true, token: lastClean, reason: 'ends on possessive noun' };
  }
  const endsWithTerminalPunct = /[.!?]["'”’)\]]*$/.test(lastTok);
  if (
    nextBeatText &&
    !(lastClean === 'dead' && (endsWithClausePunct || endsWithTerminalPunct)) &&
    !(lastClean === 'clear' && nextClean === 'without') &&
    isAdjectiveLike(lastClean)
  ) {
    return { invalid: true, token: lastClean, reason: 'ends on adjective' };
  }
  if (nextBeatText && isAdverbLike(lastClean)) {
    return { invalid: true, token: lastClean, reason: 'ends on adverb' };
  }
  if (nextBeatText && isParticipleIng(lastClean)) {
    return { invalid: true, token: lastClean, reason: 'ends on participle' };
  }
  if (
    nextBeatText &&
    !endsWithClausePunct &&
    isPrepositionToken(lastClean)
  ) {
    return { invalid: true, token: lastClean, reason: 'ends on preposition' };
  }
  if (
    nextBeatText &&
    !endsWithClausePunct &&
    (STRANDED_FUNCTION_WORDS.has(lastClean) || WEAK_TRAILING_MODIFIERS.has(lastClean))
  ) {
    return { invalid: true, token: lastClean, reason: 'ends on determiner/preposition' };
  }
  if (
    nextBeatText &&
    isInvalidSplitBeforeDeterminer(lastClean, nextClean, endsWithClausePunct)
  ) {
    return {
      invalid: true,
      token: `${lastClean} ${nextClean}`,
      reason: `splits directly before determiner "${nextClean}"`,
    };
  }
  if (nextBeatText && TRAILING_LINKING_OR_AUX_VERBS.has(lastClean)) {
    return { invalid: true, token: lastClean, reason: 'ends on linking/auxiliary verb' };
  }
  if (
    nextBeatText &&
    !endsWithClausePunct &&
    TRAILING_TRANSITIVE_VERBS.has(lastClean) &&
    !CONJUNCTIONS.has(nextClean)
  ) {
    return { invalid: true, token: lastClean, reason: 'ends on verb whose object comes next' };
  }
  if (nextBeatText && COMPARATIVE_TOKENS.has(lastClean) && !CONJUNCTIONS.has(nextClean)) {
    return { invalid: true, token: lastClean, reason: 'ends on comparative term' };
  }
  if (nextBeatText && UNIT_TOKENS.has(nextClean) && /^(?:\d{1,3}(?:,\d{3})+|\d+)$/.test(lastClean)) {
    return { invalid: true, token: `${lastClean} ${nextClean}`, reason: 'splits across number and unit' };
  }
  if (
    nextBeatText &&
    !endsWithClausePunct &&
    lastClean === 'times' &&
    (COMPARATIVE_TOKENS.has(nextClean) || /^(?:stronger|weaker|faster|slower|bigger|smaller|heavier|lighter|longer|shorter|wider|deeper|higher|lower|harder|softer|brighter|darker|hotter|colder|tougher)$/i.test(nextClean))
  ) {
    return { invalid: true, token: `${lastClean} ${nextClean}`, reason: 'splits multiplier from comparative' };
  }
  if (nextBeatText && !endsWithClausePunct && lastClean === 'nothing' && nextClean === 'but') {
    return { invalid: true, token: 'nothing but', reason: 'splits "nothing but"' };
  }
  if (
    nextBeatText &&
    !endsWithClausePunct &&
    QUANTITY_NUMBER_WORD_RE.test(lastClean) &&
    !/^(?:and|or|but|in|on|at|to|from|for|of|by|with|into|over|under|was|were|is|are|had|has|suffered|died|fell|survived|lost|left|went|came|ran|fled|stood|sat|hit|struck|broke|burned|sank)$/i.test(nextClean)
  ) {
    return { invalid: true, token: `${lastClean} ${nextClean}`, reason: 'splits number from following noun' };
  }
  if (
    nextBeatText &&
    !endsWithClausePunct &&
    lastClean === 'five' &&
    nextClean === 'and'
  ) {
    return { invalid: true, token: 'five and', reason: 'splits fractional quantity phrase' };
  }
  if (
    nextBeatText &&
    !endsWithClausePunct &&
    lastClean === 'it' &&
    /^(?:is|was|has|had|will|would|can|could|looked|looks|seems|seemed|feels|felt|means|meant|works|worked|shows|showed|remembers|mimics|takes|took|turns|turned|crashed|crash|crashes|exploded|explodes|shattered|shatters|fell|falls|struck|strikes|hit|hits|burst|bursts|glowed|glows|pulsed|pulses|vanished|vanishes|opened|opens|closed|closes|dropped|drops|slid|slides|landed|lands|flew|flies|raced|races|tore|tears|cracked|cracks|ripped|rips|slammed|slams|began|begins)$/.test(nextClean)
  ) {
    return { invalid: true, token: `it ${nextClean}`, reason: 'splits subject pronoun "it" from verb' };
  }
  if (nextBeatText && !endsWithClausePunct && isPossessiveEnding(nextClean) && !STRANDED_FUNCTION_WORDS.has(lastClean)) {
    return { invalid: true, token: `${lastClean} ${nextClean}`, reason: 'splits modifier from possessive noun' };
  }
  return { invalid: false, token: lastClean, reason: '' };
}

export function isStandaloneDatePhrase(text: string): boolean {
  const clean = (text || '').trim();
  if (!CLAUSE_END_PUNCT_RE.test(clean)) return false;
  const bare = clean.replace(/[,;:]["'”’)\]]*$/, '').trim();
  const words = bare.split(/\s+/).filter(Boolean);
  if (words.length < 2 || words.length > 6) return false;
  if (
    /^(?:(?:about|nearly|almost|over|around|roughly)\s+)?(?:[a-z0-9,-]+\s+){1,4}(?:years?|centur(?:y|ies)|decades?)\s+ago$/i.test(
      bare
    )
  ) {
    return true;
  }
  return /^(?:in|on|during|by|since|around|until|after|before)\s+(?:the\s+)?(?:(?:early|mid|late)[-\s]+)?(?:(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+(?:\d{1,2}(?:st|nd|rd|th)?(?:,?\s*\d{3,4})?|\d{3,4}s?)|(?:\d{1,2}(?:st|nd|rd|th)?\s+)?(?:january|february|march|april|may|june|july|august|september|october|november|december)(?:,?\s*\d{3,4})?|\d{3,4}s?(?:\s*(?:bc|ad|bce|ce))?|century)$/i.test(
    bare
  );
}

export function isFullClauseText(text: string): boolean {
  const tokens = (text || '').trim().split(/\s+/).filter(Boolean);
  return isLikelyFullClause(tokens);
}

function isLikelyFullClause(sliceTokens: string[]): boolean {
  if (sliceTokens.length === 1) {
    // Single-word imperative sentence ending in terminal punctuation (e.g. "Go.")
    return /[.!?]$/.test(sliceTokens[0]);
  }
  if (sliceTokens.length < 3) {
    // 2-word full sentence ending with terminal punctuation (requires pronoun/verb cue, not noun+noun like "States flag.")
    if (sliceTokens.length === 2 && /[.!?]$/.test(sliceTokens[1])) {
      const firstClean = cleanWordToken(sliceTokens[0]);
      const secondClean = cleanWordToken(sliceTokens[1]);
      const hasSubjectOrVerbCue =
        /^(?:i|he|she|it|we|they|you)$/.test(firstClean) ||
        TRAILING_TRANSITIVE_VERBS.has(firstClean) ||
        TRAILING_TRANSITIVE_VERBS.has(secondClean) ||
        ['flickered', 'died', 'emerged', 'waited', 'left', 'arrived', 'launched', 'landed', 'stepped', 'splashed', 'rose', 'fell', 'faded'].includes(secondClean);
      if (hasSubjectOrVerbCue && !STRANDED_FUNCTION_WORDS.has(firstClean) && !TRAILING_ADJECTIVES.has(firstClean)) {
        return true;
      }
    }
    return false;
  }
  const firstClean = cleanWordToken(sliceTokens[0]);
  if (STRANDED_FUNCTION_WORDS.has(firstClean) && !['the', 'a', 'an'].includes(firstClean)) {
    return false;
  }
  return sliceTokens.slice(1).some((tok) => {
    const c = cleanWordToken(tok);
    return (
      TRAILING_TRANSITIVE_VERBS.has(c) ||
      [
        'is',
        'are',
        'was',
        'were',
        'flickered',
        'died',
        'emerged',
        'swallowed',
        'transforms',
        'echoes',
        'dissolve',
        'hums',
        'stands',
        'plays',
        'waited',
        'left',
        'arrived',
        'launched',
        'landed',
        'entered',
        'remained',
        'stepped',
        'planted',
        'splashed',
      ].includes(c)
    );
  });
}

function estimateChunkSeconds(text: string): number {
  const words = (text || '').trim().split(/\s+/).filter(Boolean).length;
  return Math.max(0.8, Math.round((words / 2.33) * 10) / 10);
}

export function mergeSubSecondNonClauseBeats(beats: string[]): string[] {
  if (!Array.isArray(beats) || beats.length <= 1) return beats;
  const out = [...beats];
  let safety = 0;
  while (out.length > 1 && safety < 20) {
    safety++;
    const idx = out.findIndex(
      (b) => estimateChunkSeconds(b) < 1.0 && !isStandaloneDatePhrase(b)
    );
    if (idx === -1) break;

    if (idx === 0) {
      out.splice(0, 2, `${out[0]} ${out[1]}`.trim());
    } else if (idx === out.length - 1) {
      out.splice(idx - 1, 2, `${out[idx - 1]} ${out[idx]}`.trim());
    } else {
      const prevWords = out[idx - 1].split(/\s+/).filter(Boolean).length;
      const nextWords = out[idx + 1].split(/\s+/).filter(Boolean).length;
      const endsWithComma = CLAUSE_END_PUNCT_RE.test(out[idx]);
      // Prefer merging comma-ended middle clauses forward only when prev is longer; otherwise pick shorter neighbor
      const mergePrev = endsWithComma ? prevWords <= nextWords : prevWords <= nextWords;
      if (mergePrev) {
        out.splice(idx - 1, 2, `${out[idx - 1]} ${out[idx]}`.trim());
      } else {
        out.splice(idx, 2, `${out[idx]} ${out[idx + 1]}`.trim());
      }
    }
  }
  return out;
}

/**
 * Part 14 Rule 4: Merge reflective closing theme fragments ("and finally understood that his life's work
 * was meant to be fleeting, not preserved.") into fewer cohesive beats instead of splitting into near-identical contemplation beats.
 */
function mergeTrailingThemeClauses(beats: string[]): string[] {
  if (!Array.isArray(beats) || beats.length <= 1) return beats;
  const fullLow = beats.join(' ').toLowerCase();
  const hasThemeClosing =
    /\b(?:understood|realized|learned)\s+that\b[^.!?]{0,90}\b(?:life['’]s\s+work|meant\s+to\s+be|fleeting|preserved)\b/i.test(
      fullLow
    );
  if (!hasThemeClosing) return beats;

  const startIdx = beats.findIndex((b) =>
    /\b(?:understood|realized|learned)\b|\bthat\s+his\s+life['’]s\b|\bmeant\s+to\s+be\b/i.test(b)
  );
  if (startIdx === -1 || startIdx >= beats.length - 1) return beats;

  const mergedThemeTail = beats.slice(startIdx).join(' ').replace(/\s+/g, ' ').trim();
  const nextBeats = [...beats.slice(0, startIdx), mergedThemeTail];

  // Also ensure any remaining non-final beat doesn't leave an invalid split ending
  for (let i = nextBeats.length - 2; i >= 0; i--) {
    if (hasInvalidSplitEnding(nextBeats[i], nextBeats[i + 1]).invalid) {
      nextBeats.splice(i, 2, `${nextBeats[i]} ${nextBeats[i + 1]}`.trim());
    }
  }
  return nextBeats;
}

/**
 * Splits a single narration sentence into clause-level visual beats (~2.5s / ~6+ words floor,
 * target 6-9 words, up to 12 words to keep complete visual ideas intact).
 * Never ends a beat on a determiner, adjective, adverb, participle, preposition, or orphaned transitive verb.
 * Guarantees exact word-for-word preservation when joined with spaces.
 */
export function splitSentenceIntoPhraseBeats(
  sentence: string,
  options?: { shortForm?: boolean }
): string[] {
  const shortForm = options?.shortForm === true;
  const normalized = (sentence || '').trim().replace(/\s+/g, ' ');
  if (!normalized) return [];

  const tokens = normalized.split(' ').filter(Boolean);
  if (tokens.length <= (shortForm ? 5 : 8)) {
    return [tokens.join(' ')];
  }

  const n = tokens.length;
  const dp: number[] = new Array(n + 1).fill(Number.POSITIVE_INFINITY);
  const nextIndex: number[] = new Array(n + 1).fill(-1);
  dp[n] = 0;
  const minTailWords = shortForm ? 3 : 4;
  const minChunkFloorSec = shortForm ? 1.2 : 2.5;

  for (let i = n - 2; i >= 0; i--) {
    const maxJ = Math.min(n, i + 12);
    for (let j = i + 2; j <= maxJ; j++) {
      // Never produce a tiny orphaned tail
      if (j < n && n - j < minTailWords) continue;

      const isSingleWholeBeat = i === 0 && j === n;
      // Keep sentences up to 11 words intact as a single visual beat when possible
      if (isSingleWholeBeat && n > 11) continue;

      if (!Number.isFinite(dp[j])) continue;

      const len = j - i;
      const lastToken = tokens[j - 1];
      const lastClean = cleanWordToken(lastToken);
      const prevClean = j - 2 >= i ? cleanWordToken(tokens[j - 2]) : '';
      const endsWithClausePunct = hasClausePunctuation(lastToken);
      const nextClean = j < n ? cleanWordToken(tokens[j]) : '';

      // Base beat cost + length preference
      // Default: 6-9 words / ~2.5s-3.9s clause-level visual ideas
      // Short-form: 3-7 words / ~1.5s-2.6s punchy hook & multi-claim visual beats
      let chunkCost = 30;
      if (isSingleWholeBeat) {
        chunkCost = shortForm && n >= 7 ? 180 : 120;
      } else if (shortForm) {
        if (len <= 2) chunkCost += 420;
        else if (len === 3) chunkCost += 10;
        else if (len === 4) chunkCost -= 20;
        else if (len === 5) chunkCost -= 25;
        else if (len === 6) chunkCost -= 15;
        else if (len === 7) chunkCost += 0;
        else if (len === 8) chunkCost += 45;
        else if (len === 9) chunkCost += 90;
        else if (len === 10) chunkCost += 140;
        else if (len === 11) chunkCost += 190;
        else if (len === 12) chunkCost += 240;
      } else if (len <= 2) chunkCost += 420;
      else if (len === 3) chunkCost += 260;
      else if (len === 4) chunkCost += 130;
      else if (len === 5) chunkCost += 55;
      else if (len === 6 || len === 7 || len === 8) chunkCost -= 20;
      else if (len === 9 || len === 10) chunkCost += 5;
      else if (len === 11) chunkCost += 35;
      else if (len === 12) chunkCost += 90;

      // Strongly avoid chopping sub-floor non-date beats unless it is a standalone date phrase ("In 1919,")
      const sliceTokens = tokens.slice(i, j);
      const sliceText = sliceTokens.join(' ');
      const isDateBeat = isStandaloneDatePhrase(sliceText);
      const estimatedSec = Math.round((len / 2.33) * 10) / 10;
      if (!isSingleWholeBeat && estimatedSec < 1.0 && !isDateBeat) {
        chunkCost += 1500;
      } else if (!isSingleWholeBeat && estimatedSec < minChunkFloorSec && !isDateBeat) {
        chunkCost += endsWithClausePunct ? 60 : 280;
      }
      if (isDateBeat && j < n) {
        chunkCost -= i === 0 ? 320 : 160;
      }

      // Strictly forbid ending a non-final beat on an adjective, adverb, participle, "of"-head subject, determiner, preposition, multi-word preposition, or transitive/complement verb
      if (j < n) {
        const isPhrasalParticleOk =
          PHRASAL_CONJUNCTION_OK_PARTICLES.has(lastClean) &&
          (CONJUNCTIONS.has(nextClean) || endsWithClausePunct);

        const isCoordinateAdjBeforeAdj =
          endsWithClausePunct &&
          isAdjectiveLike(lastClean) &&
          isAdjectiveLike(nextClean);
        const lastStrippedOpen = lastToken.replace(/^["'“‘(\[]+/, '');
        const lastCoreNoTrailDot = lastStrippedOpen.replace(/\.$/, '').toLowerCase();
        const isDottedInitialOrTitle =
          /^(?:[A-Za-z]\.){1,4}$/.test(lastStrippedOpen) && lastCoreNoTrailDot !== 'i' ||
          (/\.$/.test(lastStrippedOpen) && SENTENCE_ABBREVIATIONS.has(lastCoreNoTrailDot));
        const isMidProperName =
          (/^[A-Z][A-Za-z0-9'-]*$/.test(lastToken) || isDottedInitialOrTitle) &&
          /^[A-Z]/.test(tokens[j]) &&
          lastClean !== 'i';

        if (isMultiWordPrepositionSplit(prevClean, lastClean, nextClean)) {
          chunkCost += 2500;
        } else if (/^\d+(?:st|nd|rd|th)$/i.test(lastClean) || isSplitSecondOrdinal(prevClean, lastClean, nextClean)) {
          chunkCost += 2500;
        } else if (isProperNameBeforeNumber(lastToken, nextClean)) {
          chunkCost += 2500;
        } else if (isSplitMonthDayBeforeYear(prevClean, lastToken, tokens[j])) {
          chunkCost += 2500;
        } else if (isCompoundNounSplit(lastClean, nextClean)) {
          chunkCost += 2500;
        } else if (isPossessiveEnding(lastClean)) {
          chunkCost += 2500;
        } else if (isCoordinateAdjBeforeAdj) {
          chunkCost += 2200;
        } else if (nextClean === 'of') {
          const hasInnerOf = len >= 6 && sliceTokens.slice(1).some((tok) => cleanWordToken(tok) === 'of');
          const forbiddenPreOfEnd =
            !endsWithClausePunct &&
            (TRAILING_TRANSITIVE_VERBS.has(lastClean) ||
              TRAILING_LINKING_OR_AUX_VERBS.has(lastClean) ||
              isParticipleIng(lastClean) ||
              isAdjectiveLike(lastClean) ||
              STRANDED_FUNCTION_WORDS.has(lastClean) ||
              WEAK_TRAILING_MODIFIERS.has(lastClean) ||
              isAdverbLike(lastClean));
          if (forbiddenPreOfEnd) {
            chunkCost += 2700;
          } else if (
            shortForm &&
            i === 0 &&
            len >= 3 &&
            n - j >= 4 &&
            n - j <= 8 &&
            !isCompoundNounSplit(lastClean, 'of') &&
            !isAdverbLike(lastClean)
          ) {
            chunkCost -= 85;
          } else if (
            n - i > 8 &&
            len >= 4 &&
            n - j >= 4 &&
            n - j <= 8 &&
            !isCompoundNounSplit(lastClean, 'of') &&
            !isAdverbLike(lastClean)
          ) {
            chunkCost -= 35;
          } else if (hasInnerOf && n - j >= 3) {
            chunkCost += 60;
          } else {
            chunkCost += 2200;
          }
        } else if (isAdjectiveLike(lastClean)) {
          chunkCost += 2600;
        } else if (!isPhrasalParticleOk && isAdverbLike(lastClean)) {
          chunkCost += 2600;
        } else if (isParticipleIng(lastClean)) {
          chunkCost += 2600;
        } else if (!endsWithClausePunct) {
          if (isMidProperName) {
            chunkCost += 2200;
          } else if (isPrepositionToken(lastClean)) {
            chunkCost += 2600;
          } else if (isInvalidSplitBeforeDeterminer(lastClean, nextClean, endsWithClausePunct)) {
            chunkCost += 2600;
          } else if (STRANDED_FUNCTION_WORDS.has(lastClean) || WEAK_TRAILING_MODIFIERS.has(lastClean)) {
            chunkCost += 2400;
          } else if (TRAILING_LINKING_OR_AUX_VERBS.has(lastClean)) {
            chunkCost += 2400;
          } else if (TRAILING_TRANSITIVE_VERBS.has(lastClean) && !CONJUNCTIONS.has(nextClean)) {
            chunkCost += 2600;
          } else if (COMPARATIVE_TOKENS.has(lastClean) && !CONJUNCTIONS.has(nextClean)) {
            chunkCost += 2500;
          } else if (
            lastClean === 'you' &&
            /^(?:are|were|have|had|will|would|can|could|should|must|do|did|need|want|might|may|shall|started|began|open|opens|opened|turn|read|see|find|hold|notice|realize|stitch|use|look)$/.test(nextClean)
          ) {
            chunkCost += 2200;
          } else if (
            lastClean === 'it' &&
            /^(?:is|was|has|had|will|would|can|could|looked|looks|seems|seemed|feels|felt|means|meant|works|worked|shows|showed|remembers|mimics|takes|took|turns|turned|crashed|crash|crashes|exploded|explodes|shattered|shatters|fell|falls|struck|strikes|hit|hits|burst|bursts|glowed|glows|pulsed|pulses|vanished|vanishes|opened|opens|closed|closes|dropped|drops|slid|slides|landed|lands|flew|flies|raced|races|tore|tears|cracked|cracks|ripped|rips|slammed|slams|began|begins)$/.test(nextClean)
          ) {
            chunkCost += 2200;
          } else if (
            /^(?:starts?|started|begins?|began)$/.test(lastClean) &&
            isParticipleIng(nextClean)
          ) {
            chunkCost += 2000;
          } else if (lastClean === 'sent' && !CONJUNCTIONS.has(nextClean)) {
            chunkCost += 650;
          } else if (lastClean === 'nothing' && nextClean === 'but') {
            chunkCost += 2400;
          } else if (
            QUANTITY_NUMBER_WORD_RE.test(lastClean) &&
            (nextClean === 'and' || !/^(?:or|but|in|on|at|to|from|for|of|by|with|into|over|under|was|were|is|are|had|has)$/i.test(nextClean))
          ) {
            chunkCost += 2400;
          } else if (isPossessiveEnding(nextClean) && !STRANDED_FUNCTION_WORDS.has(lastClean)) {
            chunkCost += 2200;
          } else if (
            /^(?:dance|dances|danced)$/.test(lastClean) &&
            /^(?:it|them|this|him|her)$/.test(nextClean)
          ) {
            chunkCost += 2600;
          }
        }

        // Soft penalty for visually empty 2-4 word setup lead-ins so they attach to a concrete action/noun when <=8w fits
        if (
          !endsWithClausePunct &&
          len <= 4 &&
          n - i >= 5 &&
          /^(?:(?:if|when|once)\s+(?:you|they|we|he|she)\s+(?:find\s+yourself|happen(?:\s+to(?:\s+be)?)?|realize(?:\s+you)?|discover|notice|accidentally|are(?:\s+stranded|\s+being)?|were|get|become|will\s+become)|if\s+(?:a|an)\s+[a-z-]+|(?:they|you|we|he|she|it)\s+will\s+(?:become|be|start|begin|try)|use\s+the\s+time|do\s+not\s+(?:waste|try|forget|hesitate|let)|and\s+ask(?:\s+if|\s+them)|as\s+if\s+(?:it|they|you)|by\s+the\s+time|if\s+a\s+local|to\s+log\s+a\s+formal)$/i.test(
            sliceText
          )
        ) {
          chunkCost += 900;
        }
        // Soft penalty for wrapping a comma right inside a short non-comma-ending beat ("the sun rises, | the radio")
        if (
          !endsWithClausePunct &&
          len <= 6 &&
          sliceTokens.slice(0, -1).some((tok) => /[,;:]$/.test(tok)) &&
          n - j >= 2
        ) {
          chunkCost += 180;
        }
      }

      // Cut priority (lower cost = stronger preference)
      if (j < n) {
        const safeBeforeBoundary = !isModifierOrPrepToken(lastClean, nextClean, endsWithClausePunct);
        const nextPlusOneClean = j + 1 < n ? cleanWordToken(tokens[j + 1]) : '';
        const nextPlusTwoClean = j + 2 < n ? cleanWordToken(tokens[j + 2]) : '';
        const isBeforeMultiWordPrep =
          (nextClean === 'due' && nextPlusOneClean === 'to') ||
          (nextClean === 'because' && nextPlusOneClean === 'of') ||
          (nextClean === 'instead' && nextPlusOneClean === 'of') ||
          (nextClean === 'in' && nextPlusOneClean === 'order' && nextPlusTwoClean === 'to');

        // 1. After comma, semicolon, or colon (never after adjective, adverb, or participle, or before "of")
        if (endsWithClausePunct && safeBeforeBoundary && nextClean !== 'of') {
          chunkCost -= 120;
        }

        // 2. Before multi-word prepositions ("due to", "because of", "in order to")
        if (isBeforeMultiWordPrep && safeBeforeBoundary && !TRAILING_TRANSITIVE_VERBS.has(lastClean)) {
          chunkCost -= 75;
        }

        // 3. Before coordinating/subordinating conjunctions
        if (CONJUNCTIONS.has(nextClean) && safeBeforeBoundary) {
          chunkCost -= shortForm && nextClean === 'or' ? 120 : 90;
        }

        // 4. Keep relative "that"/"which" clause attached to its noun unless needed for <=8w cap
        if (!endsWithClausePunct && (nextClean === 'that' || nextClean === 'which')) {
          chunkCost += 160;
        }

        // 5. Before preposition phrase when chunk + prep phrase would exceed 4 words (never cut before "of" unless handled above)
        if (
          CUT_PREPOSITIONS.has(nextClean) &&
          nextClean !== 'of' &&
          safeBeforeBoundary &&
          !TRAILING_TRANSITIVE_VERBS.has(lastClean)
        ) {
          const remainingAfterCut = n - j;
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

  const minClauseWords = shortForm ? 3 : 6;
  if (beats.length === 0 || cursor < n) {
    const fallback: string[] = [];
    let pos = 0;
    while (pos < n) {
      const rem = n - pos;
      if (rem <= 11) {
        fallback.push(tokens.slice(pos).join(' '));
        break;
      }
      const step = Math.min(8, Math.max(6, Math.floor(rem / 2)));
      fallback.push(tokens.slice(pos, pos + step).join(' '));
      pos += step;
    }
    return mergeShortClauseBeats(
      repairInvalidSplitBoundaries(mergeTrailingThemeClauses(mergeSubSecondNonClauseBeats(fallback))),
      minClauseWords
    );
  }

  return mergeShortClauseBeats(
    repairInvalidSplitBoundaries(mergeTrailingThemeClauses(mergeSubSecondNonClauseBeats(beats))),
    minClauseWords
  );
}

/**
 * Merges very short (< minWords) non-date beats into their shorter neighbor
 * when the merged chunk stays <= 12 words, preventing mid-phrase chops like "to dance it".
 */
function mergeShortClauseBeats(beats: string[], minWords = 6): string[] {
  if (!Array.isArray(beats) || beats.length <= 1) return beats;
  const out = [...beats];
  let safety = 0;
  while (out.length > 1 && safety < 20) {
    safety++;
    let mergedAny = false;
    for (let idx = 0; idx < out.length; idx++) {
      const words = out[idx].trim().split(/\s+/).filter(Boolean).length;
      if (words === 0 || words >= minWords || isStandaloneDatePhrase(out[idx])) continue;

      const curWords = words;
      const prevWords = idx > 0 ? out[idx - 1].trim().split(/\s+/).filter(Boolean).length : Number.POSITIVE_INFINITY;
      const nextWords = idx < out.length - 1 ? out[idx + 1].trim().split(/\s+/).filter(Boolean).length : Number.POSITIVE_INFINITY;

      const prevCand = idx > 0 ? `${out[idx - 1]} ${out[idx]}`.trim() : '';
      const nextCand = idx < out.length - 1 ? `${out[idx]} ${out[idx + 1]}`.trim() : '';

      const prevBreaksRight =
        idx < out.length - 1 && hasInvalidSplitEnding(prevCand, out[idx + 1]).invalid;
      const prevBreaksLeft =
        idx >= 2 && hasInvalidSplitEnding(out[idx - 2], prevCand).invalid;
      const nextBreaksLeft =
        idx > 0 && hasInvalidSplitEnding(out[idx - 1], nextCand).invalid;
      const nextBreaksRight =
        idx + 2 < out.length && hasInvalidSplitEnding(nextCand, out[idx + 2]).invalid;

      const canMergePrev = prevWords + curWords <= 12 && !prevBreaksLeft && !prevBreaksRight;
      const canMergeNext = nextWords + curWords <= 12 && !nextBreaksLeft && !nextBreaksRight;
      if (!canMergePrev && !canMergeNext) continue;

      const endsWithClausePunct = CLAUSE_END_PUNCT_RE.test(out[idx]);
      const pickPrev =
        canMergePrev && (!canMergeNext || (endsWithClausePunct ? prevWords <= nextWords + 2 : prevWords <= nextWords));

      if (pickPrev) {
        out.splice(idx - 1, 2, prevCand);
      } else {
        out.splice(idx, 2, nextCand);
      }
      mergedAny = true;
      break;
    }
    if (!mergedAny) break;
  }
  return out;
}

/**
 * Lightweight post-pass: if any non-final beat still ends on a determiner, adjective,
 * preposition, or orphaned transitive verb, shift 1-2 tokens right (or merge adjacent beats
 * if combined length <= 12 words) without losing or reordering any narration word.
 */
function repairInvalidSplitBoundaries(beats: string[]): string[] {
  if (!Array.isArray(beats) || beats.length <= 1) return beats;
  const out = [...beats];
  let i = 0;
  let guard = 0;
  while (i < out.length - 1 && guard < 30) {
    guard++;
    const check = hasInvalidSplitEnding(out[i], out[i + 1]);
    if (!check.invalid) {
      i++;
      continue;
    }

    const leftTokens = out[i].split(/\s+/).filter(Boolean);
    const rightTokens = out[i + 1].split(/\s+/).filter(Boolean);

    // Try borrowing up to 2 tokens from the start of the next beat to complete the phrase cleanly
    let shifted = false;
    for (let borrow = 1; borrow <= Math.min(2, rightTokens.length - 2); borrow++) {
      const candLeft = [...leftTokens, ...rightTokens.slice(0, borrow)].join(' ');
      const candRight = rightTokens.slice(borrow).join(' ');
      if (!hasInvalidSplitEnding(candLeft, candRight).invalid && candLeft.split(/\s+/).length <= 12) {
        out[i] = candLeft;
        out[i + 1] = candRight;
        shifted = true;
        break;
      }
    }
    if (shifted) {
      i++;
      continue;
    }

    // Otherwise merge when the combined beat stays comfortably readable (<= 12 words)
    if (leftTokens.length + rightTokens.length <= 12) {
      out.splice(i, 2, `${out[i]} ${out[i + 1]}`.trim());
      continue;
    }

    i++;
  }
  return out;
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
