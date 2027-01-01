export type StoryFormat = 'short' | 'long';
export type GenerationMode = 'image' | 'video';
export type VideoWorkflowMode = 'i2v';
export type StoryArchetype =
  | 'what_if_speculative'
  | 'science_anatomy_explainer'
  | 'listicle_fact_shorts'
  | 'historical_documentary'
  | 'mystery_thriller'
  | 'character_narrative';
export type StoryAdaptationMode = 'auto' | StoryArchetype;
export type VisualStyleFamily =
  | 'photoreal'
  | 'stylized_3d'
  | 'stop_motion'
  | 'illustration_2d'
  | 'minimalist_flat';

export interface StyleProfile {
  artStyle: string;
  styleTag?: string;
  colorPalette: string;
  lighting: string;
  era?: string;
  setting?: string;
  eraAndSetting: string;
  styleFamily?: VisualStyleFamily;
}

export type BeatViewMode = 'exterior' | 'interior' | 'detail';

export type AllowedShotType =
  | 'Wide Establishing'
  | 'Wide Shot'
  | 'Medium Shot'
  | 'Close-Up'
  | 'Extreme Close-Up';

export interface StoryBibleCastTraits {
  age?: string;
  gender?: string;
  skin?: string;
  hair?: string;
  facialHair?: string;
  outfit?: string[];
  accessories?: string[];
}

export type CastAgeStageLabel = 'infant' | 'child' | 'young' | 'adult' | 'elder';

export interface StoryBibleCastAgeStage {
  stage: CastAgeStageLabel;
  fromSceneIndex: number;
  untilSceneIndex?: number;
  visualLock: string;
  shortLock?: string;
}

export interface StoryBibleCastMember {
  id: string;
  name: string;
  role: string;
  traits?: StoryBibleCastTraits;
  visualLock: string;
  shortLock?: string;
  exteriorLock?: string;
  interiorLock?: string;
  detailLock?: string;
  faceLock?: string;
  handsLock?: string;
  bootsLock?: string;
  signature?: string[];
  firstSceneIndex?: number;
  ageStages?: StoryBibleCastAgeStage[];
}

export interface StoryBiblePropStateVariant {
  state: string;
  lock: string;
}

export interface StoryBibleProp {
  id: string;
  name: string;
  shortLock: string;
  exteriorLock?: string;
  interiorLock?: string;
  detailLock?: string;
  stateVariants?: StoryBiblePropStateVariant[];
  actionVerbs?: string[];
  forbiddenVerbs?: string[];
  firstSceneIndex?: number;
  outOfPlace?: boolean;
  symbolic?: boolean;
}

export interface StoryBibleLocationLightingVariant {
  lighting: string;
  lock: string;
}

export interface StoryBibleYearStampTypography {
  fontStyle: string;
  color: string;
  plate: string;
}

export interface StoryBibleLocation {
  id: string;
  name: string;
  visualLock: string;
  intactLock?: string;
  devastatedLock?: string;
  damageSceneIndex?: number;
  damageBeatIndex?: number;
  exteriorLock?: string;
  interiorLock?: string;
  detailLock?: string;
  moodTag?: string;
  locationType?: 'interior' | 'exterior';
  environmentType?: 'inhabitable' | 'outer_space' | 'abstract';
  locationScale?: 'microscopic' | 'interior_room' | 'exterior_landmark' | 'orbital_space' | 'abstract_void';
  fixedElements?: string[];
  lightingVariants?: StoryBibleLocationLightingVariant[];
  firstSceneIndex?: number;
}

export type ObjectLedgerStatus =
  | 'sought'
  | 'seen'
  | 'found'
  | 'held'
  | 'wound'
  | 'opened'
  | 'in_satchel'
  | 'in_hand'
  | 'inserted'
  | 'plain_door'
  | 'lock_revealed'
  | 'separated'
  | 'concealed'
  | 'hidden'
  | 'absent';

export interface StoryBibleBeatNote {
  sceneIndex: number;
  beatIndex: number;
  note: string;
}

export interface StoryBibleStateTransition {
  sceneIndex: number;
  beatIndex: number;
  kind: 'separate' | 'conceal' | 'hide' | 'absent';
  itemA: string;
  itemB?: string;
  locationHint?: string;
}

export interface StoryBibleHeroObject {
  id?: string;
  name: string;
  sceneIndex: number;
  requiredFeatures: string[];
  shadowProxyRequired?: boolean;
}

export interface StoryBibleStyleVocabulary {
  allowed: string[];
  banned: string[];
}

export interface StoryBibleObjectStatusEntry {
  objectId: string;
  objectName: string;
  sceneIndex: number;
  beatIndex: number;
  status: ObjectLedgerStatus;
}

export interface StoryBibleCharacterStateChange {
  castId: string;
  fromSceneIndex: number;
  fromBeatIndex?: number;
  untilSceneIndex?: number;
  condition: string;
  visibleMarkers: string[];
}

export interface StoryBibleWhereaboutsEntry {
  sceneIndex: number;
  castId: string;
  castName?: string;
  locationId?: string;
  place: string;
  insideOutside: 'inside' | 'outside';
  suited: 'suited' | 'unsuited';
}

export interface StoryBiblePaletteAccent {
  element: string;
  colors: string;
}

export interface StoryBibleEffectLevel {
  level: number;
  description: string;
}

export interface StoryBibleSceneEffectCeiling {
  sceneIndex: number;
  maxLevel: number;
}

export interface StoryBibleColorScriptEntry {
  sceneIndex: number;
  palette: string;
  lightHue?: string;
  forbiddenHues?: string[];
}

export interface StoryBibleBeatLedgerEntry {
  sceneIndex: number;
  beatIndex: number;
  locationId?: string;
  view?: BeatViewMode;
  lighting?: string;
  beamState?: 'off' | 'on' | 'pulsing';
  castIds?: string[];
  focusId?: string;
  visibleIds?: string[];
  states?: string[];
  shotType?: string;
  cameraAngle?: string;
}

export interface StoryBibleSceneContract {
  sceneIndex: number;
  eraGroup?: string;
  locationId: string;
  allowedCastIds: string[];
  allowedPropIds: string[];
  sceneMode?: 'inhabited' | 'absence_mystery' | 'abstract_concept';
}

export interface StoryBibleWithheldSecret {
  secret: string;
  revealSceneIndex: number;
}

export interface StoryBiblePropStateChange {
  propId: string;
  fromSceneIndex: number;
  untilSceneIndex?: number;
  state: string;
}

export interface StoryBibleLocationStateChange {
  locationId: string;
  fromSceneIndex: number;
  untilSceneIndex?: number;
  state: string;
}

export interface StoryBibleScenePlanEntry {
  sceneIndex: number;
  locationId: string;
  timeOfDay?: string;
  lightingMood?: string;
}

export interface StoryBible {
  storyGist?: string;
  beatNotes?: StoryBibleBeatNote[];
  claimStateTransitions?: StoryBibleStateTransition[];
  cast: StoryBibleCastMember[];
  props?: StoryBibleProp[];
  heroObjects?: StoryBibleHeroObject[];
  alternateLife?: string;
  styleVocabulary?: StoryBibleStyleVocabulary;
  motifs?: string[];
  whereabouts?: StoryBibleWhereaboutsEntry[];
  paletteAccents?: StoryBiblePaletteAccent[];
  stateTimeline?: StoryBibleCharacterStateChange[];
  propStates?: StoryBiblePropStateChange[];
  locationStates?: StoryBibleLocationStateChange[];
  scenePlan?: StoryBibleScenePlanEntry[];
  beatLedger?: StoryBibleBeatLedgerEntry[];
  objectStatusLedger?: StoryBibleObjectStatusEntry[];
  threat?: string;
  locations: StoryBibleLocation[];
  spatialMap?: string;
  effectLadder?: StoryBibleEffectLevel[];
  sceneEffectLevels?: StoryBibleSceneEffectCeiling[];
  colorScript?: StoryBibleColorScriptEntry[];
  events: string[];
  withheld: string[];
  withheldSecrets?: StoryBibleWithheldSecret[];
  forbidden: string[];
  worldStyle: string;
  styleTag?: string;
  colorPalette: string;
  lighting: string;
  era?: string;
  payoffImage?: string;
  styleFamily: VisualStyleFamily;
  yearStampTypography?: StoryBibleYearStampTypography;
  openingPlace?: {
    name: string;
    visualLock: string;
    locationId?: string;
  };
  timeOfDay?: string;
  archetype?: StoryArchetype;
  adaptationNotes?: string;
  sceneEnvironments?: Array<{
    sceneIndex: number;
    locationId: string;
    suggestedLocationName?: string;
    scaleTier?: string;
  }>;
  sceneContracts?: StoryBibleSceneContract[];
  assumptions: string[];
}

export interface Beat {
  beatIndex: number;
  textSpan: string;
  imagePrompt: string;
  estimatedSeconds: number;
  shotType?: string;
  cameraAngle?: string;
  cameraMovement?: string;
  view?: BeatViewMode;
  focusId?: string;
  lighting?: string;
  beamState?: 'off' | 'on' | 'pulsing';
  castIds?: string[];
  locationId?: string;
  visibleIds?: string[];
  detailsEntries?: Array<{ label: string; lock: string }>;
  states?: string[];
  actorState?: string;
  showsKeyAction?: boolean;
  showsActors?: boolean;
  showsQuantityProxy?: boolean;
  isAbstractNarration?: boolean;
  visualJob?: string;
  visualPattern?: string;
  yearStamp?: string;
  soundCue?: string;
  startFramePrompt?: string;
  i2vMotionPrompt?: string;
  transitionType?: 'Continuous' | 'Cut';
  rawInvalidLocationId?: string;
  flaggedIssue?: string;
  userRewritten?: boolean;
}

export interface Scene {
  index: number;
  narratorLine: string;
  estimatedSeconds: number;
  beats: Beat[];
  videoPrompt?: string;
  startFramePrompt?: string;
  timeOfDay?: string;
  lightingState?: string;
  effectLevel?: number;
  colorScriptCue?: string;
  keyAction?: string;
  keyActors?: string[];
  quantityCues?: string[];
  impliedAgents?: string[];
  isAbstractNarration?: boolean;
  timeFrame?: 'event time' | 'later time' | 'timeless';
  eraOfPeople?: string;
}

export interface StoryGenerationResult {
  title?: string;
  totalDurationSeconds: number;
  styleProfile: StyleProfile;
  characterSheet: Record<string, string>;
  locationSheet: Record<string, string>;
  scenes: Scene[];
  generationMode?: GenerationMode;
  videoWorkflow?: VideoWorkflowMode;
  videoVoiceoverAudio?: boolean;
  targetVideoDuration?: number;
  yearStamp?: boolean;
  autoSubtitles?: boolean;
  storyMode?: StoryAdaptationMode;
  resolvedArchetype?: StoryArchetype;
  loopEndingToHook?: boolean;
  storyBible?: StoryBible;
  assumptions?: string[];
  authorNotes?: string;
  timingSource?: 'actual' | 'estimated';
  progress?: PartialGenerationProgress;
}

export interface CustomBeatDefinition {
  id: string;
  textSpan: string;
  userGuidance?: string;
  shotType?: string;
}

export interface CustomSceneDefinition {
  id: string;
  sceneIndex: number;
  narratorLine: string;
  beats: CustomBeatDefinition[];
}

export type GeminiModelQuality =
  | 'lite'
  | 'flash31lite'
  | 'flash35lite'
  | 'flash38'
  | 'hydrogen'
  | 'standard'
  | 'high';

export interface GenerateStoryRequest {
  story: string;
  characterStyle: string;
  format: StoryFormat;
  platform: string;
  durationMode: 'preset' | 'custom' | 'automatic';
  durationSeconds?: number;
  modelQuality?: GeminiModelQuality;
  generationMode: GenerationMode;
  videoWorkflow?: VideoWorkflowMode;
  videoVoiceoverAudio?: boolean;
  targetVideoDuration?: number;
  beatMode?: 'automatic' | 'custom';
  customScenes?: CustomSceneDefinition[];
  yearStamp?: boolean;
  autoSubtitles?: boolean;
  storyMode?: StoryAdaptationMode;
  loopEndingToHook?: boolean;
  quotaSaverMode?: boolean;
}

export interface HistoryItem {
  id: string;
  timestamp: number;
  storyTitle: string;
  request: GenerateStoryRequest;
  result: StoryGenerationResult;
}

export type AssistantImageRole = 'both' | 'character' | 'style';
export type AssistantAttachmentKind = 'image' | 'video_sheet';

export interface AssistantVideoMeta {
  sourceVideoId: string;
  durationSeconds: number;
  sampledFrameCount: number;
  sheetIndex: number;
  totalSheets: number;
  aspectRatioLabel: string;
  timestampsLabel: string;
}

export interface AssistantImageAttachment {
  id: string;
  name: string;
  mimeType: string;
  dataUrl: string;
  base64Data: string;
  role: AssistantImageRole;
  kind?: AssistantAttachmentKind;
  videoMeta?: AssistantVideoMeta;
  width?: number;
  height?: number;
}

export interface AssistantChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  attachments?: AssistantImageAttachment[];
  timestamp: number;
}

export interface PartialGenerationProgress {
  completedScenes: number;
  totalPlannedScenes?: number;
  isPartial?: boolean;
  stageLabel?: string;
}

export type OnPartialStoryCallback = (partialResult: StoryGenerationResult) => void;

export type ActivePage =
  | 'landing'
  | 'generator'
  | 'ai-usage'
  | 'terms'
  | 'privacy'
  | 'guide'
  | 'byok-security';
