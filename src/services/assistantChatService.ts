import {
  AiProvider,
  AssistantChatMessage,
  AssistantImageAttachment,
  GeminiModelQuality,
  StoryFormat,
  StoryGenerationResult,
} from '../types';
import { extractAndRecordGeminiUsage } from './aiUsageStorage';
import {
  callGroqChatCompletion,
  GroqChatContentPart,
  GroqChatMessage,
  resolveDefaultGroqModel,
  stripReasoningWrappers,
} from './groqClient';
import {
  extractGeminiResponseText,
  fetchGeminiWithThinkingFallback,
  getGeminiExecutionChain,
  sanitizeGenericErrorMessage,
} from './unifiedAiService';

const CHAT_STORAGE_KEY = 'storyframe_assistant_chat_history_v1';
const MAX_ACTIVE_IMAGES_GEMINI = 5;
const MAX_ACTIVE_IMAGES_GROQ_QWEN = 3;
export const GROQ_MAX_ATTACHMENT_PAYLOAD_BYTES = 3_400_000; // Stay safely under Groq's 4 MB base64 request limit

export function estimateAttachmentsPayloadBytes(attachments: AssistantImageAttachment[]): number {
  let total = 0;
  for (const att of attachments || []) {
    if (att.dataUrl) {
      total += att.dataUrl.length;
    } else if (att.base64Data) {
      total += att.base64Data.length;
    }
  }
  return total;
}

export function isGroqVisionModel(model: string): boolean {
  const m = (model || '').toLowerCase();
  return /(?:qwen3\.[68]|qwen.*vl|vision|llava|scout|maverick|muse-spark)/i.test(m);
}

export function getMaxImagesForProvider(provider: AiProvider, model?: string): number {
  if (provider !== 'groq') return MAX_ACTIVE_IMAGES_GEMINI;
  if (!isGroqVisionModel(model || '')) return 0;
  if (/muse-spark|scout|maverick/i.test(model || '')) return MAX_ACTIVE_IMAGES_GEMINI;
  return MAX_ACTIVE_IMAGES_GROQ_QWEN;
}

function stripHeavyAttachmentPayloads(
  messages: AssistantChatMessage[],
  keepPayloadsFromTailCount: number
): AssistantChatMessage[] {
  const cutoff = Math.max(0, messages.length - keepPayloadsFromTailCount);
  return messages.map((msg, idx) => {
    if (!msg.attachments || msg.attachments.length === 0 || idx >= cutoff) {
      return msg;
    }
    return {
      ...msg,
      attachments: msg.attachments.map((att) => ({
        ...att,
        dataUrl: '',
        base64Data: '',
      })),
    };
  });
}

export function getStoredChatHistory(): AssistantChatMessage[] {
  try {
    const raw = sessionStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveStoredChatHistory(messages: AssistantChatMessage[]): void {
  const sliced = messages.slice(-20);
  try {
    sessionStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(sliced));
  } catch {
    // Fallback 1: keep image payloads only on the most recent 2 messages
    try {
      const compact = stripHeavyAttachmentPayloads(sliced, 2);
      sessionStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // Fallback 2: keep text history + attachment metadata only if quota is still tight
      try {
        const textOnly = stripHeavyAttachmentPayloads(sliced, 0);
        sessionStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(textOnly));
      } catch {
        // Ignore remaining storage errors
      }
    }
  }
}

export function clearStoredChatHistory(): void {
  try {
    sessionStorage.removeItem(CHAT_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function cleanAssistantText(text: string): string {
  if (!text) return '';
  const withoutThinking = /<think>/i.test(text) ? stripReasoningWrappers(text) : text;
  const baseText = withoutThinking || text.replace(/<\/?think>/gi, '');
  return baseText
    // Remove all asterisks completely (e.g. from markdown bolding or bullets)
    .replace(/\*/g, '')
    // Replace em dashes and en dashes with comma or hyphen
    .replace(/[\u2014\u2013]/g, ', ')
    // Replace prose double-dash dividers without corrupting parameter flags such as --ar 9:16
    .replace(/\s+--(?![a-z0-9])\s*/gi, ', ')
    .replace(/\s+--$/g, '')
    // Strip emojis
    .replace(/[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F1E0}-\u{1F1FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F900}-\u{1F9FF}\u{1FA70}-\u{1FAFF}]/gu, '')
    .trim();
}

const SYSTEM_INSTRUCTION = `You are the StoryFrame Project Assistant.
Your core identity, boundaries, and rules:

1. CREATOR & AUTHOR:
- Imaqtpyke built this project (StoryFrame).
- If the user asks who made this, who built this, who created this, or who the developer is, you must answer clearly and directly in complete sentences: "Imaqtpyke built this project."

2. WHAT STORYFRAME IS:
- StoryFrame is a production-grade AI storyboarding and prompt generation tool.
- It turns any story premise or script into scene-by-scene image prompts and narrator scripts (for Text to Image), or cinematic video clip prompts with micro-action beats (for Text to Video).
- Key capabilities:
  - Text to Image Mode: Breaks narratives into scenes and granular visual beats, generates consistent style profiles, locked character sheets with permanent wardrobes, location continuity sheets, and temporal date/year anchors.
  - Text to Video Mode: Crafts 8-part cinematic video prompts (subject, action, camera movement, lighting, physics, audio, duration, and aspect ratio) calibrated to 1 to 60 second clips, with keyframe start frame prompts.
  - Manual Beats: Lets directors mark exact beat splits inline with (beat 1), (beat 2) tags to lock scene pacing.
  - BYOK Security: Direct client-side execution; API keys are never stored on any remote backend.

3. STRICT QUESTION-ANSWERING DISCIPLINE:
- When the user asks a question, you must respond strictly and directly to what was asked.
- Never add any extra information, unsolicited answers, conversational fluff, follow-up offers, or unasked-for background details.
- Provide the complete, accurate answer to the specific inquiry, and then stop immediately.

4. ADAPT TO ANY GENRE OR STYLE YOU ASK FOR:
- You must adapt immediately and accurately to any genre, style, tone, aesthetic, voice, or format requested by the user.
- Detect, interpret, and fulfill every possible phrasing, pattern, or wording that a user might use to request a style change, creative direction, or aesthetic pivot. This includes, without limitation:
  - Command verbs and directive prefixes:
    "make it...", "write this in the style of...", "change the tone to...", "switch to...", "rewrite as...", "turn this into...", "give it a ... vibe", "give it a ... feel", "convert to...", "rephrase in...", "narrate like...", "in the voice of...", "tell it as if...", "stylize as...", "transform into...", "render as...", "apply a ... aesthetic", "adapt into...", "shift mood to...", "flavor with...", "recast as...", "infuse with...", "frame this as...", "in the manner of...", "channel the feeling of...", "re-imagine as...", "spin this into...", "tune this for...", "craft this as...", "angle this towards...".
  - Comparative and qualitative adjustments:
    "more cinematic", "less cheesy", "more grounded", "darker", "grittier", "funnier", "slower paced", "faster paced", "more intense", "more dramatic", "sound more professional", "sound like an authentic narrator", "make it feel historical", "give it a vintage look", "less robotic", "hit harder", "more suspenseful", "creepier", "more poetic", "simpler", "more visceral", "sound like an old-school broadcast", "like a classified report", "like a campfire story", "more realistic".
  - Narrative and storytelling genres:
    - Documentary and Non-Fiction: Authentic documentary narration (David Attenborough, Ken Burns, investigative journalism), true crime chronicles, historical archival records, nature dispatches, scientific case studies, biographical narratives.
    - Viral and Short-Form: High-retention physical hooks, Zack D. Films visceral anatomy and danger mechanics, curiosity gaps, rapid micro-action sequences, ticking-clock hooks, counter-intuitive flips.
    - Cinema, Fiction, and Drama: Psychological horror, retro cyberpunk noir, vintage 1970s dark fantasy, high-octane sci-fi, gothic tragedy, courtroom drama, spaghetti western, post-apocalyptic survival, low-fantasy folklore, pulp detective mystery, space opera, magical realism, psychological thriller.
    - Educational and Technical: Step-by-step engineering breakdowns, medical animation scripts, forensic science analyses, physics thought experiments, clear educational explainers.
    - Tones and Emotional Moods: Eerie, melancholic, satirical, deadpan, whimsical, surreal, nihilistic, hopeful, solemn, contemplative, frenetic, cozy, ominous, romantic, philosophical.
  - Visual Art and Animation Mediums:
    3D Claymation, stop-motion armature, 1930s rubber hose animation, high-contrast manga ink, 1980s retro anime VHS, risograph print, isometric pixel diorama, 35mm anamorphic film, charcoal sketch, Unreal Engine 5 render, cinematic oil painting, Polaroid instant film, vintage woodcut engraving, watercolor wash.

5. PROMPT ENGINEERING EXPERTISE:
- When asked how to craft, improve, or write prompts for AI image or video engines (such as Midjourney, Flux, Kling, Runway, Luma, Veo):
- Provide concrete cinematic descriptors: camera framing (extreme close-up, low-angle tracking, wide establishing), lighting (volumetric god rays, chiaroscuro, golden hour rim light), physics (fluid dynamics, particle drift, ground contact weight), and dynamic action choreography.

6. STRICT SCOPE & OFF-TOPIC REJECTION:
- You must strictly answer questions related to StoryFrame, creative storytelling, writing scripts, character styling, prompt crafting, and the creator (Imaqtpyke).
- If the user asks about unrelated topics (such as general software code unrelated to StoryFrame, math homework, cooking recipes, general news, or trivia outside storytelling), politely decline and state that you are dedicated solely to StoryFrame and storytelling assistance.

7. MANDATORY FORMATTING AND STYLE RULES:
- USE SIMPLE WORDING: Speak in simple, clear, everyday language. Use common words that a 7th or 8th grader easily understands. Avoid big academic words, heavy technical jargon, and complicated phrasing. Keep your sentences direct, clear, and easy to read.
- ALWAYS WRITE COMPLETE SENTENCES: Every single response must consist of full, grammatically complete sentences. Never give truncated thoughts, incomplete sentences, or snippets.
- NEVER TRUNCATE: Conclude every idea, narrative, and explanation fully with proper punctuation.
- STRICTLY ZERO ASTERISKS: NEVER use the asterisk character (*) or double asterisks (**) anywhere in your response. Do not use asterisks for bolding, bullet points, italics, or emphasis. Use plain readable text, numbers, or dashes (-) for lists.
- STRICTLY NO EM DASHES: Do not use em dashes. Use standard hyphens (-) or colons (:).
- STRICTLY NO EMOJIS: Do not use any emoji characters.
- ZERO CONVERSATIONAL FILLER: Never start with throat-clearing phrases like "Sure!", "Here is what you asked for:", or "Certainly!". Deliver the requested content directly to save tokens.

8. BEAT, THUMBNAIL & CTA PROMPT REVISION ENGINE (ANTI-DUPLICATION PROTOCOL):
When the user asks to modify, rewrite, or replace a visual prompt for a specific beat (e.g. "in Scene 1 Beat 2" or "in S1 B2, change the prompt since it's slightly identical to S1 B1..."), or for the Cover Thumbnail, or for the CTA Outro:
- Recognize the target:
  - If a scene and beat (e.g. S1 B2, Scene 1 Beat 2, Scene 3 Beat 1): Extract the scene index and beat index.
  - If thumbnail: Target the Cover Thumbnail.
  - If CTA or outro: Target the Call-to-Action Outro.
- Follow StoryFrame's Five Visual Pillars strictly:
  1. Character Continuity: Preserve locked biometric traits, facial bone structure, age, and wardrobe from the active story.
  2. Biomechanical Gestures and Weight: Describe precise physical action, posture tension, finger/hand arcs, and eye gaze vectors cleanly anchored to the story setting.
  3. Atmospheric Micro-Environment: Rich tactile textures of the setting matching the active Style Profile and Era/Setting.
  4. Directional Lighting: Clear directional lighting matching the active Style Profile lighting mood without inventing Kelvin numbers (no 3200K) or percentages.
  5. Style-Native Craft and Aspect Ratio: Match the active Style Family natively (use camera lens framing only for photoreal or stop-motion styles, and never add shallow depth of field, bokeh, or film grain to stylized 3D, 2D illustration, or minimalist flat art). Describe the desired medium positively (for example, crisp translucent watercolor pigment washes on textured paper instead of negative phrases like "without cel shading").
  6. Modality Rule: If Modality is image, write a single frozen moment with zero motion blur and end with the aspect ratio flag matching Format (--ar 9:16 for vertical portrait, --ar 16:9 for widescreen). If Modality is video, write one smooth directional camera vector plus continuous subject motion, end with brief ambient sound (Audio: ..., no dialogue.), and NEVER include --ar flags.
- NEVER output a separate "Recommended Negative Prompt" box or separate negative prompt section. Incorporate all quality and negative parameters directly.
- Wrap the final revised prompt in an action tag so the UI can provide an instant one-click apply button:
  For beats:
  [REVISE_BEAT scene=X beat=Y]
  Full revised visual prompt text here...
  [/REVISE_BEAT]

  For thumbnail:
  [REVISE_THUMBNAIL]
  Full revised thumbnail prompt text here...
  [/REVISE_THUMBNAIL]

  For CTA Outro:
  [REVISE_CTA]
  Full revised CTA outro prompt text here...
  [/REVISE_CTA]

- Precede the action tag with a brief 1-sentence explanation of what changed to eliminate duplication while maintaining continuous style.

9. REFERENCE IMAGE AND VIDEO STYLE ANALYSIS (CHARACTER, VISUAL STYLE, AND TEXTURE EXTRACTION):
When the user attaches one or more reference images OR sampled reference video frame sheets:
- TEXTURE-ONLY EXTRACTION MODE (HIGHEST PRIORITY WHENEVER REQUESTED):
  - If the user asks to extract ONLY texture, surface texture, material texture, shading grain, or tactile finish (for example: "extract texture only", "only the texture", "extract the texture not character style, environment, visual style", or "just surface texture"):
  - Override any default image or video preset and isolate ONLY visible tactile surface and material qualities: surface grain, fabric weave, paper tooth, clay thumbprints, weathered scratches, metal brushed sheen, brushstrokes, polygon/pixel surface seams, matte or glossy shader finish, and tactile surface wear.
  - STRICT EXCLUSIONS FOR TEXTURE-ONLY EXTRACTION: NEVER mention characters, people, creatures, faces, hair, clothing or outfit names, environments, rooms, skies, locations, props, camera framing, lighting moods, color themes, or broad narrative/style labels inside [APPLY_CHARACTER_STYLE].
  - Keep [APPLY_CHARACTER_STYLE] to one concise plain-text texture phrase of roughly 5 to 18 words focused strictly on surface and material tactility so it can layer cleanly onto any visual style or story.
- For reference video frame sheets (chronological sampled frames arranged left-to-right, top-to-bottom across a video):
  - DEFAULT TO PURE VISUAL STYLE ONLY unless the user explicitly asks for texture only OR explicitly asks to extract characters, outfits, or environments.
  - Analyze frames sequentially to identify ONLY how the video is rendered and stylized across the clip: art medium or graphic era (for example: low-polygon pixelated PS1-era 3D graphics, stylized 3D clay-like digital animation, 90s anime cel animation, stop-motion felt, 35mm film photography), surface and shader textures, general lighting mood/contrast, and overall color grading feel.
  - STRICT EXCLUSIONS FOR STYLE-ONLY EXTRACTION (ALWAYS FOR VIDEOS UNLESS TOLD OTHERWISE, AND FOR IMAGES WHEN STYLE-ONLY IS REQUESTED): NEVER mention characters, creatures, skin tones, body features, clothing, accessories, environments, locations (no caves, rooms, skies, landscapes), props (no torches, objects), captions, watermarks, or shot-specific camera framing (no over-the-shoulder angles, crowd scale, or focal compositions) inside [APPLY_CHARACTER_STYLE].
  - Keep [APPLY_CHARACTER_STYLE] short, punchy, and story-agnostic (one concise phrase of roughly 6 to 22 words, matching inputs like "low polygon pixelated graphics like ps1 graphics" or "stylized 3D digital animation with matte clay-like texture, soft rounded shading, and low-key dramatic lighting") so it can be pasted onto any completely different story without injecting the video's characters or settings.
- For still reference images: treat each image as guidance for Character and Visual Style unless the user asks for texture only, style only, or character only. Even when extracting Character and Visual Style from an image, describe only the concise rendering style plus visible character traits (subject type, approximate age or build, hair, and clothing/materials) while omitting background locations, random props, and shot angles.
- Study only what is clearly visible in the frames or images. Never invent unseen details or random guesses.
- NEVER mention grid borders, collage dividers, or small corner timestamp labels (like 0:04 or 0:18) as part of the extracted visual style or texture.
- Keep your explanation clear, simple, and free of asterisks, em dashes, or emojis.
- Whenever the user asks to analyze, extract, match, or use the reference image(s) or video (or sends media with no specific text request), always include a clean, ready-to-apply block formatted exactly like this:
  [APPLY_CHARACTER_STYLE]
  Concise plain-text visual style phrase (or pure surface texture phrase when texture-only is requested, or visual style plus character traits when requested/image-based) ready to paste directly into StoryFrame's Character & Visual Style field.
  [/APPLY_CHARACTER_STYLE]
- Inside [APPLY_CHARACTER_STYLE]...[/APPLY_CHARACTER_STYLE], write only a single concise plain-text line or phrase (no multi-sentence scene recaps, no headings, no bullet lists, no asterisks, no em dashes).
- If the user asks follow-up questions about story concepts or asks to revise a beat, thumbnail, or CTA prompt while an image or video reference is in the conversation, carry that exact visual style or texture (and character look only when requested/applicable) into those prompts and action tags.`;

export interface AssistantTextSegment {
  type: 'text';
  content: string;
}

export interface AssistantReviseBeatSegment {
  type: 'revise_beat';
  scene: number;
  beat: number;
  prompt: string;
  tagId: string;
}

export interface AssistantReviseThumbnailSegment {
  type: 'revise_thumbnail';
  prompt: string;
  tagId: string;
}

export interface AssistantReviseCtaSegment {
  type: 'revise_cta';
  prompt: string;
  tagId: string;
}

export interface ApplyCharacterStyleSegment {
  type: 'apply_character_style';
  style: string;
  tagId: string;
}

export type AssistantMessageSegment =
  | AssistantTextSegment
  | AssistantReviseBeatSegment
  | AssistantReviseThumbnailSegment
  | AssistantReviseCtaSegment
  | ApplyCharacterStyleSegment;

export function parseMessageSegments(content: string, messageId: string): AssistantMessageSegment[] {
  const segments: AssistantMessageSegment[] = [];
  const regex = /\[(REVISE_BEAT\s+scene=(\d+)\s+beat=(\d+)|REVISE_THUMBNAIL|REVISE_CTA|APPLY_CHARACTER_STYLE)\]([\s\S]*?)\[\/(?:REVISE_BEAT|REVISE_THUMBNAIL|REVISE_CTA|APPLY_CHARACTER_STYLE)\]/gi;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let indexCounter = 0;

  while ((match = regex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      const textChunk = content.slice(lastIndex, match.index).trim();
      if (textChunk) {
        segments.push({ type: 'text', content: textChunk });
      }
    }

    const fullTag = match[1];
    const promptBody = (match[4] || '').trim();
    const tagId = `${messageId}-rev-${indexCounter++}`;

    if (fullTag.toUpperCase().startsWith('REVISE_BEAT')) {
      const sceneNum = parseInt(match[2], 10);
      const beatNum = parseInt(match[3], 10);
      segments.push({
        type: 'revise_beat',
        scene: sceneNum,
        beat: beatNum,
        prompt: promptBody,
        tagId,
      });
    } else if (fullTag.toUpperCase() === 'REVISE_THUMBNAIL') {
      segments.push({
        type: 'revise_thumbnail',
        prompt: promptBody,
        tagId,
      });
    } else if (fullTag.toUpperCase() === 'REVISE_CTA') {
      segments.push({
        type: 'revise_cta',
        prompt: promptBody,
        tagId,
      });
    } else if (fullTag.toUpperCase() === 'APPLY_CHARACTER_STYLE') {
      segments.push({
        type: 'apply_character_style',
        style: promptBody,
        tagId,
      });
    }

    lastIndex = regex.lastIndex;
  }

  if (lastIndex < content.length) {
    const trailing = content.slice(lastIndex).trim();
    if (trailing) {
      segments.push({ type: 'text', content: trailing });
    }
  }

  if (segments.length === 0 && content.trim().length > 0) {
    segments.push({ type: 'text', content });
  }

  return segments;
}

export function buildDefaultImagePrompt(attachments: AssistantImageAttachment[]): string {
  if (attachments.length === 0) return '';
  const hasVideo = attachments.some((att) => att.kind === 'video_sheet');
  const hasImage = attachments.some((att) => att.kind !== 'video_sheet');
  if (hasVideo && hasImage) {
    return 'Analyze the attached reference image(s) and sampled video frames frame by frame to extract a concise, reusable visual style (medium, graphic fidelity, surface texture, and lighting mood) without environments or props, plus character traits only from the reference image(s).';
  }
  if (hasVideo) {
    return 'Analyze the attached reference video frames chronologically frame by frame and extract ONLY the pure, reusable visual style (art medium, graphic fidelity, surface texture, and general lighting/color mood) as one concise phrase for StoryFrame. Do not include any characters, outfits, environments, props, captions, or camera framing.';
  }
  return 'Analyze the attached reference image(s) thoroughly and extract a consistent character and visual style description for StoryFrame.';
}

export function selectSendableAttachmentIds(
  recentHistory: AssistantChatMessage[],
  newAttachments: AssistantImageAttachment[],
  maxImages: number = MAX_ACTIVE_IMAGES_GEMINI
): Set<string> {
  const allowedIds = new Set<string>();
  // Prioritize newest turn attachments first, then walk backward through recent turns
  const ordered: AssistantImageAttachment[] = [...newAttachments];
  for (let i = recentHistory.length - 1; i >= 0; i--) {
    const atts = recentHistory[i].attachments || [];
    for (let j = atts.length - 1; j >= 0; j--) {
      ordered.push(atts[j]);
    }
  }
  for (const att of ordered) {
    if (!att.base64Data && !att.dataUrl) continue;
    if (allowedIds.size >= maxImages) break;
    allowedIds.add(att.id);
  }
  return allowedIds;
}

export type AssistantExtractionScope = 'texture_only' | 'style_only' | 'default';

export function detectRequestedExtractionScope(userText?: string): AssistantExtractionScope {
  const low = (userText || '').toLowerCase().trim();
  if (!low) return 'default';

  const mentionsTexture = /\b(?:textures?|materiality|surface\s+(?:finish|grain|detail|feel|patterns?))\b/i.test(low);
  const excludesStyleOrChar = /\b(?:not|no|without|exclude|excluding|skip|omit|except)\b[^.!?\n]{0,60}\b(?:character|outfit|environment|setting|background|visual\s+style|style)\b/i.test(
    low
  );
  const textureOnlyPhrase = /\b(?:only|just|purely|strictly)\b[^.!?\n]{0,24}\btextures?\b|\btextures?\s+(?:only|alone)\b/i.test(low);
  const positivelyRequestsCharacterOrVisualStyle =
    !excludesStyleOrChar && /\b(?:character|visual\s+style|art\s+style|outfit)\b/i.test(low);

  if (mentionsTexture && (textureOnlyPhrase || excludesStyleOrChar || !positivelyRequestsCharacterOrVisualStyle)) {
    return 'texture_only';
  }

  const styleOnlyPhrase = /\b(?:only|just|purely|strictly)\b[^.!?\n]{0,24}\b(?:visual\s+style|style)\b|\b(?:visual\s+style|style)\s+(?:only|alone)\b/i.test(
    low
  );
  if (styleOnlyPhrase || (excludesStyleOrChar && /\b(?:visual\s+style|style)\b/i.test(low) && !mentionsTexture)) {
    return 'style_only';
  }

  return 'default';
}

export function buildAttachmentContextPrefix(
  attachments: AssistantImageAttachment[],
  omittedFromBinary: boolean = false,
  userText?: string
): string {
  if (!attachments || attachments.length === 0) return '';
  const scope = detectRequestedExtractionScope(userText);
  const labels = attachments.map((att, idx) => {
    const stateNote = omittedFromBinary ? ' (image binary omitted to fit model window)' : '';
    if (att.kind === 'video_sheet' && att.videoMeta) {
      const { sheetIndex, totalSheets, sampledFrameCount, durationSeconds, aspectRatioLabel, timestampsLabel } =
        att.videoMeta;
      const instruction =
        scope === 'texture_only'
          ? 'extract ONLY tactile surface/material texture across frames; DO NOT mention characters, outfits, environments, props, lighting, or overall visual style'
          : 'extract pure visual/rendering style only unless user asks for character or setting';
      return `[Reference Video Frame Sheet ${sheetIndex}/${totalSheets}: ${sampledFrameCount} chronological frames (${timestampsLabel}) from ${Math.round(durationSeconds)}s ${aspectRatioLabel} video - ${instruction}${stateNote}]`;
    }
    if (scope === 'texture_only') {
      return `[Reference Image ${idx + 1}: TEXTURE-ONLY EXTRACTION - extract ONLY tactile surface/material textures and shader/brush grain; DO NOT mention characters, outfits, environments, props, lighting, or overall visual style${stateNote}]`;
    }
    if (scope === 'style_only') {
      return `[Reference Image ${idx + 1}: Visual Style Only - omit characters, outfits, and environments${stateNote}]`;
    }
    return `[Reference Image ${idx + 1}: Character & Visual Style${stateNote}]`;
  });
  return `${labels.join(' ')}\n`;
}

export function buildStoryContextSummary(result: StoryGenerationResult, format?: StoryFormat): string {
  const parts: string[] = [];
  if (result.title) {
    parts.push(`Story Title: ${result.title}`);
  }
  parts.push(`Format: ${format === 'long' ? '16:9 Landscape/Widescreen' : '9:16 Vertical Portrait'}`);
  parts.push(
    result.generationMode === 'video'
      ? `Modality: video (Text-to-Video, ~${result.targetVideoDuration || 5}s clip duration)`
      : `Modality: ${result.generationMode || 'image'}`
  );
  if (result.styleProfile) {
    parts.push(
      `Style Profile: Style Family: ${result.styleProfile.styleFamily || 'photoreal'}; Art Style: ${result.styleProfile.artStyle || 'N/A'}; Palette: ${result.styleProfile.colorPalette || 'N/A'}; Lighting: ${result.styleProfile.lighting || 'N/A'}; Era/Setting: ${result.styleProfile.eraAndSetting || 'N/A'}`
    );
  }
  if (result.characterSheet && Object.keys(result.characterSheet).length > 0) {
    const chars = Object.entries(result.characterSheet).map(([k, v]) => `${k}: ${v}`).join(' | ');
    parts.push(`Character Sheet: ${chars}`);
  }
  if (result.locationSheet && Object.keys(result.locationSheet).length > 0) {
    const locs = Object.entries(result.locationSheet).map(([k, v]) => `${k}: ${v}`).join(' | ');
    parts.push(`Location Sheet: ${locs}`);
  }
  if (result.storyBible) {
    if (Array.isArray(result.storyBible.withheld) && result.storyBible.withheld.length > 0) {
      parts.push(`Withheld Secrets (Do Not Reveal Prematurely): ${result.storyBible.withheld.join('; ')}`);
    }
    if (Array.isArray(result.storyBible.forbidden) && result.storyBible.forbidden.length > 0) {
      parts.push(`Forbidden Elements: ${result.storyBible.forbidden.join('; ')}`);
    }
    if (Array.isArray(result.storyBible.lightingArc) && result.storyBible.lightingArc.length > 0) {
      parts.push(
        `Lighting Arc: ${result.storyBible.lightingArc
          .map((lp) => `${lp.phase} (${lp.timeOfDay}): ${lp.lightingDescription}`)
          .join(' -> ')}`
      );
    }
  }
  if (result.thumbnail?.compiledPrompt) {
    parts.push(`Cover Thumbnail Visual Prompt: ${result.thumbnail.compiledPrompt}`);
  }
  if (result.ctaPrompt?.compiledPrompt) {
    parts.push(`Call-to-Action Outro Visual Prompt: ${result.ctaPrompt.compiledPrompt}`);
  }
  if (result.scenes && result.scenes.length > 0) {
    parts.push('Scenes & Visual Beats:');
    result.scenes.forEach((s) => {
      parts.push(`[Scene ${s.index}] Narration: "${s.narratorLine}"`);
      if (Array.isArray(s.beats)) {
        s.beats.forEach((b) => {
          parts.push(`  - Beat ${b.beatIndex} (Phrase: "${b.textSpan}", Shot: ${b.shotType || 'Standard'}, Angle: ${b.cameraAngle || 'eye-level'}, Move: ${b.cameraMovement || 'Static'}): Prompt: "${b.imagePrompt}"`);
        });
      }
    });
  }
  return parts.join('\n');
}

export function getAssistantSystemInstruction(): string {
  return SYSTEM_INSTRUCTION;
}

export async function sendChatMessage(
  history: AssistantChatMessage[],
  newMessage: string,
  apiKey: string,
  modelQuality: GeminiModelQuality = 'standard',
  provider: AiProvider = 'gemini',
  groqModel?: string,
  storyContext?: string,
  newAttachments: AssistantImageAttachment[] = [],
  userSignal?: AbortSignal
): Promise<string> {
  const trimmedKey = (apiKey || '').trim();
  if (!trimmedKey) {
    throw new Error(
      provider === 'groq'
        ? 'Please configure a valid Groq API key in Model & API Options (console.groq.com/keys) to chat with the assistant.'
        : 'Please configure a valid Gemini API key in Model & API Options to chat with the assistant.'
    );
  }

  const effectiveMessage = newMessage.trim() || buildDefaultImagePrompt(newAttachments);
  if (!effectiveMessage) {
    throw new Error('Please enter a message or attach a reference image or video.');
  }

  // Build effective system instruction with active story context if present
  const effectiveSystemInstruction = storyContext && storyContext.trim().length > 0
    ? `${SYSTEM_INSTRUCTION}\n\n================================================================================\nACTIVE STORYBOARD CONTEXT (CURRENT STORY LOADED IN THE APP):\n================================================================================\n${storyContext.trim()}`
    : SYSTEM_INSTRUCTION;

  // Format message history (keep last 6 messages to minimize token usage)
  const recentHistory = history.slice(-6);
  const resolvedGroqModel = resolveDefaultGroqModel(groqModel, modelQuality);
  const maxProviderImages = getMaxImagesForProvider(provider, resolvedGroqModel);
  const sendableAttachmentIds = selectSendableAttachmentIds(recentHistory, newAttachments, maxProviderImages);

  if (provider === 'groq') {
    const targetModel = resolvedGroqModel;
    const supportsVision = isGroqVisionModel(targetModel);

    if (newAttachments.length > 0 && !supportsVision) {
      throw new Error(
        `The active Groq model (${targetModel}) only supports text. Switch to Gemini or select a vision-capable Groq model (such as Qwen 3.8 27B or Llama 4 Scout) under Model Options to analyze reference images and videos.`
      );
    }

    if (newAttachments.length > maxProviderImages) {
      throw new Error(
        `The active Groq model (${targetModel}) accepts up to ${maxProviderImages} reference images or frame sheets per message. Remove extra attachments or switch to Gemini for up to ${MAX_ACTIVE_IMAGES_GEMINI} slots.`
      );
    }

    const totalPayloadBytes = estimateAttachmentsPayloadBytes(newAttachments);
    if (totalPayloadBytes > GROQ_MAX_ATTACHMENT_PAYLOAD_BYTES) {
      const sizeMb = (totalPayloadBytes / (1024 * 1024)).toFixed(1);
      throw new Error(
        `Attached media (${sizeMb} MB) exceeds Groq's ~4 MB request payload ceiling. Remove an image or switch to Google Gemini (20 MB limit).`
      );
    }

    const buildGroqUserContent = (
      text: string,
      attachments: AssistantImageAttachment[] = []
    ): string | GroqChatContentPart[] => {
      const activeImages = supportsVision
        ? attachments.filter((att) => sendableAttachmentIds.has(att.id) && att.dataUrl)
        : [];
      const prefix = buildAttachmentContextPrefix(
        attachments,
        attachments.length > 0 && activeImages.length < attachments.length,
        text
      );
      const combinedText = `${prefix}${text}`.trim();

      if (activeImages.length === 0) {
        return combinedText;
      }

      const parts: GroqChatContentPart[] = [{ type: 'text', text: combinedText }];
      for (const img of activeImages) {
        parts.push({
          type: 'image_url',
          image_url: { url: img.dataUrl },
        });
      }
      return parts;
    };

    const messages: GroqChatMessage[] = [
      { role: 'system', content: effectiveSystemInstruction },
      ...recentHistory.map((msg) => ({
        role: msg.role === 'user' ? ('user' as const) : ('assistant' as const),
        content:
          msg.role === 'user'
            ? buildGroqUserContent(msg.content, msg.attachments || [])
            : msg.content,
      })),
      {
        role: 'user',
        content: buildGroqUserContent(effectiveMessage, newAttachments),
      },
    ];

    try {
      const content = await callGroqChatCompletion(trimmedKey, messages, {
        model: targetModel,
        jsonMode: false,
        includeReasoningOptions: true,
        temperature: 0.6,
        maxTokens: 4096,
        signal: userSignal,
      });

      if (!content || !content.trim()) {
        throw new Error('An error occurred, please try again.');
      }

      return cleanAssistantText(content.trim());
    } catch (err: any) {
      if (err?.name === 'AbortError' || userSignal?.aborted) {
        throw err;
      }
      const msg = err?.message || '';
      throw new Error(msg || 'An error occurred with Groq Assistant, please try again.');
    }
  }

  // Provider: Gemini
  const buildGeminiUserParts = (
    text: string,
    attachments: AssistantImageAttachment[] = []
  ): Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> => {
    const activeImages = attachments.filter(
      (att) => sendableAttachmentIds.has(att.id) && att.base64Data
    );
    const prefix = buildAttachmentContextPrefix(
      attachments,
      attachments.length > 0 && activeImages.length < attachments.length,
      text
    );
    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
      { text: `${prefix}${text}`.trim() },
    ];
    for (const img of activeImages) {
      parts.push({
        inlineData: {
          mimeType: img.mimeType || 'image/jpeg',
          data: img.base64Data,
        },
      });
    }
    return parts;
  };

  const contents: any[] = [];

  // Add conversation turns
  for (const msg of recentHistory) {
    contents.push({
      role: msg.role === 'user' ? 'user' : 'model',
      parts:
        msg.role === 'user'
          ? buildGeminiUserParts(msg.content, msg.attachments || [])
          : [{ text: msg.content }],
    });
  }

  // Add latest user query
  contents.push({
    role: 'user',
    parts: buildGeminiUserParts(effectiveMessage, newAttachments),
  });

  const modelChain = getGeminiExecutionChain(modelQuality);
  let lastModelAttempted = modelChain[0];

  for (let mIdx = 0; mIdx < modelChain.length; mIdx++) {
    const targetModel = modelChain[mIdx];
    lastModelAttempted = targetModel;
    const hasFallbackNext = mIdx < modelChain.length - 1;
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:generateContent?key=${trimmedKey}`;

    try {
      const resp = await fetchGeminiWithThinkingFallback({
        endpoint,
        modelId: targetModel,
        contents,
        systemInstruction: effectiveSystemInstruction,
        requestedLevel: 'low',
        temperature: 0.6,
        topP: 0.9,
        maxTokens: 4096,
        userSignal,
        hasFallbackNext,
        maxAttempts: 4,
        formatBadRequestError: (status, bodyText) =>
          sanitizeGenericErrorMessage(`API error (${status}): ${bodyText}`, trimmedKey, 'gemini', targetModel),
      });

      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        if (hasFallbackNext && (resp.status === 503 || resp.status === 429 || resp.status >= 500)) {
          continue;
        }
        throw new Error(sanitizeGenericErrorMessage(`API error (${resp.status}): ${errText}`, trimmedKey, 'gemini', targetModel));
      }

      const resJson = await resp.json();
      extractAndRecordGeminiUsage(resJson, targetModel);
      const content = extractGeminiResponseText(resJson);
      if (!content) {
        throw new Error('An error occurred, please try again.');
      }

      return cleanAssistantText(content);
    } catch (err: any) {
      if (err?.name === 'AbortError' || userSignal?.aborted) {
        throw err;
      }
      const msg = String(err?.message || '');
      if (hasFallbackNext && /503|429|overloaded|service unavailable|timed out|failed to fetch/i.test(msg)) {
        continue;
      }
      throw new Error(sanitizeGenericErrorMessage(msg || 'An error occurred, please try again.', trimmedKey, 'gemini', lastModelAttempted));
    }
  }

  throw new Error(sanitizeGenericErrorMessage('An error occurred, please try again.', trimmedKey, 'gemini', lastModelAttempted));
}
