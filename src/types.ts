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
  faceLock?: string;
  handsLock?: string;
  bootsLock?: string;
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
  outOfPlace?: boolean;
  symbolic?: boolean;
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
  moodTag?: string;
  fixedElements?: string[];
  lightingVariants?: StoryBibleLocationLightingVariant[];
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

export type ClaimType =
  | 'identity'
  | 'action'
  | 'state-change'
  | 'time'
  | 'place'
  | 'quantity'
  | 'magnitude'
  | 'belief'
  | 'cause-effect'
  | 'emotion'
  | 'abstract';

export type ClaimImportance = 'core' | 'support' | 'filler';

export interface StoryClaim {
  id: string;
  sceneIndex: number;
  type: ClaimType;
  text: string;
  importance: ClaimImportance;
  proof: string;
  proofElements: string[];
  symbolic?: boolean;
}

export interface StoryBibleProof {
  id: string;
  name: string;
  lock: string;
  symbolic: boolean;
  firstSceneIndex?: number;
}

export interface StoryBibleBeatAssignment {
  sceneIndex: number;
  beatIndex: number;
  claimId: string;
  claimText?: string;
  visualJob: string;
  proofElements: string[];
  proofSymbolic?: boolean;
  mergeWithPrevious?: boolean;
  mergeWithNext?: boolean;
}

export interface StoryBibleStateTransition {
  sceneIndex: number;
  beatIndex: number;
  kind: 'separate' | 'conceal' | 'hide' | 'absent';
  itemA: string;
  itemB?: string;
  locationHint?: string;
}

export type SilentViewerVerdict = 'match' | 'partial' | 'no';

export interface SilentViewerJudgment {
  sceneIndex: number;
  beatIndex: number;
  viewerLearned: string;
  verdict: SilentViewerVerdict;
  missingProof: string;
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

export interface StoryBible {
  storyGist?: string;
  claims?: StoryClaim[];
  proofs?: StoryBibleProof[];
  beatAssignments?: StoryBibleBeatAssignment[];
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
  beamState?: 'off' | 'on' | 'pulsing';
  castIds?: string[];
  locationId?: string;
  visibleIds?: string[];
  states?: string[];
  actorState?: string;
  showsKeyAction?: boolean;
  showsActors?: boolean;
  showsQuantityProxy?: boolean;
  isAbstractNarration?: boolean;
  claimId?: string;
  claimText?: string;
  visualJob?: string;
  proofElements?: string[];
  proofSymbolic?: boolean;
  viewerLearned?: string;
  needsReview?: boolean;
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
  meaningCheck?: boolean;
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
  | 'flash35lite'
  | 'flash36'
  | 'flash38'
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
  openingHookPriority?: boolean;
  yearStamp?: boolean;
  meaningCheck?: boolean;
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
