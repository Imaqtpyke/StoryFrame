import {
  easeOutCubic,
  getActiveBeatAtTime,
  groupWordsForKaraoke,
  springProgress,
} from './blueprintUtils';
import type { StudioBackdrop3DRenderer } from './backdrop3d';
import {
  STYLE_PRESETS,
  type StylePresetTokens,
  type VideoStudioBeat,
  type VideoStudioProject,
} from './types';

export type RenderMediaSource = HTMLImageElement | HTMLCanvasElement | HTMLVideoElement | ImageBitmap;

export interface RenderFrameOptions {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  project: VideoStudioProject;
  timeSec: number;
  mediaMap?: Map<string, RenderMediaSource>;
  backdrop3D?: StudioBackdrop3DRenderer | null;
  includeSafeZone?: boolean;
}

// Pre-generated subtle grain tile so per-frame film grain is nearly zero CPU cost.
let cachedGrainCanvas: HTMLCanvasElement | null = null;
function getGrainTile(): HTMLCanvasElement {
  if (cachedGrainCanvas) return cachedGrainCanvas;
  const tile = document.createElement('canvas');
  tile.width = 160;
  tile.height = 160;
  const gctx = tile.getContext('2d');
  if (gctx) {
    const img = gctx.createImageData(160, 160);
    let seed = 918273;
    for (let i = 0; i < img.data.length; i += 4) {
      seed = (seed * 16807) % 2147483647;
      const v = (seed & 255);
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    gctx.putImageData(img, 0, 0);
  }
  cachedGrainCanvas = tile;
  return tile;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const clean = (text || '').trim();
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
    } else {
      if (line) lines.push(line);
      line = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (line && lines.length < maxLines) {
    lines.push(line);
  }
  return lines;
}

function drawFittedTextBlock(params: {
  ctx: CanvasRenderingContext2D;
  text: string;
  x: number;
  y: number;
  maxWidth: number;
  maxLines: number;
  fontSize: number;
  minFontSize: number;
  fontFamily: string;
  fontWeight: number;
  color: string;
  align?: CanvasTextAlign;
  lineHeight?: number;
}): number {
  const {
    ctx,
    text,
    x,
    y,
    maxWidth,
    maxLines,
    fontFamily,
    fontWeight,
    color,
    align = 'left',
    lineHeight = 1.18,
  } = params;
  let size = params.fontSize;
  let lines: string[] = [];

  while (size >= params.minFontSize) {
    ctx.font = `${fontWeight} ${size}px ${fontFamily}`;
    lines = wrapLines(ctx, text, maxWidth, maxLines);
    const fitsWidth = lines.every((l) => ctx.measureText(l).width <= maxWidth + 2);
    const joinedWords = lines.join(' ').split(/\s+/).filter(Boolean).length;
    const totalWords = (text || '').trim().split(/\s+/).filter(Boolean).length;
    if (fitsWidth && joinedWords >= totalWords) break;
    size -= Math.max(1, Math.round(params.fontSize * 0.08));
  }

  ctx.font = `${fontWeight} ${size}px ${fontFamily}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'top';
  const step = size * lineHeight;
  lines.forEach((l, i) => {
    ctx.fillText(l, x, y + i * step);
  });
  return y + lines.length * step;
}

function drawMediaCover(
  ctx: CanvasRenderingContext2D,
  media: RenderMediaSource,
  x: number,
  y: number,
  w: number,
  h: number,
  fit: 'cover' | 'contain' = 'cover'
): void {
  const mw =
    media instanceof HTMLVideoElement
      ? media.videoWidth
      : media instanceof HTMLImageElement
        ? media.naturalWidth || media.width
        : media.width;
  const mh =
    media instanceof HTMLVideoElement
      ? media.videoHeight
      : media instanceof HTMLImageElement
        ? media.naturalHeight || media.height
        : media.height;
  if (!mw || !mh) return;

  const srcRatio = mw / mh;
  const dstRatio = w / h;
  let drawW = w;
  let drawH = h;
  let drawX = x;
  let drawY = y;

  const useCover = fit === 'cover';
  if ((srcRatio > dstRatio && useCover) || (srcRatio < dstRatio && !useCover)) {
    drawH = h;
    drawW = h * srcRatio;
    drawX = x + (w - drawW) / 2;
  } else {
    drawW = w;
    drawH = w / srcRatio;
    drawY = y + (h - drawH) / 2;
  }

  ctx.drawImage(media, drawX, drawY, drawW, drawH);
}

function computeCameraTransform(
  cameraMove: VideoStudioBeat['cameraMove'],
  progress: number,
  timeSec: number,
  w: number,
  h: number
): { scale: number; tx: number; ty: number } {
  const p = easeOutCubic(progress);
  const microX = Math.sin(timeSec * 0.7) * w * 0.004;
  const microY = Math.cos(timeSec * 0.55) * h * 0.003;
  switch (cameraMove) {
    case 'zoom_in':
      return { scale: 1.0 + p * 0.075, tx: microX, ty: microY };
    case 'zoom_out':
      return { scale: 1.08 - p * 0.075, tx: microX, ty: microY };
    case 'pan_left':
      return { scale: 1.06, tx: (0.5 - p) * w * 0.045 + microX, ty: microY };
    case 'pan_right':
      return { scale: 1.06, tx: (p - 0.5) * w * 0.045 + microX, ty: microY };
    case 'static_drift':
    default:
      return { scale: 1.015 + Math.sin(timeSec * 0.4) * 0.008, tx: microX, ty: microY };
  }
}

function drawCardShell(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  tokens: StylePresetTokens
): void {
  ctx.save();
  ctx.shadowColor = tokens.id === 'minimal_clean_light' ? 'rgba(0,0,0,0.12)' : 'rgba(0,0,0,0.48)';
  ctx.shadowBlur = Math.max(12, w * 0.045);
  ctx.shadowOffsetY = Math.max(6, h * 0.035);
  drawRoundedRect(ctx, x, y, w, h, radius);
  ctx.fillStyle = tokens.surface;
  ctx.fill();
  ctx.restore();

  drawRoundedRect(ctx, x, y, w, h, radius);
  ctx.strokeStyle = tokens.surfaceBorder;
  ctx.lineWidth = Math.max(1, w * 0.0025);
  ctx.stroke();
}

function parseAnimatedNumber(raw: string | undefined, fallback: number): {
  prefix: string;
  target: number;
  suffix: string;
  decimals: number;
} {
  if (!raw) return { prefix: '', target: fallback, suffix: '', decimals: 0 };
  const match = raw.match(/^([^0-9-]*)(-?[\d,]+(?:\.\d+)?)(.*)$/);
  if (!match) return { prefix: '', target: fallback, suffix: '', decimals: 0 };
  const numStr = match[2].replace(/,/g, '');
  const decimals = numStr.includes('.') ? numStr.split('.')[1].length : 0;
  return {
    prefix: match[1] || '',
    target: Number(numStr) || fallback,
    suffix: match[3] || '',
    decimals,
  };
}

function formatAnimatedNumber(
  spec: ReturnType<typeof parseAnimatedNumber>,
  progress: number
): string {
  const val = spec.target * easeOutCubic(progress);
  const formatted =
    spec.decimals > 0
      ? val.toFixed(spec.decimals)
      : Math.round(val).toLocaleString('en-US');
  return `${spec.prefix}${formatted}${spec.suffix}`;
}

function renderTemplate(params: {
  ctx: CanvasRenderingContext2D;
  beat: VideoStudioBeat;
  tokens: StylePresetTokens;
  accent: string;
  w: number;
  h: number;
  localTime: number;
  progress: number;
  isPortrait: boolean;
  media?: RenderMediaSource;
}): void {
  const { ctx, beat, tokens, accent, w, h, localTime, progress, isPortrait, media } = params;
  const unit = Math.min(w, h);
  const pad = unit * 0.08;
  const cardW = isPortrait ? w * 0.84 : w * 0.64;
  const centerX = w / 2;
  const stageTop = isPortrait ? h * 0.16 : h * 0.13;
  const stageH = isPortrait ? h * 0.56 : h * 0.62;
  const stageCenterY = stageTop + stageH / 2;
  const cardLeft = centerX - cardW / 2;
  const radius = Math.max(8, unit * 0.022);
  const snap = springProgress(localTime, 220, 18);

  if (beat.template === 'notification_stack') {
    const rows = beat.items.length > 0 ? beat.items.slice(0, 3) : [beat.headline, beat.subline || 'Live alert received'];
    const itemH = Math.min(stageH * 0.25, unit * 0.17);
    const gap = unit * 0.028;
    const totalH = rows.length * itemH + (rows.length - 1) * gap;
    const startY = stageCenterY - totalH / 2;

    rows.forEach((row, idx) => {
      const s =
        idx === 0
          ? Math.max(0.72, springProgress(localTime + 0.06, 250, 19))
          : springProgress(localTime - idx * 0.14, 250, 19);
      const yOffset = (1 - Math.min(1.06, s)) * unit * 0.08;
      const alpha = idx === 0 ? Math.max(0.88, Math.min(1, s * 1.4)) : Math.max(0, Math.min(1, s * 1.4));
      const y = startY + idx * (itemH + gap) + yOffset;
      ctx.save();
      ctx.globalAlpha = alpha;
      drawCardShell(ctx, cardLeft, y, cardW, itemH, radius, tokens);

      // Accent notification square
      const boxSize = itemH * 0.44;
      drawRoundedRect(ctx, cardLeft + pad * 0.55, y + (itemH - boxSize) / 2, boxSize, boxSize, radius * 0.55);
      ctx.fillStyle = tokens.accentSoft;
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = Math.max(1.5, unit * 0.003);
      ctx.stroke();

      ctx.fillStyle = accent;
      ctx.font = `700 ${Math.round(boxSize * 0.48)}px ${tokens.fontBody}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(idx + 1), cardLeft + pad * 0.55 + boxSize / 2, y + itemH / 2 + 1);

      const textX = cardLeft + pad * 0.55 + boxSize + unit * 0.032;
      const textMaxW = cardW - (textX - cardLeft) - pad * 0.45 - unit * 0.135;
      drawFittedTextBlock({
        ctx,
        text: idx === 0 ? beat.headline : row,
        x: textX,
        y: y + itemH * 0.22,
        maxWidth: textMaxW,
        maxLines: 2,
        fontSize: Math.round(unit * 0.039),
        minFontSize: Math.round(unit * 0.025),
        fontFamily: tokens.fontBody,
        fontWeight: 600,
        color: tokens.ink,
      });

      ctx.font = `500 ${Math.round(unit * 0.025)}px ${tokens.fontBody}`;
      ctx.fillStyle = tokens.inkMuted;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillText(`${idx + 1}m ago`, cardLeft + cardW - pad * 0.45, y + itemH * 0.2);
      ctx.restore();
    });
    return;
  }

  if (beat.template === 'stripe_revenue') {
    const cardH = Math.min(stageH * 0.72, unit * 0.56);
    const y = stageCenterY - cardH / 2;
    const scale = 0.88 + 0.12 * Math.min(1.06, snap);
    ctx.save();
    ctx.translate(centerX, stageCenterY);
    ctx.scale(scale, scale);
    ctx.translate(-centerX, -stageCenterY);
    drawCardShell(ctx, cardLeft, y, cardW, cardH, radius, tokens);

    // Header label + accent indicator bar
    drawRoundedRect(ctx, cardLeft + pad * 0.7, y + pad * 0.7, unit * 0.012, unit * 0.042, 4);
    ctx.fillStyle = accent;
    ctx.fill();

    ctx.font = `600 ${Math.round(unit * 0.029)}px ${tokens.fontBody}`;
    ctx.fillStyle = tokens.inkMuted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText((beat.statLabel || 'PAYOUT CONFIRMED').toUpperCase(), cardLeft + pad * 1.05, y + pad * 0.76);

    const numSpec = parseAnimatedNumber(beat.statValue || '$14,820', 14820);
    const countProgress = localTime <= 0.02 ? 1 : Math.min(1, localTime / 1.1);
    const displayValue = formatAnimatedNumber(numSpec, countProgress);
    ctx.font = `700 ${Math.round(unit * 0.105)}px ${tokens.fontDisplay}`;
    ctx.fillStyle = tokens.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(displayValue, cardLeft + pad * 0.7, y + cardH * 0.24);

    // Sparkline graph
    const chartX = cardLeft + pad * 0.7;
    const chartW = cardW - pad * 1.4;
    const chartY = y + cardH * 0.56;
    const chartH = cardH * 0.2;
    const pts = [0.78, 0.72, 0.64, 0.69, 0.51, 0.42, 0.31, 0.16];
    const drawCount = Math.max(2, Math.round(pts.length * Math.min(1, easeOutCubic(localTime / 1.2))));
    ctx.beginPath();
    for (let i = 0; i < drawCount; i += 1) {
      const px = chartX + (chartW * i) / (pts.length - 1);
      const py = chartY + chartH * pts[i];
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = accent;
    ctx.lineWidth = Math.max(2.5, unit * 0.006);
    ctx.lineJoin = 'round';
    ctx.stroke();

    drawFittedTextBlock({
      ctx,
      text: beat.headline,
      x: cardLeft + pad * 0.7,
      y: y + cardH * 0.81,
      maxWidth: cardW - pad * 1.4,
      maxLines: 2,
      fontSize: Math.round(unit * 0.036),
      minFontSize: Math.round(unit * 0.024),
      fontFamily: tokens.fontBody,
      fontWeight: 500,
      color: tokens.inkMuted,
    });
    ctx.restore();
    return;
  }

  if (beat.template === 'map_stat_counter') {
    const cardH = Math.min(stageH * 0.78, unit * 0.62);
    const y = stageCenterY - cardH / 2;
    drawCardShell(ctx, cardLeft, y, cardW, cardH, radius, tokens);

    // Subtle geometric radar dot grid
    const cols = 13;
    const rows = 7;
    const gx = cardLeft + pad * 0.65;
    const gy = y + cardH * 0.16;
    const gw = cardW - pad * 1.3;
    const gh = cardH * 0.42;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const px = gx + (c / (cols - 1)) * gw;
        const py = gy + (r / (rows - 1)) * gh;
        const isActive = (r * 7 + c * 11) % 5 === 0;
        const pulse = isActive ? 1 + Math.sin(localTime * 4 + c) * 0.3 : 1;
        ctx.beginPath();
        ctx.arc(px, py, (isActive ? unit * 0.009 : unit * 0.0045) * pulse, 0, Math.PI * 2);
        ctx.fillStyle = isActive ? accent : tokens.surfaceBorder;
        ctx.fill();
      }
    }

    const numSpec = parseAnimatedNumber(beat.statValue || '42', 42);
    const countProgress = localTime <= 0.02 ? 1 : Math.min(1, localTime / 1.15);
    ctx.font = `700 ${Math.round(unit * 0.095)}px ${tokens.fontDisplay}`;
    ctx.fillStyle = tokens.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(formatAnimatedNumber(numSpec, countProgress), cardLeft + pad * 0.65, y + cardH * 0.63);

    drawFittedTextBlock({
      ctx,
      text: beat.headline,
      x: cardLeft + pad * 0.65,
      y: y + cardH * 0.8,
      maxWidth: cardW - pad * 1.3,
      maxLines: 2,
      fontSize: Math.round(unit * 0.036),
      minFontSize: Math.round(unit * 0.024),
      fontFamily: tokens.fontBody,
      fontWeight: 500,
      color: tokens.inkMuted,
    });
    return;
  }

  if (beat.template === 'checklist_progress') {
    const items = beat.items.length > 0 ? beat.items.slice(0, 4) : [beat.headline, 'Build preview', 'Ship fast'];
    const cardH = Math.min(stageH * 0.8, unit * (0.28 + items.length * 0.11));
    const y = stageCenterY - cardH / 2;
    drawCardShell(ctx, cardLeft, y, cardW, cardH, radius, tokens);

    const headerBottom = drawFittedTextBlock({
      ctx,
      text: beat.headline,
      x: cardLeft + pad * 0.65,
      y: y + pad * 0.6,
      maxWidth: cardW - pad * 1.3,
      maxLines: 2,
      fontSize: Math.round(unit * 0.048),
      minFontSize: Math.round(unit * 0.03),
      fontFamily: tokens.fontDisplay,
      fontWeight: 600,
      color: tokens.ink,
    });

    // Progress bar
    const barY = headerBottom + unit * 0.025;
    const barW = cardW - pad * 1.3;
    const barH = Math.max(6, unit * 0.012);
    drawRoundedRect(ctx, cardLeft + pad * 0.65, barY, barW, barH, barH / 2);
    ctx.fillStyle = tokens.surfaceBorder;
    ctx.fill();
    drawRoundedRect(ctx, cardLeft + pad * 0.65, barY, barW * easeOutCubic(Math.min(1, progress * 1.2)), barH, barH / 2);
    ctx.fillStyle = accent;
    ctx.fill();

    let itemY = barY + unit * 0.055;
    items.forEach((item, idx) => {
      const done = progress >= (idx + 0.35) / Math.max(1, items.length);
      const s = springProgress(localTime - idx * 0.14, 240, 20);
      const checkSize = unit * 0.042;
      ctx.save();
      ctx.globalAlpha = Math.max(0.2, Math.min(1, s * 1.3));
      drawRoundedRect(ctx, cardLeft + pad * 0.65, itemY, checkSize, checkSize, 6);
      ctx.fillStyle = done ? accent : 'transparent';
      ctx.fill();
      ctx.strokeStyle = done ? accent : tokens.surfaceBorder;
      ctx.lineWidth = Math.max(1.5, unit * 0.003);
      ctx.stroke();

      if (done) {
        ctx.beginPath();
        ctx.moveTo(cardLeft + pad * 0.65 + checkSize * 0.24, itemY + checkSize * 0.54);
        ctx.lineTo(cardLeft + pad * 0.65 + checkSize * 0.44, itemY + checkSize * 0.74);
        ctx.lineTo(cardLeft + pad * 0.65 + checkSize * 0.78, itemY + checkSize * 0.3);
        ctx.strokeStyle = tokens.captionActiveInk;
        ctx.lineWidth = Math.max(2, unit * 0.0045);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
      }

      drawFittedTextBlock({
        ctx,
        text: item,
        x: cardLeft + pad * 0.65 + checkSize + unit * 0.028,
        y: itemY + unit * 0.004,
        maxWidth: cardW - pad * 1.3 - checkSize - unit * 0.03,
        maxLines: 2,
        fontSize: Math.round(unit * 0.035),
        minFontSize: Math.round(unit * 0.023),
        fontFamily: tokens.fontBody,
        fontWeight: done ? 600 : 400,
        color: done ? tokens.ink : tokens.inkMuted,
      });
      ctx.restore();
      itemY += Math.max(unit * 0.088, (y + cardH - (barY + unit * 0.08)) / items.length);
    });
    return;
  }

  if (beat.template === 'scrolling_mobile') {
    const phoneW = isPortrait ? w * 0.58 : w * 0.3;
    const phoneH = stageH * 0.92;
    const phoneX = centerX - phoneW / 2;
    const phoneY = stageCenterY - phoneH / 2;
    drawCardShell(ctx, phoneX, phoneY, phoneW, phoneH, radius * 1.4, tokens);

    // Top speaker notch
    drawRoundedRect(ctx, centerX - phoneW * 0.16, phoneY + phoneH * 0.03, phoneW * 0.32, Math.max(5, phoneH * 0.015), 4);
    ctx.fillStyle = tokens.surfaceBorder;
    ctx.fill();

    // Inner clipped viewport
    const innerPad = phoneW * 0.06;
    const vx = phoneX + innerPad;
    const vy = phoneY + phoneH * 0.075;
    const vw = phoneW - innerPad * 2;
    const vh = phoneH * 0.87;
    ctx.save();
    drawRoundedRect(ctx, vx, vy, vw, vh, radius * 0.8);
    ctx.clip();
    ctx.fillStyle = tokens.bgBase;
    ctx.fillRect(vx, vy, vw, vh);

    const scrollY = -progress * vh * 0.42;
    const feedItems = [beat.headline, ...(beat.items.length > 0 ? beat.items : ['Step one insight', 'Metric highlight', 'Save for later'])];
    let fy = vy + innerPad + scrollY;
    feedItems.forEach((label, idx) => {
      const fh = vh * 0.31;
      drawRoundedRect(ctx, vx + innerPad * 0.4, fy, vw - innerPad * 0.8, fh, radius * 0.55);
      ctx.fillStyle = idx === 0 ? tokens.accentSoft : tokens.surface;
      ctx.fill();
      ctx.strokeStyle = idx === 0 ? accent : tokens.surfaceBorder;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      drawFittedTextBlock({
        ctx,
        text: label,
        x: vx + innerPad * 0.9,
        y: fy + fh * 0.24,
        maxWidth: vw - innerPad * 1.8,
        maxLines: 3,
        fontSize: Math.round(unit * 0.032),
        minFontSize: Math.round(unit * 0.02),
        fontFamily: idx === 0 ? tokens.fontDisplay : tokens.fontBody,
        fontWeight: idx === 0 ? 700 : 500,
        color: tokens.ink,
      });
      fy += fh + innerPad * 0.7;
    });
    ctx.restore();
    return;
  }

  if (beat.template === 'glass_vault_reveal') {
    const cardH = Math.min(stageH * 0.7, unit * 0.54);
    const y = stageCenterY - cardH / 2;
    drawCardShell(ctx, cardLeft, y, cardW, cardH, radius, tokens);

    // Minimal lock vector drawn cleanly on Canvas
    const unlocked = progress > 0.32;
    const lockX = centerX;
    const lockY = y + cardH * 0.28;
    const lw = unit * 0.085;
    const lh = unit * 0.068;
    const shackleLift = unlocked ? -unit * 0.024 * springProgress(localTime - beat.durationSec * 0.32, 260, 16) : 0;

    ctx.strokeStyle = accent;
    ctx.lineWidth = Math.max(3, unit * 0.008);
    ctx.beginPath();
    ctx.arc(lockX, lockY - lh * 0.45 + shackleLift, lw * 0.3, Math.PI, 0, false);
    ctx.stroke();

    drawRoundedRect(ctx, lockX - lw / 2, lockY - lh * 0.42, lw, lh, radius * 0.45);
    ctx.fillStyle = tokens.accentSoft;
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = Math.max(2, unit * 0.004);
    ctx.stroke();

    drawFittedTextBlock({
      ctx,
      text: beat.headline,
      x: centerX,
      y: y + cardH * 0.48,
      maxWidth: cardW - pad * 1.2,
      maxLines: 2,
      fontSize: Math.round(unit * 0.062),
      minFontSize: Math.round(unit * 0.032),
      fontFamily: tokens.fontDisplay,
      fontWeight: 700,
      color: tokens.ink,
      align: 'center',
    });

    if (beat.subline) {
      drawFittedTextBlock({
        ctx,
        text: beat.subline,
        x: centerX,
        y: y + cardH * 0.72,
        maxWidth: cardW - pad * 1.4,
        maxLines: 2,
        fontSize: Math.round(unit * 0.033),
        minFontSize: Math.round(unit * 0.022),
        fontFamily: tokens.fontBody,
        fontWeight: 400,
        color: tokens.inkMuted,
        align: 'center',
      });
    }
    return;
  }

  if (beat.template === 'terminal_typing') {
    const cardH = Math.min(stageH * 0.72, unit * 0.56);
    const y = stageCenterY - cardH / 2;
    drawCardShell(ctx, cardLeft, y, cardW, cardH, radius, tokens);

    // Top bar with subtle window dots
    const barH = Math.max(28, unit * 0.062);
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    ctx.fillRect(cardLeft, y, cardW, barH);
    ctx.beginPath();
    ctx.moveTo(cardLeft, y + barH);
    ctx.lineTo(cardLeft + cardW, y + barH);
    ctx.strokeStyle = tokens.surfaceBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    ['#EF4444', '#F59E0B', '#22C55E'].forEach((c, i) => {
      ctx.beginPath();
      ctx.arc(cardLeft + pad * 0.45 + i * unit * 0.026, y + barH / 2, unit * 0.0085, 0, Math.PI * 2);
      ctx.fillStyle = c;
      ctx.fill();
    });

    const lines = [
      `$ ${beat.headline}`,
      ...beat.items.slice(0, 3).map((item) => `> ${item}`),
    ];
    const fullText = lines.join('\n');
    const shownChars = Math.max(1, Math.floor(fullText.length * Math.min(1, progress * 1.45)));
    const visibleLines = fullText.slice(0, shownChars).split('\n');
    const fontSize = Math.round(unit * 0.032);
    ctx.font = `500 ${fontSize}px ${tokens.fontMono}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    let ly = y + barH + pad * 0.5;
    visibleLines.forEach((line, idx) => {
      ctx.fillStyle = idx === 0 ? accent : tokens.ink;
      const wrapped = wrapLines(ctx, line, cardW - pad * 1.1, 2);
      wrapped.forEach((wline) => {
        ctx.fillText(wline, cardLeft + pad * 0.55, ly);
        ly += fontSize * 1.48;
      });
    });

    if (Math.floor(localTime * 3) % 2 === 0) {
      ctx.fillStyle = accent;
      ctx.fillRect(cardLeft + pad * 0.55, ly, fontSize * 0.52, fontSize * 0.9);
    }
    return;
  }

  if (beat.template === 'comment_follow_cta') {
    const cardH = Math.min(stageH * 0.68, unit * 0.5);
    const y = stageCenterY - cardH / 2;
    const scale = 0.9 + 0.1 * Math.min(1.06, snap);
    ctx.save();
    ctx.translate(centerX, stageCenterY);
    ctx.scale(scale, scale);
    ctx.translate(-centerX, -stageCenterY);
    drawCardShell(ctx, cardLeft, y, cardW, cardH, radius, tokens);

    drawFittedTextBlock({
      ctx,
      text: beat.headline || 'Follow for Part Two',
      x: centerX,
      y: y + cardH * 0.2,
      maxWidth: cardW - pad * 1.2,
      maxLines: 2,
      fontSize: Math.round(unit * 0.068),
      minFontSize: Math.round(unit * 0.036),
      fontFamily: tokens.fontDisplay,
      fontWeight: 700,
      color: tokens.ink,
      align: 'center',
    });

    if (beat.subline) {
      drawFittedTextBlock({
        ctx,
        text: beat.subline,
        x: centerX,
        y: y + cardH * 0.48,
        maxWidth: cardW - pad * 1.4,
        maxLines: 2,
        fontSize: Math.round(unit * 0.034),
        minFontSize: Math.round(unit * 0.022),
        fontFamily: tokens.fontBody,
        fontWeight: 400,
        color: tokens.inkMuted,
        align: 'center',
      });
    }

    const btnW = cardW * 0.56;
    const btnH = Math.max(40, unit * 0.095);
    const btnX = centerX - btnW / 2;
    const btnY = y + cardH * 0.72;
    drawRoundedRect(ctx, btnX, btnY, btnW, btnH, 8);
    ctx.fillStyle = accent;
    ctx.fill();

    ctx.font = `700 ${Math.round(unit * 0.034)}px ${tokens.fontBody}`;
    ctx.fillStyle = tokens.captionActiveInk;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Save & Follow', centerX, btnY + btnH / 2 + 1);
    ctx.restore();
    return;
  }

  if (beat.template === 'full_bleed_media') {
    if (media) {
      ctx.save();
      drawMediaCover(ctx, media, 0, 0, w, h, beat.media?.fit || 'cover');
      // Subtle lower readability scrim
      const scrim = ctx.createLinearGradient(0, h * 0.4, 0, h);
      scrim.addColorStop(0, 'rgba(0,0,0,0.0)');
      scrim.addColorStop(1, 'rgba(0,0,0,0.72)');
      ctx.fillStyle = scrim;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    } else {
      const boxH = stageH * 0.76;
      const boxY = stageCenterY - boxH / 2;
      drawCardShell(ctx, cardLeft, boxY, cardW, boxH, radius, tokens);
      drawFittedTextBlock({
        ctx,
        text: beat.headline,
        x: centerX,
        y: stageCenterY - unit * 0.09,
        maxWidth: cardW - pad * 1.2,
        maxLines: 3,
        fontSize: Math.round(unit * 0.068),
        minFontSize: Math.round(unit * 0.034),
        fontFamily: tokens.fontDisplay,
        fontWeight: 700,
        color: tokens.ink,
        align: 'center',
      });
      if (beat.subline) {
        drawFittedTextBlock({
          ctx,
          text: beat.subline,
          x: centerX,
          y: stageCenterY + unit * 0.09,
          maxWidth: cardW - pad * 1.4,
          maxLines: 2,
          fontSize: Math.round(unit * 0.032),
          minFontSize: Math.round(unit * 0.022),
          fontFamily: tokens.fontBody,
          fontWeight: 400,
          color: tokens.inkMuted,
          align: 'center',
        });
      }
      return;
    }

    drawFittedTextBlock({
      ctx,
      text: beat.headline,
      x: centerX,
      y: isPortrait ? h * 0.62 : h * 0.56,
      maxWidth: w * 0.84,
      maxLines: 2,
      fontSize: Math.round(unit * 0.068),
      minFontSize: Math.round(unit * 0.036),
      fontFamily: tokens.fontDisplay,
      fontWeight: 700,
      color: '#FFFFFF',
      align: 'center',
    });
    return;
  }

  if (beat.template === 'split_before_after') {
    const cardH = Math.min(stageH * 0.78, unit * 0.62);
    const y = stageCenterY - cardH / 2;
    drawCardShell(ctx, cardLeft, y, cardW, cardH, radius, tokens);

    const splitRatio = 0.25 + 0.5 * easeOutCubic(Math.min(1, progress * 1.2));
    const dividerX = cardLeft + cardW * splitRatio;

    ctx.save();
    drawRoundedRect(ctx, cardLeft, y, cardW, cardH, radius);
    ctx.clip();

    // Left (Before)
    ctx.fillStyle = tokens.bgBase;
    ctx.fillRect(cardLeft, y, cardW * splitRatio, cardH);
    // Right (After)
    ctx.fillStyle = tokens.accentSoft;
    ctx.fillRect(dividerX, y, cardW - cardW * splitRatio, cardH);

    ctx.font = `600 ${Math.round(unit * 0.026)}px ${tokens.fontBody}`;
    ctx.fillStyle = tokens.inkMuted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('BEFORE', cardLeft + pad * 0.55, y + pad * 0.55);

    ctx.fillStyle = accent;
    ctx.textAlign = 'right';
    ctx.fillText('AFTER', cardLeft + cardW - pad * 0.55, y + pad * 0.55);

    drawFittedTextBlock({
      ctx,
      text: beat.items[0] || beat.subline || 'Slow manual workflow',
      x: cardLeft + pad * 0.55,
      y: y + cardH * 0.34,
      maxWidth: cardW * 0.44,
      maxLines: 3,
      fontSize: Math.round(unit * 0.04),
      minFontSize: Math.round(unit * 0.024),
      fontFamily: tokens.fontBody,
      fontWeight: 500,
      color: tokens.inkMuted,
    });

    drawFittedTextBlock({
      ctx,
      text: beat.headline,
      x: cardLeft + cardW - pad * 0.55,
      y: y + cardH * 0.34,
      maxWidth: cardW * 0.44,
      maxLines: 3,
      fontSize: Math.round(unit * 0.044),
      minFontSize: Math.round(unit * 0.026),
      fontFamily: tokens.fontDisplay,
      fontWeight: 700,
      color: tokens.ink,
      align: 'right',
    });

    // Divider handle
    ctx.strokeStyle = accent;
    ctx.lineWidth = Math.max(2, unit * 0.005);
    ctx.beginPath();
    ctx.moveTo(dividerX, y);
    ctx.lineTo(dividerX, y + cardH);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (beat.template === 'bold_stat_slam') {
    const scale = localTime <= 0.02 ? 1 : 1.08 - 0.08 * Math.min(1.02, snap);
    const alpha = Math.max(0.9, Math.min(1, 0.9 + localTime / 0.12));
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(centerX, stageCenterY);
    ctx.scale(scale, scale);

    const bigText = beat.statValue || beat.headline.split(' ').slice(0, 2).join(' ');
    ctx.font = `700 ${Math.round(unit * (bigText.length > 7 ? 0.11 : 0.18))}px ${tokens.fontDisplay}`;
    ctx.fillStyle = accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(bigText, 0, -unit * 0.06);

    drawFittedTextBlock({
      ctx,
      text: beat.headline,
      x: 0,
      y: unit * 0.07,
      maxWidth: cardW * 0.88,
      maxLines: 2,
      fontSize: Math.round(unit * 0.052),
      minFontSize: Math.round(unit * 0.028),
      fontFamily: tokens.fontDisplay,
      fontWeight: 600,
      color: tokens.ink,
      align: 'center',
    });
    if (beat.subline) {
      drawFittedTextBlock({
        ctx,
        text: beat.subline,
        x: 0,
        y: unit * 0.2,
        maxWidth: cardW * 0.9,
        maxLines: 2,
        fontSize: Math.round(unit * 0.032),
        minFontSize: Math.round(unit * 0.022),
        fontFamily: tokens.fontBody,
        fontWeight: 400,
        color: tokens.inkMuted,
        align: 'center',
      });
    }
    ctx.restore();
    return;
  }

  // Default: kinetic_quote
  const quoteBarW = Math.max(4, unit * 0.008);
  const quoteX = cardLeft + pad * 0.35;
  ctx.fillStyle = accent;
  const barGrow = Math.min(1, snap);
  ctx.fillRect(quoteX, stageCenterY - unit * 0.16, quoteBarW, unit * 0.32 * barGrow);

  const bottomY = drawFittedTextBlock({
    ctx,
    text: beat.headline,
    x: quoteX + unit * 0.05,
    y: stageCenterY - unit * 0.15,
    maxWidth: cardW - pad * 0.9,
    maxLines: 4,
    fontSize: Math.round(unit * 0.068),
    minFontSize: Math.round(unit * 0.036),
    fontFamily: tokens.fontDisplay,
    fontWeight: 600,
    color: tokens.ink,
  });
  if (beat.subline) {
    drawFittedTextBlock({
      ctx,
      text: beat.subline,
      x: quoteX + unit * 0.05,
      y: bottomY + unit * 0.032,
      maxWidth: cardW - pad * 0.9,
      maxLines: 3,
      fontSize: Math.round(unit * 0.034),
      minFontSize: Math.round(unit * 0.024),
      fontFamily: tokens.fontBody,
      fontWeight: 400,
      color: tokens.inkMuted,
    });
  }
}

function renderCaptions(params: {
  ctx: CanvasRenderingContext2D;
  project: VideoStudioProject;
  beat: VideoStudioBeat;
  tokens: StylePresetTokens;
  w: number;
  h: number;
  localTime: number;
  isPortrait: boolean;
}): void {
  const { ctx, project, beat, tokens, w, h, localTime, isPortrait } = params;
  if (project.captionStyle === 'off') return;
  const group = groupWordsForKaraoke(beat.captionWords, localTime, project.captionWordsPerGroup);
  if (!group || group.words.length === 0) return;

  const unit = Math.min(w, h);
  const centerX = w / 2;
  const captionY = isPortrait ? h * 0.77 : h * 0.84;
  const fontSize = Math.round(unit * (project.captionStyle === 'karaoke_pop' ? 0.052 : 0.042));
  const gap = fontSize * 0.34;
  const padX = fontSize * 0.28;
  const padY = fontSize * 0.14;

  ctx.save();
  ctx.font = `700 ${fontSize}px ${tokens.fontBody}`;
  const widths = group.words.map((wt) => ctx.measureText(wt.word).width);
  const totalWidth = widths.reduce((a, b) => a + b, 0) + gap * (group.words.length - 1);
  const maxAllowedW = w * 0.86;
  const fitScale = totalWidth > maxAllowedW ? maxAllowedW / totalWidth : 1;

  ctx.translate(centerX, captionY);
  ctx.scale(fitScale, fitScale);

  let cursorX = -totalWidth / 2;
  group.words.forEach((wt, idx) => {
    const ww = widths[idx];
    const isActive = idx === group.activeWordIndex && project.captionStyle === 'karaoke_pop';
    const wordElapsed = Math.max(0, localTime - wt.startSec);
    const wordPop = isActive
      ? 1 + 0.12 * Math.sin(Math.min(1, wordElapsed / 0.18) * Math.PI)
      : 1;

    ctx.save();
    ctx.translate(cursorX + ww / 2, 0);
    ctx.scale(wordPop, wordPop);

    if (isActive) {
      drawRoundedRect(ctx, -ww / 2 - padX, -fontSize / 2 - padY, ww + padX * 2, fontSize + padY * 2, 8);
      ctx.fillStyle = tokens.captionActiveBg;
      ctx.fill();
      ctx.fillStyle = tokens.captionActiveInk;
    } else {
      ctx.shadowColor = 'rgba(0,0,0,0.75)';
      ctx.shadowBlur = 10;
      ctx.fillStyle = tokens.captionInactiveInk;
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `${isActive ? 800 : 700} ${fontSize}px ${tokens.fontBody}`;
    ctx.fillText(wt.word, 0, 1);
    ctx.restore();

    cursorX += ww + gap;
  });
  ctx.restore();
}

function renderSafeZoneGuide(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  isPortrait: boolean
): void {
  const top = isPortrait ? h * 0.12 : h * 0.08;
  const bottom = isPortrait ? h * 0.18 : h * 0.1;
  const side = isPortrait ? w * 0.08 : w * 0.06;

  ctx.save();
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.72)';
  ctx.lineWidth = Math.max(1.5, Math.min(w, h) * 0.003);
  ctx.setLineDash([8, 6]);
  ctx.strokeRect(side, top, w - side * 2, h - top - bottom);
  ctx.setLineDash([]);

  ctx.fillStyle = 'rgba(245, 158, 11, 0.85)';
  ctx.font = `600 ${Math.max(11, Math.round(Math.min(w, h) * 0.022))}px system-ui, sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('Safe Area (preview only)', side + 8, top + 8);
  ctx.restore();
}

function renderSceneMoodLayer(params: {
  ctx: CanvasRenderingContext2D;
  mood: VideoStudioBeat['sceneMood'];
  w: number;
  h: number;
  timeSec: number;
  accent: string;
}): void {
  const { ctx, mood, w, h, timeSec, accent } = params;
  if (!mood || mood === 'none') return;

  ctx.save();
  if (mood === 'horizon_glow') {
    const glow = ctx.createRadialGradient(w * 0.5, h * 0.86, 10, w * 0.5, h * 0.86, Math.max(w, h) * 0.6);
    glow.addColorStop(0, accent);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = 0.22 + 0.04 * Math.sin(timeSec * 0.9);
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
    return;
  }

  if (mood === 'rain_streaks') {
    ctx.strokeStyle = 'rgba(215, 232, 245, 0.24)';
    ctx.lineWidth = Math.max(1, Math.min(w, h) * 0.0022);
    const count = 34;
    for (let i = 0; i < count; i += 1) {
      const seed = (i * 197.3) % 1;
      const x = ((i * 73.1 + seed * w) % (w + 80)) - 40;
      const speed = 260 + (i % 5) * 70;
      const y = ((timeSec * speed + i * 97) % (h + 120)) - 60;
      const len = 18 + (i % 4) * 9;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - len * 0.22, y + len);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (mood === 'starfield') {
    const count = 48;
    for (let i = 0; i < count; i += 1) {
      const x = ((i * 139.7 + 41) % 1000) / 1000 * w;
      const y = ((i * 251.3 + 17) % 1000) / 1000 * h * 0.85;
      const r = 1 + (i % 3) * 0.85;
      const twinkle = 0.25 + 0.55 * Math.abs(Math.sin(timeSec * (0.6 + (i % 5) * 0.25) + i));
      ctx.globalAlpha = twinkle * 0.55;
      ctx.fillStyle = i % 7 === 0 ? accent : '#FFFFFF';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  if (mood === 'sparks') {
    const count = 24;
    for (let i = 0; i < count; i += 1) {
      const x = (((i * 97.3 + Math.sin(timeSec * 0.8 + i) * 28) % w) + w) % w;
      const speed = 38 + (i % 6) * 14;
      const y = h - (((timeSec * speed + i * 83) % (h + 40)) - 20);
      const r = 1.6 + (i % 3) * 1.1;
      ctx.globalAlpha = 0.25 + 0.45 * Math.sin(timeSec * 2 + i);
      ctx.fillStyle = i % 2 === 0 ? accent : '#FCD34D';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  if (mood === 'grid_pulse') {
    ctx.strokeStyle = accent;
    ctx.globalAlpha = 0.08;
    ctx.lineWidth = 1;
    const step = Math.max(36, Math.round(Math.min(w, h) * 0.095));
    const shift = (timeSec * 14) % step;
    for (let x = shift; x < w; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = shift; y < h; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  // Default: dust_motes
  const count = 26;
  for (let i = 0; i < count; i += 1) {
    const bx = ((i * 157.1 + 19) % 1000) / 1000 * w;
    const by = ((i * 293.7 + 7) % 1000) / 1000 * h;
    const x = bx + Math.sin(timeSec * (0.28 + (i % 4) * 0.08) + i) * 18;
    const y = ((by - timeSec * (10 + (i % 3) * 6)) % h + h) % h;
    const r = 1.4 + (i % 4) * 0.7;
    ctx.globalAlpha = 0.14 + 0.16 * Math.abs(Math.sin(timeSec * 0.7 + i));
    ctx.fillStyle = i % 5 === 0 ? accent : '#FFFFFF';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function renderStudioFrame(options: RenderFrameOptions): void {
  const {
    ctx,
    width: w,
    height: h,
    project,
    timeSec,
    mediaMap,
    backdrop3D,
    includeSafeZone = false,
  } = options;

  const isPortrait = h >= w;
  const baseTokens = STYLE_PRESETS[project.stylePreset] || STYLE_PRESETS.dark_saas_glass;
  const tokens: StylePresetTokens = project.customTheme
    ? { ...baseTokens, ...project.customTheme }
    : baseTokens;
  const active = getActiveBeatAtTime(project.beats, timeSec);
  const { beat, localTimeSec, progress } = active;
  const accent = beat.accentOverride || tokens.accent;

  // 1. Base gradient background
  const grad = ctx.createLinearGradient(0, 0, w * 0.4, h);
  grad.addColorStop(0, tokens.bgGradientA);
  grad.addColorStop(0.5, tokens.bgBase);
  grad.addColorStop(1, tokens.bgGradientB);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Soft ambient accent wash behind stage
  const wash = ctx.createRadialGradient(w * 0.5, h * 0.36, 10, w * 0.5, h * 0.36, Math.max(w, h) * 0.65);
  wash.addColorStop(0, tokens.accentSoft);
  wash.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, w, h);

  // Free procedural atmosphere layer when no uploaded photo/video fills the beat
  if (!beat.media) {
    renderSceneMoodLayer({
      ctx,
      mood: beat.sceneMood,
      w,
      h,
      timeSec,
      accent,
    });
  }

  // 2. Optional frame-deterministic Three.js geometric 3D backdrop
  if (beat.backdrop3D !== 'none' && backdrop3D?.isAvailable()) {
    const glCanvas = backdrop3D.renderToCanvas(
      beat.backdrop3D,
      timeSec,
      tokens.bgBase,
      accent,
      Math.round(w * 0.75),
      Math.round(h * 0.75)
    );
    if (glCanvas) {
      ctx.save();
      ctx.globalAlpha = 0.85;
      ctx.drawImage(glCanvas, 0, 0, w, h);
      ctx.restore();
    }
  }

  // 3. Beat entrance transition envelope
  const trDur = 0.24;
  const trProgress = Math.min(1, localTimeSec / trDur);
  const trEase = easeOutCubic(trProgress);
  const cam = computeCameraTransform(beat.cameraMove, progress, timeSec, w, h);

  ctx.save();
  if (beat.transition === 'fade') {
    ctx.globalAlpha = 0.7 + 0.3 * trEase;
  } else if (beat.transition === 'whip_left') {
    ctx.translate((1 - trEase) * w * 0.045, 0);
  } else if (beat.transition === 'slide_up') {
    ctx.translate(0, (1 - trEase) * h * 0.045);
  } else if (beat.transition === 'zoom_cut') {
    const s = 1.04 - 0.04 * trEase;
    ctx.translate(w / 2, h / 2);
    ctx.scale(s, s);
    ctx.translate(-w / 2, -h / 2);
  }

  ctx.translate(w / 2 + cam.tx, h / 2 + cam.ty);
  ctx.scale(cam.scale, cam.scale);
  ctx.translate(-w / 2, -h / 2);

  const media = beat.media ? mediaMap?.get(beat.media.mediaId) : undefined;
  renderTemplate({
    ctx,
    beat,
    tokens,
    accent,
    w,
    h,
    localTime: localTimeSec,
    progress,
    isPortrait,
    media,
  });
  ctx.restore();

  // Subtle editorial year/date marker (clean small text, no pill)
  if (beat.yearStamp) {
    const unit = Math.min(w, h);
    ctx.save();
    ctx.font = `600 ${Math.round(unit * 0.03)}px ${tokens.fontDisplay}`;
    ctx.fillStyle = accent;
    ctx.globalAlpha = 0.9;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(beat.yearStamp, w * 0.08, isPortrait ? h * 0.13 : h * 0.08);
    ctx.restore();
  }

  // 4. Radial vignette for depth
  if (tokens.vignetteAlpha > 0) {
    const vig = ctx.createRadialGradient(
      w / 2,
      h / 2,
      Math.min(w, h) * 0.25,
      w / 2,
      h / 2,
      Math.max(w, h) * 0.72
    );
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, `rgba(0,0,0,${tokens.vignetteAlpha})`);
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
  }

  // 5. Word-by-word karaoke captions
  renderCaptions({
    ctx,
    project,
    beat,
    tokens,
    w,
    h,
    localTime: localTimeSec,
    isPortrait,
  });

  // 6. Lightweight film grain texture
  if (project.filmGrain && tokens.grainAlpha > 0) {
    const tile = getGrainTile();
    ctx.save();
    ctx.globalAlpha = tokens.grainAlpha;
    const ox = (Math.floor(timeSec * 24) * 37) % tile.width;
    const oy = (Math.floor(timeSec * 24) * 53) % tile.height;
    const pattern = ctx.createPattern(tile, 'repeat');
    if (pattern) {
      ctx.translate(-ox, -oy);
      ctx.fillStyle = pattern;
      ctx.fillRect(ox, oy, w, h);
    }
    ctx.restore();
  }

  // 7. Subtle progress bar along the bottom edge (2px)
  const totalSec = project.beats.reduce((sum, b) => sum + b.durationSec, 0) || 1;
  const pct = Math.max(0, Math.min(1, timeSec / totalSec));
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.fillRect(0, h - 3, w, 3);
  ctx.fillStyle = accent;
  ctx.fillRect(0, h - 3, w * pct, 3);

  // 8. Preview-only safe-zone guide
  if (includeSafeZone) {
    renderSafeZoneGuide(ctx, w, h, isPortrait);
  }
}
