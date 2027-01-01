import type {BoothConfig} from '../types';

export interface QrUploadResult {
  url: string;
  source: 'dynamic' | 'static';
  error?: string;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result;
      if (typeof result === 'string') {
        const commaIdx = result.indexOf(',');
        resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
      } else {
        reject(new Error('Failed to encode image'));
      }
    };
    reader.onerror = () => reject(new Error('FileReader error'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Uploads the digital color strip in parallel with printing.
 * Always falls back gracefully to the configured static URL if offline or unconfigured.
 */
export async function uploadDigitalStripForQr(
  blob: Blob,
  config: BoothConfig,
  signal?: AbortSignal,
): Promise<QrUploadResult> {
  const fallbackUrl = config.staticQrUrl.trim() || 'https://fourcut.studio';

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      url: fallbackUrl,
      source: 'static',
      error: 'Offline — showing saved booth QR.',
    };
  }

  if (config.qrMode === 'static') {
    return {
      url: fallbackUrl,
      source: 'static',
    };
  }

  try {
    if (config.qrMode === 'imgbb') {
      if (!config.imgbbApiKey.trim()) {
        return {
          url: fallbackUrl,
          source: 'static',
          error: 'No ImgBB key configured — showing static QR.',
        };
      }
      const b64 = await blobToBase64(blob);
      const form = new FormData();
      form.append('image', b64);
      const exp = config.imgbbExpirationSeconds || 86400;
      const endpoint = `https://api.imgbb.com/1/upload?expiration=${exp}&key=${encodeURIComponent(config.imgbbApiKey.trim())}`;
      const res = await fetch(endpoint, {method: 'POST', body: form, signal});
      if (!res.ok) throw new Error(`ImgBB upload failed (${res.status})`);
      const data = (await res.json()) as {
        success?: boolean;
        data?: {url?: string; display_url?: string};
      };
      const uploadedUrl = data.data?.display_url || data.data?.url;
      if (!uploadedUrl) throw new Error('ImgBB did not return a link');
      return {url: uploadedUrl, source: 'dynamic'};
    }

    if (config.qrMode === 'cloudflare') {
      const workerUrl = config.cloudflareWorkerUrl.trim();
      if (!workerUrl) {
        return {
          url: fallbackUrl,
          source: 'static',
          error: 'No Worker URL configured — showing static QR.',
        };
      }
      const form = new FormData();
      form.append('file', blob, `fourcut-${Date.now()}.png`);
      const res = await fetch(workerUrl, {method: 'POST', body: form, signal});
      if (!res.ok) throw new Error(`Upload worker failed (${res.status})`);
      const data = (await res.json()) as {url?: string; downloadUrl?: string};
      const uploadedUrl = data.downloadUrl || data.url;
      if (!uploadedUrl) throw new Error('Worker did not return a URL');
      return {url: uploadedUrl, source: 'dynamic'};
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      return {url: fallbackUrl, source: 'static'};
    }
    return {
      url: fallbackUrl,
      source: 'static',
      error: (err as Error)?.message || 'Upload unavailable — using static QR.',
    };
  }

  return {url: fallbackUrl, source: 'static'};
}
