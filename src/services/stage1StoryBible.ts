/**
 * Stage 1: Story Bible (Structured Narrative Architecture)
 * Generates an authoritative Story Bible over the entire narrative:
 * canonical cast, threat look, locations, recurring motifs, causal chain,
 * figurative referents, withheld elements, forbidden anachronisms,
 * world style, and explicit assumptions.
 */

import { StoryBible, AiProvider, GeminiModelQuality, VisualStyleFamily } from '../types';
import { getCachedStoryBible, setCachedStoryBible } from './bibleCache';
import { sanitizeAudioFromLighting, stripTransientExpressionsAndPoses } from './beatProgressionEngine';
import { classifyVisualStyleFamily } from './promptCompiler';
import { executeGeminiSchemaCall, executeJsonLlmCall } from './unifiedAiService';
import { validateStoryBibleWithZod } from './pipelineSchemas';

export const STORY_BIBLE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    cast: {
      type: 'ARRAY',
      description: 'Named or primary characters strictly grounded in story text, including all dual-era or parallel variants',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING', description: 'Unique identifier, e.g. traveler, father_thomas, boy, young_milo' },
          role: { type: 'STRING', description: 'Narrative role, e.g. Priest, lone messenger' },
          visualLock: {
            type: 'STRING',
            description: 'Dense 60 to 80 word complete physical anchor: silhouette/build, face/headgear, layered outerwear, repeating surface patterns/trim, secondary straps/gear, footwear, and material finish',
          },
          permanentAnatomy: {
            type: 'STRING',
            description: 'Immutable age, build, facial geometry, eyes/visor, hair texture/color, skin or surface material',
          },
          eraWardrobe: {
            type: 'STRING',
            description: 'Period-accurate outerwear layers, fasteners, carried gear, belts, and footwear',
          },
          surfacePatterns: {
            type: 'STRING',
            description: 'Specific repeating weaves, geometric motifs, wear marks, rivets, trim borders, and material finishes',
          },
          blockingDefault: {
            type: 'STRING',
            description: 'Default spatial role in group shots (e.g. walks ahead at front leading the caravan)',
          },
        },
        required: ['id', 'role', 'visualLock'],
      },
    },
    threat: {
      type: 'OBJECT',
      description: 'Antagonist, monster, or hostile presence look',
      properties: {
        canonicalLook: { type: 'STRING', description: 'Single consistent physical description' },
        allowedVariants: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Permitted variations by narrative stage',
        },
      },
      required: ['canonicalLook', 'allowedVariants'],
    },
    locations: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING', description: 'Identifier, e.g. church_nave, churchyard_trench' },
          visualLock: {
            type: 'STRING',
            description: 'Dense 60 to 80 word environment anchor covering terrain/architecture geometry, repeating surface textures/patterns, foreground props, and horizon landmarks',
          },
          spatialPlacement: {
            type: 'STRING',
            description: '3D layout of doorways, furniture, or horizon landmarks relative to camera and characters',
          },
          surfacePatterns: {
            type: 'STRING',
            description: 'Repeating ground, wall, foliage, or material textures/patterns (e.g. ridged mesh sand ripples, mosaic mirror bevels)',
          },
          stateTimeline: {
            type: 'ARRAY',
            description: 'How this location physically evolves across story phases (e.g. intact -> cracked -> flooded)',
            items: {
              type: 'OBJECT',
              properties: {
                phase: { type: 'STRING' },
                stateDescription: { type: 'STRING' },
              },
              required: ['phase', 'stateDescription'],
            },
          },
        },
        required: ['id', 'visualLock'],
      },
    },
    motifs: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          description: { type: 'STRING' },
        },
        required: ['id', 'description'],
      },
    },
    events: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description: 'Ordered chronological causal chain of story events',
    },
    referents: {
      type: 'ARRAY',
      description: 'Concrete mappings for figurative or abstract phrases',
      items: {
        type: 'OBJECT',
        properties: {
          phrase: { type: 'STRING', description: 'The spoken figurative phrase' },
          concreteEntity: { type: 'STRING', description: 'The concrete story-world object it refers to' },
          visualDepiction: { type: 'STRING', description: 'Exact picture that visualizes this referent' },
        },
        required: ['phrase', 'concreteEntity', 'visualDepiction'],
      },
    },
    withheld: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description: 'Elements the narration deliberately hides; prompts must show only effects/reactions, never the cause',
    },
    forbidden: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description: 'Invented characters, unstated weapons, vortexes, and era anachronisms forbidden in prompts',
    },
    worldStyle: {
      type: 'STRING',
      description: 'Single medium only matching requested visual style, palette, natural light words, mood, max 40 words',
    },
    styleFamily: {
      type: 'STRING',
      enum: ['photoreal', 'stylized_3d', 'stop_motion', 'illustration_2d', 'minimalist_flat'],
      description: 'Native rendering family for the worldStyle',
    },
    spatialMap: {
      type: 'STRING',
      description: 'Concise layout connecting key locations, sightlines, and directional orientation in the world',
    },
    lightingArc: {
      type: 'ARRAY',
      description: 'Ordered progression of time-of-day and natural atmospheric lighting across story acts (zero Kelvin numbers)',
      items: {
        type: 'OBJECT',
        properties: {
          phase: { type: 'STRING', description: 'Story act or phase, e.g. Opening, Midpoint, Climax' },
          timeOfDay: { type: 'STRING', description: 'e.g. Dusk, Rainy midnight, Cold dawn' },
          lightingDescription: {
            type: 'STRING',
            description: 'Purely visual natural lighting words only (no sound/audio words like hum/buzz and no Kelvin numbers), e.g. cold slate moonlight against dim amber desk lamp glow',
          },
        },
        required: ['phase', 'timeOfDay', 'lightingDescription'],
      },
    },
    parallelCast: {
      type: 'ARRAY',
      description: 'Links connecting dual-era, childhood flashback, or parallel versions of the same character',
      items: {
        type: 'OBJECT',
        properties: {
          sourceId: { type: 'STRING', description: 'Primary cast ID' },
          parallelId: { type: 'STRING', description: 'Alternate age/era cast ID (must ALSO appear in cast[])' },
          continuityBridge: {
            type: 'STRING',
            description: 'Shared immutable trait linking both versions (e.g. same crooked nose bridge and copper braid color)',
          },
        },
        required: ['sourceId', 'parallelId', 'continuityBridge'],
      },
    },
    assumptions: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description: 'Explicit list of assumptions made where the story was silent',
    },
    thumbnailHook: {
      type: 'OBJECT',
      description: 'High-CTR YouTube cover thumbnail blueprint tailored specifically to this story',
      properties: {
        heroMoment: { type: 'STRING', description: 'One concise visual line showing the central peak conflict of this story' },
        expression: { type: 'STRING', description: 'Intense facial expression of the lead subject' },
        hookText: { type: 'STRING', description: 'Bold 2 to 4 word ALL CAPS curiosity headline grounded in THIS story' },
        alternateHooks: { type: 'ARRAY', items: { type: 'STRING' } },
      },
    },
  },
  required: [
    'cast',
    'threat',
    'locations',
    'motifs',
    'events',
    'referents',
    'withheld',
    'forbidden',
    'worldStyle',
    'assumptions',
  ],
};

function normalizeStoryBibleResult(rawBible: StoryBible, characterStyle?: string): StoryBible {
  const bible = validateStoryBibleWithZod(rawBible);
  const inferredFamily: VisualStyleFamily = characterStyle?.trim()
    ? classifyVisualStyleFamily(characterStyle)
    : bible.styleFamily || classifyVisualStyleFamily(bible.worldStyle);

  const existingIds = new Set((bible.cast || []).map((c) => c.id.toLowerCase()));
  const normalizedCast = [...(bible.cast || [])];

  if (Array.isArray(bible.parallelCast)) {
    for (const pair of bible.parallelCast) {
      if (pair?.parallelId && !existingIds.has(pair.parallelId.toLowerCase())) {
        const source = normalizedCast.find((c) => c.id.toLowerCase() === (pair.sourceId || '').toLowerCase());
        normalizedCast.push({
          id: pair.parallelId,
          role: source ? `${source.role} (alternate phase)` : 'Alternate character variant',
          visualLock: pair.continuityBridge || source?.visualLock || 'Consistent facial features across timeline',
          permanentAnatomy: pair.continuityBridge || source?.permanentAnatomy,
          surfacePatterns: source?.surfacePatterns,
        });
        existingIds.add(pair.parallelId.toLowerCase());
      }
    }
  }

  const sanitizeStaticBlueprintText = (txt?: string): string | undefined => {
    if (!txt || !txt.trim()) return txt;
    return stripTransientExpressionsAndPoses(txt)
      .replace(/\b(?:and\s+)?stiff,?\s*robotic\s+movement\s+posture\b/gi, 'and rigid geometric proportions')
      .replace(/\bmovement\s+posture\b/gi, 'geometric proportions')
      .replace(/\bThe\s+entire\s+character\s+model\s+features\s+/gi, '')
      .replace(/\bFootwear\s+consists\s+of\s+/gi, '')
      .replace(/\bflickering,?\s+/gi, 'still-lit ')
      .replace(/\bthat\s+pulse\s+in\s+time\s+with\s+(?:the\s+)?[a-z0-9-]+\b/gi, 'glowing in rhythmic stepped bands')
      .replace(/\bpuls(?:ing|e)\s+in\s+time\b/gi, 'glowing steadily')
      .replace(/\s{2,}/g, ' ')
      .replace(/,\s*,+/g, ',')
      .trim();
  };

  const sanitizedWorldStyle = (bible.worldStyle || '')
    .replace(
      /(?:,\s*|\s+)?\b(?:throughout|inside|within|across)\s+(?:the\s+)?(?:cramped\s+|dark\s+|rusted\s+|flooded\s+|industrial\s+|metal\s+)?(?:cabin|room|bedroom|corridor|basement|attic|chamber|hallway|house|submersible|submarine|vessel|cockpit|bridge|cave|tunnel|alley|shop|kitchen|office)(?:\s+interior)?\b/gi,
      ''
    )
    .replace(/\bwith\s+jittery,?\s*(?:untextured\s+)?movement\b/gi, 'with jagged untextured polygon facets')
    .replace(/\bjittery,?\s*(?:untextured\s+)?movement\b/gi, 'jagged untextured polygon facets')
    .replace(/\bpuls(?:ing|es?)\s+in\s+time\b/gi, 'glowing steadily')
    .replace(/,\s*,+/g, ',')
    .replace(/,\s*\./g, '.')
    .replace(/\s{2,}/g, ' ')
    .trim();

  const sanitizedThreat = bible.threat
    ? {
        ...bible.threat,
        canonicalLook: (bible.threat.canonicalLook || '')
          .replace(/\b(?:and\s+)?metallic\s+groaning\s+(?:sounds?|noises?|creaks?|echoes?)\b/gi, 'and strained warping metal plates')
          .replace(/\b(?:and\s+)?groaning\s+(?:sounds?|noises?|creaks?|echoes?)\b/gi, 'and warped metal seams')
          .replace(/\b(?:loud|deafening|eerie)\s+(?:sounds?|noises?|roars?|screeches?)\b/gi, 'stark physical disturbance')
          .replace(/\s{2,}/g, ' ')
          .trim(),
      }
    : bible.threat;

  const cleanedCast = normalizedCast.map((c) => {
    const stripped = sanitizeStaticBlueprintText(c.visualLock || '');
    return {
      ...c,
      visualLock: stripped || c.visualLock,
      permanentAnatomy: sanitizeStaticBlueprintText(c.permanentAnatomy),
      eraWardrobe: sanitizeStaticBlueprintText(c.eraWardrobe),
      surfacePatterns: sanitizeStaticBlueprintText(c.surfacePatterns),
    };
  });

  const cleanedLocations = (bible.locations || []).map((loc) => ({
    ...loc,
    visualLock: sanitizeStaticBlueprintText(loc.visualLock) || loc.visualLock,
    surfacePatterns: sanitizeStaticBlueprintText(loc.surfacePatterns),
    spatialPlacement: sanitizeStaticBlueprintText(loc.spatialPlacement),
  }));

  const cleanedLightingArc = Array.isArray(bible.lightingArc)
    ? bible.lightingArc.map((lp) => ({
        ...lp,
        lightingDescription: sanitizeAudioFromLighting(lp.lightingDescription || '', false) || lp.lightingDescription,
      }))
    : bible.lightingArc;

  return {
    ...bible,
    threat: sanitizedThreat,
    worldStyle: sanitizedWorldStyle || bible.worldStyle,
    cast: cleanedCast,
    locations: cleanedLocations,
    lightingArc: cleanedLightingArc,
    styleFamily: inferredFamily,
  };
}

export async function stage1GenerateStoryBible(
  narration: string,
  authorNotes: string | undefined,
  apiKey: string,
  modelQuality: GeminiModelQuality = 'standard',
  userSignal?: AbortSignal,
  onStatusMessage?: (msg: string) => void,
  provider: AiProvider = 'gemini',
  groqModel?: string,
  characterStyle?: string
): Promise<StoryBible> {
  // Check session cache first (hash of narration + NOTES block + requested visual style)
  const cached = getCachedStoryBible(narration, authorNotes, characterStyle);
  if (cached) {
    if (onStatusMessage) {
      onStatusMessage('Reusing cached Story Bible for this narrative...');
    }
    return normalizeStoryBibleResult(cached, characterStyle);
  }

  const requestedStyleFamily = characterStyle?.trim()
    ? classifyVisualStyleFamily(characterStyle)
    : undefined;

  const styleDirective = characterStyle?.trim()
    ? `REQUESTED VISUAL STYLE (STRICT LOCK): "${characterStyle.trim()}" (Style family: ${requestedStyleFamily}). Honor this exact medium and texture across worldStyle and cast materials. Do NOT force live-action camera lenses onto stylized/clay/2D/minimalist styles.`
    : `VISUAL STYLE: Choose ONE cohesive medium fitting the story (photographic film look, stylized 3D, stop-motion, 2D illustration, or minimalist flat - never mix conflicting mediums).`;

  const prompt = `You are an expert film director and master story architect.
Analyze the following narrative and create an authoritative STORY BIBLE.

${authorNotes ? `AUTHOR NOTES (CANON):\n${authorNotes}\n` : ''}${styleDirective}

FULL STORY NARRATION:
"""
${narration}
"""

RULES FOR THE STORY BIBLE:
1. CAST (60-80 WORD BLUEPRINT PER SUBJECT): Extract EVERY named person, creature/spirit, parent/relative, caravan/beast group, AND distinct child/adult age variant mentioned in the text as separate entries. Make "visualLock" a concrete 60 to 80 word blueprint covering: silhouette/build, head/face/hood/eyes, outerwear fabric weaves and repeating surface patterns/trim borders, belts/straps/props/solar hardware, lower garments/footwear, and material finish. Also populate "permanentAnatomy", "eraWardrobe", "surfacePatterns", and "blockingDefault" (e.g. "walks ahead at the head of the column leading the beasts"). Keep locks strictly physical, static, and scene-neutral (NEVER embed movement words like "movement posture", temporary poses, or scene-specific gaze targets). Never invent unstated wings or extra limbs.
2. PARALLEL CAST: If a character appears across different ages, flashbacks, or parallel states, link them in "parallelCast" (sourceId, parallelId, continuityBridge) AND include BOTH IDs inside "cast".
3. THREAT: Define one canonical strictly VISUAL/PHYSICAL description ONLY if an explicit antagonist, monster, or active hazard exists in the narration (otherwise set canonicalLook to "none" and allowedVariants to []; NEVER invent creeping darkness, corruption, or monsters when none exist). ZERO audio, sound, groaning, or noise words. Kept strictly separate from global art style.
4. LOCATIONS & PATTERNS (60-80 WORD BLUEPRINT PER SETTING): Extract real environments with a dense 60 to 80 word "visualLock" covering macro terrain/architecture geometry, repeating surface textures/patterns ("surfacePatterns", e.g. ridged triangular sand ripples, hexagonal crystalline bevels), foreground props, and horizon landmarks ("spatialPlacement"), plus "stateTimeline" showing how each location physically evolves. Use strictly static light descriptions (never "flickering" or "pulse in time with sonar"). Summarize overall geography in "spatialMap".
5. MOTIFS & REFERENTS: List recurring physical props in "motifs". For every figurative, hyperbolic, or abstract statement, map it in "referents" to the concrete story-world entity/object it depicts.
6. WITHHELD & FORBIDDEN: Identify mysteries the narration deliberately conceals in "withheld" (prompts must show only physical effects/reactions, never the hidden cause). List forbidden anachronisms or unstated invented tropes in "forbidden".
7. LIGHTING ARC (CONTINUITY LOCK): Define 1 cohesive phase if the story is a single continuous moment/sentence in one time of day, or 2 to 4 sequential phases ONLY when time genuinely passes or location shifts indoors/outdoors. Use strictly natural descriptive lighting words ("harsh top-down white light", "cold grey twilight"). ZERO Kelvin numbers and ZERO em dashes.
8. WORLD STYLE & FAMILY: Set "worldStyle" to a single coherent still-render medium matching the requested style, palette, surface texture, and mood (under 40 words), and set "styleFamily" accurately. NEVER use motion/animation phrases like "jittery movement" in "worldStyle", and NEVER embed single-scene room clauses like "throughout the cabin interior" inside "worldStyle".
9. ASSUMPTIONS & THUMBNAIL HOOK: Record every gap-filling assumption. Populate "thumbnailHook" with a crisp, story-specific peak heroMoment, intense expression, 2-to-4 word ALL CAPS hookText (never generic like "THE UNTOLD STORY"), and 2 alternateHooks.

Output valid JSON matching the schema without em dashes.`;

  let bible: StoryBible;

  if (provider === 'groq') {
    const groqSchemaSkeleton = `

EXACT REQUIRED JSON STRUCTURE (use these exact camelCase keys):
{
  "cast": [
    {
      "id": "lead_character",
      "role": "Short narrative role",
      "visualLock": "60 to 80 word static physical anchor covering build, face, outerwear, repeating patterns, carried gear, footwear, material finish",
      "permanentAnatomy": "Immutable age, build, facial geometry, eyes, hair, skin/surface material",
      "eraWardrobe": "Period-accurate outerwear, fasteners, belts, carried gear, footwear",
      "surfacePatterns": "Specific repeating weaves, wear marks, trim borders, material finishes",
      "blockingDefault": "Default spatial position in group shots"
    }
  ],
  "threat": {
    "canonicalLook": "Single visual/physical threat description or 'none'",
    "allowedVariants": ["Optional stage variants or empty array"]
  },
  "locations": [
    {
      "id": "primary_location",
      "visualLock": "60 to 80 word environment anchor covering terrain/architecture, textures, props, horizon landmarks",
      "spatialPlacement": "3D spatial layout of doorways, props, and landmarks",
      "surfacePatterns": "Repeating ground, wall, foliage, or material textures",
      "stateTimeline": [{ "phase": "Opening", "stateDescription": "Physical condition in this phase" }]
    }
  ],
  "motifs": [{ "id": "motif_id", "description": "Recurring physical prop description" }],
  "events": ["Ordered chronological story events"],
  "referents": [{ "phrase": "figurative phrase", "concreteEntity": "real story object", "visualDepiction": "concrete image" }],
  "withheld": ["Hidden elements whose cause must not be shown"],
  "forbidden": ["Forbidden anachronisms or invented elements"],
  "worldStyle": "Single coherent still-render medium, palette, light words, mood (<40 words)",
  "styleFamily": "photoreal | stylized_3d | stop_motion | illustration_2d | minimalist_flat",
  "spatialMap": "Concise spatial connection between locations",
  "lightingArc": [{ "phase": "Opening", "timeOfDay": "Dusk", "lightingDescription": "Natural visual lighting words only" }],
  "parallelCast": [{ "sourceId": "adult_id", "parallelId": "young_id", "continuityBridge": "Shared immutable visual trait" }],
  "assumptions": ["Explicit assumptions where story was silent"],
  "thumbnailHook": {
    "heroMoment": "Peak conflict visual line",
    "expression": "Lead subject expression",
    "hookText": "2 TO 4 WORD ALL CAPS HOOK",
    "alternateHooks": ["ALT HOOK ONE", "ALT HOOK TWO"]
  }
}`;

    bible = await executeJsonLlmCall<StoryBible>({
      provider: 'groq',
      apiKey,
      systemPrompt: 'You are an expert film director and master story architect. Analyze the narrative and create an authoritative STORY BIBLE. Output valid JSON without em dashes.',
      userPrompt: `${prompt}${groqSchemaSkeleton}`,
      modelQuality,
      groqModel,
      userSignal,
      onStatusMessage,
      temperature: 0.2,
    });
  } else {
    bible = (await executeGeminiSchemaCall<StoryBible>({
      apiKey,
      prompt,
      modelQuality,
      responseSchema: STORY_BIBLE_SCHEMA,
      temperature: 0.2,
      thinkingLevel: 'minimal',
      errorContext: 'Story Bible generation',
      userSignal,
      onRetryMessage: (attempt, _max, delayMs) => {
        if (onStatusMessage) {
          onStatusMessage(`Analyzing story architecture (Attempt ${attempt}/4, waiting ${Math.round(delayMs / 1000)}s)...`);
        }
      },
    })) as StoryBible;
  }

  const normalizedBible = normalizeStoryBibleResult(bible, characterStyle);
  setCachedStoryBible(narration, authorNotes, normalizedBible, characterStyle);
  return normalizedBible;
}

