import type {BoothConfig} from '../types';

/**
 * Google Apps Script Web App upload configuration.
 * Keep the endpoint URL separated here so it is easy to update or override in Admin.
 *
 * Security note: Because this URL ships in client code, enforce size limits,
 * MIME/file-type validation, rate limiting, a 24-hour auto-delete trigger, and
 * restricted Drive sharing permissions inside the Google Apps Script backend itself.
 */
export const QR_UPLOAD_CONFIG = {
  endpointUrl:
    'https://script.google.com/macros/s/AKfycbw1EajY9VAnO7Fka0O6RaMjS94EvnTro9nJkxy9OvePabgfONANckERhTz4SzG8uQrbqQ/exec',
  expirationSeconds: 86400,
  timeoutMs: 45_000,
  maxPhotoBytes: 5 * 1024 * 1024,
  maxVideoBytes: 12 * 1024 * 1024,
} as const;

export interface QrUploadResult {
  url: string;
  photoUrl?: string;
  videoUrl?: string;
  expiresAt?: number;
  source: 'dynamic' | 'static';
  error?: string;
}

export interface DownloadViewPayload {
  photoUrl: string;
  videoUrl: string;
  storeName: string;
  receiptNumber: string;
  expiresAt: number | null;
}

function blobToCleanDataUrl(blob: Blob, cleanMime: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result;
      if (typeof result === 'string') {
        const commaIdx = result.indexOf(',');
        const payload = commaIdx >= 0 ? result.slice(commaIdx + 1) : result;
        resolve(`data:${cleanMime};base64,${payload}`);
      } else {
        reject(new Error('Failed to encode media as data URL'));
      }
    };
    reader.onerror = () => reject(new Error('FileReader error'));
    reader.readAsDataURL(blob);
  });
}

function normalizeVideoMime(mimeType?: string): string {
  const clean = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (clean === 'video/mp4' || clean === 'video/webm') {
    return clean;
  }
  if (clean.includes('mp4')) return 'video/mp4';
  return 'video/webm';
}

export function buildDownloadViewUrl(params: {
  photoUrl?: string;
  videoUrl?: string;
  storeName: string;
  receiptNumber: string;
  expiresAt?: number;
}): string {
  const base =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://sulitrato.studio/';

  const qs = new URLSearchParams();
  if (params.photoUrl) qs.set('photo', params.photoUrl);
  if (params.videoUrl) qs.set('video', params.videoUrl);
  qs.set('store', params.storeName);
  qs.set('rx', params.receiptNumber);
  if (params.expiresAt) qs.set('exp', String(params.expiresAt));

  return `${base}#/download?${qs.toString()}`;
}

export function parseDownloadViewHash(hash: string): DownloadViewPayload | null {
  if (!hash.startsWith('#/download')) return null;
  const qIdx = hash.indexOf('?');
  const qs = new URLSearchParams(qIdx >= 0 ? hash.slice(qIdx + 1) : '');
  const expRaw = Number(qs.get('exp'));
  return {
    photoUrl: qs.get('photo') || '',
    videoUrl: qs.get('video') || '',
    storeName: qs.get('store') || 'SULIT-RATO',
    receiptNumber: qs.get('rx') || '',
    expiresAt: Number.isFinite(expRaw) && expRaw > 0 ? expRaw : null,
  };
}

export const DIGITAL_UNAVAILABLE_MESSAGE =
  'Sorry the digital download is not available at this moment.';

/**
 * Uploads the final color photo strip JPEG data URL and 1.5s stitched composite
 * video data URL to the configured Google Apps Script Web App endpoint.
 * Uses Content-Type: text/plain to avoid CORS preflight blocks on Apps Script,
 * with a sensible upper-limit timeout so slow uploads fail gracefully.
 */
export async function uploadSessionMediaForQr(params: {
  photoBlob: Blob;
  videoBlob?: Blob | null;
  videoMime?: string;
  config: BoothConfig;
  receiptNumber: string;
  signal?: AbortSignal;
}): Promise<QrUploadResult> {
  const {photoBlob, videoBlob, videoMime, config, signal} = params;
  const fallbackUrl = config.staticQrUrl.trim() || 'https://sulitrato.studio';

  if (config.qrMode === 'static') {
    return {
      url: fallbackUrl,
      source: 'static',
    };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      url: '',
      source: 'static',
      error: DIGITAL_UNAVAILABLE_MESSAGE,
    };
  }

  const endpoint = config.appsScriptUrl?.trim() || QR_UPLOAD_CONFIG.endpointUrl;
  if (!endpoint) {
    return {
      url: '',
      source: 'static',
      error: DIGITAL_UNAVAILABLE_MESSAGE,
    };
  }

  // Client-side sanity checks (server-side validation is still required in Apps Script)
  if (
    photoBlob.size === 0 ||
    photoBlob.size > QR_UPLOAD_CONFIG.maxPhotoBytes
  ) {
    return {
      url: '',
      source: 'static',
      error: DIGITAL_UNAVAILABLE_MESSAGE,
    };
  }

  const safeVideoBlob =
    videoBlob && videoBlob.size > 0 && videoBlob.size <= QR_UPLOAD_CONFIG.maxVideoBytes
      ? videoBlob
      : null;

  const timeoutController = new AbortController();
  let timedOut = false;
  const onParentAbort = () => timeoutController.abort();
  if (signal) {
    if (signal.aborted) {
      return {url: '', source: 'static'};
    }
    signal.addEventListener('abort', onParentAbort, {once: true});
  }
  const timeoutTimer = window.setTimeout(() => {
    timedOut = true;
    timeoutController.abort();
  }, QR_UPLOAD_CONFIG.timeoutMs);

  try {
    const normalizedMime = safeVideoBlob
      ? normalizeVideoMime(videoMime || safeVideoBlob.type)
      : '';

    const [photoBase64, videoBase64] = await Promise.all([
      blobToCleanDataUrl(photoBlob, 'image/jpeg'),
      safeVideoBlob
        ? blobToCleanDataUrl(safeVideoBlob, normalizedMime)
        : Promise.resolve(''),
    ]);

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain',
      },
      body: JSON.stringify({
        photoBase64,
        videoBase64,
        videoMime: normalizedMime,
      }),
      signal: timeoutController.signal,
    });

    if (!res.ok) {
      throw new Error(`Upload returned status ${res.status}`);
    }

    const rawText = await res.text();
    let data: {url?: string; error?: string};
    try {
      data = JSON.parse(rawText) as {url?: string; error?: string};
    } catch {
      console.error('QR upload returned non-JSON response:', rawText.slice(0, 300));
      throw new Error('Unexpected response from upload endpoint.');
    }

    const returnedUrl = typeof data.url === 'string' ? data.url.trim() : '';
    if (!returnedUrl) {
      console.error('QR upload response missing "url":', data);
      throw new Error(data.error || 'No download URL returned.');
    }

    return {
      url: returnedUrl,
      photoUrl: returnedUrl,
      videoUrl: safeVideoBlob ? returnedUrl : undefined,
      source: 'dynamic',
    };
  } catch (err) {
    if ((err as Error)?.name === 'AbortError' && !timedOut) {
      return {url: '', source: 'static'};
    }
    console.error('QR upload failed:', timedOut ? 'Request timed out' : err);
    return {
      url: '',
      source: 'static',
      error: DIGITAL_UNAVAILABLE_MESSAGE,
    };
  } finally {
    window.clearTimeout(timeoutTimer);
    if (signal) {
      signal.removeEventListener('abort', onParentAbort);
    }
  }
}

/** Backwards-compatible alias */
export async function uploadDigitalStripForQr(
  blob: Blob,
  config: BoothConfig,
  signal?: AbortSignal,
): Promise<QrUploadResult> {
  return uploadSessionMediaForQr({
    photoBlob: blob,
    config,
    receiptNumber: `SR-${Date.now().toString().slice(-4)}`,
    signal,
  });
}
