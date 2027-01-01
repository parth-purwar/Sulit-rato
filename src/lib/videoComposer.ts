import type {
  BoothConfig,
  CapturedShot,
  FilterPresetId,
  FrameTemplateId,
  StripLayout,
  TemplateDetails,
} from '../types';
import {getFilterPreset, getFrameTemplate} from './presets';
import {renderStripWithGeometry} from './stripRenderer';

export interface CompositeVideoResult {
  blob: Blob;
  url: string;
  mimeType: string;
}

function pickCompositeMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/mp4;codecs=avc1.42E01E',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported?.(mime)) return mime;
  }
  return '';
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

function loadVideoElement(url: string): Promise<HTMLVideoElement | null> {
  return new Promise((resolve) => {
    const vid = document.createElement('video');
    vid.src = url;
    vid.muted = true;
    vid.loop = true;
    vid.playsInline = true;
    vid.crossOrigin = 'anonymous';

    const done = (result: HTMLVideoElement | null) => {
      vid.onloadeddata = null;
      vid.onerror = null;
      resolve(result);
    };

    const timer = window.setTimeout(() => done(null), 2000);
    vid.onloadeddata = () => {
      window.clearTimeout(timer);
      done(vid);
    };
    vid.onerror = () => {
      window.clearTimeout(timer);
      done(null);
    };
  });
}

function loadImageElement(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/**
 * Composites all selected photo/video slots playing simultaneously inside the exact
 * selected frame template onto a hidden <canvas> with ctx.filter applied, and records
 * a 3-second looping composite video using canvas.captureStream(30).
 */
export async function recordCompositeVideoStrip(params: {
  shots: CapturedShot[];
  layout: StripLayout;
  frameId: FrameTemplateId;
  filterId: FilterPresetId;
  config: BoothConfig;
  templateDetails?: TemplateDetails;
  receiptNumber?: string;
  timestamp?: Date;
  durationMs?: number;
}): Promise<CompositeVideoResult | null> {
  const {
    shots,
    layout,
    frameId,
    filterId,
    config,
    templateDetails,
    receiptNumber,
    timestamp,
    durationMs = 3000,
  } = params;

  if (
    typeof MediaRecorder === 'undefined' ||
    typeof HTMLCanvasElement === 'undefined' ||
    !HTMLCanvasElement.prototype.captureStream
  ) {
    return null;
  }

  // 1. Render static template background & exact photo slot coordinates
  const {canvas: baseCanvas, photoRects} = await renderStripWithGeometry({
    shots,
    layout,
    frameId,
    filterId,
    config,
    templateDetails,
    mode: 'digital',
    receiptNumber,
    timestamp,
  });

  // Downscale gently so 30fps encoding stays smooth on mid-range Android tablets
  const maxWidth = 640;
  const scaleRatio = baseCanvas.width > maxWidth ? maxWidth / baseCanvas.width : 1;
  const outW = Math.round(baseCanvas.width * scaleRatio);
  const outH = Math.round(baseCanvas.height * scaleRatio);

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const scaledRects = photoRects.map((r) => ({
    x: r.x * scaleRatio,
    y: r.y * scaleRatio,
    w: r.w * scaleRatio,
    h: r.h * scaleRatio,
    radius: r.radius * scaleRatio,
  }));

  const frame = getFrameTemplate(frameId);
  const filter = getFilterPreset(filterId);
  const isMonoTemplate =
    frame.styleKind === 'newspaper' || frame.styleKind === 'wanted-poster';
  const effectiveFilter =
    isMonoTemplate && filter.id === 'original'
      ? 'grayscale(1) brightness(1.06) contrast(1.2)'
      : filter.cssFilter;

  // 2. Load video clips (with fallback to static image + subtle zoom loop when no webcam clip exists)
  const sources = await Promise.all(
    scaledRects.map(async (_, idx) => {
      const shot = shots[idx];
      if (!shot) return {video: null, image: null};
      const video = shot.clipUrl ? await loadVideoElement(shot.clipUrl) : null;
      const image = !video
        ? await loadImageElement(shot.objectUrl || shot.sourceUrl || '')
        : null;
      return {video, image};
    }),
  );

  // Start all videos simultaneously
  await Promise.all(
    sources.map(({video}) => {
      if (!video) return Promise.resolve();
      video.currentTime = 0;
      return video.play().catch(() => {});
    }),
  );

  const mimeType = pickCompositeMime();
  const stream = canvas.captureStream(30);
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(
      stream,
      mimeType
        ? {mimeType, videoBitsPerSecond: 1_800_000}
        : {videoBitsPerSecond: 1_800_000},
    );
  } catch {
    sources.forEach(({video}) => video?.pause());
    stream.getTracks().forEach((t) => t.stop());
    return null;
  }

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  // Paint initial frame immediately so first frame is never blank
  const drawFrame = (elapsedMs: number) => {
    ctx.filter = 'none';
    ctx.drawImage(baseCanvas, 0, 0, outW, outH);

    // Gentle seamless looping zoom factor (1.0 -> 1.045 -> 1.0) for static fallback images
    const loopPhase = (elapsedMs % durationMs) / durationMs;
    const zoom = 1 + Math.sin(loopPhase * Math.PI * 2) * 0.025 + 0.025;

    for (let i = 0; i < scaledRects.length; i++) {
      const rect = scaledRects[i];
      const {video, image} = sources[i];

      ctx.save();
      drawRoundedRectPath(ctx, rect.x, rect.y, rect.w, rect.h, rect.radius);
      ctx.clip();
      ctx.filter = effectiveFilter;

      if (video && video.readyState >= 2) {
        const vw = video.videoWidth || rect.w;
        const vh = video.videoHeight || rect.h;
        const srcRatio = vw / vh;
        const dstRatio = rect.w / rect.h;
        let sx = 0;
        let sy = 0;
        let sw = vw;
        let sh = vh;
        if (srcRatio > dstRatio) {
          sw = vh * dstRatio;
          sx = (vw - sw) / 2;
        } else {
          sh = vw / dstRatio;
          sy = (vh - sh) / 2;
        }
        // Mirror live webcam clip to match the captured mirrored photo
        if (config.mirrorCamera) {
          ctx.translate(rect.x + rect.w, rect.y);
          ctx.scale(-1, 1);
          ctx.drawImage(video, sx, sy, sw, sh, 0, 0, rect.w, rect.h);
        } else {
          ctx.drawImage(video, sx, sy, sw, sh, rect.x, rect.y, rect.w, rect.h);
        }
      } else if (image) {
        const iw = image.naturalWidth || rect.w;
        const ih = image.naturalHeight || rect.h;
        const srcRatio = iw / ih;
        const dstRatio = rect.w / rect.h;
        let sx = 0;
        let sy = 0;
        let sw = iw;
        let sh = ih;
        if (srcRatio > dstRatio) {
          sw = ih * dstRatio;
          sx = (iw - sw) / 2;
        } else {
          sh = iw / dstRatio;
          sy = (ih - sh) / 2;
        }
        // Slight pan/zoom motion so sample-mode clips still feel alive
        const zSw = sw / zoom;
        const zSh = sh / zoom;
        const zSx = sx + (sw - zSw) / 2;
        const zSy = sy + (sh - zSh) / 2;
        ctx.drawImage(image, zSx, zSy, zSw, zSh, rect.x, rect.y, rect.w, rect.h);
      }

      ctx.restore();

      // Re-stroke frame outline crisp on top of moving video
      if (
        frame.styleKind === 'receipt' ||
        frame.styleKind === 'contact-sheet' ||
        frame.styleKind === 'portrait-ticket' ||
        frame.styleKind === 'boarding-pass' ||
        frame.styleKind === 'newspaper' ||
        frame.styleKind === 'wanted-poster'
      ) {
        ctx.save();
        ctx.filter = 'none';
        ctx.strokeStyle = frame.borderColor;
        ctx.lineWidth = Math.max(
          1,
          (frame.styleKind === 'portrait-ticket' || frame.styleKind === 'wanted-poster' ? 2.5 : 1.5) *
            scaleRatio *
            (baseCanvas.width / 576),
        );
        ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
        ctx.restore();
      }
    }
  };

  drawFrame(0);

  return new Promise<CompositeVideoResult | null>((resolve) => {
    const startTime = performance.now();
    let rafId = 0;
    let finished = false;

    const cleanup = () => {
      finished = true;
      if (rafId) cancelAnimationFrame(rafId);
      sources.forEach(({video}) => {
        if (video) {
          video.pause();
          video.src = '';
        }
      });
      stream.getTracks().forEach((t) => t.stop());
    };

    recorder.onstop = () => {
      cleanup();
      if (!chunks.length) {
        resolve(null);
        return;
      }
      const finalMime = mimeType || recorder.mimeType || 'video/webm';
      const blob = new Blob(chunks, {type: finalMime});
      resolve({
        blob,
        url: URL.createObjectURL(blob),
        mimeType: finalMime,
      });
    };

    const tick = () => {
      if (finished) return;
      const elapsed = performance.now() - startTime;
      drawFrame(elapsed);
      if (elapsed >= durationMs) {
        try {
          recorder.stop();
        } catch {
          cleanup();
          resolve(null);
        }
        return;
      }
      rafId = requestAnimationFrame(tick);
    };

    recorder.start(200);
    rafId = requestAnimationFrame(tick);
  });
}
