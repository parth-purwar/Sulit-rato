import type {DitherAlgorithm} from '../types';

/**
 * Applies brightness & contrast adjustment and error-diffusion dithering
 * (Atkinson or Floyd-Steinberg) directly onto an ImageData buffer in place.
 * Tuned for 203 DPI thermal receipt printers so faces remain luminous.
 */
export function ditherImageData(
  imageData: ImageData,
  algorithm: DitherAlgorithm = 'atkinson',
  brightnessOffset = 10,
  contrastOffset = 16,
  preserveMask?: Uint8Array,
): ImageData {
  const {data, width, height} = imageData;
  const lum = new Float32Array(width * height);

  const contrastFactor =
    (259 * (contrastOffset + 255)) / (255 * (259 - contrastOffset));

  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    if (preserveMask && preserveMask[i] === 1) {
      lum[i] = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
      continue;
    }
    const raw = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
    // Slight gamma lift protects mid-tone skin from printing dark on thermal heads
    const lifted = Math.pow(Math.max(0, Math.min(255, raw)) / 255, 0.92) * 255;
    const adjusted = contrastFactor * (lifted + brightnessOffset - 128) + 128;
    lum[i] = Math.max(0, Math.min(255, adjusted));
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const oldVal = lum[idx];
      const newVal = oldVal >= 128 ? 255 : 0;
      const err = oldVal - newVal;

      if (!preserveMask || preserveMask[idx] === 0) {
        if (algorithm === 'atkinson') {
          const share = err / 8;
          if (x + 1 < width) lum[idx + 1] += share;
          if (x + 2 < width) lum[idx + 2] += share;
          if (y + 1 < height) {
            const row = idx + width;
            if (x - 1 >= 0) lum[row - 1] += share;
            lum[row] += share;
            if (x + 1 < width) lum[row + 1] += share;
          }
          if (y + 2 < height) {
            lum[idx + width * 2] += share;
          }
        } else {
          // Floyd-Steinberg
          if (x + 1 < width) lum[idx + 1] += (err * 7) / 16;
          if (y + 1 < height) {
            const row = idx + width;
            if (x - 1 >= 0) lum[row - 1] += (err * 3) / 16;
            lum[row] += (err * 5) / 16;
            if (x + 1 < width) lum[row + 1] += (err * 1) / 16;
          }
        }
      }

      const p = idx * 4;
      data[p] = newVal;
      data[p + 1] = newVal;
      data[p + 2] = newVal;
      data[p + 3] = 255;
    }
  }

  return imageData;
}
