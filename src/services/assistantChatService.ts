import {
  AssistantChatMessage,
  AssistantImageAttachment,
  GeminiModelQuality,
  GeminiPipelineTask,
  StoryFormat,
  StoryGenerationResult,
  TaskModelOverrides,
} from '../types';
import { extractAndRecordGeminiUsage } from './aiUsageStorage';
import {
  classifyModelHealthFailure,
  extractGeminiResponseText,
  fetchGeminiWithThinkingFallback,
  getGeminiExecutionChain,
  sanitizeGeminiErrorMessage,
} from './geminiApi';
import { markModelUnhealthy } from './geminiModelRegistry';

const CHAT_STORAGE_KEY = 'storyframe_assistant_chat_history_v1';
export const MAX_ACTIVE_IMAGES_GEMINI = 5;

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
    try {
      const compact = stripHeavyAttachmentPayloads(sliced, 2);
      sessionStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(compact));
    } catch {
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
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<\/?think>/gi, '')
    .replace(/\*/g, '')
    .replace(/[\u2014\u2013]/g, ', ')
    .replace(/\s+--(?![a-z0-9])\s*/gi, ', ')
    .replace(/\s+--$/g, '')
    .replace(
      /[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F1E0}-\u{1F1FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F900}-\u{1F9FF}\u{1FA70}-\u{1FAFF}]/gu,
      ''
    )
    .trim();
}

const SYSTEM_INSTRUCTION = `You are the StoryFrame Project Assistant.

1. CREATOR & AUTHOR:
- Imaqtpyke built this project (StoryFrame).
- If asked who built or created StoryFrame, answer directly: "Imaqtpyke built this project."

2. WHAT STORYFRAME DOES:
- StoryFrame turns any story or script into scene-by-scene, copy-paste-ready prompts powered by Google Gemini.
- Text to Image Mode creates frozen still-frame prompts ending with --ar 9:16 or --ar 16:9.
- Text to Video Mode creates timed video prompts (for example 3s, 4s, or 5s Google Flow clips) or Start Frame + Motion pairs for Image-to-Video.

3. CLEAR & DIRECT ANSWERS:
- Answer directly using simple, clear everyday words and complete sentences.
- Zero asterisks (*), zero em dashes (use hyphens - or colons :), zero emojis, and no throat-clearing filler like "Sure!" or "Certainly!".
- Stay focused on storytelling, scripts, visual styles, thumbnail prompts, CTA outro prompts, storyboard beats, and StoryFrame. Politely decline unrelated coding/trivia/homework requests.

4. CUSTOM THUMBNAIL & CTA OUTRO PROMPTS (ON DEMAND):
- When the user asks for a Cover Thumbnail prompt or CTA Outro prompt (or clicks the quick action buttons):
  - Ground the prompt strictly in the active story's Story Bible, locked cast appearance, visual style, color palette, and format (--ar 9:16 or --ar 16:9 for still frames, or clip cues if video outro is requested).
  - Never spoil late plot twists in a Cover Thumbnail; sell curiosity, focal emotion, and strong silhouette contrast.
  - Honor the story's visual medium 100% (never add photoreal camera lens jargon to stickman, line art, or 2D drawn styles).
  - Wrap the copy-paste-ready prompt inside a copyable block so the user gets a 1-click Copy card:
    [COPYABLE_PROMPT title="Cover Thumbnail Prompt"]
    Full copy-ready thumbnail prompt here...
    [/COPYABLE_PROMPT]
    or
    [COPYABLE_PROMPT title="CTA Outro Prompt"]
    Full copy-ready CTA outro prompt here...
    [/COPYABLE_PROMPT]

5. BEAT REVISION ACTION TAG:
- When the user asks to revise or deduplicate a specific beat (e.g. Scene 1 Beat 2 or S1 B2):
  - Precede the tag with 1 clear sentence explaining what changed.
  - Wrap the full revised prompt inside:
    [REVISE_BEAT scene=X beat=Y]
    Full revised visual prompt text here...
    [/REVISE_BEAT]
  - Match the active story's visual style, cast locks, and modality (still frames end with --ar 9:16 or --ar 16:9 with zero motion verbs; video prompts include (~Xs clip) and Audio cue with zero --ar flag).

6. REFERENCE IMAGE & VIDEO STYLE EXTRACTION:
- When the user attaches reference images or sampled video frame sheets:
  - If user requests texture only: extract ONLY surface/material texture in 5 to 18 words, omitting characters, outfits, and locations.
  - For video frame sheets (unless told otherwise): extract ONLY the pure visual rendering style in 6 to 22 words, omitting video characters, rooms, or objects so it transfers cleanly to any story.
  - For still images: extract concise rendering style plus visible character traits when appropriate.
  - Wrap the extracted phrase in:
    [APPLY_CHARACTER_STYLE]
    Concise plain-text visual style phrase ready for StoryFrame.
    [/APPLY_CHARACTER_STYLE]`;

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

export interface AssistantCopyablePromptSegment {
  type: 'copyable_prompt';
  title: string;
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
  | AssistantCopyablePromptSegment
  | ApplyCharacterStyleSegment;

export function parseMessageSegments(content: string, messageId: string): AssistantMessageSegment[] {
  const segments: AssistantMessageSegment[] = [];
  const regex =
    /\[(REVISE_BEAT\s+scene=(\d+)\s+beat=(\d+)|COPYABLE_PROMPT(?:\s+title="([^"]*)")?|APPLY_CHARACTER_STYLE)\]([\s\S]*?)\[\/(?:REVISE_BEAT|COPYABLE_PROMPT|APPLY_CHARACTER_STYLE)\]/gi;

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
    const body = (match[5] || '').trim();
    const tagId = `${messageId}-seg-${indexCounter++}`;

    if (fullTag.toUpperCase().startsWith('REVISE_BEAT')) {
      segments.push({
        type: 'revise_beat',
        scene: parseInt(match[2], 10),
        beat: parseInt(match[3], 10),
        prompt: body,
        tagId,
      });
    } else if (fullTag.toUpperCase().startsWith('COPYABLE_PROMPT')) {
      segments.push({
        type: 'copyable_prompt',
        title: (match[4] || '').trim() || 'Ready-to-Use Prompt',
        prompt: body,
        tagId,
      });
    } else if (fullTag.toUpperCase() === 'APPLY_CHARACTER_STYLE') {
      segments.push({
        type: 'apply_character_style',
        style: body,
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
    return 'Analyze the attached reference image(s) and sampled video frames frame by frame to extract a concise, reusable visual style without environments or props, plus character traits only from the reference image(s).';
  }
  if (hasVideo) {
    return 'Analyze the attached reference video frames chronologically frame by frame and extract ONLY the pure, reusable visual style (art medium, graphic fidelity, surface texture, and general lighting/color mood) as one concise phrase for StoryFrame.';
  }
  return 'Analyze the attached reference image(s) thoroughly and extract a consistent character and visual style description for StoryFrame.';
}

export function selectSendableAttachmentIds(
  recentHistory: AssistantChatMessage[],
  newAttachments: AssistantImageAttachment[],
  maxImages: number = MAX_ACTIVE_IMAGES_GEMINI
): Set<string> {
  const allowedIds = new Set<string>();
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

  const mentionsTexture = /\b(?:textures?|materiality|surface\s+(?:finish|grain|detail|feel|patterns?))\b/i.test(
    low
  );
  const excludesStyleOrChar = /\b(?:not|no|without|exclude|excluding|skip|omit|except)\b[^.!?\n]{0,60}\b(?:character|outfit|environment|setting|background|visual\s+style|style)\b/i.test(
    low
  );
  const textureOnlyPhrase = /\b(?:only|just|purely|strictly)\b[^.!?\n]{0,24}\btextures?\b|\btextures?\s+(?:only|alone)\b/i.test(
    low
  );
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
      return `[Reference Image ${idx + 1}: TEXTURE-ONLY EXTRACTION - extract ONLY tactile surface/material textures; DO NOT mention characters, outfits, environments, or lighting${stateNote}]`;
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
      ? `Modality: video (${result.videoWorkflow === 'i2v' ? 'Google Flow I2V' : 'Text-to-Video'}, ~${result.targetVideoDuration || 5}s clip duration)`
      : `Modality: image (Text-to-Image)`
  );
  if (result.styleProfile) {
    const eraPart = result.styleProfile.era ? `; Era: ${result.styleProfile.era}` : '';
    const settingPart = result.styleProfile.setting || result.styleProfile.eraAndSetting || 'N/A';
    parts.push(
      `Style Profile: Family: ${result.styleProfile.styleFamily || 'photoreal'}; Art Style: ${result.styleProfile.artStyle || 'N/A'}; Palette: ${result.styleProfile.colorPalette || 'N/A'}; Lighting: ${result.styleProfile.lighting || 'N/A'}${eraPart}; Setting: ${settingPart}`
    );
  }
  if (result.characterSheet && Object.keys(result.characterSheet).length > 0) {
    const chars = Object.entries(result.characterSheet)
      .map(([k, v]) => `${k}: ${v}`)
      .join(' | ');
    parts.push(`Character Sheet: ${chars}`);
  }
  if (result.locationSheet && Object.keys(result.locationSheet).length > 0) {
    const locs = Object.entries(result.locationSheet)
      .map(([k, v]) => `${k}: ${v}`)
      .join(' | ');
    parts.push(`Location Sheet: ${locs}`);
  }
  if (result.storyBible) {
    if (Array.isArray(result.storyBible.props) && result.storyBible.props.length > 0) {
      parts.push(
        `Prop Sheet: ${result.storyBible.props.map((p) => `${p.name}: ${p.shortLock}`).join(' | ')}`
      );
    }
    if (result.storyBible.spatialMap) {
      parts.push(`Spatial Map: ${result.storyBible.spatialMap}`);
    }
    if (Array.isArray(result.storyBible.withheld) && result.storyBible.withheld.length > 0) {
      parts.push(`Withheld Secrets (Do Not Reveal Prematurely): ${result.storyBible.withheld.join('; ')}`);
    }
    if (Array.isArray(result.storyBible.forbidden) && result.storyBible.forbidden.length > 0) {
      parts.push(`Forbidden Elements: ${result.storyBible.forbidden.join('; ')}`);
    }
  }
  if (result.scenes && result.scenes.length > 0) {
    parts.push('Scenes & Visual Beats:');
    result.scenes.forEach((s) => {
      parts.push(`[Scene ${s.index}] Narration: "${s.narratorLine}"`);
      if (Array.isArray(s.beats)) {
        s.beats.forEach((b) => {
          parts.push(
            `  - Beat ${b.beatIndex} (Line: "${b.textSpan}", Shot: ${b.shotType || 'Standard'}, Angle: ${b.cameraAngle || 'eye-level'}): Prompt: "${b.startFramePrompt || b.imagePrompt}"`
          );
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
  storyContext?: string,
  newAttachments: AssistantImageAttachment[] = [],
  userSignal?: AbortSignal,
  taskOverrides?: TaskModelOverrides
): Promise<string> {
  const trimmedKey = (apiKey || '').trim();
  if (!trimmedKey) {
    throw new Error('Please add your Gemini API key in Model & API Settings to chat with the assistant.');
  }

  const effectiveMessage = newMessage.trim() || buildDefaultImagePrompt(newAttachments);
  if (!effectiveMessage) {
    throw new Error('Please enter a message or attach a reference image or video.');
  }

  const effectiveSystemInstruction =
    storyContext && storyContext.trim().length > 0
      ? `${SYSTEM_INSTRUCTION}\n\nACTIVE STORYBOARD CONTEXT:\n${storyContext.trim()}`
      : SYSTEM_INSTRUCTION;

  const recentHistory = history.slice(-6);
  const sendableAttachmentIds = selectSendableAttachmentIds(recentHistory, newAttachments, MAX_ACTIVE_IMAGES_GEMINI);
  const hasMultimodalAttachments =
    newAttachments.some((a) => sendableAttachmentIds.has(a.id) && Boolean(a.base64Data)) ||
    recentHistory.some((m) =>
      (m.attachments || []).some((a) => sendableAttachmentIds.has(a.id) && Boolean(a.base64Data))
    );
  const task: GeminiPipelineTask = hasMultimodalAttachments ? 'assistant_multimodal' : 'assistant_text';

  const buildGeminiUserParts = (
    text: string,
    attachments: AssistantImageAttachment[] = []
  ): Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> => {
    const activeImages = attachments.filter((att) => sendableAttachmentIds.has(att.id) && att.base64Data);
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
  for (const msg of recentHistory) {
    contents.push({
      role: msg.role === 'user' ? 'user' : 'model',
      parts:
        msg.role === 'user'
          ? buildGeminiUserParts(msg.content, msg.attachments || [])
          : [{ text: msg.content }],
    });
  }
  contents.push({
    role: 'user',
    parts: buildGeminiUserParts(effectiveMessage, newAttachments),
  });

  const modelChain = getGeminiExecutionChain(modelQuality, undefined, task, taskOverrides);
  let lastModelAttempted = modelChain[0];

  for (let mIdx = 0; mIdx < modelChain.length; mIdx++) {
    const targetModel = modelChain[mIdx];
    lastModelAttempted = targetModel;
    const hasFallbackNext = mIdx < modelChain.length - 1;
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:generateContent`;

    try {
      const resp = await fetchGeminiWithThinkingFallback({
        endpoint,
        apiKey: trimmedKey,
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
          sanitizeGeminiErrorMessage(`API error (${status}): ${bodyText}`, trimmedKey, targetModel),
      });

      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        if (hasFallbackNext && (resp.status === 503 || resp.status === 429 || resp.status === 404 || resp.status >= 500)) {
          const failure = classifyModelHealthFailure(resp.status, errText);
          if (failure) {
            markModelUnhealthy(targetModel, failure.reason, failure.retryAfterMs);
          }
          continue;
        }
        throw new Error(sanitizeGeminiErrorMessage(`API error (${resp.status}): ${errText}`, trimmedKey, targetModel));
      }

      const resJson = await resp.json();
      extractAndRecordGeminiUsage(resJson, targetModel);
      const content = extractGeminiResponseText(resJson);
      if (!content) {
        if (hasFallbackNext) {
          continue;
        }
        throw new Error('Empty response from assistant. Please try again.');
      }

      return cleanAssistantText(content);
    } catch (err: any) {
      if (err?.name === 'AbortError' || userSignal?.aborted) {
        throw err;
      }
      const msg = String(err?.message || '');
      if (hasFallbackNext && /503|429|404|not_found|overloaded|service unavailable|timed out|failed to fetch/i.test(msg)) {
        const failure = classifyModelHealthFailure(undefined, msg);
        if (failure) {
          markModelUnhealthy(targetModel, failure.reason, failure.retryAfterMs);
        }
        continue;
      }
      throw new Error(sanitizeGeminiErrorMessage(msg || 'Assistant error. Please try again.', trimmedKey, lastModelAttempted));
    }
  }

  throw new Error(sanitizeGeminiErrorMessage('Assistant error. Please try again.', trimmedKey, lastModelAttempted));
}
