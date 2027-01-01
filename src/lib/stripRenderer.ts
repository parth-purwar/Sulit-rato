import QRCode from 'qrcode';
import type {
  BoothConfig,
  CapturedShot,
  FilterPresetId,
  FrameTemplateId,
  StripLayout,
  TemplateDetails,
} from '../types';
import {
  createDefaultTemplateDetails,
  formatReceiptDate,
  generateReceiptNumber,
} from './config';
import {ditherImageData} from './dither';
import {getFilterPreset, getFrameTemplate, getRequiredShotCount} from './presets';

export interface RenderStripOptions {
  shots: CapturedShot[];
  layout: StripLayout;
  frameId: FrameTemplateId;
  filterId: FilterPresetId;
  config: BoothConfig;
  templateDetails?: TemplateDetails;
  qrValue?: string;
  qrFallbackMessage?: string;
  mode: 'digital' | 'thermal';
  receiptNumber?: string;
  timestamp?: Date;
}

const THERMAL_WIDTH = 576; // 80mm paper @ 203 DPI
const DIGITAL_WIDTH_1X4 = 760;
const DIGITAL_WIDTH_2X2 = 1080;
const DIGITAL_WIDTH_1X1 = 960;

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = url;
  });
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  radius: number,
  cssFilter: string,
): void {
  ctx.save();
  drawRoundedRectPath(ctx, dx, dy, dw, dh, radius);
  ctx.clip();

  const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
  const boxRatio = dw / Math.max(1, dh);
  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;

  if (imgRatio > boxRatio) {
    sw = img.naturalHeight * boxRatio;
    sx = (img.naturalWidth - sw) / 2;
  } else {
    sh = img.naturalWidth / boxRatio;
    sy = (img.naturalHeight - sh) / 2;
  }

  ctx.filter = cssFilter;
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
  ctx.restore();
}

function drawBarcode(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  color: string,
  seedStr: string,
): void {
  ctx.save();
  ctx.fillStyle = color;
  let hash = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    hash ^= seedStr.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars = 56;
  const step = width / bars;
  for (let i = 0; i < bars; i++) {
    const bit = ((hash >>> (i % 24)) + i * 7) % 3;
    const isGuard =
      i === 0 || i === 1 || i === bars - 1 || i === bars - 2 || i === 27;
    if (isGuard || bit !== 0) {
      const bw = isGuard ? step * 0.62 : bit === 1 ? step * 0.72 : step * 0.42;
      const bh = isGuard ? height : height * 0.88;
      ctx.fillRect(x + i * step, y, Math.max(1, bw), bh);
    }
  }
  ctx.restore();
}

function drawDashedDivider(
  ctx: CanvasRenderingContext2D,
  x1: number,
  x2: number,
  y: number,
  color: string,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.setLineDash([7, 6]);
  ctx.beginPath();
  ctx.moveTo(x1, y);
  ctx.lineTo(x2, y);
  ctx.stroke();
  ctx.restore();
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines = 2,
): number {
  const words = text.split(/\s+/);
  let line = '';
  let linesDrawn = 0;
  let curY = y;

  for (let i = 0; i < words.length; i++) {
    const testLine = line ? `${line} ${words[i]}` : words[i];
    if (ctx.measureText(testLine).width > maxWidth && line) {
      ctx.fillText(line, x, curY);
      curY += lineHeight;
      linesDrawn++;
      line = words[i];
      if (linesDrawn >= maxLines - 1) break;
    } else {
      line = testLine;
    }
  }
  if (line && linesDrawn < maxLines) {
    ctx.fillText(line, x, curY);
    curY += lineHeight;
  }
  return curY;
}

export interface StripRenderResult {
  canvas: HTMLCanvasElement;
  photoRects: Array<{x: number; y: number; w: number; h: number; radius: number}>;
}

export async function renderStripWithGeometry(
  opts: RenderStripOptions,
): Promise<StripRenderResult> {
  return renderStripInternal(opts);
}

export async function renderStripToCanvas(
  opts: RenderStripOptions,
): Promise<HTMLCanvasElement> {
  const {canvas} = await renderStripInternal(opts);
  return canvas;
}

async function renderStripInternal(
  opts: RenderStripOptions,
): Promise<StripRenderResult> {
  const {
    shots,
    layout,
    frameId,
    filterId,
    config,
    templateDetails,
    qrValue,
    qrFallbackMessage,
    mode,
    receiptNumber = generateReceiptNumber(),
    timestamp = new Date(),
  } = opts;

  const details = templateDetails ?? createDefaultTemplateDetails();
  const isThermal = mode === 'thermal';
  const frame = getFrameTemplate(frameId);
  const filter = getFilterPreset(filterId);
  const slotCount = getRequiredShotCount(layout);

  const isReceiptKind =
    frame.styleKind === 'receipt' || frame.styleKind === 'portrait-ticket';
  const isContactSheet = frame.styleKind === 'contact-sheet';
  const isPortraitTicket = frame.styleKind === 'portrait-ticket';
  const isBoarding = frame.styleKind === 'boarding-pass';
  const isNewspaper = frame.styleKind === 'newspaper';
  const isWanted = frame.styleKind === 'wanted-poster';
  const isSharpFrame = isReceiptKind || isContactSheet || isBoarding || isNewspaper || isWanted;

  const canvasW = isThermal
    ? THERMAL_WIDTH
    : layout === '1x4'
      ? DIGITAL_WIDTH_1X4
      : layout === '1x1'
        ? DIGITAL_WIDTH_1X1
        : DIGITAL_WIDTH_2X2;

  const scale = canvasW / 576;
  const outerPad = Math.round((isSharpFrame ? 24 : 30) * scale);
  const sideRailW = frame.styleKind === 'side-margin' ? Math.round(56 * scale) : 0;
  const gap = Math.round(16 * scale);
  const indexLabelH = isContactSheet ? Math.round(22 * scale) : 0;

  const innerW = canvasW - outerPad * 2 - sideRailW;
  const cols = layout === '2x2' ? 2 : 1;
  const rows = layout === '1x4' ? 4 : layout === '2x2' ? 2 : 1;
  const cellW = Math.floor((innerW - gap * (cols - 1)) / cols);
  const cellH = Math.round(
    cellW * (layout === '1x1' ? 1.06 : layout === '1x4' ? 0.68 : 0.78),
  );

  const headerH = isBoarding
    ? Math.round(196 * scale)
    : isNewspaper
      ? Math.round(168 * scale)
      : isWanted
        ? Math.round(138 * scale)
        : isPortraitTicket
          ? Math.round(128 * scale)
          : frame.styleKind === 'receipt' || isContactSheet
            ? Math.round(118 * scale)
            : Math.round(74 * scale);

  const showQrSlot = isThermal || frame.styleKind === 'promo';
  const hasQrBlock = Boolean(qrValue) && showQrSlot;
  const hasQrFallback = !hasQrBlock && Boolean(qrFallbackMessage) && showQrSlot;
  const qrSize = Math.round((frame.styleKind === 'promo' ? 142 : 122) * scale);
  const footerBaseH = isBoarding
    ? 176
    : isWanted
      ? 188
      : isNewspaper
        ? 138
        : isReceiptKind
          ? 126
          : isContactSheet
            ? 104
            : 92;
  const extraQrH = hasQrBlock ? qrSize / scale + 36 : hasQrFallback ? 82 : 0;
  const footerH = Math.round((footerBaseH + extraQrH) * scale);

  const rowStride = cellH + indexLabelH;
  const gridH = rows * rowStride + (rows - 1) * gap;
  const canvasH = headerH + gridH + footerH + outerPad;

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d', {willReadFrequently: isThermal});
  if (!ctx) throw new Error('Could not initialize 2D canvas context');

  const bgColor = isThermal ? '#FFFFFF' : frame.bgColor;
  const textColor = isThermal ? '#000000' : frame.textColor;
  const mutedTextColor = isThermal
    ? '#000000'
    : frame.isDark
      ? '#A6ADBB'
      : isSharpFrame
        ? '#1F232B'
        : '#5F6672';

  // Background
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, canvasW, canvasH);

  // Outer hairline border for clean light templates
  if (!isThermal && !frame.isDark && !isSharpFrame) {
    ctx.strokeStyle = frame.borderColor;
    ctx.lineWidth = Math.max(2, Math.round(2 * scale));
    ctx.strokeRect(1, 1, canvasW - 2, canvasH - 2);
  }

  // Border box for novelty tickets
  if (isBoarding || isNewspaper || isWanted) {
    ctx.strokeStyle = textColor;
    ctx.lineWidth = Math.max(2, Math.round(2.5 * scale));
    ctx.strokeRect(
      Math.round(8 * scale),
      Math.round(8 * scale),
      canvasW - Math.round(16 * scale),
      canvasH - Math.round(16 * scale),
    );
  }

  const dateStr = formatReceiptDate(timestamp);
  const displayDate = details.travelDate || dateStr.split('  ')[0];

  // HEADER
  ctx.fillStyle = textColor;
  ctx.textAlign = 'center';

  if (isBoarding) {
    // Airline header bar
    ctx.fillRect(outerPad, Math.round(24 * scale), innerW, Math.round(40 * scale));
    ctx.fillStyle = bgColor;
    ctx.font = `700 ${Math.round(20 * scale)}px "Outfit", sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillText(`${config.storeName.toUpperCase()} AIR`, outerPad + Math.round(14 * scale), Math.round(51 * scale));
    ctx.font = `500 ${Math.round(13 * scale)}px "IBM Plex Mono", monospace`;
    ctx.textAlign = 'right';
    ctx.fillText('BOARDING PASS', canvasW - outerPad - Math.round(14 * scale), Math.round(50 * scale));

    // From -> To codes
    ctx.fillStyle = textColor;
    ctx.font = `700 ${Math.round(44 * scale)}px "Outfit", sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillText((details.fromCode || 'MNL').toUpperCase(), outerPad, Math.round(112 * scale));
    ctx.textAlign = 'right';
    ctx.fillText((details.toCode || 'SEL').toUpperCase(), canvasW - outerPad, Math.round(112 * scale));
    ctx.textAlign = 'center';
    ctx.font = `500 ${Math.round(18 * scale)}px "IBM Plex Mono", monospace`;
    ctx.fillText('✈  ──────────  ▸', canvasW / 2, Math.round(104 * scale));

    // Passenger / Flight / Date row
    drawDashedDivider(ctx, outerPad, canvasW - outerPad, Math.round(126 * scale), textColor);
    const colW = innerW / 3;
    ctx.font = `500 ${Math.round(10 * scale)}px "IBM Plex Mono", monospace`;
    ctx.textAlign = 'left';
    ctx.fillText('PASSENGER', outerPad, Math.round(146 * scale));
    ctx.textAlign = 'center';
    ctx.fillText('FLIGHT', outerPad + colW * 1.5, Math.round(146 * scale));
    ctx.textAlign = 'right';
    ctx.fillText('DATE', canvasW - outerPad, Math.round(146 * scale));

    ctx.font = `700 ${Math.round(16 * scale)}px "IBM Plex Mono", monospace`;
    ctx.textAlign = 'left';
    ctx.fillText((details.guestName || 'GUEST').toUpperCase().slice(0, 18), outerPad, Math.round(170 * scale));
    ctx.textAlign = 'center';
    ctx.fillText((details.flightNo || 'SR-404').toUpperCase().slice(0, 10), outerPad + colW * 1.5, Math.round(170 * scale));
    ctx.textAlign = 'right';
    ctx.fillText(displayDate, canvasW - outerPad, Math.round(170 * scale));
    drawDashedDivider(ctx, outerPad, canvasW - outerPad, Math.round(182 * scale), textColor);
  } else if (isNewspaper) {
    ctx.fillRect(outerPad, Math.round(22 * scale), innerW, Math.round(4 * scale));
    ctx.fillRect(outerPad, Math.round(30 * scale), innerW, Math.round(1.5 * scale));
    ctx.font = `500 ${Math.round(11 * scale)}px "IBM Plex Mono", monospace`;
    ctx.textAlign = 'left';
    ctx.fillText('VOL. 01 · SPECIAL EDITION', outerPad, Math.round(48 * scale));
    ctx.textAlign = 'right';
    ctx.fillText(displayDate, canvasW - outerPad, Math.round(48 * scale));

    ctx.textAlign = 'center';
    ctx.font = `700 ${Math.round(32 * scale)}px "Outfit", sans-serif`;
    ctx.fillText(`THE DAILY ${config.storeName.toUpperCase()}`, canvasW / 2, Math.round(88 * scale));
    ctx.fillRect(outerPad, Math.round(98 * scale), innerW, Math.round(2 * scale));

    ctx.font = `700 ${Math.round(24 * scale)}px "Outfit", sans-serif`;
    ctx.fillText(
      (details.headline || 'LOCAL ICONS SPOTTED').toUpperCase().slice(0, 32),
      canvasW / 2,
      Math.round(134 * scale),
    );
    ctx.fillRect(outerPad, Math.round(148 * scale), innerW, Math.round(2 * scale));
  } else if (isWanted) {
    ctx.fillRect(outerPad, Math.round(22 * scale), innerW, Math.round(68 * scale));
    ctx.fillStyle = bgColor;
    ctx.font = `700 ${Math.round(52 * scale)}px "Outfit", sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('WANTED', canvasW / 2, Math.round(74 * scale));
    ctx.fillStyle = textColor;
    ctx.font = `600 ${Math.round(13 * scale)}px "IBM Plex Mono", monospace`;
    ctx.fillText(
      `DEAD OR ALIVE  ·  ${config.storeName.toUpperCase()}`,
      canvasW / 2,
      Math.round(114 * scale),
    );
    ctx.fillRect(outerPad, Math.round(124 * scale), innerW, Math.round(3 * scale));
  } else if (isPortraitTicket) {
    ctx.fillRect(outerPad, Math.round(22 * scale), innerW, Math.round(4 * scale));
    ctx.fillRect(outerPad, Math.round(30 * scale), innerW, Math.round(1.5 * scale));
    ctx.font = `500 ${Math.round(13 * scale)}px "IBM Plex Mono", monospace`;
    ctx.textAlign = 'left';
    ctx.fillText('EDITION 01 · SINGLE CUT', outerPad, Math.round(52 * scale));
    ctx.textAlign = 'right';
    ctx.fillText(dateStr.split('  ')[0], canvasW - outerPad, Math.round(52 * scale));

    ctx.textAlign = 'center';
    ctx.font = `700 ${Math.round(36 * scale)}px "Outfit", sans-serif`;
    ctx.fillText(config.storeName.toUpperCase(), canvasW / 2, Math.round(92 * scale));
    ctx.font = `500 ${Math.round(13 * scale)}px "IBM Plex Mono", monospace`;
    ctx.fillStyle = mutedTextColor;
    ctx.fillText(config.receiptHeader.toUpperCase(), canvasW / 2, Math.round(114 * scale));
  } else if (frame.styleKind === 'receipt' || isContactSheet) {
    ctx.font = `700 ${Math.round(30 * scale)}px "Outfit", sans-serif`;
    ctx.fillText(config.storeName.toUpperCase(), canvasW / 2, Math.round(48 * scale));
    ctx.font = `500 ${Math.round(14 * scale)}px "IBM Plex Mono", monospace`;
    ctx.fillStyle = mutedTextColor;
    ctx.fillText(
      isContactSheet ? 'THERMAL CONTACT SHEET · 203 DPI' : config.receiptHeader.toUpperCase(),
      canvasW / 2,
      Math.round(74 * scale),
    );
    ctx.fillText(`${dateStr}   ${receiptNumber}`, canvasW / 2, Math.round(96 * scale));
    if (isContactSheet) {
      ctx.fillStyle = textColor;
      ctx.fillRect(outerPad, Math.round(106 * scale), innerW, Math.round(2 * scale));
    } else {
      drawDashedDivider(ctx, outerPad, canvasW - outerPad, Math.round(108 * scale), textColor);
    }
  } else {
    ctx.font = `700 ${Math.round(28 * scale)}px "Outfit", sans-serif`;
    ctx.fillText(config.storeName.toUpperCase(), canvasW / 2, Math.round(46 * scale));
    if (frame.styleKind !== 'side-margin') {
      ctx.font = `500 ${Math.round(13 * scale)}px "IBM Plex Mono", monospace`;
      ctx.fillStyle = mutedTextColor;
      ctx.fillText(dateStr, canvasW / 2, Math.round(64 * scale));
    }
  }

  // Load images
  const loadedImages = await Promise.all(
    shots.slice(0, slotCount).map(async (shot) => {
      try {
        return await loadImage(shot.objectUrl || shot.sourceUrl || '');
      } catch {
        return null;
      }
    }),
  );

  const gridStartX = outerPad + sideRailW;
  const gridStartY = headerH;

  const photoRects: Array<{x: number; y: number; w: number; h: number; radius: number}> = [];
  const effectiveFilter = isThermal
    ? `grayscale(1) brightness(${1 + (filter.brightnessDelta + config.thermalBrightness) / 140}) contrast(${1 + (filter.contrastDelta + config.thermalContrast) / 120})`
    : isNewspaper || isWanted
      ? filter.id === 'original'
        ? 'grayscale(1) brightness(1.06) contrast(1.2)'
        : filter.cssFilter
      : filter.cssFilter;

  for (let i = 0; i < slotCount; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = gridStartX + col * (cellW + gap);
    const y = gridStartY + row * (rowStride + gap);
    const img = loadedImages[i];
    const radius = isThermal || isSharpFrame ? 0 : Math.round(frame.photoRadius * scale);

    photoRects.push({x, y, w: cellW, h: cellH, radius});

    ctx.fillStyle = isThermal ? '#EEEEEE' : frame.isDark ? '#1D2027' : '#E9ECEF';
    drawRoundedRectPath(ctx, x, y, cellW, cellH, radius);
    ctx.fill();

    if (img) {
      drawCoverImage(ctx, img, x, y, cellW, cellH, radius, effectiveFilter);
    }

    if (isSharpFrame || isThermal) {
      ctx.strokeStyle = isThermal ? '#000000' : frame.borderColor;
      ctx.lineWidth = Math.max(
        1.5,
        Math.round((isPortraitTicket || isWanted ? 3 : 1.5) * scale),
      );
      ctx.strokeRect(x, y, cellW, cellH);
    }

    if (isContactSheet) {
      ctx.fillStyle = textColor;
      ctx.font = `600 ${Math.round(11 * scale)}px "IBM Plex Mono", monospace`;
      ctx.textAlign = 'left';
      ctx.fillText(`FRAME 0${i + 1}`, x, y + cellH + Math.round(16 * scale));
      ctx.textAlign = 'right';
      ctx.fillText(`EXP ${i + 1}A`, x + cellW, y + cellH + Math.round(16 * scale));
    }
  }

  // Apply pixel dithering for thermal mode OR when user picked 'classic-dither' filter
  if (isThermal || filter.ditherPreview) {
    const algo = config.ditherAlgorithm;
    const bAdj = isThermal ? config.thermalBrightness : 10;
    const cAdj = isThermal ? config.thermalContrast : 20;
    for (const rect of photoRects) {
      const imgData = ctx.getImageData(rect.x, rect.y, rect.w, rect.h);
      ditherImageData(imgData, algo, bAdj, cAdj);
      ctx.putImageData(imgData, rect.x, rect.y);
    }
  }

  // Vertical side-margin rail text
  if (frame.styleKind === 'side-margin') {
    ctx.save();
    ctx.translate(outerPad + sideRailW * 0.48, gridStartY + gridH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.fillStyle = textColor;
    ctx.font = `600 ${Math.round(16 * scale)}px "IBM Plex Mono", monospace`;
    ctx.fillText(
      `${dateStr}   ·   ${config.storeName.toUpperCase()}   ·   ${receiptNumber}`,
      0,
      Math.round(5 * scale),
    );
    ctx.restore();
  }

  // FOOTER
  const footerTop = gridStartY + gridH + Math.round(16 * scale);
  let cursorY = footerTop;
  ctx.fillStyle = textColor;

  if (isBoarding) {
    drawDashedDivider(ctx, outerPad, canvasW - outerPad, cursorY, textColor);
    cursorY += Math.round(24 * scale);
    ctx.font = `500 ${Math.round(13 * scale)}px "IBM Plex Mono", monospace`;
    ctx.textAlign = 'left';
    ctx.fillText('GATE  A4', outerPad, cursorY);
    ctx.textAlign = 'center';
    ctx.fillText('SEAT  04C', canvasW / 2, cursorY);
    ctx.textAlign = 'right';
    ctx.fillText('CLASS  VIP', canvasW - outerPad, cursorY);
    cursorY += Math.round(16 * scale);
    drawBarcode(
      ctx,
      outerPad,
      cursorY,
      innerW,
      Math.round(54 * scale),
      textColor,
      `${details.guestName}-${details.fromCode}-${details.toCode}-${receiptNumber}`,
    );
    cursorY += Math.round(70 * scale);
    ctx.textAlign = 'center';
    ctx.font = `500 ${Math.round(11 * scale)}px "IBM Plex Mono", monospace`;
    ctx.fillText(
      `${(details.flightNo || 'SR-404').toUpperCase()}  ·  ${(details.fromCode || 'MNL').toUpperCase()} → ${(details.toCode || 'SEL').toUpperCase()}  ·  ${receiptNumber}`,
      canvasW / 2,
      cursorY,
    );
    cursorY += Math.round(24 * scale);
  } else if (isNewspaper) {
    ctx.fillRect(outerPad, cursorY, innerW, Math.round(2 * scale));
    cursorY += Math.round(22 * scale);
    ctx.textAlign = 'left';
    ctx.font = `600 ${Math.round(15 * scale)}px "Plus Jakarta Sans", sans-serif`;
    cursorY = drawWrappedText(
      ctx,
      details.subline || 'Caught smiling inside the Sulit-rato booth',
      outerPad,
      cursorY,
      innerW,
      Math.round(20 * scale),
      2,
    );
    ctx.fillStyle = mutedTextColor;
    ctx.font = `500 ${Math.round(11 * scale)}px "IBM Plex Mono", monospace`;
    ctx.textAlign = 'left';
    ctx.fillText(`BY ${(details.guestName || 'STAFF REPORTER').toUpperCase()}`, outerPad, cursorY + Math.round(8 * scale));
    ctx.textAlign = 'right';
    ctx.fillText(receiptNumber, canvasW - outerPad, cursorY + Math.round(8 * scale));
    cursorY += Math.round(24 * scale);
    ctx.fillStyle = textColor;
    ctx.fillRect(outerPad, cursorY, innerW, Math.round(1.5 * scale));
    cursorY += Math.round(18 * scale);
  } else if (isWanted) {
    ctx.textAlign = 'center';
    ctx.font = `700 ${Math.round(26 * scale)}px "Outfit", sans-serif`;
    ctx.fillText(
      (details.guestName || 'UNKNOWN LEGEND').toUpperCase().slice(0, 26),
      canvasW / 2,
      cursorY + Math.round(18 * scale),
    );
    ctx.font = `500 ${Math.round(12 * scale)}px "IBM Plex Mono", monospace`;
    ctx.fillStyle = mutedTextColor;
    ctx.fillText(
      (details.subline || 'ARMED WITH GOOD VIBES').toUpperCase().slice(0, 38),
      canvasW / 2,
      cursorY + Math.round(38 * scale),
    );
    cursorY += Math.round(52 * scale);
    ctx.fillStyle = textColor;
    ctx.fillRect(outerPad, cursorY, innerW, Math.round(3 * scale));
    ctx.font = `700 ${Math.round(20 * scale)}px "IBM Plex Mono", monospace`;
    ctx.fillText(
      `REWARD  ${(details.reward || '₱1,000,000').toUpperCase()}`,
      canvasW / 2,
      cursorY + Math.round(28 * scale),
    );
    ctx.fillRect(outerPad, cursorY + Math.round(38 * scale), innerW, Math.round(3 * scale));
    cursorY += Math.round(54 * scale);
    drawBarcode(
      ctx,
      canvasW / 2 - Math.round(150 * scale),
      cursorY,
      Math.round(300 * scale),
      Math.round(34 * scale),
      textColor,
      `WANTED-${details.guestName}-${receiptNumber}`,
    );
    cursorY += Math.round(50 * scale);
  } else if (isPortraitTicket) {
    ctx.fillRect(outerPad, cursorY, innerW, Math.round(3 * scale));
    cursorY += Math.round(22 * scale);
    ctx.font = `500 ${Math.round(12 * scale)}px "IBM Plex Mono", monospace`;
    ctx.textAlign = 'left';
    ctx.fillText(receiptNumber, outerPad, cursorY);
    ctx.textAlign = 'right';
    ctx.fillText(dateStr, canvasW - outerPad, cursorY);
    cursorY += Math.round(16 * scale);
    drawBarcode(
      ctx,
      canvasW / 2 - Math.round(165 * scale),
      cursorY,
      Math.round(330 * scale),
      Math.round(42 * scale),
      textColor,
      `${config.storeName}-${receiptNumber}`,
    );
    cursorY += Math.round(58 * scale);
  } else if (frame.styleKind === 'receipt') {
    drawDashedDivider(ctx, outerPad, canvasW - outerPad, cursorY + Math.round(4 * scale), textColor);
    cursorY += Math.round(24 * scale);
    drawBarcode(
      ctx,
      canvasW / 2 - Math.round(160 * scale),
      cursorY,
      Math.round(320 * scale),
      Math.round(42 * scale),
      textColor,
      `${config.storeName}-${receiptNumber}`,
    );
    cursorY += Math.round(60 * scale);
  } else if (isContactSheet) {
    ctx.fillRect(outerPad, cursorY, innerW, Math.round(2 * scale));
    cursorY += Math.round(22 * scale);
    ctx.font = `500 ${Math.round(12 * scale)}px "IBM Plex Mono", monospace`;
    ctx.textAlign = 'left';
    ctx.fillText(`TOTAL: ${slotCount} CUTS`, outerPad, cursorY);
    ctx.textAlign = 'right';
    ctx.fillText(config.ditherAlgorithm.toUpperCase(), canvasW - outerPad, cursorY);
    cursorY += Math.round(24 * scale);
  } else {
    cursorY += Math.round(14 * scale);
  }

  // Crisp QR block drawn after dithering, OR centered fallback message when QR fails
  if (hasQrBlock && qrValue) {
    try {
      const qrCanvas = document.createElement('canvas');
      await QRCode.toCanvas(qrCanvas, qrValue, {
        width: qrSize,
        margin: 1,
        errorCorrectionLevel: 'M',
        color: {dark: '#000000', light: '#FFFFFF'},
      });
      const qx = Math.round((canvasW - qrSize) / 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(qx - 6, cursorY - 6, qrSize + 12, qrSize + 12);
      ctx.drawImage(qrCanvas, qx, cursorY, qrSize, qrSize);
      cursorY += qrSize + Math.round(22 * scale);

      ctx.fillStyle = mutedTextColor;
      ctx.textAlign = 'center';
      ctx.font = `500 ${Math.round(13 * scale)}px "IBM Plex Mono", monospace`;
      ctx.fillText(config.staticQrLabel.toUpperCase(), canvasW / 2, cursorY);
      cursorY += Math.round(20 * scale);
    } catch {
      // Ignore QR error gracefully
    }
  } else if (hasQrFallback && qrFallbackMessage) {
    const maxLineW = canvasW - outerPad * 2 - Math.round(24 * scale);
    ctx.fillStyle = mutedTextColor;
    ctx.textAlign = 'center';
    ctx.font = `500 ${Math.round(15 * scale)}px "IBM Plex Mono", monospace`;
    const words = qrFallbackMessage.split(' ');
    const lines: string[] = [];
    let current = '';
    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (ctx.measureText(test).width > maxLineW && current) {
        lines.push(current);
        current = word;
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);

    const lineH = Math.round(21 * scale);
    cursorY += Math.round(16 * scale);
    for (const line of lines) {
      ctx.fillText(line, canvasW / 2, cursorY);
      cursorY += lineH;
    }
    cursorY += Math.round(16 * scale);
  }

  ctx.textAlign = 'center';
  ctx.fillStyle = mutedTextColor;
  ctx.font = `500 ${Math.round(12 * scale)}px "IBM Plex Mono", monospace`;
  ctx.fillText(
    config.receiptFooter.toUpperCase(),
    canvasW / 2,
    Math.min(canvasH - Math.round(28 * scale), cursorY + Math.round(10 * scale)),
  );

  if (!isSharpFrame) {
    ctx.fillStyle = textColor;
    ctx.font = `600 ${Math.round(11 * scale)}px "IBM Plex Mono", monospace`;
    ctx.fillText(
      `${dateStr}  ·  ${receiptNumber}`,
      canvasW / 2,
      canvasH - Math.round(12 * scale),
    );
  }

  return {canvas, photoRects};
}

export function canvasToBlob(
  canvas: HTMLCanvasElement,
  type = 'image/png',
  quality = 0.92,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to export canvas blob'));
      },
      type,
      quality,
    );
  });
}
