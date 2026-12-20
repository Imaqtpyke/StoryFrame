import {
  collapseDoubleColorModifiers,
  hasFiniteOrActionVerb,
  maskLightingHighlightsNoun,
} from "./lockSanitizers";

/**
 * Pure regex-based sanitizers for image prompts:
 * - Audio/sound word removal & visual translation
 * - Era anachronism checks
 * - Final-clause restatement overlap detection
 * - Mental-state -> observable physical cue conversion
 *
 * Extracted from promptCompiler.ts for clarity and maintainability.
 */

export function isMaterializedSoundContext(text: string): boolean {
  return /\b(?:sound\s+is\s+(?:a\s+)?physical|physical\s+(?:sound|material)|solidified\s+sound|sound\s+filaments?|word[-\s]?filaments?|frozen\s+(?:scream|whisper|sound|noise)|noise\s+that\s+does\s+not\s+fade|glowing\s+filaments?)\b/i.test(
    text || ''
  );
}

const MATERIAL_SOUND_MODIFIER_BEFORE_RE =
  /(?:translucent|solid|solidified|frozen|physical|crystalline|violet|pale\s+blue|glowing|crumbling|vibrating|floating|word[-\s]?|jagged|molten|carved|etched|permanent|shape\s+of\s+a|a|an|the|quiet|soft|faint|distant|low|single|whispered)\s*$/i;
const MATERIAL_SOUND_NOUN_AFTER_RE =
  /^\s+(?:filaments?|bridges?|houses?|looms?|dust|walls?|sculptures?|sources?|caches?|materials?|structures?|mass|masses|shards?|particles?|carvings?|monuments?|tools?|blades?|art|statues?|lullab(?:y|ies)|carved|etched|shaped)\b/i;

export function detectSoundWordsInImagePrompt(
  promptText: string,
  allowSpectral = false,
  allowMaterializedSound = false
): string[] {
  const isMaterializedSound =
    allowMaterializedSound || isMaterializedSoundContext(promptText || '');
  // Preserve "Music Box", "noise-canceling", jewelry "gold/silver ring", and geometric "foam/paint rings"
  const masked = (promptText || '')
    .replace(/\bnoise[-\s]?cancell?ing\b/gi, 'soundproofed')
    .replace(/\bmusic\s+box\b/gi, 'wooden box')
    .replace(/\b(?:thin\s+)?(?:gold|silver|brass|iron|wedding|finger|white\s+foam|black\s+paint|foam|paint|smoke)\s+rings?\b/gi, 'circular band');
  const hits: string[] = [];
  if (/\b(?:clicks?|clicked|clicking(?:\s+sound)?)\b/i.test(masked)) hits.push('click');
  if (!isMaterializedSound && /\becho(?:es|ed|ing)?\b/i.test(masked)) hits.push('echo');
  if (/\b(?:melody|melodies|off[-\s]?tune|out\s+of\s+tune|no\s+music)\b/i.test(masked)) hits.push('melody');
  if (!isMaterializedSound && /\b(?:silence|silent(?:ly)?)\b/i.test(masked)) hits.push('silence');
  if (/\bwordlessly\b/i.test(masked)) hits.push('wordlessly');
  if (/\bgroan(?:s|ed|ing)?\b/i.test(masked)) hits.push('groan');
  if (/\bcreak(?:s|ed|ing)?\b/i.test(masked)) hits.push('creak');
  if (/\brumbl(?:e|es|ed|ing)\b/i.test(masked)) hits.push('rumble');
  if (/\broar(?:s|ed|ing)?\b/i.test(masked)) hits.push('roar');
  if (/\bhiss(?:es|ed|ing)?\b/i.test(masked)) hits.push('hiss');
  if (/\bemits?\s+(?:a\s+|an\s+)?(?:deep|low|loud|heavy|metallic)\s+(?:grinding|groan(?:ing)?|rumbl(?:e|ing)|hum(?:ming)?|whir(?:r|ring)?|roar)\b/i.test(masked)) {
    hits.push('emit_sound');
  }
  if (!isMaterializedSound && /\bsounds?\b/i.test(masked)) hits.push('sound');
  if (
    /\b(?:singing|sings?|sang|sung|carols?|caroling|hymns?|chanting|cheers?|cheering|shouting|shouts?|listening|listens?)\b/i.test(masked) ||
    (!isMaterializedSound && /\bwhisper(?:s|ed|ing)?\b/i.test(masked))
  ) {
    hits.push('vocal_audio');
  }
  if (
    /\b(?:hum|hums|humm(?:s|ed|ing)|audible|crunch(?:es|ed|ing)?)\b/i.test(masked) ||
    (!isMaterializedSound && /\bnoises?\b/i.test(masked))
  ) {
    hits.push('hum');
  }
  if (/\btick(?:s|ed|ing)\b/i.test(masked)) hits.push('tick');
  if (!allowSpectral && /\bspectral\b/i.test(masked)) hits.push('spectral');
  if (
    /\b(?:chime|bell|clapper|phone|speakerphone)\b[^.,;]{0,30}\b(?:rings?|ringing|rang)\b|\b(?:rings?|ringing|rang)\s+(?:once|loudly|softly|out|through)\b|\b(?:softly|loudly)\s+ring\b|\bring\s+tones?\b/i.test(
      masked
    )
  ) {
    hits.push('ring');
  }
  return hits;
}

export function sanitizeSoundWordsForImagePrompt(
  text: string,
  allowSpectral = false,
  allowMaterializedSound = false
): string {
  let out = text || '';
  const preservedNoiseCancelingTokens: string[] = [];
  out = out.replace(/\bnoise[-\s]?cancell?ing\b/gi, (m) => {
    const token = `__NOISE_CANCELING_${preservedNoiseCancelingTokens.length}__`;
    preservedNoiseCancelingTokens.push(m);
    return token;
  });
  const restoreNoiseCanceling = (s: string): string =>
    preservedNoiseCancelingTokens.length === 0
      ? s
      : s.replace(/__NOISE_CANCELING_(\d+)__/g, (_, idx) => preservedNoiseCancelingTokens[Number(idx)] || 'noise-canceling');
  const isMaterializedSound = allowMaterializedSound || isMaterializedSoundContext(out);
  if (detectSoundWordsInImagePrompt(out, allowSpectral, isMaterializedSound).length === 0) {
    return restoreNoiseCanceling(out);
  }
  const isMusicBoxContext = /\b(?:music\s+box|brass\s+(?:comb|cylinder)|clapper|antique\s+shop)\b/i.test(out);
  const isMusicBoxOrClockContext = isMusicBoxContext || /\b(?:clock(?:work)?|shop)\b/i.test(out);
  const isTrenchOrColdCarolsContext =
    /\b(?:trench(?:es)?|no\s+man'?s\s+land|parapet|sandbags?|frost|snow|freezing|winter|christmas|carol(?:s|ing)?)\b/i.test(
      out
    );
  out = out
    .replace(/\bemitt(?:ing|ed|s)?\s+(?:a\s+|an\s+)?(?:faint|soft|low|sharp|loud|geometric)?\s*(?:geometric\s+)?hiss(?:ing)?\b/gi, 'releasing faint wisps of steam')
    .replace(/\bhissing\b/gi, 'steaming sharply')
    .replace(/\bhiss(?:es|ed)?\b/gi, 'steam wisp')
    .replace(/\bcausing\s+the\s+rusted\s+iron\s+clapper\s+to\s+swing\s+and\s+softly\s+ring\s+once\b/gi, 'leaving a pendulum frozen mid-swing behind the brass chime')
    .replace(/\bto\s+swing\s+and\s+(?:softly\s+|loudly\s+)?(?:ring(?:ing)?(?:\s+once)?|rang)\b/gi, 'frozen mid-swing')
    .replace(/\b(?:softly|loudly)\s+(?:ring(?:ing)?(?:\s+once)?|rang)\b/gi, 'frozen mid-swing')
    .replace(/\b((?:chime|bell|clapper|phone)[^.,;]{0,30})\b(?:rings?|ringing|rang)\b/gi, '$1frozen mid-swing')
    .replace(/\b(?:rings?|ringing|rang)\s+(?:once|loudly|softly|out|through)\b/gi, 'frozen mid-swing')
    .replace(
      /\ba\s+(?:slow,?\s+discordant\s+)?clicking\s+sound\s+that\s+echoes\s+through\s+the\s+small\s+shop\b/gi,
      'tiny brass teeth catching visibly against the stationary steel comb'
    )
    .replace(/\bcreating\s+a\s+(?:sharp\s+|faint\s+|soft\s+|visible\s+|metallic\s+)?click\b/gi, 'pressing shut quietly')
    .replace(/\bwith\s+a\s+(?:sharp\s+|faint\s+|soft\s+|visible\s+|metallic\s+)?click\b/gi, 'into a tight locked position')
    .replace(
      /\b(?:slow,?\s+discordant\s+)?(clicks|clicked|clicking(?:\s+sound)?|click)\b/gi,
      (_m, tok: string) => {
        if (isMusicBoxContext) return 'brass teeth pausing against the steel comb';
        const low = tok.toLowerCase();
        if (low.startsWith('clicking')) return 'snapping visibly';
        if (low === 'clicked') return 'snapped visibly';
        if (low === 'clicks') return 'snaps visibly';
        return 'snap visibly';
      }
    )
    .replace(/('s|’s)\s+echo(?:es)?\b/gi, '$1 faint visual imprint')
    .replace(
      /\b(the|an?|pale|faint|distant|ghostly|lingering|spectral|visual|human|final)\s+echo(?:es)?\b/gi,
      (_, det: string) => {
        const dl = det.toLowerCase();
        if (dl === 'an') return 'a faint visual imprint';
        if (dl === 'visual') return 'faint visual imprint';
        return `${det} faint visual imprint`;
      }
    )
    .replace(/\bechoed\s+layers\b/gi, 'overlapping faint layers')
    .replace(/\bstrain\s+echo(?:es|ed|ing)?\b/gi, 'strain pulsing')
    .replace(/\bto\s+echo(?:es|ed|ing)?\b/gi, 'to ripple subtly across suspended dust')
    .replace(/\b(echoes|echoed|echoing|echo)\b/gi, (_m, tok: string) => {
      const low = tok.toLowerCase();
      if (low === 'echoing') return 'rippling softly';
      if (low === 'echoed') return 'rippled softly';
      if (low === 'echoes') return 'ripples softly';
      return 'ripple softly';
    })
    .replace(/\b(?:anticipated\s+)?melod(?:y|ies)\s+fails?\s+to\s+manifest\b/gi, isMusicBoxOrClockContext ? 'brass cylinder pins remain visibly motionless' : 'complete stillness')
    .replace(/\boff[-\s]?tune\s+glint\b/gi, 'tarnished amber glint')
    .replace(
      /\b(?:an?\s+)?(?:off[-\s]?tune|out\s+of\s+tune)\s+melod(?:y|ies)\b/gi,
      isMusicBoxOrClockContext ? 'motionless brass comb teeth' : 'uneven pursed-lip rhythm'
    )
    .replace(
      /\b(?:an?\s+)?(?:melody|melodies|off[-\s]?tune|out\s+of\s+tune)\b/gi,
      isMusicBoxOrClockContext ? 'motionless brass comb teeth' : 'quiet stillness'
    )
    .replace(/\bno\s+music\b/gi, isMusicBoxOrClockContext ? 'stationary brass cylinder pins' : 'complete stillness')
    .replace(/\b(?:metallic|loud|faint|cracking|snapping)\s+groaning\s+sounds?\b/gi, 'visibly strained steel seams')
    .replace(/\bgroaning\s+sounds?\b/gi, 'buckling seams')
    .replace(/\b(?:plates?|seams?|beams?|timber)\s+groan(?:s|ed|ing)?\b/gi, (m) => `${m.split(/\s+/)[0]} bowing outward under strain`)
    .replace(/\bto\s+groan(?:s|ed|ing)?\b/gi, 'to strain outward')
    .replace(/\b(groans|groaned|groaning|groan)\b/gi, (_m, tok: string) => {
      const low = tok.toLowerCase();
      if (low === 'groaning') return 'straining outward';
      if (low === 'groaned') return 'strained outward';
      if (low === 'groans') return 'strains outward';
      return 'strain outward';
    })
    .replace(/\bto\s+creak(?:s|ed|ing)?\b/gi, 'to sag visibly')
    .replace(/\b(creaks|creaked|creaking|creak)\b/gi, (_m, tok: string) => {
      const low = tok.toLowerCase();
      if (low === 'creaking') return 'sagging visibly';
      if (low === 'creaked') return 'sagged visibly';
      if (low === 'creaks') return 'sags visibly';
      return 'sag visibly';
    })
    .replace(/\bto\s+rumbl(?:e|es|ed|ing)\b/gi, 'to vibrate visibly')
    .replace(/\brumbl(?:e|es|ed|ing)\b/gi, 'vibrating visibly')
    .replace(/\bto\s+roar(?:s|ed|ing)?\b/gi, 'to surge forward')
    .replace(/(?<!-)\broar(?:s|ed|ing)?\b(?!-)/gi, (m, offset: number, full: string) => {
      const before = full.slice(Math.max(0, offset - 25), offset).toLowerCase();
      if (/\b(?:ambient|background|distant|muffled|city|platform|crowd|traffic|subway|train|street)\s*$/i.test(before)) {
        return 'commotion';
      }
      if (/\b(?:a|an|the|mid|deafening|loud|low|thunderous|wind|ocean|river|engine)\s*$/i.test(before)) return 'rush';
      return m.toLowerCase() === 'roars' ? 'surges forward' : 'surging forward';
    })
    .replace(
      /(?:the|a|an)?\s*(?:[a-z-]+,\s*)*(?:faint|distant|soft|low|muffled|spectral|haunting|shared|warm)?\s*(?:sounds?\s+of\s+)?(?:christmas\s+)?(?:singing|carols?|caroling|hymns?|chanting)(?:\s+across\s+[^.,;]+)?/gi,
      isTrenchOrColdCarolsContext
        ? 'open mouths releasing puffs of warm breath into the cold air while distant listeners turn raised faces toward them'
        : 'open mouths mid-song while nearby listeners turn attentive faces'
    )
    .replace(
      /\b(?:sing|sings|sang)\b/gi,
      isTrenchOrColdCarolsContext ? 'part mouths with visible breath rising into the cold air' : 'part mouths mid-song'
    )
    .replace(
      /\blistening(?:\s+intently|\s+quietly)?(?:\s+to\s+[^.,;]+)?/gi,
      isTrenchOrColdCarolsContext ? 'holding raised faces with heads turned toward the opposing side' : 'tilting head attentively with quiet focus'
    )
    .replace(
      /\b(listens?)\b(?:\s+(?:intently|quietly|closely|carefully))?(?:\s+to\b)?/gi,
      (m, verb: string, offset: number, full: string) => {
        const before = full.slice(Math.max(0, offset - 40), offset).toLowerCase();
        const hasTo = /\bto\s*$/i.test(m);
        const isPluralSubj =
          verb.toLowerCase() === 'listen' ||
          /\b(?:they|we|you|agents|people|guards|crowds|patrons|figures|soldiers|men|women|children|members|both|listeners|passengers|students|workers)\s+(?:all\s+|quietly\s+|closely\s+)?$/i.test(
            before
          );
        if (isTrenchOrColdCarolsContext) {
          return isPluralSubj ? 'tilt raised faces toward the opposing side' : 'tilts a raised face toward the opposing side';
        }
        if (hasTo) {
          return isPluralSubj ? 'tilt heads toward' : 'tilts head toward';
        }
        return isPluralSubj ? 'tilt heads attentively' : 'tilts head attentively';
      }
    )
    .replace(/\bhumming\s+vibration\b/gi, 'subtle vibration')
    .replace(/\bhumming\s+(?:loudly|intensely|heavily|deeply)\b/gi, 'vibrating strongly')
    .replace(/\bhumming(?:\s+(?:softly|quietly|faintly|gently))?\b/gi, 'vibrating faintly')
    .replace(/\bhumm(?:s|ed)\b/gi, 'vibrates faintly')
    .replace(/\bhums\b/gi, 'vibrates faintly')
    .replace(/\b(?:intense\s+)?audible\s+hum\b/gi, 'visible pulsing tremor')
    .replace(/\baudible\s+/gi, 'visible ')
    .replace(/\b(?:a|an|the)\s+(?:[a-z-]+\s+){0,2}hum\b/gi, 'a visible vibration')
    .replace(/\bhum\b/gi, 'vibration')
    .replace(/\b(?:mock\s+)?battle\s+noise\b/gi, 'swirling battle chaos')
    .replace(/\bnoises?\b/gi, (m) => (isMaterializedSound ? m : 'commotion'))
    .replace(/\bemit(?:s|ted|ting)\s+(?:a|an|the)\s+(?:rhythmic\s+|loud\s+|faint\s+|soft\s+|digital\s+)*ring\s+tones?\b/gi, 'blinking with a steady indicator light')
    .replace(/\bring\s+tones?\b/gi, 'indicator pulse')
    .replace(/\bcrunches\b/gi, 'shifts and scatters')
    .replace(/\bcrunched\b/gi, 'shifted under weight')
    .replace(/\bcrunching\b/gi, 'shifting visibly')
    .replace(/\bcrunch\b/gi, 'shift visibly')
    .replace(/\brhythmic\s+ticking\s+(needles?|hands?)\b/gi, 'steadily pulsing $1')
    .replace(/\bticking\s+(needles?|hands?)\b/gi, 'pulsing $1')
    .replace(/\brhythmic\s+ticking\b/gi, 'steady pulsing needle')
    .replace(/\bticking\b/gi, 'pulsing steadily')
    .replace(/\btick(?:s|ed)\b/gi, 'shifts in tiny increments')
    .replace(/\bwhispering\s+words\s+that\s+sound\s+like\b/gi, 'mouthing words that suggest')
    .replace(/\bwhispering\b/gi, (m, offset: number, full: string) => {
      if (isMaterializedSound) return m;
      const before = full.slice(Math.max(0, offset - 25), offset);
      const after = full.slice(offset + m.length, offset + m.length + 25);
      if (MATERIAL_SOUND_MODIFIER_BEFORE_RE.test(before) || MATERIAL_SOUND_NOUN_AFTER_RE.test(after)) return m;
      return 'leaning close with parted lips';
    })
    .replace(/\bwhispered\b/gi, (m, offset: number, full: string) => {
      if (isMaterializedSound) return m;
      const before = full.slice(Math.max(0, offset - 25), offset);
      const after = full.slice(offset + m.length, offset + m.length + 25);
      if (MATERIAL_SOUND_MODIFIER_BEFORE_RE.test(before) || MATERIAL_SOUND_NOUN_AFTER_RE.test(after)) return m;
      return 'leaned close with parted lips';
    })
    .replace(/\bwhispers?\b/gi, (m, offset: number, full: string) => {
      if (isMaterializedSound) return m;
      const before = full.slice(Math.max(0, offset - 25), offset);
      const after = full.slice(offset + m.length, offset + m.length + 25);
      if (MATERIAL_SOUND_MODIFIER_BEFORE_RE.test(before) || MATERIAL_SOUND_NOUN_AFTER_RE.test(after)) return m;
      return 'leans close with parted lips';
    })
    .replace(/\bscreeching\b/gi, 'scraping sharply')
    .replace(/\bscreeched\b/gi, 'scraped sharply')
    .replace(/\bscreeches\b/gi, 'scrapes sharply')
    .replace(/\bvibrates?\s+faintly\s+with\s+fluorescent\s+electricity\b/gi, 'sits bathed in steady overhead fluorescent glare')
    .replace(
      /\b(?:in|with)\s+(?:still\s+)?(?:cheers?|cheering)\b|\b(?:cheers?|cheering)\b/gi,
      (match, offset: number, full: string) => {
        const before = full.slice(Math.max(0, offset - 65), offset);
        if (/\b(?:open\s+mouths?|mouths?\s+open|raised\s+arms?|arms?\s+raised)\b/i.test(before)) {
          return /^(?:in|with)\b/i.test(match) ? '' : '';
        }
        const replacement = isTrenchOrColdCarolsContext
          ? 'open mouths and raised arms in cold air'
          : 'open mouths and raised arms';
        return /^(?:in|with)\b/i.test(match) ? `with ${replacement}` : replacement;
      }
    )
    .replace(/\bshouting\b/gi, (_m, offset: number, full: string) => {
      const localClause = full.slice(Math.max(0, offset - 50), offset + 35);
      const after = full.slice(offset + _m.length);
      if (/^\s+expression\b/i.test(after)) {
        return 'wide-mouthed, tense';
      }
      const hasSingularLocal =
        /\b(?:he|she|his|her|reenactor|protagonist|faller|traveler|survivor|tourist|homeowner|reader|man|woman|boy|girl|astronaut|gardener|guest|musician|officer|commander|pilot|soldier)\b/i.test(
          localClause
        );
      const isPlural =
        !hasSingularLocal &&
        (isTrenchOrColdCarolsContext ||
          /\b(?:crowds?|soldiers|men|people|troops|workers|villagers|both|they|their|suspects|figures|citizens|protesters|onlookers)\b/i.test(
            localClause
          ));
      return isPlural
        ? isTrenchOrColdCarolsContext
          ? 'open mouths and raised arms in cold air'
          : 'open mouths and raised arms'
        : 'mouth open wide with one arm raised';
    })
    .replace(/\bshouts?\b/gi, (_m, offset: number, full: string) => {
      const before = full.slice(Math.max(0, offset - 25), offset);
      const after = full.slice(offset + _m.length);
      if (/\b(?:in|with|into)\s+(?:a|an|the)\s+(?:[a-z-]+\s+){0,2}$/i.test(before)) {
        return 'sharp outcry with mouth open wide';
      }
      const localClause = full.slice(Math.max(0, offset - 50), offset + 35);
      const isAnimalSubject = /\b(?:squirrels?|birds?|pigeons?|crows?|geese|goose|cats?|mice|mouse|dogs?|rodents?|animals?|creatures?|wolves?|bears?|ducks?|emus?|owls?|frogs?)\b/i.test(
        localClause
      );
      const hasDirectObjectAfter = /^\s+(?:(?:a|an|the|his|her|their|its|his|out)\s+)[a-z]/i.test(after) &&
        !/^\s+(?:into|toward|towards|at|across|over|through|from|in|on|with|while|as|and|or)\b/i.test(after);
      const hasSingularLocal =
        /\b(?:he|she|his|her|it|its|reenactor|protagonist|faller|traveler|survivor|tourist|homeowner|reader|man|woman|boy|girl|astronaut|gardener|guest|musician|officer|commander|pilot|soldier)\b/i.test(
          localClause
        );
      const isPlural =
        !hasSingularLocal &&
        (isTrenchOrColdCarolsContext ||
          /\b(?:crowds?|soldiers|men|people|troops|workers|villagers|both|they|suspects|figures)\b/i.test(localClause));
      if (hasDirectObjectAfter) {
        return isPlural ? 'mouth open wide calling out' : 'calls out wide-mouthed with';
      }
      if (isAnimalSubject) {
        return isPlural ? 'open mouths wide' : 'opens mouth wide';
      }
      return isPlural ? 'open mouths wide with raised arms' : 'opens mouth wide';
    })
    .replace(
      /\bhears?\s+(?:the\s+|a\s+)?(?:faint\s+|soft\s+|distant\s+|low\s+)?sounds?\s+of\s+(?:his|her|their|its)\s+(?:own\s+)?voice(?:\s+returning)?\b/gi,
      'pauses in taut, breathless stillness'
    )
    .replace(
      /\b(?:the|a|an)\s+(?:[a-z-]+,\s*)*(?:faint|soft|distant|low)?\s*sounds?\s+of\s+(?:his|her|their|its)\s+(?:own\s+)?voice(?:\s+returning)?\b/gi,
      'a taut, breathless stillness'
    )
    .replace(
      /,?\s*\b(?:with|from|carrying|amid)?\s*(?:the|a|an)?\s*(?:[a-z-]+,\s*)*(?:metallic|cracking|loud|faint|distant|soft|low|muffled|snapping|spectral|haunting)+\s+sounds?(?:\s+of\s+[a-z-]+(?:\s+[a-z-]+){0,2})?/gi,
      ''
    )
    .replace(
      /\b(?:the|a|an)\s+(?:[a-z-]+,\s*)*sounds?\s+of\s+(?=(?:(?:the|a|an|his|her|their|its)\s+)?[a-z-]+\s+[a-z]+(?:ing|ed)\b)/gi,
      ''
    )
    .replace(/\bthat\s+sound\s+like\b/gi, 'that suggest')
    .replace(/\bno\s+breath\s+or\s+visible\s+sound\s+escapes\b/gi, 'nothing escapes')
    .replace(/\bwithout\s+(?:generating|making|producing|emitting)\s+(?:a\s+|any\s+)?sounds?\b/gi, (m) => (isMaterializedSound ? m : 'in quiet stillness'))
    .replace(/\b(?:making|producing|emitting)\s+no\s+sounds?\b/gi, (m) => (isMaterializedSound ? m : 'in quiet stillness'))
    .replace(/\bno\s+(?:audible\s+)?sounds?\b/gi, (m) => (isMaterializedSound ? m : 'complete stillness'))
    .replace(/\b(?:the|a|an)\s+(?:[a-z-]+,\s*)*sounds?(?:\s+of\s+[a-z-]+)?\b/gi, (m, offset: number, full: string) => {
      if (isMaterializedSound) return m;
      const after = full.slice(offset + m.length, offset + m.length + 25);
      if (MATERIAL_SOUND_NOUN_AFTER_RE.test(after)) return m;
      return 'visible movement';
    })
    .replace(/\s+\bsounds?\b(?=\s+(?:on|in|at|from|across|through|as|while|when)\b)/gi, (m, offset: number, full: string) => {
      if (isMaterializedSound) return m;
      const before = full.slice(Math.max(0, offset - 25), offset);
      if (MATERIAL_SOUND_MODIFIER_BEFORE_RE.test(before)) return m;
      return ' stillness';
    })
    .replace(/\bsounds?\b/gi, (m, offset: number, full: string) => {
      if (isMaterializedSound) return m;
      const before = full.slice(Math.max(0, offset - 25), offset);
      const after = full.slice(offset + m.length, offset + m.length + 25);
      if (MATERIAL_SOUND_MODIFIER_BEFORE_RE.test(before) || MATERIAL_SOUND_NOUN_AFTER_RE.test(after)) return m;
      return 'stillness';
    })
    .replace(/\b(?:complete,\s*and\s+)?still\s+stillness\b/gi, 'complete stillness')
    .replace(/\bstillness\s+stillness\b/gi, 'stillness')
    .replace(allowSpectral ? /(?!)/ : /\bspectral\b/gi, 'pale')
    .replace(/\bpale\s+([a-z-]+)\s+pale\b/gi, 'pale $1')
    .replace(/\bpale\s+pale\b/gi, 'pale')
    .replace(/\b(?:in|into|with)\s+(?:a\s+|the\s+)?(?:grim|stony|stoic|tense|icy|cold|heavy|unnatural|deep|utter|complete)\s+silence\b/gi, (m) => (isMaterializedSound ? m : 'in tense stillness'))
    .replace(/\b(?:grim|stony|stoic|tense|icy|cold|heavy|unnatural|deep|utter|complete)\s+silence\b/gi, (m) => (isMaterializedSound ? m : 'tense stillness'))
    .replace(
      /\bin\s+(?:the\s+)?silence\b/gi,
      (m) => (isMaterializedSound ? m : isMusicBoxOrClockContext ? 'with dust hanging still in stagnant air' : 'in complete stillness')
    )
    .replace(
      /\bthe\s+silence\s+of\s+the\s+shop\b/gi,
      (m) => (isMaterializedSound ? m : isMusicBoxOrClockContext ? 'the dust hanging still inside the shop' : 'the stillness inside the shop')
    )
    .replace(/\bthe\s+silence\s+of\b/gi, (m) => (isMaterializedSound ? m : isMusicBoxOrClockContext ? 'the dust hanging still in' : 'the stillness of'))
    .replace(/\bsilence\b/gi, (m) => (isMaterializedSound ? m : isMusicBoxOrClockContext ? 'dust hanging still' : 'stillness'))
    .replace(/\bsilent\s+(eyes|gaze|stare)\b/gi, 'unblinking $1')
    .replace(/\bsilent\s+(lips|mouths?)\b/gi, 'closed $1')
    .replace(/\bsilent\s+(nod|gesture|signal)\b/gi, 'wordless $1')
    .replace(/\bsilently\b/gi, 'in quiet stillness')
    .replace(/\bwordlessly\b/gi, 'in quiet stillness')
    .replace(/\bemits?\s+(?:a\s+|an\s+)?(?:deep|low|loud|heavy|metallic)\s+(?:grinding|groan(?:ing)?|rumbl(?:e|ing)|hum(?:ming)?)\b(?:\s+straining\s+outward)?/gi, 'vibrates under heavy mechanical strain')
    .replace(/\bin\s+in\s+quiet\s+stillness\b/gi, 'in quiet stillness')
    .replace(/\bstill\s+and\s+silent\s+and\b/gi, 'still,')
    .replace(/\bstill\s+and\s+silent\b/gi, 'still and motionless')
    .replace(/\bsilent\s+and\s+still\b/gi, 'still and motionless')
    .replace(
      /\bsilent(?=\s*,|\s+(?!(?:and|or|but|in|on|at|beneath|under|behind|as|while|with|for|from|to|still|motionless|yet|until|since|because|that|which|who|whom|whose|where|when|is|are|was|were|be|been|being|before|after|during|into|onto|of|by|near|against|over|through|across|around|between|among|without|despite|than|so)\b)[a-z][a-z-]{2,}\b)/gi,
      'still'
    )
    .replace(/(?<!\bstill\s+and\s+)\bsilent\b/gi, 'still and motionless')
    .replace(/\bstill\s+and\s+motionless\s+and\b/gi, 'still,')
    .replace(/\bstill\s+and\s+still(?:\s+and\s+motionless)?\b/gi, 'still and motionless')
    .replace(/\bmotionless\s+and\s+still\s+and\s+motionless\b/gi, 'still and motionless')
    .replace(/,\s*,+/g, ',')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return restoreNoiseCanceling(collapseDoubleColorModifiers(out));
}

export function detectEraAnachronisms(era: string | undefined, text: string): string[] {
  const eraLow = (era || '').toLowerCase();
  const bodyLow = (text || '').toLowerCase();
  const hits: string[] = [];
  if (/\b(?:early\s+20th|20th\s+century|190\d|191\d|192\d|193\d|194\d|195\d|196\d)\b/.test(eraLow)) {
    if (/\b(?:quills?|feather\s+pens?|goose\s+quill)\b/.test(bodyLow)) {
      hits.push('quill');
    }
    if (/\b(?:smartphone|laptop|tablet|led\s+screen)\b/.test(bodyLow)) {
      hits.push('modern electronics');
    }
  }
  return hits;
}

export function sanitizeEraAnachronisms(text: string, era: string | undefined): string {
  const hits = detectEraAnachronisms(era, text);
  if (hits.length === 0) return text;
  return text
    .replace(/\b(?:goose\s+quills?|feather\s+pens?|quills?)\b/gi, 'wooden fountain pen')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export const STOPWORDS_RESTATEMENT = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'in', 'on', 'at', 'by', 'to', 'for', 'of', 'with', 'from',
  'as', 'into', 'onto', 'over', 'under', 'through', 'against', 'across', 'toward', 'towards', 'its',
  'her', 'his', 'their', 'that', 'this', 'these', 'those', 'is', 'are', 'was', 'were', 'be', 'been',
  'being', 'has', 'had', 'where', 'while', 'when',
]);

export function analyzeFinalClauseOverlap(pureActionBody: string): {
  isRestatement: boolean;
  overlapRatio: number;
  earlierText: string;
  finalClause: string;
} {
  const clean = (pureActionBody || '')
    .replace(/\s*An\s+upper-third\s+title\s+card\s+reads\s+"[^"]+"\s+in\s+[^,]+,\s*[^,]+,\s*on\s+[^.]+\.?$/i, '')
    .trim();
  const sentences = clean.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  let earlierText = '';
  let finalClause = '';
  if (sentences.length >= 2) {
    finalClause = sentences[sentences.length - 1];
    earlierText = sentences.slice(0, -1).join(' ');
  } else {
    const clauses = clean.split(/\s*[;,]\s*/).map((s) => s.trim()).filter(Boolean);
    if (clauses.length >= 2) {
      finalClause = clauses[clauses.length - 1];
      earlierText = clauses.slice(0, -1).join(', ');
    }
  }
  if (!earlierText || !finalClause) {
    return { isRestatement: false, overlapRatio: 0, earlierText, finalClause };
  }

  const normalizeContentTokens = (s: string): string[] =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !STOPWORDS_RESTATEMENT.has(w))
      .map((w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));

  const earlierSet = new Set(normalizeContentTokens(earlierText));
  const finalTokens = normalizeContentTokens(finalClause);
  if (finalTokens.length < 4 || earlierSet.size === 0) {
    return { isRestatement: false, overlapRatio: 0, earlierText, finalClause };
  }
  const overlapCount = finalTokens.filter((t) => earlierSet.has(t)).length;
  const overlapRatio = overlapCount / finalTokens.length;
  return {
    isRestatement: overlapRatio > 0.6,
    overlapRatio,
    earlierText,
    finalClause,
  };
}

export function dropRestatedFinalClauseIfLongEnough(pureActionBody: string, minWords: number): string {
  const analysis = analyzeFinalClauseOverlap(pureActionBody);
  if (!analysis.isRestatement || !analysis.earlierText) return pureActionBody;
  const candidate = analysis.earlierText.replace(/[,;\s]+$/, '').trim();
  const safeMin = Math.min(Math.max(minWords, 15), 18);
  const finalCommaParts = analysis.finalClause.split(/\s*,\s*/).map((s) => s.trim()).filter(Boolean);
  if (finalCommaParts.length >= 2) {
    const freshTail = finalCommaParts[finalCommaParts.length - 1].replace(/^[A-Z]/, (c) => c);
    if (freshTail.split(/\s+/).filter(Boolean).length >= 4) {
      const merged = `${candidate.replace(/[.!?]+$/, '')}, ${freshTail}`;
      const mergedAnalysis = analyzeFinalClauseOverlap(merged);
      if (!mergedAnalysis.isRestatement && merged.split(/\s+/).filter(Boolean).length >= safeMin && hasFiniteOrActionVerb(merged)) {
        return merged;
      }
    }
  }
  const earlierWords = candidate.split(/\s+/).filter(Boolean).length;
  if (earlierWords >= safeMin && hasFiniteOrActionVerb(candidate)) {
    return candidate;
  }
  return pureActionBody;
}

export const MENTAL_STATE_WORDS_RE =
  /\b(?:realizes?|realized|realizing|realization|contemplates?|contemplated|contemplating|contemplation|accepts?|accepted|accepting|acceptance|understood|understands?|understanding|profound|hypnotic|signaling|signifies|signify|signifying|triumphantly|triumphant|arrogance|predatory\s+focus|avian\s+arrogance|emphasizing|highlights|permanence|transience|melancholy|melancholic|bewilderment|dawning\s+horror|captivated|(?:weary|fearful|focused|anxious)\s+expression|fearful\s+face)\b/gi;

const TRANSACTIONAL_ACCEPT_AFTER_RE =
  /^\s+(?:(?:the|a|an|his|her|their|your|my|this|that|these|those|some|any)\s+)?(?:coins?|cash|money|cards?|pen|pens|payments?|offers?|keys?|maps?|tickets?|gifts?|drinks?|food|cups?|bowls?|notes?|letters?|packages?|refunds?|forms?|documents?|pass(?:es)?|books?|phones?|tablets?|change|bills?|receipts?|envelopes?|flowers?|parcels?|invitations?|from|it\s+from)\b/i;

export function detectMentalStateWords(promptBodyText: string): string[] {
  const masked = maskLightingHighlightsNoun(promptBodyText || '').replace(
    /\baccept(?:s|ed|ing)?\b/gi,
    (match, offset: number, full: string) =>
      TRANSACTIONAL_ACCEPT_AFTER_RE.test(full.slice(offset + match.length)) ? 'takes' : match
  );
  const matches = masked.match(MENTAL_STATE_WORDS_RE) || [];
  MENTAL_STATE_WORDS_RE.lastIndex = 0;
  return Array.from(new Set(matches.map((m) => m.toLowerCase())));
}

export function sanitizeMentalStatesToVisibleCues(text: string, isCartoon = false): string {
  let out = text || '';
  if (detectMentalStateWords(out).length === 0) return out;

  out = out
    .replace(/\bpredatory\s+focus\b/gi, 'wide expressive eyes fixed forward')
    .replace(/\bavian\s+arrogance\b/gi, 'exaggerated chest-out posture')
    .replace(/\barrogance\b/gi, 'exaggerated swagger')
    .replace(/\btriumphantly\b/gi, isCartoon ? 'in a bouncy chest-out stance' : 'with shoulders squared and chin raised')
    .replace(/\btriumphant\b/gi, isCartoon ? 'bouncy chest-out' : 'bold, chest-out')
    .replace(/\bsignifies\b/gi, 'shows')
    .replace(/\bsignify\b/gi, 'show')
    .replace(/\bsignifying\b/gi, 'showing')
    .replace(
      /(?<!\b(?:cyan|blue|cold|cool|warm|amber|golden|gold|white|pale|soft|harsh|rim|specular|overhead|cel-shaded|subtle|bright|sharp|crisp|dramatic|geometric|angled|linear|luminous|vivid|intense|clean|faint|edge|surface|silver|crimson|red|green|yellow|orange|violet|pink|diffuse|directional|neon|frame|frames|brass|metal|metallic|glass|chrome|hair|eye|cheek|skin|wood|marble|stone|leather|fabric|velvet|silk|satin|matte|brushed|polished|charcoal|water|mahogany|carved)\s+)\bhighlights\b/gi,
      (match, offset, fullStr) => {
        const before = fullStr.slice(Math.max(0, offset - 55), offset);
        return /\bunder\s+[^,.]*$/i.test(before) ? match : 'frames';
      }
    )
    .replace(/\bhis\s+expression\s+one\s+of\s+profound,?\s*melancholic\s+realization\s+and\s+purpose\b/gi, 'brow lowered over tired eyes and jaw set firm')
    .replace(/\ba\s+soft,?\s*melancholy\s+realization\b/gi, 'jaw lowered and eyes narrowed')
    .replace(/\bmourning|grief-stricken\b/gi, 'eyes fixed downward')
    .replace(/\bas\s+he\s+realizes\s+(?:the\s+)?(?:dangerous\s+)?nature\s+of\s+[^.,;]*/gi, 'brow lowered and fingers gripping the wooden bench edge')
    .replace(/\bas\s+the\s+realization\s+settles\b/gi, 'as shoulders drop and brow lowers')
    .replace(/\b(as|when)\s+the\s+realization\s+strikes\s+(him|her|them)\b/gi, '$1 $2 tenses with widened eyes and lowered brow')
    .replace(/\b(the|this|that)\s+realization\s+(?:hits|strikes|sinks\s+in|arrives|comes)\b/gi, 'widened eyes and lowered brow appear')
    .replace(/\beyes\s+widening\s+in\s+(?:sudden\s+)?realization\b/gi, 'eyes widening with parted lips and tense jaw')
    .replace(/\b(?:sudden|panicked|quiet|slow|abrupt|sharp),?\s*(?:and\s+)?(?:panicked\s+)?realization\s+of\b/gi, 'widened eyes and stiffened shoulders facing')
    .replace(/\bin\s+(?:sudden\s+|quiet\s+|slow\s+)?realization\b/gi, 'with brow furrowed and gaze locked')
    .replace(/\brealization\s+of\b/gi, 'fixed gaze on')
    .replace(/\brealization\s+(?:that|about)\b/gi, 'widened eyes at')
    .replace(
      /\b(?:a\s+(?:moment\s+of\s+)?(?:sudden|quiet|slow|bizarre|sharp|dawning)\s+)?realization(?:\s+dawning\s+on\s+(?:his|her|their)\s+(?:face|expression))?\b/gi,
      (_m, offset: number, full: string) => {
        const before = full.slice(Math.max(0, offset - 35), offset);
        const after = full.slice(offset + _m.length);
        if (/\bdawning\s+on\b/i.test(_m)) {
          return 'tensed brow and parted lips';
        }
        if (/\beyes\b/i.test(before)) {
          return 'furrowed brow and parted lips';
        }
        // Avoid splicing a plural noun phrase directly into an arbitrary singular subject slot ("the <X> fades/hits")
        if (/^\s+(?:is|was|has|hits?|strikes?|fades?|grows?|deepens?|lingers?|settles?)\b/i.test(after)) {
          return _m;
        }
        return 'widened eyes and lowered brow';
      }
    )
    .replace(/\b(realizes?|realized|realizing)\b/gi, (m, _verb: string, offset: number, full: string) => {
      const after = full.slice(offset + m.length);
      if (/^\s+(?:that|the|a|an|his|her|their|its|what|how|why)\b/i.test(after)) {
        if (/^realizing$/i.test(m)) return 'noticing';
        if (/^realized$/i.test(m)) return 'noticed';
        return /^realizes$/i.test(m) ? 'notices' : 'notice';
      }
      return 'eyes fixed ahead with brow lowered';
    })
    .replace(/\bwhile\s+he\s+contemplates\s+(?:the\s+)?(?:concept\s+of\s+time|lost\s+time)\b/gi, 'shoulders dropping slightly as gaze lowers')
    .replace(/\bas\s+he\s+contemplates\s+(?:the\s+)?(?:lost\s+time|nature\s+of\s+his\s+work)\b/gi, 'jaw set and shoulders lowered over the bench')
    .replace(/\bcontemplation\b/gi, 'steady downward gaze')
    .replace(/\b(?:being|is|are|was|were)\s+contemplated\b/gi, 'being examined')
    .replace(/\bsighs?\s+and\s+decides?\b/gi, 'exhales slowly, shoulders settling')
    .replace(/\b(?:contemplates?|contemplated|contemplating)\b/gi, (m, offset: number, full: string) => {
      const after = full.slice(offset + m.length);
      if (/^\s*(?:for|by|with|in|as|before|after)\b/i.test(after)) {
        return 'examined';
      }
      if (/^contemplating$/i.test(m)) {
        return 'studying';
      }
      return /^\s+the\s+(?:safety|choice|decision|risk|consequence|meaning|future|cost|truth)\b/i.test(after)
        ? 'stares blankly past'
        : 'frowns intently at';
    })
    .replace(/\baccepting\s+(?:that[^.,;]*)\b/gi, 'shoulders dropped and hands lowered')
    .replace(/\b(?:the\s+)?acceptance\s+in\s+his\s+eyes\b/gi, 'relaxed eyelids and lowered jaw')
    .replace(/\bin\s+(quiet|calm|steady|silent|solemn|weary|resigned)\s+acceptance\s+of\b/gi, 'in $1 acknowledgment of')
    .replace(/\bin\s+acceptance\s+of\b/gi, 'in acknowledgment of')
    .replace(/\bacceptance\b/gi, (m, offset: number, full: string) => {
      const before = full.slice(Math.max(0, offset - 25), offset);
      const after = full.slice(offset + m.length);
      // Never splice "relaxed shoulders and steady exhale" right before "of/for/to" or verb predicates
      if (/^\s+(?:of|for|to|from|that|is|was)\b/i.test(after) || /\b(?:his|her|their|an?)\s+[a-z-]+\s+$/i.test(before)) {
        return 'acknowledgment';
      }
      return 'relaxed shoulders and steady exhale';
    })
    .replace(/\b(?:accepts?|accepted|accepting)\b/gi, (match: string, offset: number, full: string) => {
      const after = full.slice(offset + match.length);
      if (TRANSACTIONAL_ACCEPT_AFTER_RE.test(after)) {
        return match;
      }
      if (
        /^\s*(?:$|[,.;]|\b(?:that|fate|defeat|reality|loss|(?:his|her|their|your|my)\s+fate|the\s+(?:truth|outcome|reality|fate|loss|end|inevitable|verdict|news)|it(?=\s*[.,;]|$))\b)/i.test(
          after
        )
      ) {
        return 'lowers shoulders and exhales evenly';
      }
      return match;
    })
    .replace(/\bunderstood|understands?|understanding\b/gi, 'steadies gaze')
    .replace(/\bprofound,?\s*/gi, 'deep-set ')
    .replace(/\bhypnotic,?\s*/gi, 'steady, ')
    .replace(/\bsignaling\b/gi, (_m, offset: number, full: string) => {
      const after = full.slice(offset + _m.length);
      const before = full.slice(Math.max(0, offset - 40), offset);
      if (
        /^\s+(?:the\s+)?(?:start|beginning|end|arrival|return|reset|shift|turn|change|opening|closing|reversal|transition)\b/i.test(after) ||
        /\b(?:clock|numbers?|light|screen|dial|alarm|vanish|fade|blink|glow|indicator)\b/i.test(before)
      ) {
        return 'marking';
      }
      return 'gesturing';
    })
    .replace(/\bemphasizing\b/gi, 'framing')
    .replace(/\bpermanence\b/gi, 'heavy weathered bulk')
    .replace(/\btransience\b/gi, 'tiny delicate gears')
    .replace(/\bmelancholic|melancholy\b/gi, 'downcast')
    .replace(/\bbewilderment\b/gi, 'widened eyes and parted lips')
    .replace(/\bdawning\s+horror\b/gi, 'widened eyes and tense jaw')
    .replace(/\bcaptivated\b/gi, 'leaning closer with fixed eyes')
    .replace(/\bfearful\s+(?:face|expression)\b/gi, 'wide-eyed face with tight jaw')
    .replace(/\bfocused\s+expression\b/gi, 'narrowed eyes and lowered brow')
    .replace(/\b(?:weary|anxious)\s+expression\b/gi, 'lowered eyelids and set jaw');

  return out.replace(/,\s*,+/g, ',').replace(/\s{2,}/g, ' ').trim();
}
