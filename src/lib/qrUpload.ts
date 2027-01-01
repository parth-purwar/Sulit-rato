import type {BoothConfig} from '../types';

/**
 * Google Apps Script Web App upload configuration.
 * Keep the endpoint URL separated here so it is easy to update or override in Admin.
 */
export const QR_UPLOAD_CONFIG = {
  endpointUrl:
    'https://script.google.com/macros/s/AKfycbw1EajY9VAnO7Fka0O6RaMjS94EvnTro9nJkxy9OvePabgfONANckERhTz4SzG8uQrbqQ/exec',
  expirationSeconds: 86400,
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

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result;
      if (typeof result === 'string') {
        resolve(result);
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
 * Uses Content-Type: text/plain to avoid CORS preflight blocks on Apps Script.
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

  try {
    const [photoBase64, videoBase64] = await Promise.all([
      blobToDataUrl(photoBlob),
      videoBlob ? blobToDataUrl(videoBlob) : Promise.resolve(''),
    ]);

    const normalizedMime = normalizeVideoMime(videoMime || videoBlob?.type);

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
      signal,
    });

    if (!res.ok) {
      throw new Error(`Upload returned status ${res.status}`);
    }

    const rawText = await res.text();
    let data: {url?: string; error?: string};
    try {
      data = JSON.parse(rawText) as {url?: string; error?: string};
    } catch {
      throw new Error('Unexpected response from upload endpoint.');
    }

    const returnedUrl = typeof data.url === 'string' ? data.url.trim() : '';
    if (!returnedUrl) {
      throw new Error(data.error || 'No download URL returned.');
    }

    return {
      url: returnedUrl,
      photoUrl: returnedUrl,
      videoUrl: videoBlob ? returnedUrl : undefined,
      source: 'dynamic',
    };
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      return {url: '', source: 'static'};
    }
    return {
      url: '',
      source: 'static',
      error: DIGITAL_UNAVAILABLE_MESSAGE,
    };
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
