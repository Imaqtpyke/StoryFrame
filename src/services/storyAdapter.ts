import {
  GenerateStoryRequest,
  StoryAdaptationMode,
  StoryArchetype,
  StoryBible,
  StoryBibleLocation,
} from '../types';

export type ZackDVisualPattern =
  | 'cold_open_anomaly'
  | 'wide_world_scale'
  | 'macro_mechanism_cutaway'
  | 'contrast_environment_cut'
  | 'everyman_reaction'
  | 'payoff_revelation_frame'
  | 'loop_bridge_to_hook'
  | 'narrative_continuity';

export type ScaleTier =
  | 'global_scale'
  | 'environment_wide'
  | 'everyman_reaction'
  | 'macro_xray_cutaway'
  | 'contrast_environment'
  | 'loop_payoff';

export interface BeatAdaptationPlan {
  sceneIndex: number;
  beatIndex: number;
  pattern: ZackDVisualPattern;
  scaleTier: ScaleTier;
  visualMetaphorHint?: string;
  suggestedEnvironmentCue?: string;
  preferCutawayLocation: boolean;
}

export interface SceneAdaptationPlan {
  sceneIndex: number;
  suggestedSettingTheme: string;
  visualMetaphorHints: string[];
  allowBeatCutaways: boolean;
  beats: BeatAdaptationPlan[];
}

export interface StoryAdaptationProfile {
  archetype: StoryArchetype;
  archetypeLabel: string;
  isMultiLocationDynamic: boolean;
  allowsBeatLocationCutaways: boolean;
  targetMinDistinctLocations: number;
  usesZackDPatterns: boolean;
  loopEndingToHook: boolean;
  summary: string;
  scenePlans: SceneAdaptationPlan[];
}

export interface AdapterSceneInput {
  index: number;
  narratorLine: string;
  beats: Array<{ beatIndex: number; textSpan: string }>;
}

export const VALID_STORY_ARCHETYPES: ReadonlySet<StoryArchetype> = new Set([
  'what_if_speculative',
  'science_anatomy_explainer',
  'listicle_fact_shorts',
  'historical_documentary',
  'mystery_thriller',
  'character_narrative',
]);

const ARCHETYPE_LABELS: Record<StoryArchetype, string> = {
  what_if_speculative: 'What-If / Speculative',
  science_anatomy_explainer: 'Science & Mechanism (Zack D. Style)',
  listicle_fact_shorts: 'Faceless Facts & Listicle',
  historical_documentary: 'Historical Documentary',
  mystery_thriller: 'Mystery & Thriller',
  character_narrative: 'Character Narrative',
};

const ENVIRONMENT_CUE_RULES: Array<{ rx: RegExp; theme: string }> = [
  { rx: /\b(?:space|orbit|moon|sun|star|asteroid|vacuum|gravity|galaxy|cosmos|axis|wobble|lunar|solar|eclipse)\b/i, theme: 'Orbital / Cosmic Macro Vista' },
  { rx: /\b(?:tide|tides|coast|shore|shoreline|beach|ocean|sea|water|deep|underwater|wave|ship)\b/i, theme: 'Coastal Shoreline / Open Ocean Surface' },
  { rx: /\b(?:desert|arid|stagnant|scorch|scorching|heatwave|drought|barren|cracked\s+earth|sand)\b/i, theme: 'Arid Barren Wilderness / Cracked Wasteland' },
  { rx: /\b(?:ice\s+age|glacier|glacial|freeze|frozen|frost|snow|arctic|blizzard)\b/i, theme: 'Frozen Glacial Horizon / Ice-Bound Valley' },
  { rx: /\b(?:world|earth|planet|globe|humanity|everywhere|cities|metropolis|skyline)\b/i, theme: 'Wide City Skyline / Public Crosswalk' },
  { rx: /\b(?:music|song|sing|guitar|piano|concert|band|orchestra|radio|speaker|instrument|melody|rhythm)\b/i, theme: 'Concert Stage / Recording Studio / Street Busker Corner' },
  { rx: /\b(?:crowd|panic|streets?|traffic|commute|subway|train|crosswalk|intersection)\b/i, theme: 'Busy Subway Platform / City Intersection' },
  { rx: /\b(?:trees?|forest|leaves|wind|breeze|park|woods|nature|branch|seasons?)\b/i, theme: 'Wind-Swept City Park / Temperate Forest Avenue' },
  { rx: /\b(?:rain|storm|window|glass|droplets?|home|apartment|room|house|indoors)\b/i, theme: 'Rain-Streaked Apartment Window / Cozy Interior' },
  { rx: /\b(?:diplomac[a-z]*|hierarch[a-z]*|government|civic|institution|treaty|senate|court|authority|reorganize|structure\s+of\s+society|geopolitic[a-z]*|nation(?:s|al)?|energy[-\s]?dependent)\b/i, theme: 'Civic Plaza / Public Monument Steps / Diplomatic Summit Hall' },
  { rx: /\b(?:habitat|deforest|wilderness|extract|consumption|excavat|pipeline|mining|oil\s+pump|oil\s+markets?)\b/i, theme: 'Industrial Edge / Cleared Woodland Frontier' },
  { rx: /\b(?:hand|gesture|sign|finger|eyes?|eye\s+contact|communicate|communication|cafe|table|talk)\b/i, theme: 'Neighborhood Cafe Counter / Illuminated Corridor' },
  { rx: /\b(?:body|heart|lungs?|brain|blood|stomach|throat|vocal|ear|eardrum|nerve|skin|bone|muscle|cell|organ|tongue|baleen|arter(?:y|ies)|veins?|cross[-\s]?section|internal\s+anatomy)\b/i, theme: 'Clean Anatomical Cross-Section / Macro Cutaway' },
  { rx: /\b(?:hidden\s+compartment|alcove|recess|secret\s+panel|behind\s+the\s+stone\s+wall)\b/i, theme: 'Hidden Stone Wall Compartment / Recessed Alcove' },
  { rx: /\b(?:foothills?|cliff|ridge|granite|steep|climb|ascent|mountain(?:s)?)\b/i, theme: 'Jagged Granite Mountain Ridge / Ascent Slope' },
  { rx: /\b(?:hospital|lab|laboratory|doctor|scientist|research|microscope|experiment|observatory|telemetry)\b/i, theme: 'Clinical Research Lab / Observatory Bay' },
  { rx: /\b(?:grocery|supermarket|aisle|store|shelf|shelves|honey\s+jar|kitchen|pantry)\b/i, theme: 'Grocery Store Aisle / Retail Shelf' },
  { rx: /\b(?:bacteria|microbe|microscopic|ph\s+level|acidic|moisture|spore|spoil(?:s|ing)?|germs?)\b/i, theme: 'Microscopic Cutaway / Chemical Surface' },
  { rx: /\b(?:archaeolog(?:ist|ists|y)|tomb|tombs|cave|caves|egypt(?:ian)?|pharaoh|pyramid|hieroglyph|ruins|relic|excavat|earthenware|clay\s+pot)\b/i, theme: 'Ancient Stone Tomb / Archaeological Dig' },
  { rx: /\b(?:soup|bowl|diner|restaurant|napkin|spoon|tablecloth|culinary|tip|dish|meal)\b/i, theme: 'Diner Table / Miniature Interview Desk' },
  { rx: /\b(?:squirrel|acorn|nuts?|oak\s+tree|canopy|inventory|clipboard|spreadsheet)\b/i, theme: 'City Park Oak / Tree Canopy Lookout' },
  { rx: /\b(?:soul|reveal|revelation|understood|meaning|peace|calm|future|final|adapt|chaotic)\b/i, theme: 'Elevated Rooftop Overlook / Waterfront Promenade' },
];

const INVISIBLE_CONCEPT_METAPHORS: Array<{ rx: RegExp; cue: string }> = [
  {
    rx: /\b(?:silent|silence|noise|soundless|mute)\b/i,
    cue: 'Visualize soundlessness physically: suspended dust motes, frozen speaker cones, open mouths with no breath ripple, motionless traffic lights, or an unplucked vibrating string coming to a dead stop.',
  },
  {
    rx: /\b(?:music|melody|vanished)\b/i,
    cue: 'Show physical instruments abruptly halted mid-play: musician hands frozen inches above piano keys, a silent vinyl needle lifted off a groove, or an empty concert stage under stark spotlights.',
  },
  {
    rx: /\b(?:panic|fear|terror|reigned|heavy\s+and\s+wrong)\b/i,
    cue: 'Show external physical tension across multiple figures: commuters dropping bags, hands pressed over ears, frantic glances across a crowded intersection, wide dilated eyes.',
  },
  {
    rx: /\b(?:listen|listening|hear|hearing)\b/i,
    cue: 'Use a Zack D. Films macro shift: tight close-up on an ear or tilted head, rippling water surface in a puddle, swaying leaves, or raindrop impact trails on glass.',
  },
  {
    rx: /\b(?:communication|gesture|hand\s+gestures|eye\s+contact|understood)\b/i,
    cue: 'Show expressive foreground hand choreography, finger-signing silhouettes, and intense eye-line lock across contrasting environments (e.g., cafe table, transit platform, sunlit doorway).',
  },
  {
    rx: /\b(?:soul|revelation|truth|hidden\s+behind\s+words)\b/i,
    cue: 'Avoid blank standing shots: stage an intimate visual revelation (e.g., two people meeting eyes across an expansive overlook, warm sunlight breaking across weathered faces, or a macro reflection in a pupil).',
  },
  {
    rx: /\b(?:gravity|pressure|vacuum|oxygen|heat|radiation|pain|heartbeat|pulse)\b/i,
    cue: 'Use a Zack D. Films cross-section or macro physics visualization showing forces acting directly on matter or anatomy.',
  },
  {
    rx: /\b(?:thought|thoughts|mind|minds|privacy|honesty|secrets?|lies?|deceit|trust|judgment|openness)\b/i,
    cue: 'Show interpersonal visual proof — never solo empty-air staring, empty solo benches for trust, or literal boulders on shoulders indoors: stage two people exchanging glowing thought cubes, commuters reacting as hidden shapes leak overhead, or cracking public facades.',
  },
  {
    rx: /\b(?:do\s+not|don't|never)\s+(?:call|panic|flee|run|touch|open|look|speak|move|hesitate)\b/i,
    cue: 'Translate negative directives ("do not X") into positive visual contrast (ZERO negative phrasing like "no sign of" or "without"): e.g., for "do not call the police", show a hand pausing/pulling away from an untouched telephone; for "do not panic or flee", show calm rigid posture and steady eyes while shadows or bystanders contrast behind.',
  },
  {
    rx: /\b(?:steal|theft|burglar|rob|belongings|valuables)\b/i,
    cue: 'For theft/belongings beats, depict the intruder actively eyeing, reaching for, or pocketing concrete personal valuables (wallet, watch, jewelry box, electronics, or open bag) rather than skipping ahead to an unrelated confrontation.',
  },
  {
    rx: /\b(?:bureaucrac[a-z]*|zoning|paperwork|tax\s+returns?|utility\s+bills?)\b/i,
    cue: 'Visualize bureaucracy and zoning concretely using stamped multi-page tax forms, color-coded folders, parcel maps, or towering paper stacks.',
  },
  {
    rx: /\b(?:no\s+brakes|food\s+critic|dietary\s+restrictions?|crust\s+consistency|cheese\s+distribution|waiting\s+for\s+(?:the\s+)?delivery)\b/i,
    cue: 'Show concrete physical cues: on "no brakes", show a foot pressing a flat brake pedal with steep road blurring past the windshield; on verbal phone orders/critiques, show the character talking into the phone held near their mouth with expressive free-hand gestures (NEVER frantic button-mashing); on waiting/car deciding to move, show the stationary red car poised on the steep road edge as the driver peers out along the road.',
  },
  {
    rx: /\b(?:as\s+if\s+it\s+were|prestige\s+television\s+drama|high-end\s+luxury\s+apartment|telemarketer|extended\s+warranties|real\s+estate\s+upgrades)\b/i,
    cue: 'Stage similes ("as if it were X") physically inside the true setting (theatrical monologue under flickering elevator light; realtor tour hand gestures framing a log; aggressive clipboard pitch while hovering shark stays put until the actual retreat beat) without teleporting to unrelated locations.',
  },
  {
    rx: /\b(?:weighs?\s+as\s+much|as\s+an\s+entire|roughly\s+the\s+size\s+of|size\s+of\s+a|tongue\s+of\s+a|tons?\s+of\s+krill)\b/i,
    cue: 'Isolate the EXACT compared body part or quantity directly on a physical balance scale or grounded scale comparison (e.g., for "The tongue of a blue whale weighs as much as an entire elephant", showcase the open baleen mouth/tongue in Beat 1, isolate the massive whale tongue alone on one pan of a giant physical balance scale in Beat 2, and place the elephant on the opposite pan in Beat 3; for tons of krill, show a colossal physical cloud/pile beside a concrete scale anchor—NEVER invent an un-narrated floating prism).',
  },
  {
    rx: /\b(?:pulled\s+the\s+lever|mechanism\s+groan|gears\s+grinding|hidden\s+compartment)\b/i,
    cue: 'Preserve chronological cause-and-effect and protagonist continuity: keep the protagonist anchored across the pull and mechanism reaction (hands/silhouette), lock the lever into its stop BEFORE gears engage/spin, and resolve any subsequent "Inside," directly into the opened wall compartment rather than a central room pedestal.',
  },
];

export function isDynamicMultiLocationArchetype(archetype?: StoryArchetype): boolean {
  return (
    archetype === 'what_if_speculative' ||
    archetype === 'science_anatomy_explainer' ||
    archetype === 'listicle_fact_shorts'
  );
}

export function isOrbitalOrCosmicLocationName(name: string): boolean {
  return /\b(?:orbit|orbital|deep\s+space|outer\s+space|cosmic|starfield|planetary\s+vista)\b/i.test(
    name || ''
  );
}

export function isOrbitalOrCosmicTextAppropriate(text: string): boolean {
  const s = (text || '').trim();
  if (!s) return false;
  const hasCosmicCue =
    /\b(?:orbit(?:al|ing)?|deep\s+space|outer\s+space|cosmic|cosmos|galaxy|starfield|planet|planetary|moon|moonless|lunar|sun|sunlight|solar|starlight|eclipse|asteroid|atmosphere|axis|tilt|wobble|gravity|gravitational|horizon|astronaut|cosmonaut|spacecraft|rocket|launch)\b/i.test(
      s
    );
  if (!hasCosmicCue) return false;
  const hasExplicitSpaceOrPlanetaryFocus =
    /\b(?:orbit(?:al|ing)?|deep\s+space|outer\s+space|cosmic|cosmos|galaxy|starfield|planet|planetary|earth|moon|moonless|lunar|sun|solar|eclipse|asteroid|astronaut|cosmonaut|spacecraft|rocket|launch)\b/i.test(
      s
    );
  if (!hasExplicitSpaceOrPlanetaryFocus) return false;
  // If text describes indoor/earthbound roof, floor, street, or skin/arm anatomy without space/orbit/planet framing, keep on Earth
  const hasEarthboundOrAnatomyFocus =
    /\b(?:roof\s+structure|ceiling|floor|tile|tiles|asphalt|crosswalk|marketplace|shelf|shelves|greenhouse|lab|laboratory|arm\s+veins?|veins?\s+on|skin|throat|fingers?|hands?|cheek|cheeks|mouth|shoulder)\b/i.test(
      s
    );
  const hasHardSpaceFrame =
    /\b(?:orbit(?:al|ing)?|deep\s+space|outer\s+space|starfield|curve\s+of\s+the\s+earth|planetary\s+horizon|astronaut|cosmonaut|spacecraft|lunar\s+surface)\b/i.test(
      s
    );
  if (hasEarthboundOrAnatomyFocus && !hasHardSpaceFrame) {
    return false;
  }
  return true;
}

export function isCosmicOrPlanetaryBeatText(text: string): boolean {
  const s = (text || '').trim();
  if (!s) return false;
  const hasCosmicForce =
    /\b(?:moon|moonless|earth|planet|planetary|orbit(?:al|ing)?|axis|tilt|wobble|gravity|gravitational|tide|tides|ocean\s+basin|sun|sunlight|solar|starlight|cosmic|cosmos|deep\s+space|hemisphere|equator|atmosphere|eclipse|lunar)\b/i.test(
      s
    );
  if (!hasCosmicForce) return false;
  const normalizedWithoutPossessivePlanetary = s.replace(
    /\b(?:our|my|the)\s+(?:planet|world|moon|sun|earth|tides?|oceans?|climate|sky|nights?|skies|atmosphere|seasons?)\b/gi,
    ' '
  );
  const mentionsHumanOrStreet =
    /\b(?:person|people|human|humans|humanity|someone|everyone|everybody|anyone|you|your|crowd|street|streets|city|cities|town|village|survivor|observer|astronaut|scientist|sailor|driver|worker|hand|hands|face|eyes|heart|lung|brain|ear|skin|adapt|adapting)\b/i.test(
      normalizedWithoutPossessivePlanetary
    ) || /\b(?:us|we)\b/i.test(normalizedWithoutPossessivePlanetary);
  return !mentionsHumanOrStreet;
}

export function isConfinedSingleSettingStory(text: string): boolean {
  const low = (text || '').trim().toLowerCase();
  const hasGlobalScope =
    /\b(?:around\s+the\s+world|across\s+the\s+world|around\s+the\s+globe|every\s+(?:human|person|city|country)\b|millions\s+of|humanity|civilization|planet\s+earth|earth\s+stopped|moon\s+vanished|alien\s+mothership|hurtling\s+toward\s+earth|upon\s+your\s+city|across\s+the\s+country|society\s+would)\b/i.test(
      low
    );
  if (hasGlobalScope) return false;
  if (
    /\b(?:trapped\s+(?:in|inside)\s+(?:an?\s+)?(?:elevator|lift|room|closet|bunker|cave|car|submarine|novel|book|mystery)|behind\s+the\s+wheel\s+of\s+(?:a\s+)?car|circling\s+you\s+in\s+the\s+open\s+ocean|breaks?\s+into\s+your\s+house|crashes?\s+through\s+your\s+roof|chased\s+by\b[^.?!]{0,40}\b(?:wolves|bear|predator)|stalks?\s+you|swarmed\s+by\b[^.?!]{0,40}\b(?:bees|wasps|hornets)|swallowed\s+(?:whole\s+)?by\s+(?:a\s+|an\s+)?(?:giant\s+)?whale|swallows?\s+you\s+whole|plummeting\s+from\s+(?:a\s+)?skyscraper|free[-\s]?falling\s+down\s+(?:the\s+side\s+of\s+)?(?:a\s+)?(?:massive\s+)?waterfall|trip\s+into\s+(?:a\s+)?(?:raging\s+)?volcano|sinking\s+into\s+(?:deep\s+)?quicksand|floating\s+in\s+deep\s+space|harassing\s+you\s+in\s+real\s+life)\b/i.test(
      low
    )
  ) {
    return true;
  }
  const startsAsPersonalIfScenario =
    /^(?:if\s+you(?:\s+(?:find\s+yourself|happen\s+to|are|get|trip|fall|sink|float|ever))?|if\s+your\s+(?:[a-z-]+\s+){1,2}[a-z-]+|if\s+(?:a|an)\s+(?:[a-z-]+\s+){1,3}(?:breaks?|begins?|starts?|charges?|swarms?|crashes?|stalks?|attacks?|chases?|swallows?|lands?|enters?|approaches?|appears?|stops?|gets?|tries?|wants?))\b/i.test(
      low
    );
  const hasSecondPersonDirective =
    /\b(?:do\s+not|don't|instead|simply|make\s+sure|never|pull\s+out\s+your|hand\s+them|demand\s+a|your)\b/i.test(
      low
    );
  return startsAsPersonalIfScenario && hasSecondPersonDirective;
}

export function classifyStoryArchetype(
  fullNarration: string,
  requestedMode?: StoryAdaptationMode
): StoryArchetype {
  if (requestedMode && requestedMode !== 'auto') {
    return requestedMode;
  }

  const text = (fullNarration || '').trim();
  const low = text.toLowerCase();

  const isHistorical =
    /\b(?:the\s+year\s+\d{3,4}|\d{3,4}\s+(?:brought|marked|saw|changed)|in\s+\d{3,4}(?:\s*ad|\s*bc)?|\d{1,2}(?:st|nd|rd|th)\s+century|world\s+war|apollo\s+11|magna\s+carta|library\s+of\s+alexandria|king\s+john|australian\s+military|nasa\s+launched|voyager|roman\s+empire|medieval|ancient\s+(?:rome|egypt|greece))\b/i.test(
      low
    );

  const isMystery =
    /\b(?:midnight\s+train|antique\s+shop|attic|haunted|ghost|curse|eerie|shadowy|creaked|whispered\s+from|phantom|vanished\s+without\s+a\s+trace|unexplained)\b/i.test(
      low
    );

  const isSecondPersonScenarioIf =
    /^(?:if\s+you(?:\s+(?:find\s+yourself|happen\s+to|are|get|trip|fall|sink|float|ever))?|if\s+your\s+(?:[a-z-]+\s+){1,2}[a-z-]+|if\s+(?:a|an)\s+(?:[a-z-]+\s+){1,3}(?:breaks?|begins?|starts?|charges?|swarms?|descends?|crashes?|stalks?|attacks?|chases?|swallows?|lands?|enters?|approaches?|appears?|is\s+hurtling|stops?|gets?|tries?|wants?))\b/i.test(
      low
    );

  const isWhatIf =
    isSecondPersonScenarioIf ||
    /\b(?:what\s+if|imagine\s+if|suppose\s+(?:that|one\s+day)|what\s+would\s+happen\s+if|what\s+happens\s+if|if\s+the\s+world|if\s+every\s+human|if\s+gravity|if\s+the\s+sun|if\s+everyone\s+on\s+earth|if\s+(?:an?\s+)?(?:alien|ufo|mothership|asteroid|meteor|comet)\b[^.!?]{0,60}\b(?:descends?|arrives?|hits?|strikes?|lands?|city|earth|world)|suddenly\s+stopped|went\s+completely\s+silent|disappeared\s+overnight)\b/i.test(
      low
    ) ||
    (!isHistorical &&
      !isMystery &&
      /\b(?:every\s+(?:phone|person|clock|light|screen|machine|ocean|tree|car)\s+on\s+earth|all\s+electricity\s+vanished|stopped\s+(?:spinning|ringing|ticking|breathing)\s+(?:at|for)|for\s+(?:just\s+)?(?:five|ten|sixty|24)\s+(?:seconds|minutes|hours)|gravity\s+(?:reversed|stopped|vanished)|the\s+sun\s+disappeared)\b/i.test(
        low
      ));

  const isPoeticFantasyNarrative =
    /\b(?:clockmaker|tailor|librarian|ghosts?|wizard|witch|dragon|fairy|kingdom|enchanted|magical|timepieces?|creatures?\s+of\s+the\s+deep|once\s+upon|lonely\s+asteroid|velvet\s+void|perpetual\s+night|time\s+is\s+liquid)\b/i.test(
      low
    );
  const hasPersonalFamilyNarrativeCues =
    /\b(?:my\s+(?:older\s+|younger\s+)?(?:cousin|brother|sister|mom|dad|mother|father|grandpa|grandma|grandfather|grandmother|uncle|aunt|friend|neighbor|wife|husband|son|daughter)|our\s+(?:late\s+)?(?:grandpa|grandma|grandfather|grandmother|family|parents)|yesterday\s+(?:afternoon|morning|evening)|i\s+(?:walked|ran|sat|stood)\s+(?:into|onto|down)\b)\b/i.test(
      low
    );
  const hasExplicitScienceExplainerSignal =
    /\b(?:inside\s+(?:your|the)\s+(?:body|stomach|heart|lungs?)|eardrum|vocal\s+cords?|esophagus|arter(?:y|ies)|bloodstream|neurons?|nervous\s+system|cells?|bacteria|microbe|acidic|ph\s+level|moisture\s+content|digest(?:ion|ive)|ribcage|oxygen\s+levels?|g-force|atmospheric\s+pressure|thermal\s+expansion|kinetic\s+energy|electron\s+configuration|atoms?|molecules?|particles?|chemical(?:ly)?\s+inert|cryptobiosis|waggle\s+dance|sensory\s+hairs?|how\s+(?:it|your\s+body|this)\s+works|happens\s+to\s+your\s+(?:body|brain|eyes|heart|lungs)|photosynthe[a-z]+)\b/i.test(
      low
    );
  const isScienceAnatomy =
    hasExplicitScienceExplainerSignal ||
    (!hasPersonalFamilyNarrativeCues &&
      /\b(?:inside\s+(?:your|the)\s+brain|skulls?|brains?|spine)\b/i.test(low)) ||
    (!isPoeticFantasyNarrative && !hasPersonalFamilyNarrativeCues && /\bbioluminescen[a-z]*\b/i.test(low));

  const isListicle =
    /\b(?:top\s+\d+|\d+\s+(?:things|facts|reasons|ways|secrets|mistakes)|number\s+(?:one|two|three|1|2|3)|here\s+are\s+\d+|facts?\s+you\s+didn'?t\s+know|nobody\s+tells\s+you|most\s+people\s+don'?t\s+(?:know|realize)|99%\s+of\s+people|how\s+long\s+would\s+you\s+survive)\b/i.test(
      low
    );

  if (isSecondPersonScenarioIf && !isHistorical) return 'what_if_speculative';
  if (isScienceAnatomy && !isHistorical) return 'science_anatomy_explainer';
  if (isWhatIf && !isHistorical) return 'what_if_speculative';
  if (isScienceAnatomy) return 'science_anatomy_explainer';
  if (isListicle && !isHistorical) return 'listicle_fact_shorts';
  if (isHistorical) return 'historical_documentary';
  if (isMystery) return 'mystery_thriller';

  // Broad global/conceptual narration without dated history still adapts dynamically
  if (/\b(?:humanity|the\s+world|civilization|society|millions\s+of\s+people|every\s+human|around\s+the\s+globe)\b/i.test(low)) {
    return 'what_if_speculative';
  }
  return 'character_narrative';
}

export function hybridResolveArchetype(
  deterministicArchetype: StoryArchetype,
  llmArchetypeRaw: unknown,
  requestedMode?: StoryAdaptationMode,
  fullNarration?: string
): StoryArchetype {
  if (requestedMode && requestedMode !== 'auto') {
    return requestedMode;
  }
  const llmCandidate = typeof llmArchetypeRaw === 'string' ? (llmArchetypeRaw.trim() as StoryArchetype) : undefined;
  const llmValid = Boolean(llmCandidate && VALID_STORY_ARCHETYPES.has(llmCandidate));
  if (!llmValid || !llmCandidate) {
    return deterministicArchetype;
  }
  // Never let an LLM override hard-matched historical or mystery heuristics into generic modes,
  // and guard personal/absurdist character stories from upgrading to science_anatomy_explainer
  // unless the narration genuinely contains science/anatomy explainer terms.
  if (deterministicArchetype === 'character_narrative') {
    if (llmCandidate === 'science_anatomy_explainer' && fullNarration) {
      const hasRealScienceExplainer =
        /\b(?:inside\s+(?:your|the)\s+(?:body|stomach|heart|lungs?|brain)|eardrum|vocal\s+cords?|esophagus|arter(?:y|ies)|bloodstream|neurons?|nervous\s+system|cells?|bacteria|microbe|acidic|ph\s+level|moisture\s+content|digest(?:ion|ive)|ribcage|oxygen\s+levels?|g-force|atmospheric\s+pressure|thermal\s+expansion|kinetic\s+energy|electron\s+configuration|atoms?|molecules?|particles?|chemical(?:ly)?\s+inert|cryptobiosis|waggle\s+dance|sensory\s+hairs?|how\s+(?:it|your\s+body|this)\s+works|happens\s+to\s+your\s+(?:body|brain|eyes|heart|lungs)|photosynthe[a-z]+|anatomy|cross[-\s]?section|mechanism)\b/i.test(
          fullNarration
        );
      if (!hasRealScienceExplainer) {
        return 'character_narrative';
      }
    }
    return llmCandidate;
  }
  if (
    isDynamicMultiLocationArchetype(deterministicArchetype) &&
    isDynamicMultiLocationArchetype(llmCandidate)
  ) {
    return llmCandidate;
  }
  return deterministicArchetype;
}

function stripNegatedAdaptationClauses(text: string): string {
  return (text || '').replace(
    /\b(?:not|never|no|without|instead\s+of|rather\s+than)\s+(?:a|an|the|any|about)?\s*[a-z-]+(?:\s+(?:or|nor)\s+(?:a|an|the|any)?\s*[a-z-]+){0,3}\b/gi,
    ' '
  );
}

function inferMatchedEnvironmentTheme(text: string): string | undefined {
  const cleaned = stripNegatedAdaptationClauses(text);
  for (const rule of ENVIRONMENT_CUE_RULES) {
    if (rule.rx.test(cleaned)) return rule.theme;
  }
  return undefined;
}

function inferSettingThemeForText(text: string, fallbackIdx: number, storyContext?: string): string {
  const matched = inferMatchedEnvironmentTheme(text);
  if (matched) return matched;
  if (storyContext) {
    const contextMatched = inferMatchedEnvironmentTheme(storyContext);
    if (contextMatched) return contextMatched;
  }
  const rotatingFallbacks = [
    'City Crosswalk / Public Square',
    'Subway Transit Platform',
    'Neighborhood Street / Storefront',
    'Park Canopy / Outdoor Walkway',
    'Quiet Interior Room / Window',
    'Elevated Rooftop / Horizon Overlook',
  ];
  return rotatingFallbacks[fallbackIdx % rotatingFallbacks.length];
}

function extractVisualMetaphors(text: string): string[] {
  const cleaned = stripNegatedAdaptationClauses(text);
  const hints: string[] = [];
  for (const item of INVISIBLE_CONCEPT_METAPHORS) {
    if (item.rx.test(cleaned)) {
      hints.push(item.cue);
    }
  }
  return hints;
}

export function analyzeStoryAdaptation(
  plannedScenes: AdapterSceneInput[],
  req?: Pick<GenerateStoryRequest, 'storyMode' | 'loopEndingToHook'>
): StoryAdaptationProfile {
  const fullNarration = plannedScenes.map((s) => s.narratorLine || '').join(' ');
  const archetype = classifyStoryArchetype(fullNarration, req?.storyMode);
  const archetypeLabel = ARCHETYPE_LABELS[archetype];
  const confinedSingleSetting = isConfinedSingleSettingStory(fullNarration);
  const domesticCueMatches =
    fullNarration.match(
      /\b(?:wake\s+up|bedroom|kitchen|driveway|office|cubicle|desk|chair|couch|sofa|bed|alarm\s+clock|coffee|mug|sandwich|lunch|garage|shirt|shower|spoon|nightstand|study|hallway|apartment|fridge|microwave|toast|breakfast|dinner)\b/gi
    ) || [];
  const hasGlobalOrCosmicScale =
    /\b(?:across\s+the\s+world|around\s+the\s+globe|humanity|civilization|every\s+city|every\s+human|millions\s+of\s+people|the\s+entire\s+planet|earth'?s?\s+(?:axis|orbit|surface|atmosphere)|orbit|asteroid|black\s+hole|solar|galaxy|ocean|glacier|desert|extinction)\b/i.test(
      fullNarration
    );
  const isGroundedDomesticScenario =
    new Set(domesticCueMatches.map((m) => m.toLowerCase())).size >= 3 && !hasGlobalOrCosmicScale;
  const usesZackDPatterns =
    isDynamicMultiLocationArchetype(archetype) && !confinedSingleSetting && !isGroundedDomesticScenario;

  const isMultiLocationDynamic =
    !confinedSingleSetting &&
    !isGroundedDomesticScenario &&
    (usesZackDPatterns ||
      (/\b(?:across\s+the\s+world|around\s+the\s+globe|humanity|every\s+city|different\s+places)\b/i.test(
        fullNarration
      ) &&
        plannedScenes.length >= 4));

  const allowsBeatLocationCutaways =
    usesZackDPatterns && !confinedSingleSetting && !isGroundedDomesticScenario;
  const loopEndingToHook = Boolean(req?.loopEndingToHook);

  const targetMinDistinctLocations = isMultiLocationDynamic
    ? Math.min(plannedScenes.length, Math.max(4, Math.min(8, Math.ceil(plannedScenes.length * 0.65))))
    : Math.min(plannedScenes.length, 2);

  const scenePlans: SceneAdaptationPlan[] = plannedScenes.map((sc, sIdx) => {
    const line = sc.narratorLine || '';
    const isFirstScene = sIdx === 0;
    const isLastScene = sIdx === plannedScenes.length - 1;
    const suggestedSettingTheme = inferSettingThemeForText(line, sIdx, fullNarration);
    const visualMetaphorHints = extractVisualMetaphors(line);

    const hasContrastClause =
      /\b(?:and\s+(?:music|the\s+rhythm|intense)|instead\s+of|not\s+an?\s+[^,]+but|while\s+|versus|compared\s+to)\b/i.test(
        line
      );

    const beats: BeatAdaptationPlan[] = (sc.beats || []).map((b, bIdx) => {
      const span = b.textSpan || '';
      const matchedBeatTheme = inferMatchedEnvironmentTheme(span);
      const spanTheme = matchedBeatTheme || suggestedSettingTheme;
      let pattern: ZackDVisualPattern = 'narrative_continuity';
      let scaleTier: ScaleTier = 'everyman_reaction';
      let preferCutawayLocation = false;
      const isFinalStoryBeat = isLastScene && bIdx === (sc.beats?.length || 1) - 1;
      const hasExplicitMacroCue =
        /\b(?:ear|eardrum|vocal|throat|heart|lung|brain|blood|tongue|baleen|arter(?:y|ies)|veins?|weighs|tons?\s+of\s+krill|size\s+of|atom|molecule|cell|bacteria|microbe|microscopic|ph\s+level|acidic|moisture|vibration|ripple|raindrop|strings?|needle|gears?|pupil|iris|nerve|skin|bone|micro|close|tiny|detail)\b/i.test(
          span
        );

      if (usesZackDPatterns) {
        if (isFirstScene && bIdx === 0) {
          pattern = 'cold_open_anomaly';
          scaleTier = 'global_scale';
        } else if (isFinalStoryBeat) {
          pattern = loopEndingToHook ? 'loop_bridge_to_hook' : 'payoff_revelation_frame';
          scaleTier = 'loop_payoff';
        } else if (
          hasExplicitMacroCue ||
          (archetype === 'science_anatomy_explainer' && bIdx > 0 && bIdx % 2 === 1 && !matchedBeatTheme)
        ) {
          pattern = 'macro_mechanism_cutaway';
          scaleTier = 'macro_xray_cutaway';
          preferCutawayLocation = Boolean(
            matchedBeatTheme &&
              matchedBeatTheme !== suggestedSettingTheme &&
              (hasExplicitMacroCue || !isFirstScene || bIdx >= 2)
          );
        } else if (
          /\b(?:world|earth|humanity|globe|city|cities|skyline|everyone|millions|everywhere|all\s+over)\b/i.test(
            span
          )
        ) {
          pattern = 'wide_world_scale';
          scaleTier = 'global_scale';
        } else if (
          allowsBeatLocationCutaways &&
          bIdx > 0 &&
          ((hasContrastClause && (!isFirstScene || bIdx >= 2)) ||
            Boolean(matchedBeatTheme && matchedBeatTheme !== suggestedSettingTheme && (!isFirstScene || bIdx >= 2)))
        ) {
          pattern = 'contrast_environment_cut';
          scaleTier = 'contrast_environment';
          preferCutawayLocation = true;
        } else {
          pattern = 'everyman_reaction';
          scaleTier = 'everyman_reaction';
        }
      } else {
        if (loopEndingToHook && isFinalStoryBeat) {
          pattern = 'loop_bridge_to_hook';
          scaleTier = 'loop_payoff';
        }
      }

      const beatMetaphors = extractVisualMetaphors(span);
      return {
        sceneIndex: sc.index,
        beatIndex: b.beatIndex,
        pattern,
        scaleTier,
        ...(beatMetaphors[0] ? { visualMetaphorHint: beatMetaphors[0] } : {}),
        suggestedEnvironmentCue: spanTheme,
        preferCutawayLocation,
      };
    });

    return {
      sceneIndex: sc.index,
      suggestedSettingTheme,
      visualMetaphorHints,
      allowBeatCutaways: allowsBeatLocationCutaways && (hasContrastClause || beats.some((b) => b.preferCutawayLocation)),
      beats,
    };
  });

  const summary = isMultiLocationDynamic
    ? `${archetypeLabel} · Dynamic Multi-Location (${targetMinDistinctLocations}+ environments, Zack D. / Faceless visual cutaways)`
    : `${archetypeLabel} · Continuity-Locked`;

  return {
    archetype,
    archetypeLabel,
    isMultiLocationDynamic,
    allowsBeatLocationCutaways,
    targetMinDistinctLocations,
    usesZackDPatterns,
    loopEndingToHook,
    summary,
    scenePlans,
  };
}

export function buildStoryBibleAdaptationDirective(
  profile: StoryAdaptationProfile,
  plannedScenes: AdapterSceneInput[]
): string {
  const sceneGuide = profile.scenePlans
    .map((sp, idx) => {
      const sc = plannedScenes[idx];
      const metaphorNote =
        sp.visualMetaphorHints.length > 0 ? ` | Visual approach: ${sp.visualMetaphorHints[0]}` : '';
      return `  * Scene ${sp.sceneIndex} ("${(sc?.narratorLine || '').slice(0, 90)}"): Suggested setting zone = ${sp.suggestedSettingTheme}${metaphorNote}`;
    })
    .join('\n');

  if (!profile.isMultiLocationDynamic) {
    const hasCompartmentOrJourney = plannedScenes.some((s) =>
      /\b(?:hidden\s+compartment|alcove|recess|secret\s+panel|inside,\s+a\s+single|trekked|desert|mountains?|icy\s+peak)\b/i.test(
        s.narratorLine || ''
      )
    );
    return `STORY ADAPTER PROFILE: ${profile.summary}. Set archetype to "${profile.archetype}" unless the story clearly belongs to another archetype. Follow strict location/time/era continuity from the narration.${
      hasCompartmentOrJourney
        ? `\n- SETTING EXPANSION & SPATIAL ANTECEDENTS: Create distinct locations[] entries for every terrain stage or newly opened sub-zone implied by the script (e.g. both "Hidden Wall Compartment" and the main chamber when narration reveals an alcove and later says "Inside, ..."; or transitional lower slopes/approaches between distant horizons and peaks) so subsequent "Inside," beats stage objects INSIDE that newly revealed space rather than the center of the room.\n- SCENE-BY-SCENE SETTING & SPATIAL GUIDE:\n${sceneGuide}`
        : ''
    }`;
  }

  return `SMART STORY ADAPTER — ${profile.summary}:
- ARCHETYPE CLASSIFICATION: Populate top-level "archetype" (e.g. "${profile.archetype}") and populate "sceneEnvironments" mapping every sceneIndex to its distinct locationId and scaleTier.
- MULTI-ENVIRONMENT EXPANSION (CRITICAL): Do NOT trap this story in only 1 or 2 locations! Create AT LEAST ${profile.targetMinDistinctLocations} distinct, concrete locations in locations[] (plus cutaway macro/cross-section/secondary zones when narration shifts concepts) so the storyboard travels across varied real-world environments just like Zack D. Films and top faceless channels.
- SUBJECT-PART & SCALE COMPARISONS (CRITICAL): Whenever narration compares a specific organ/part/quantity ("The tongue of a blue whale weighs as much as an entire elephant", "hearts the size of a bumper car", "four tons of krill"), register dedicated props for BOTH the isolated part/organ (e.g., "Whale Tongue", "Whale Heart", "Balance Scale") AND the comparison object. Stage the isolated organ directly on the scale/comparison beat rather than showing the whole unbroken exterior animal, and keep external skin/tail locks OUT of internal anatomical cross-section beats.
- COSMIC / PLANETARY / MACRO SCALE LOCATIONS & CAST-FREE BEATS: Whenever narration mentions cosmic, orbital, planetary, tidal, axial-tilt, climate-wide, or microscopic/anatomical forces (Earth, Moon, Sun, gravity, orbit, ocean basins, cells, arteries, organs), create dedicated global/orbital/cutaway locations in locations[] (e.g. "Orbital Earth Vista", "Global Ocean Basin", "Internal Anatomy Cross Section") and keep castIds = [] (empty) on pure planetary/mechanism/internal-organ beatLedger[] entries instead of forcing a human observer into outer space or external full-animal traits into internal artery cutaways.
- ADAPTIVE CUTAWAYS & VISUAL METAPHORS: When a sentence introduces a contrast or second phenomenon ("people stopped speaking AND music vanished", "sway of trees AND rain against windows"), create distinct settings for BOTH halves (e.g., Busy Street / Subway Platform + Concert Stage / Studio; Wind-Swept Park Trees + Rain-Streaked Apartment Window) and assign varied locationId values across whereabouts[] and beatLedger[].
- ABSTRACT / INVISIBLE CONCEPTS: Never fall back to repetitive static figures standing in the same plaza. Translate invisible concepts (silence, sound, panic, communication, biology, gravity, time) into concrete physical visuals, scale shifts (orbital/global vista -> human reaction -> macro/cross-section cutaway), and contrasting environments.
- SCENE-BY-SCENE ENVIRONMENT MAP:
${sceneGuide}`;
}

export function buildBeatPatternDirective(
  plan?: BeatAdaptationPlan,
  openingHookReference?: string
): string {
  if (!plan || plan.pattern === 'narrative_continuity') return '';
  switch (plan.pattern) {
    case 'cold_open_anomaly':
      return ' [ZACK-D HOOK: Cold-open anomaly - immediate striking scale/paradox visual caught mid-action with foreground depth, zero generic filler]';
    case 'wide_world_scale':
      return ' [SCALE SHIFT: Wide global/city-wide environmental scale with foreground/background parallax depth showing collective impact]';
    case 'macro_mechanism_cutaway':
      return ' [ZACK-D CUTAWAY: Macro/cross-section/physical-detail plunge showing exact cause-and-effect mechanism or sensory physics]';
    case 'contrast_environment_cut':
      return ` [CUTAWAY LOCATION: Jump to contrasting environment (${plan.suggestedEnvironmentCue || 'distinct setting'}) with distinct scale and silhouette clarity matching this beat phrase]`;
    case 'everyman_reaction':
      return ' [EVERYMAN REACTION: Grounded human physical reaction with concrete micro-expression, anchored eye gaze, and silhouette-clear posture]';
    case 'payoff_revelation_frame':
      return ' [PAYOFF FRAME: Memorable closing visual revelation with decisive framing echoing the opening premise]';
    case 'loop_bridge_to_hook':
      return ` [LOOP BRIDGE TO HOOK: Echo Scene 1 Beat 1 visual symmetry and motif${openingHookReference ? ` (${openingHookReference.slice(0, 70)})` : ''} so the ending loops seamlessly back into the cold open]`;
    default:
      return '';
  }
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'into', 'onto', 'that', 'this', 'they', 'their',
  'what', 'when', 'where', 'which', 'were', 'was', 'are', 'had', 'has', 'have', 'not',
  'but', 'one', 'day', 'soon', 'then', 'only', 'against', 'through', 'between', 'across',
]);

function extractContentTokens(text: string): string[] {
  return Array.from(
    new Set(
      (text || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !STOPWORDS.has(w))
    )
  );
}

const SEMANTIC_ENV_GROUPS: Array<{ textRx: RegExp; locRx: RegExp }> = [
  { textRx: /\b(?:moon|earth|planet|orbit|axis|tilt|wobble|gravity|sun|solar|lunar|cosmic|cosmos|space|starlight|eclipse)\b/i, locRx: /\b(?:orbit|orbital|cosmic|cosmos|space|planet|planetary|earth|lunar|moon|observatory|void|horizon)\b/i },
  { textRx: /\b(?:tide|tides|shore|shoreline|coast|coastal|beach|sand|ocean|sea|wave|waves|harbor)\b/i, locRx: /\b(?:shore|shoreline|coast|coastal|beach|ocean|sea|harbor|bay|waterfront|tide|cove)\b/i },
  { textRx: /\b(?:desert|arid|stagnant|scorch|scorching|barren|drought|cracked\s+earth|heatwave)\b/i, locRx: /\b(?:arid|desert|wilderness|barren|wasteland|dune|dust|canyon|badlands)\b/i },
  { textRx: /\b(?:ice\s+age|ice|glacier|glacial|frozen|freeze|frost|snow|arctic|blizzard)\b/i, locRx: /\b(?:ice|glacier|glacial|frozen|arctic|tundra|snow|frost)\b/i },
  { textRx: /\b(?:music|guitar|instrument|concert|stage|song|radio|speaker|piano|violin)\b/i, locRx: /\b(?:concert|stage|music|studio|theater|hall|auditorium|alley|busk|band)\b/i },
  { textRx: /\b(?:tree|trees|sway|leaves|forest|park|wind|breeze|woods|seasons?|temperate)\b/i, locRx: /\b(?:park|forest|tree|grove|garden|avenue|woods|courtyard|hill|temperate)\b/i },
  { textRx: /\b(?:rain|window|windows|glass|droplet|indoor|home|apartment)\b/i, locRx: /\b(?:window|apartment|room|house|home|interior|study|cafe|loft)\b/i },
  { textRx: /\b(?:panic|crowd|traffic|commut|city|world|street|people|walk|lamp|storefront|sidewalk)\b/i, locRx: /\b(?:street|crosswalk|intersection|subway|station|platform|plaza|city|square|market|downtown|urban)\b/i },
  { textRx: /\b(?:hand|gesture|sign|eye\s*contact|communicat|cafe|talk|meet)\b/i, locRx: /\b(?:cafe|coffee|diner|station|corridor|gallery|classroom|hall|plaza|street|room)\b/i },
  { textRx: /\b(?:soul|revelation|understood|peace|quiet|hear|horizon|sky)\b/i, locRx: /\b(?:rooftop|overlook|bridge|promenade|waterfront|hill|observatory|horizon|terrace)\b/i },
  { textRx: /\b(?:research|lab|climate|monitor|screen|data|telemetry|scientist|hub)\b/i, locRx: /\b(?:lab|laboratory|research|hub|observatory|station|control|console|center|climate)\b/i },
  { textRx: /\b(?:diplomac[a-z]*|hierarch[a-z]*|government|civic|institution|treaty|court|law|order|society|public)\b/i, locRx: /\b(?:plaza|civic|square|street|building|steps|podium|courthouse|capitol|hall|district|monument|crosswalk)\b/i },
  { textRx: /\b(?:heart|lung|brain|ear|eardrum|throat|vocal|organ|artery|arteries|vein|veins|tongue|baleen|cell|blood|bone|body|bacteria|microbe|moisture|acidic|ph)\b/i, locRx: /\b(?:anatomy|body|cutaway|macro|organ|ear|throat|heart|lab|medical|microscop|chemical|surface|honey)\b/i },
  { textRx: /\b(?:grocery|supermarket|store|aisle|shelf|shelves|buy|shopper|honey\s+jar)\b/i, locRx: /\b(?:grocery|supermarket|store|aisle|shop|market|shelf|pantry|counter)\b/i },
  { textRx: /\b(?:archaeolog|tomb|tombs|cave|egypt|egyptian|pharaoh|pyramid|hieroglyph|ruins|earthenware|clay\s+pot|thousand\s+years)\b/i, locRx: /\b(?:tomb|cave|crypt|ruin|archaeolog|temple|excavat|egypt|chamber|catacomb|cavern)\b/i },
  { textRx: /\b(?:hidden\s+compartment|wall\s+recess|alcove|inside,\s+a\s+single|velvet\s+pedestal)\b/i, locRx: /\b(?:compartment|alcove|recess|niche|wall|chamber)\b/i },
  { textRx: /\b(?:soup|bowl|diner|spoon|tip|coin|meal|finish\s+the\s+bowl|delicious)\b/i, locRx: /\b(?:diner|table|dining|cafe|booth)\b/i },
  { textRx: /\b(?:interview|napkin|culinary\s+preferences)\b/i, locRx: /\b(?:interview|booth|desk|napkin)\b/i },
  { textRx: /\b(?:squirrel|acorn|nuts?|oak|canopy|burying|inventory|spreadsheet|clipboard|branch)\b/i, locRx: /\b(?:park|forest|oak|canopy|woods|tree)\b/i },
];

const GENERIC_LOCATION_SCORE_TOKENS = new Set([
  'surface', 'surfaces', 'edge', 'edges', 'shape', 'shapes', 'white', 'black', 'grey', 'gray',
  'soft', 'dense', 'open', 'space', 'ground', 'floor', 'floors', 'wall', 'walls', 'water',
  'light', 'line', 'lines', 'texture', 'textures', 'small', 'large', 'flat', 'smooth', 'rough',
]);

export function scoreLocationForText(loc: StoryBibleLocation, text: string): number {
  const locText = `${loc.name} ${loc.visualLock} ${(loc.fixedElements || []).join(' ')}`.toLowerCase();
  const textLow = (text || '').toLowerCase();
  let score = 0;

  if (textLow.includes(loc.name.toLowerCase())) {
    score += 12;
  }

  const textTokens = extractContentTokens(textLow);
  for (const tok of textTokens) {
    const stem = tok.length >= 4 && !tok.endsWith('ss') ? tok.replace(/s$/, '') : tok;
    if (locText.includes(tok) || (stem !== tok && new RegExp(`\\b${stem}\\b`, 'i').test(locText))) {
      score += GENERIC_LOCATION_SCORE_TOKENS.has(tok) || GENERIC_LOCATION_SCORE_TOKENS.has(stem) ? 1 : 3;
    }
  }

  for (const grp of SEMANTIC_ENV_GROUPS) {
    if (grp.textRx.test(textLow) && grp.locRx.test(locText)) {
      score += 6;
    }
  }

  return score;
}

export function selectSmartDynamicLocation(params: {
  locations: StoryBibleLocation[];
  text: string;
  sceneSide?: 'inside' | 'outside';
  preferredLocationId?: string;
  recentlyUsedLocationIds: string[];
  allUsedLocationIds: Set<string>;
  preferFreshLocation: boolean;
  inferIsExterior: (loc: StoryBibleLocation) => boolean;
}): StoryBibleLocation | undefined {
  const {
    locations,
    text,
    sceneSide,
    preferredLocationId,
    recentlyUsedLocationIds,
    allUsedLocationIds,
    preferFreshLocation,
    inferIsExterior,
  } = params;

  if (!locations || locations.length === 0) return undefined;

  const sidePool = sceneSide
    ? locations.filter((l) => (sceneSide === 'outside' ? inferIsExterior(l) : !inferIsExterior(l)))
    : locations;
  const pool = sidePool.length > 0 ? sidePool : locations;

  const lastLocId = recentlyUsedLocationIds[recentlyUsedLocationIds.length - 1];

  const textAllowsOrbital = isOrbitalOrCosmicTextAppropriate(text);
  const nonOrbitalPool = pool.filter((l) => !isOrbitalOrCosmicLocationName(l.name));
  const effectivePool = !textAllowsOrbital && nonOrbitalPool.length > 0 ? nonOrbitalPool : pool;

  const maxRawScore = Math.max(0, ...effectivePool.map((loc) => scoreLocationForText(loc, text)));

  const scored = effectivePool.map((loc, idx) => {
    const isOrbitalLoc = isOrbitalOrCosmicLocationName(loc.name);
    const rawScore = scoreLocationForText(loc, text);
    let score = rawScore;
    if (isOrbitalLoc && !textAllowsOrbital) {
      score -= 20;
    }
    if (/\b(?:diplomac[a-z]*|hierarch[a-z]*|government|treaty|institution|geopolitic[a-z]*|nation(?:s|al)?|scramble|instability)\b/i.test(text)) {
      if (/\b(?:crosswalk|cafe|coffee|apartment|bedroom|kitchen)\b/i.test(loc.name)) {
        score -= 8;
      }
      if (/\b(?:plaza|civic|square|monument|steps|hall|podium|capitol|summit|overlook|rooftop|control|grid)\b/i.test(loc.name)) {
        score += 6;
      }
    }
    if (/\b(?:habitat|forest|wilderness|nature|trees?|park|clear(?:ing|ed)|excavat|quarry|squirrel|acorn|oak|canopy)\b/i.test(text)) {
      if (/\b(?:crosswalk|subway|platform|street\s+market)\b/i.test(loc.name)) {
        score -= 7;
      }
      if (/\b(?:park|forest|canopy|oak|woods|clearing|meadow|hill|outpost|frontier|ridge)\b/i.test(loc.name)) {
        score += 7;
      }
    }
    if (/\b(?:soup|bowl|your\s+soup|finish\s+the\s+bowl|diner)\b/i.test(text)) {
      if (/\b(?:kitchen\s+counter|interview\s+booth)\b/i.test(loc.name)) {
        score -= 6;
      }
      if (/\b(?:diner\s+table|dining\s+table|table)\b/i.test(loc.name)) {
        score += 8;
      }
    }
    if (preferredLocationId && loc.id === preferredLocationId) {
      if (!isOrbitalLoc || textAllowsOrbital) {
        score += 4;
      }
    }
    if (preferFreshLocation) {
      const strongTextMatchExists = maxRawScore >= 6;
      const anyTextMatchExists = maxRawScore >= 3;
      if (!allUsedLocationIds.has(loc.id) && (!isOrbitalLoc || textAllowsOrbital)) {
        score += rawScore > 0 ? 8 : !anyTextMatchExists ? 8 : strongTextMatchExists ? 0 : 2;
      } else if (allUsedLocationIds.has(loc.id) && effectivePool.length > 2) {
        score -= rawScore >= 3 ? 1 : 3;
      }
      if (loc.id === lastLocId && effectivePool.length > 1) {
        score -= rawScore >= 3 ? 2 : 7;
      } else if (recentlyUsedLocationIds.slice(-2).includes(loc.id) && effectivePool.length > 2) {
        score -= rawScore >= 3 ? 1 : 4;
      }
    }
    return { loc, score, idx };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored[0]?.loc;
}

export function buildBibleSummaryForAdapter(bible: StoryBible): string {
  const locs = (bible.locations || []).map((l) => l.name).join(', ');
  return `${bible.archetype || 'character_narrative'} | locations (${bible.locations?.length || 0}): ${locs}`;
}
