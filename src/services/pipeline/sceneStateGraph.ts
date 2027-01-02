import { Beat, StoryBibleCastMember, StoryBibleLocation, StoryBibleProp, StoryGenerationResult } from '../../types';

export type BeatZone = 'interior' | 'exterior' | 'diagram' | 'unknown';
export type LightingTemp = 'warm' | 'cool' | 'neutral' | 'unknown';
export type OverlayCueKind = 'quote' | 'note' | 'sign' | 'title_card';

export type SceneStateAnomalyCode =
  | 'location_whiplash'
  | 'zone_conflict'
  | 'lighting_flip'
  | 'wardrobe_drift'
  | 'camera_contradiction'
  | 'companion_prop_missing'
  | 'unquoted_overlay_hint';

export interface SceneStateAnomaly {
  code: SceneStateAnomalyCode;
  severity: 'warning' | 'error';
  message: string;
  sceneIndex: number;
  beatIndex: number;
}

export interface OverlayTextCue {
  sceneIndex: number;
  beatIndex: number;
  key: string;
  text: string;
  startSec: number;
  endSec: number;
  kind: OverlayCueKind;
  shotType?: string;
}

export interface BeatStateNode {
  sceneIndex: number;
  beatIndex: number;
  key: string;
  locationId?: string;
  locationName: string;
  zone: BeatZone;
  lighting: string;
  lightingTemp: LightingTemp;
  shotType?: string;
  cameraAngle?: string;
  castIds: string[];
  castNames: string[];
  propIds: string[];
  propNames: string[];
  wardrobeHints: Record<string, string[]>;
  overlayTexts: OverlayTextCue[];
  startSec: number;
  endSec: number;
  anomalies: SceneStateAnomaly[];
}

export interface SceneStateGraphSummary {
  totalBeats: number;
  totalScenes: number;
  locationSwitches: number;
  interiorCount: number;
  exteriorCount: number;
  diagramCount: number;
  anomalyCount: number;
  errorCount: number;
  warningCount: number;
  overlayCount: number;
}

export interface SceneStateGraph {
  nodes: BeatStateNode[];
  byKey: Record<string, BeatStateNode>;
  anomalies: SceneStateAnomaly[];
  overlayCues: OverlayTextCue[];
  summary: SceneStateGraphSummary;
}

const DIAGRAM_RE = /\b(cross[- ]section|diagram|cutaway|infographic|anatomical|schematic|labelled\s+chart|labeled\s+chart|blueprint)\b/i;
const INSERT_CUTAWAY_LOC_RE = /\b(microscopic|macro\s+view|cutaway|cross[- ]section|diagram|schematic|x-?ray|blueprint|window\s+view|lens\s+view|map\s+view|infographic|inset)\b/i;
export function isInsertOrCutawayLocation(locationName: string): boolean {
  return INSERT_CUTAWAY_LOC_RE.test((locationName || '').trim());
}
const INTERIOR_CUE_RE = /\b(living room|kitchen|bedroom|bathroom|hallway|foyer|parlor|office|basement|attic|garage|closet|corridor|lobby|studio|interior|inside the|indoor|dining room|stairwell)\b/i;
const EXTERIOR_CUE_RE = /\b(street|sidewalk|driveway|lawn|yard|porch|intersection|crossroads|park|alley|rooftop|curb|highway|road|field|forest|woods|beach|desert|plaza|courtyard|outside|exterior|open sky|suburban street)\b/i;

const INDOOR_ONLY_ANCHOR_RE = /\b(office chair|sofa|couch|bookshelf|bookcase|fireplace|kitchen counter|stove|oven|refrigerator|fridge|dining table|bathtub|shower stall|bedside|mattress|carpet)\b/i;
const WINDOW_OR_DISCARD_EXEMPT_RE = /\b(window|doorway|porch|curb|dumped|carried|dragged|discarded|thrown|left outside|yard sale|moving|looking out|through the glass)\b/i;
const EXTERIOR_ACTION_IN_INTERIOR_RE = /\b(suburban street|open sky|across the street|(?:street|road|city|traffic|busy|paved)\s+intersection|intersection\s+of\s+(?:the\s+|two\s+)?(?:streets?|roads?|avenues?|lanes?)|crossroads|down the sidewalk|middle of the road|on the driveway|wide exterior)\b/i;
const LOOKING_OUT_EXEMPT_RE = /\b(through the window|out the window|outside the window|window pane|windowpane|framed by the window|beyond the glass|viewed from inside)\b/i;

const WARM_LIGHT_RE = /\b(warm|golden|amber|sunset|sunrise|dusk|candle(?:light)?|lamplight|orange|tungsten|firelight|cozy|sunny|incandescent|ochre)\b/i;
const COOL_LIGHT_RE = /\b(cool|cold|blue|cyan|fluorescent|overcast|moonlight|neon|slate|clinical|storm(?:y)?|grey|gray|teal|icy|midnight)\b/i;
const NEUTRAL_LIGHT_RE = /\b(neutral|daylight|balanced|natural light|even light|soft white|diffuse)\b/i;
const LIGHTING_EVENT_EXEMPT_RE = /\b(lightning|flash|explosion|power outage|blackout|screen glow|headlight|siren|burst|flicker|emergenc(?:y|ies)|ignite|torch)\b/i;

const LOW_ANGLE_RE = /\b(low[- ]angle|worm'?s[- ]eye|looking up from below|shot from below)\b/i;
const HIGH_OVERHEAD_RE = /\b(overhead perspective|overhead shot|top[- ]down|bird'?s[- ]eye|directly overhead|from directly above|high[- ]angle overhead)\b/i;
const CLOSE_SHOT_RE = /\b(extreme close[- ]up|macro close[- ]up|close[- ]up)\b/i;
const WIDE_EST_RE = /\b(wide establishing|panoramic establishing|establishing wide)\b/i;

const LEASH_RE = /\bleash(?:ed|es)?\b/i;
const NO_LEASH_RE = /\b(unleashed|off[- ]leash|no leash|without a leash)\b/i;
const LEASH_COMPANION_RE = /\b(dog|puppy|hound|pup|cat|kitten|pet|vacuum|cleaner|creature|animal|beast|mummy|dracula|monster|wolf|fox|bear|goat|pig|robot)\b/i;

const TRANSITION_CUE_RE = /\b(meanwhile|outside|inside|later|across|back at|runs? to|walks? to|enters?|exits?|steps? out|heads? to|arrives?|spotted|cut to|switches? to|inside the|out onto)\b/i;

const GARMENT_BASE_NOUN_PATTERN =
  'vest|coat|jacket|cardigan|sweater|apron|hat|cap|helmet|scarf|cape|robe|gloves|boots|suit|shirt|hoodie|blouse|dress|blazer|overcoat|raincoat|trench';
const GARMENT_NOUN_RE = new RegExp(`^(?:[a-z]+-)*(${GARMENT_BASE_NOUN_PATTERN})$`, 'i');
const COLOR_SHADE_RE = /^(?:dark|light|bright|pale|deep|faded|muted|pastel|soft|washed|vivid|dusty|rich)$/i;
const COLOR_HUE_RE =
  /^(?:navy|red|blue|green|yellow|orange|purple|pink|black|white|grey|gray|brown|tan|beige|olive|maroon|crimson|teal|gold|golden|silver|mustard|burgundy|charcoal|cream|ivory|plaid|khaki|indigo|violet|amber|rust|coral|cyan|magenta|bronze|copper|ochre|slate|emerald|cobalt|scarlet|turquoise|lavender|mint|plum|sand|taupe|chestnut|espresso|mahogany|camel|sage|forest|denim|azure|royal|sky|midnight)$/i;
const GARMENT_CLAUSE_SPLIT_RE = /[,.;:()—–!?]+/;
const GARMENT_TOKEN_RE = /[A-Za-z][A-Za-z'-]*/g;
const GARMENT_COLOR_LOOKBACK_TOKENS = 5;

function extractGarmentBaseNoun(token: string): string | null {
  const clean = (token || '').toLowerCase().replace(/^['-]+|['-]+$/g, '');
  if (!clean) return null;
  const m = clean.match(GARMENT_NOUN_RE);
  return m ? m[1].toLowerCase() : null;
}

function matchColorHueToken(token: string): string | null {
  const clean = (token || '').toLowerCase().replace(/^['-]+|['-]+$/g, '');
  if (!clean) return null;
  if (COLOR_HUE_RE.test(clean)) return clean;
  if (clean.includes('-')) {
    const tail = clean.split('-').pop() || '';
    if (COLOR_HUE_RE.test(tail)) return tail;
  }
  return null;
}

function extractColorGarmentMatches(
  text: string
): Array<{ color: string; noun: string; raw: string }> {
  const results: Array<{ color: string; noun: string; raw: string }> = [];
  if (!text) return results;
  const clauses = text.split(GARMENT_CLAUSE_SPLIT_RE);
  for (const clause of clauses) {
    const tokens = clause.match(GARMENT_TOKEN_RE) || [];
    for (let i = 0; i < tokens.length; i++) {
      const noun = extractGarmentBaseNoun(tokens[i]);
      if (!noun) continue;
      const startIdx = Math.max(0, i - GARMENT_COLOR_LOOKBACK_TOKENS);
      let matchedColor: string | null = null;
      let matchedIdx = -1;
      for (let j = i - 1; j >= startIdx; j--) {
        const hue = matchColorHueToken(tokens[j]);
        if (hue) {
          matchedColor = hue;
          matchedIdx = j;
          break;
        }
      }
      if (!matchedColor) {
        for (let j = i - 1; j >= startIdx; j--) {
          const clean = tokens[j].toLowerCase();
          if (COLOR_SHADE_RE.test(clean)) {
            matchedColor = clean;
            matchedIdx = j;
            break;
          }
        }
      }
      if (matchedColor && matchedIdx >= 0) {
        const raw = tokens.slice(matchedIdx, i + 1).join(' ').toLowerCase();
        results.push({ color: matchedColor, noun, raw });
      }
    }
  }
  return results;
}

const NOTE_CONTEXT_RE = /\b(note|notes|letter|sticky|card|message|text(?:ed|s)?|writes?|wrote|written|writing|diary|journal|entr(?:y|ies)|reads?|slip|paper|label|envelope|memo|post-?it)\b/i;
const SIGN_CONTEXT_RE = /\b(sign|signs|banner|poster|plaque|headline|billboard|screen|chalkboard|marquee|board|labeled|labelled|neon)\b/i;
const QUOTED_TEXT_RE = /["“]([^"”\n]{2,90})["”]/g;

function normalizeKey(sceneIndex: number, beatIndex: number): string {
  return `S${sceneIndex}B${beatIndex}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function inferLightingTemp(lightingText: string): LightingTemp {
  const text = lightingText.trim();
  if (!text) return 'unknown';
  const hasWarm = WARM_LIGHT_RE.test(text);
  const hasCool = COOL_LIGHT_RE.test(text);
  if (hasWarm && !hasCool) return 'warm';
  if (hasCool && !hasWarm) return 'cool';
  if (NEUTRAL_LIGHT_RE.test(text)) return 'neutral';
  if (hasWarm && hasCool) return 'neutral';
  return 'unknown';
}

function resolveLocation(
  beat: Beat,
  prompt: string,
  locations: StoryBibleLocation[],
  locationSheet: Record<string, string>
): { locationId?: string; locationName: string; locationType?: 'interior' | 'exterior' } {
  if (beat.locationId) {
    const found = locations.find((loc) => loc.id === beat.locationId);
    if (found) {
      return {
        locationId: found.id,
        locationName: found.name,
        locationType: found.locationType,
      };
    }
  }

  const lowerPrompt = prompt.toLowerCase();
  for (const loc of locations) {
    const name = loc.name.trim();
    if (name.length >= 3 && lowerPrompt.includes(name.toLowerCase())) {
      return {
        locationId: loc.id,
        locationName: name,
        locationType: loc.locationType,
      };
    }
  }

  for (const sheetName of Object.keys(locationSheet)) {
    const clean = sheetName.trim();
    if (clean.length >= 3 && lowerPrompt.includes(clean.toLowerCase())) {
      return {
        locationName: clean,
      };
    }
  }

  const atMatch = prompt.match(/\b(?:at|inside|in)\s+(?:the\s+)?([A-Z][A-Za-z0-9' -]{2,36}?)(?:,|\.|;|\s+with\b|\s+under\b|\s+during\b)/);
  if (atMatch?.[1]) {
    const candidate = atMatch[1].trim();
    if (!/^(Wide|Medium|Close|Extreme|Soft|Warm|Cool|Low|High|Day|Night|Morning|Evening|Overcast)/i.test(candidate)) {
      return { locationName: candidate };
    }
  }

  return { locationName: 'Unspecified' };
}

function inferZone(
  beat: Beat,
  locationName: string,
  locationType: 'interior' | 'exterior' | undefined,
  prompt: string
): BeatZone {
  if (DIAGRAM_RE.test(prompt) || DIAGRAM_RE.test(locationName)) {
    return 'diagram';
  }
  const hasExplicitInsideHeader = /\b(?:Inside|In)\s+(?:the\s+)?[A-Z][A-Za-z0-9' -]{1,36}\b/.test(
    prompt.slice(0, 120)
  );
  const locInterior = INTERIOR_CUE_RE.test(locationName);
  const locExterior = EXTERIOR_CUE_RE.test(locationName);
  if (locationType === 'interior') return 'interior';
  if (locationType === 'exterior') return 'exterior';
  if (hasExplicitInsideHeader && locInterior && !locExterior) return 'interior';
  if (locInterior && !locExterior) return 'interior';
  if (locExterior && !locInterior) return 'exterior';
  if (beat.view === 'interior') return 'interior';
  if (beat.view === 'exterior') return 'exterior';

  const promptInterior = INTERIOR_CUE_RE.test(prompt);
  const promptExterior = EXTERIOR_CUE_RE.test(prompt);
  if (promptInterior && !promptExterior) return 'interior';
  if (promptExterior && !promptInterior) return 'exterior';

  return 'unknown';
}

function normalizeGarmentColorFamily(color: string): string {
  const c = (color || '').toLowerCase().trim();
  if (/^(?:navy|cobalt|azure|royal|sky|midnight|slate|denim)$/.test(c)) return 'blue';
  if (/^(?:crimson|maroon|burgundy|scarlet)$/.test(c)) return 'red';
  if (/^(?:charcoal|gray)$/.test(c)) return 'grey';
  if (/^(?:cream|ivory|off-white)$/.test(c)) return 'white';
  if (/^(?:tan|khaki)$/.test(c)) return 'beige';
  return c;
}

function resolveCast(
  beat: Beat,
  prompt: string,
  castMembers: StoryBibleCastMember[],
  characterSheet: Record<string, string>
): { castIds: string[]; castNames: string[] } {
  const castIds: string[] = [];
  const castNames: string[] = [];
  const seenNames = new Set<string>();

  if (Array.isArray(beat.castIds) && beat.castIds.length > 0) {
    for (const id of beat.castIds) {
      const member = castMembers.find((c) => c.id === id);
      if (member) {
        castIds.push(member.id);
        if (!seenNames.has(member.name.toLowerCase())) {
          castNames.push(member.name);
          seenNames.add(member.name.toLowerCase());
        }
      }
    }
  }

  // Mask compound furniture nouns like "student desks" and non-cast Details entries so location locks never register cast members
  const actionPartForCast = (prompt || '').split(/\bDetails:\s*/i)[0] || '';
  const castMatchText = actionPartForCast.replace(/\bstudent\s+desks?\b/gi, 'wooden desks');
  for (const member of castMembers) {
    if (seenNames.has(member.name.toLowerCase())) continue;
    const nameRe = new RegExp(`\\b${escapeRegExp(member.name)}\\b`, 'i');
    if (nameRe.test(castMatchText)) {
      castIds.push(member.id);
      castNames.push(member.name);
      seenNames.add(member.name.toLowerCase());
    }
  }

  if (castNames.length === 0) {
    for (const sheetName of Object.keys(characterSheet)) {
      const clean = sheetName.trim();
      if (clean.length < 2 || seenNames.has(clean.toLowerCase())) continue;
      const nameRe = new RegExp(`\\b${escapeRegExp(clean)}\\b`, 'i');
      if (nameRe.test(castMatchText)) {
        castNames.push(clean);
        seenNames.add(clean.toLowerCase());
      }
    }
  }

  return { castIds, castNames };
}

function resolveProps(
  beat: Beat,
  prompt: string,
  props: StoryBibleProp[]
): { propIds: string[]; propNames: string[] } {
  const propIds: string[] = [];
  const propNames: string[] = [];
  const seenIds = new Set<string>();
  const visible = new Set(beat.visibleIds || []);

  for (const prop of props) {
    const matchedById = visible.has(prop.id);
    const nameRe = prop.name.trim().length >= 3
      ? new RegExp(`\\b${escapeRegExp(prop.name.trim())}\\b`, 'i')
      : null;
    const matchedByName = nameRe ? nameRe.test(prompt) : false;

    if ((matchedById || matchedByName) && !seenIds.has(prop.id)) {
      seenIds.add(prop.id);
      propIds.push(prop.id);
      propNames.push(prop.name);
    }
  }

  return { propIds, propNames };
}

function extractWardrobeHints(prompt: string, castNames: string[]): Record<string, string[]> {
  const hints: Record<string, string[]> = {};
  for (const castName of castNames) {
    const patterns: RegExp[] = [new RegExp(`\\b${escapeRegExp(castName)}\\b`, 'gi')];
    const stemMatch = castName.match(/^([A-Za-z][A-Za-z'-]{2,})\s+[A-Z]$/);
    if (stemMatch) {
      const stem = stemMatch[1];
      const otherSharesStem = castNames.some(
        (other) => other !== castName && other.toLowerCase().startsWith(`${stem.toLowerCase()} `)
      );
      if (!otherSharesStem) {
        patterns.push(new RegExp(`\\b${escapeRegExp(stem)}\\b(?!\\s+[A-Z]\\b)`, 'gi'));
      }
    }
    const found: string[] = [];
    const seen = new Set<string>();
    for (const re of patterns) {
      let match: RegExpExecArray | null;
      while ((match = re.exec(prompt)) !== null) {
        const windowText = prompt.slice(match.index, Math.min(prompt.length, match.index + castName.length + 140));
        const garmentMatches = extractColorGarmentMatches(windowText);
        for (const gm of garmentMatches) {
          const token = gm.raw;
          if (!seen.has(token)) {
            seen.add(token);
            found.push(token);
          }
        }
      }
    }
    if (found.length > 0) {
      hints[castName] = found;
    }
  }
  return hints;
}

function extractOverlaysFromText(
  sourceText: string,
  sceneIndex: number,
  beatIndex: number,
  startSec: number,
  endSec: number,
  shotType?: string
): OverlayTextCue[] {
  const cues: OverlayTextCue[] = [];
  const seen = new Set<string>();
  const key = normalizeKey(sceneIndex, beatIndex);

  QUOTED_TEXT_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = QUOTED_TEXT_RE.exec(sourceText)) !== null) {
    const raw = (match[1] || '').trim().replace(/[,.;:]+$/, '').trim();
    if (raw.length < 2) continue;
    const lower = raw.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);

    const ctxStart = Math.max(0, match.index - 45);
    const ctxEnd = Math.min(sourceText.length, match.index + match[0].length + 45);
    const context = sourceText.slice(ctxStart, ctxEnd);

    const isSingleLowerWord = !/\s/.test(raw) && /^[a-z]+$/.test(raw);
    const hasExplicitLabelCue = /\b(?:reads?|reading|labeled|labelled|saying|says|titled|written|scrawled|printed)\s*$/i.test(
      sourceText.slice(Math.max(0, match.index - 20), match.index)
    );
    if (isSingleLowerWord && !hasExplicitLabelCue) continue;
    let kind: OverlayCueKind = 'quote';
    if (NOTE_CONTEXT_RE.test(context)) {
      kind = 'note';
    } else if (SIGN_CONTEXT_RE.test(context)) {
      kind = 'sign';
    }

    cues.push({
      sceneIndex,
      beatIndex,
      key,
      text: raw,
      startSec,
      endSec,
      kind,
      shotType,
    });
  }

  return cues;
}

function parseGarmentParts(token: string): { color: string; noun: string } | null {
  const parts = token.trim().split(/\s+/);
  if (parts.length < 2) return null;
  const noun = extractGarmentBaseNoun(parts[parts.length - 1]);
  if (!noun) return null;
  const startIdx = Math.max(0, parts.length - 1 - GARMENT_COLOR_LOOKBACK_TOKENS);
  let color: string | null = null;
  for (let i = parts.length - 2; i >= startIdx; i--) {
    const hue = matchColorHueToken(parts[i]);
    if (hue) {
      color = hue;
      break;
    }
  }
  if (!color) {
    for (let i = parts.length - 2; i >= startIdx; i--) {
      const clean = parts[i].toLowerCase().replace(/^['-]+|['-]+$/g, '');
      if (COLOR_SHADE_RE.test(clean)) {
        color = clean;
        break;
      }
    }
  }
  if (!color) return null;
  return { color, noun };
}

function isWideShot(shotType?: string): boolean {
  if (!shotType) return false;
  return /\bwide\b/i.test(shotType);
}

function isCloseShot(shotType?: string): boolean {
  if (!shotType) return false;
  return /\b(close[- ]up|extreme close[- ]up|macro)\b/i.test(shotType);
}

export function buildSceneStateGraph(result: StoryGenerationResult): SceneStateGraph {
  const isVideo = result.generationMode === 'video';
  const castMembers = result.storyBible?.cast || [];
  const locations = result.storyBible?.locations || [];
  const props = result.storyBible?.props || [];
  const characterSheet = result.characterSheet || {};
  const locationSheet = result.locationSheet || {};

  const nodes: BeatStateNode[] = [];
  const byKey: Record<string, BeatStateNode> = {};
  const anomalies: SceneStateAnomaly[] = [];
  const overlayCues: OverlayTextCue[] = [];

  let cursorSec = 0;
  let locationSwitches = 0;
  let interiorCount = 0;
  let exteriorCount = 0;
  let diagramCount = 0;

  const pushAnomaly = (node: BeatStateNode, anomaly: SceneStateAnomaly) => {
    node.anomalies.push(anomaly);
    anomalies.push(anomaly);
  };

  for (const scene of result.scenes || []) {
    const beats: Beat[] =
      Array.isArray(scene.beats) && scene.beats.length > 0
        ? scene.beats
        : [
            {
              beatIndex: 1,
              textSpan: scene.narratorLine || '',
              imagePrompt: '',
              estimatedSeconds: scene.estimatedSeconds || 2,
            },
          ];

    const sceneNodes: BeatStateNode[] = [];
    const seenLocationsInScene: string[] = [];

    for (const beat of beats) {
      const prompt = (beat.imagePrompt || '').trim();
      const textSpan = (beat.textSpan || '').trim();
      const rawDuration = isVideo
        ? result.targetVideoDuration || scene.estimatedSeconds || beat.estimatedSeconds || 5
        : beat.estimatedSeconds || 1.5;
      const duration = Math.max(0.2, Number(rawDuration) || 1.5);
      const startSec = Math.round(cursorSec * 1000) / 1000;
      const endSec = Math.round((cursorSec + duration) * 1000) / 1000;
      cursorSec = endSec;

      const key = normalizeKey(scene.index, beat.beatIndex);
      const { locationId, locationName, locationType } = resolveLocation(beat, prompt, locations, locationSheet);
      const zone = inferZone(beat, locationName, locationType, prompt);
      const lighting = (beat.lighting || scene.lightingState || '').trim();
      const lightingTemp = inferLightingTemp(lighting || prompt);
      const { castIds, castNames } = resolveCast(beat, prompt, castMembers, characterSheet);
      const { propIds, propNames } = resolveProps(beat, prompt, props);
      const wardrobeHints = extractWardrobeHints(prompt, castNames);

      const overlaySource = textSpan || (beats.length === 1 ? scene.narratorLine || '' : '');
      const beatOverlays = extractOverlaysFromText(
        overlaySource,
        scene.index,
        beat.beatIndex,
        startSec,
        endSec,
        beat.shotType
      );
      const cleanYearStamp = (beat.yearStamp || '').trim();
      if (cleanYearStamp) {
        beatOverlays.unshift({
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
          key,
          text: cleanYearStamp,
          startSec,
          endSec,
          kind: 'title_card',
          shotType: beat.shotType,
        });
      }

      if (zone === 'interior') interiorCount++;
      else if (zone === 'exterior') exteriorCount++;
      else if (zone === 'diagram') diagramCount++;

      const node: BeatStateNode = {
        sceneIndex: scene.index,
        beatIndex: beat.beatIndex,
        key,
        locationId,
        locationName,
        zone,
        lighting,
        lightingTemp,
        shotType: beat.shotType,
        cameraAngle: beat.cameraAngle,
        castIds,
        castNames,
        propIds,
        propNames,
        wardrobeHints,
        overlayTexts: beatOverlays,
        startSec,
        endSec,
        anomalies: [],
      };

      // Single-beat anomaly checks
      const promptForPhysicalIndoorCheck = prompt
        .replace(
          /\b[\w\s'-]{2,40}\b(?:icon|sign|screen|display|poster|hologram|symbol|bubble|projection|emblem)\b:\s*[^.\n]+/gi,
          ' '
        )
        .replace(
          /\b(?:wireframe|thought\s+bubble|hologram|icon|image|outline|silhouette|projection)\s+(?:of|containing|showing|displaying)\b[^.,;\n]{0,70}/gi,
          ' '
        )
        .replace(/\b(?:oven|stove|dryer|exhaust)\s+vents?\b|\bfireplace\s+chimneys?\b/gi, ' ');
      if (
        zone === 'exterior' &&
        INDOOR_ONLY_ANCHOR_RE.test(promptForPhysicalIndoorCheck) &&
        !WINDOW_OR_DISCARD_EXEMPT_RE.test(promptForPhysicalIndoorCheck)
      ) {
        pushAnomaly(node, {
          code: 'zone_conflict',
          severity: 'error',
          message: `Indoor prop/furniture placed in exterior location (${locationName}).`,
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
        });
      } else if (
        zone === 'interior' &&
        EXTERIOR_ACTION_IN_INTERIOR_RE.test(prompt) &&
        !LOOKING_OUT_EXEMPT_RE.test(prompt)
      ) {
        pushAnomaly(node, {
          code: 'zone_conflict',
          severity: 'error',
          message: `Exterior framing described while beat is tagged interior (${locationName}).`,
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
        });
      }

      const cameraCombined = `${beat.cameraAngle || ''} ${prompt}`;
      const stripDirectionalLightingPhrases = (text: string): string =>
        text
          .replace(
            /\b(?:top[\s-]*down|overhead|high[\s-]*angle|low[\s-]*angle|from\s+(?:directly\s+)?(?:above|below))\b(?:\s+[a-z0-9-]+){0,4}\s+\b(?:light|lighting|daylight|sunlight|moonlight|starlight|sun|glow|glare|beams?|lamps?|lanterns?|fluorescents?|fixtures?|illumination)\b/gi,
            ''
          )
          .replace(
            /\b(?:sunlight|daylight|moonlight|starlight|fluorescent(?:\s+tubes?)?|lanterns?|lights?|lighting|lamps?|beams?|glare|glow|fixture|sky)\b[^.;,]{0,40}\b(?:directly\s+overhead|from\s+directly\s+above|top[\s-]*down)\b/gi,
            ''
          );
      const cameraWithoutLighting = stripDirectionalLightingPhrases(cameraCombined);
      if (LOW_ANGLE_RE.test(cameraWithoutLighting) && HIGH_OVERHEAD_RE.test(cameraWithoutLighting)) {
        pushAnomaly(node, {
          code: 'camera_contradiction',
          severity: 'error',
          message: 'Conflicting low-angle and overhead camera instructions in the same beat.',
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
        });
      } else if (
        beat.shotType &&
        CLOSE_SHOT_RE.test(beat.shotType) &&
        WIDE_EST_RE.test(prompt)
      ) {
        pushAnomaly(node, {
          code: 'camera_contradiction',
          severity: 'warning',
          message: `Shot type "${beat.shotType}" conflicts with wide establishing framing in prompt.`,
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
        });
      }

      if (LEASH_RE.test(prompt) && !NO_LEASH_RE.test(prompt) && !LEASH_COMPANION_RE.test(prompt)) {
        pushAnomaly(node, {
          code: 'companion_prop_missing',
          severity: 'warning',
          message: 'Leash appears in frame without a clear pulled subject (pet, creature, or object).',
          sceneIndex: scene.index,
          beatIndex: beat.beatIndex,
        });
      }

      for (const cue of beatOverlays) {
        overlayCues.push(cue);
        if ((cue.kind === 'note' || cue.kind === 'sign') && isWideShot(beat.shotType)) {
          pushAnomaly(node, {
            code: 'unquoted_overlay_hint',
            severity: 'warning',
            message: `Quoted ${cue.kind} "${cue.text}" on a wide shot — use the overlay export track for crisp text.`,
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
          });
        }
      }

      // Track cross-beat transitions inside the same scene
      const locToken = locationId || (locationName !== 'Unspecified' ? locationName.toLowerCase() : '');
      const prevNode = sceneNodes[sceneNodes.length - 1];
      if (prevNode) {
        const prevLocToken =
          prevNode.locationId || (prevNode.locationName !== 'Unspecified' ? prevNode.locationName.toLowerCase() : '');
        if (locToken && prevLocToken && locToken !== prevLocToken) {
          locationSwitches++;
          const isCutawayTransition =
            isInsertOrCutawayLocation(locationName) || isInsertOrCutawayLocation(prevNode.locationName);
          const registeredLocIds = new Set(locations.map((l) => l.id).filter(Boolean));
          const isPrevRegistered = Boolean(prevNode.locationId && registeredLocIds.has(prevNode.locationId));
          const isCurRegistered = Boolean(locationId && registeredLocIds.has(locationId));
          const isPingPong = seenLocationsInScene.includes(locToken);
          const hasTransition = TRANSITION_CUE_RE.test(`${scene.narratorLine || ''} ${textSpan}`);
          const isSingleRegisteredCutaway = isPingPong && locationSwitches <= 2 && isPrevRegistered && isCurRegistered;
          const isRapidPingPong = isPingPong && locationSwitches >= 3;
          const isUnregisteredHop = !isCutawayTransition && (prevNode.locationId ? !isPrevRegistered : false);
          if (!isCutawayTransition && !isSingleRegisteredCutaway && (isRapidPingPong || isUnregisteredHop || (!isPingPong && !hasTransition))) {
            pushAnomaly(node, {
              code: 'location_whiplash',
              severity: isRapidPingPong || isUnregisteredHop ? 'error' : 'warning',
              message: isRapidPingPong
                ? `Location whiplash: rapidly ping-ponging back to ${locationName} inside Scene ${scene.index}.`
                : isUnregisteredHop
                  ? `Location whiplash: jumped through unregistered ${prevNode.locationName} inside Scene ${scene.index}.`
                  : `Mid-scene location shift from ${prevNode.locationName} to ${locationName} without a transition cue.`,
              sceneIndex: scene.index,
              beatIndex: beat.beatIndex,
            });
          }
        }

        if (
          locToken &&
          prevLocToken &&
          locToken === prevLocToken &&
          node.lightingTemp !== 'unknown' &&
          prevNode.lightingTemp !== 'unknown' &&
          node.lightingTemp !== 'neutral' &&
          prevNode.lightingTemp !== 'neutral' &&
          node.lightingTemp !== prevNode.lightingTemp &&
          !LIGHTING_EVENT_EXEMPT_RE.test(`${prompt} ${textSpan}`)
        ) {
          pushAnomaly(node, {
            code: 'lighting_flip',
            severity: 'warning',
            message: `Lighting flipped from ${prevNode.lightingTemp} to ${node.lightingTemp} in the same location.`,
            sceneIndex: scene.index,
            beatIndex: beat.beatIndex,
          });
        }

        // Wardrobe drift inside the same scene
        if (!isCloseShot(node.shotType) && !isCloseShot(prevNode.shotType)) {
          for (const castName of node.castNames) {
            const prevHints = prevNode.wardrobeHints[castName];
            const currHints = node.wardrobeHints[castName];
            if (!prevHints || !currHints || prevHints.length === 0 || currHints.length === 0) continue;

            const prevByNoun = new Map<string, string>();
            for (const token of prevHints) {
              const parsed = parseGarmentParts(token);
              if (parsed) prevByNoun.set(parsed.noun, parsed.color);
            }

            for (const token of currHints) {
              const parsed = parseGarmentParts(token);
              if (!parsed) continue;
              const priorColor = prevByNoun.get(parsed.noun);
              if (
                priorColor &&
                normalizeGarmentColorFamily(priorColor) !== normalizeGarmentColorFamily(parsed.color)
              ) {
                pushAnomaly(node, {
                  code: 'wardrobe_drift',
                  severity: 'warning',
                  message: `${castName}'s ${parsed.noun} shifted from ${priorColor} to ${parsed.color}.`,
                  sceneIndex: scene.index,
                  beatIndex: beat.beatIndex,
                });
              }
            }
          }
        }
      }

      if (locToken && (seenLocationsInScene.length === 0 || seenLocationsInScene[seenLocationsInScene.length - 1] !== locToken)) {
        seenLocationsInScene.push(locToken);
      }

      sceneNodes.push(node);
      nodes.push(node);
      byKey[key] = node;
    }

    // Recover quoted notes/signs/quotes split across consecutive beats in the same scene
    if (beats.length > 1 && scene.narratorLine) {
      const existingSceneTexts = new Set(
        sceneNodes.flatMap((n) => n.overlayTexts.map((c) => c.text.toLowerCase()))
      );
      const sceneLevelCues = extractOverlaysFromText(
        scene.narratorLine,
        scene.index,
        beats[0].beatIndex,
        sceneNodes[0]?.startSec ?? 0,
        sceneNodes[sceneNodes.length - 1]?.endSec ?? 0,
        sceneNodes[0]?.shotType
      );
      if (sceneLevelCues.length > 0) {
        const narrLow = scene.narratorLine.toLowerCase();
        const beatRanges: Array<{ node: BeatStateNode; charStart: number; charEnd: number }> = [];
        let cursor = 0;
        for (let bIdx = 0; bIdx < beats.length; bIdx++) {
          const span = (beats[bIdx].textSpan || '').trim().toLowerCase();
          if (!span) continue;
          const pos = narrLow.indexOf(span, cursor);
          const startPos = pos >= 0 ? pos : narrLow.indexOf(span);
          if (startPos >= 0) {
            beatRanges.push({
              node: sceneNodes[bIdx],
              charStart: startPos,
              charEnd: startPos + span.length,
            });
            cursor = startPos + span.length;
          }
        }
        for (const cue of sceneLevelCues) {
          const cueLow = cue.text.toLowerCase();
          if (existingSceneTexts.has(cueLow)) continue;
          existingSceneTexts.add(cueLow);
          const qIdx = narrLow.indexOf(cueLow);
          const qEnd = qIdx >= 0 ? qIdx + cueLow.length : -1;
          const overlapping =
            qIdx >= 0
              ? beatRanges.filter((r) => r.charEnd > qIdx && r.charStart < qEnd)
              : [];
          const firstNode = overlapping[0]?.node || sceneNodes[0];
          const lastNode = overlapping[overlapping.length - 1]?.node || sceneNodes[sceneNodes.length - 1];
          const resolvedCue: OverlayTextCue = {
            ...cue,
            beatIndex: firstNode.beatIndex,
            key: firstNode.key,
            startSec: firstNode.startSec,
            endSec: lastNode.endSec,
            shotType: firstNode.shotType,
          };
          firstNode.overlayTexts.push(resolvedCue);
          overlayCues.push(resolvedCue);
        }
      }
    }

    // Detect garment disappearance across consecutive beats when a cast member reappears with a different garment
    for (let i = 1; i < sceneNodes.length; i++) {
      const prev = sceneNodes[i - 1];
      const curr = sceneNodes[i];
      if (isCloseShot(prev.shotType) || isCloseShot(curr.shotType)) continue;
      for (const castName of curr.castNames) {
        const prevHints = prev.wardrobeHints[castName] || [];
        const currHints = curr.wardrobeHints[castName] || [];
        if (prevHints.length > 0 && currHints.length === 0) {
          const castIdx = curr.castNames.indexOf(castName);
          const alreadyFlagged = curr.anomalies.some((a) => a.code === 'wardrobe_drift' && a.message.includes(castName));
          if (!alreadyFlagged && castIdx !== -1 && (curr.shotType === 'Medium Shot' || curr.shotType === 'Wide Shot')) {
            const firstGarment = prevHints[0];
            const parsedPrev = parseGarmentParts(firstGarment);
            const currBeatObj = scene.beats.find((b) => b.beatIndex === curr.beatIndex);
            const currActionOnly = ((currBeatObj?.imagePrompt || '').split(/\bDetails:\s*/i)[0] || '').toLowerCase();
            const actionMatches = extractColorGarmentMatches(currActionOnly);
            const stillPresentInAction =
              parsedPrev !== null &&
              actionMatches.some(
                (m) =>
                  m.noun === parsedPrev.noun &&
                  normalizeGarmentColorFamily(m.color) === normalizeGarmentColorFamily(parsedPrev.color)
              );
            if (!stillPresentInAction) {
              pushAnomaly(curr, {
                code: 'wardrobe_drift',
                severity: 'warning',
                message: `${castName}'s "${firstGarment}" from Beat ${prev.beatIndex} is omitted in Beat ${curr.beatIndex}.`,
                sceneIndex: curr.sceneIndex,
                beatIndex: curr.beatIndex,
              });
            }
          }
        }
      }
    }
  }

  const errorCount = anomalies.filter((a) => a.severity === 'error').length;
  const warningCount = anomalies.length - errorCount;

  return {
    nodes,
    byKey,
    anomalies,
    overlayCues,
    summary: {
      totalBeats: nodes.length,
      totalScenes: (result.scenes || []).length,
      locationSwitches,
      interiorCount,
      exteriorCount,
      diagramCount,
      anomalyCount: anomalies.length,
      errorCount,
      warningCount,
      overlayCount: overlayCues.length,
    },
  };
}
