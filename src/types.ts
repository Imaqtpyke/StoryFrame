export type StoryFormat = 'short' | 'long';
export type GenerationMode = 'image' | 'video';
export type VideoWorkflowMode = 'standard' | 'i2v';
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

export interface StoryBibleCastMember {
  id: string;
  name: string;
  role: string;
  visualLock: string;
  shortLock?: string;
  exteriorLock?: string;
  interiorLock?: string;
  detailLock?: string;
  signature?: string[];
  firstSceneIndex?: number;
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
  firstSceneIndex?: number;
}

export interface StoryBibleLocationLightingVariant {
  lighting: string;
  lock: string;
}

export interface StoryBibleLocation {
  id: string;
  name: string;
  visualLock: string;
  exteriorLock?: string;
  interiorLock?: string;
  detailLock?: string;
  lightingVariants?: StoryBibleLocationLightingVariant[];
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
  castIds?: string[];
  focusId?: string;
  visibleIds?: string[];
  states?: string[];
  shotType?: string;
  cameraAngle?: string;
}

export interface StoryBible {
  cast: StoryBibleCastMember[];
  props?: StoryBibleProp[];
  motifs?: string[];
  whereabouts?: StoryBibleWhereaboutsEntry[];
  paletteAccents?: StoryBiblePaletteAccent[];
  stateTimeline?: StoryBibleCharacterStateChange[];
  beatLedger?: StoryBibleBeatLedgerEntry[];
  threat?: string;
  locations: StoryBibleLocation[];
  spatialMap?: string;
  effectLadder?: StoryBibleEffectLevel[];
  sceneEffectLevels?: StoryBibleSceneEffectCeiling[];
  colorScript?: StoryBibleColorScriptEntry[];
  events: string[];
  withheld: string[];
  forbidden: string[];
  worldStyle: string;
  styleTag?: string;
  colorPalette: string;
  lighting: string;
  era?: string;
  payoffImage?: string;
  styleFamily: VisualStyleFamily;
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
  castIds?: string[];
  locationId?: string;
  visibleIds?: string[];
  states?: string[];
  actorState?: string;
  showsKeyAction?: boolean;
  showsActors?: boolean;
  showsQuantityProxy?: boolean;
  isAbstractNarration?: boolean;
  yearStamp?: string;
  overlayText?: BeatOverlayText;
  soundCue?: string;
  startFramePrompt?: string;
  i2vMotionPrompt?: string;
  flaggedIssue?: string;
  userRewritten?: boolean;
}

export interface BeatOverlayText {
  text: string;
  suggestedFont: string;
  position: 'upper_third' | 'lower_third' | 'center';
  duration: number;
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
  openingHookPriority?: boolean;
  yearStamp?: boolean;
  storyBible?: StoryBible;
  assumptions?: string[];
  authorNotes?: string;
  timingSource?: 'actual' | 'estimated';
  modelsUsed?: Partial<Record<GeminiPipelineTask, string[]>>;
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

export type GeminiModelQuality = 'auto' | 'lite' | 'standard' | 'high';

export type GeminiPipelineTask =
  | 'story_bible'
  | 'scene_writer'
  | 'continuity_repair'
  | 'beat_rewrite'
  | 'assistant_text'
  | 'assistant_multimodal';

export type TaskModelOverrides = Partial<Record<GeminiPipelineTask, string>>;

export interface GenerateStoryRequest {
  story: string;
  characterStyle: string;
  format: StoryFormat;
  platform: string;
  durationMode: 'preset' | 'custom' | 'automatic';
  durationSeconds?: number;
  modelQuality?: GeminiModelQuality;
  taskModelOverrides?: TaskModelOverrides;
  generationMode: GenerationMode;
  videoWorkflow?: VideoWorkflowMode;
  videoVoiceoverAudio?: boolean;
  targetVideoDuration?: number;
  beatMode?: 'automatic' | 'custom';
  customScenes?: CustomSceneDefinition[];
  openingHookPriority?: boolean;
  yearStamp?: boolean;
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
  | 'generator'
  | 'ai-usage'
  | 'terms'
  | 'privacy'
  | 'guide'
  | 'byok-security'
  | 'error-403';
