import {useCallback, useEffect, useRef, useState} from 'react';
import type {CapturedShot} from '../types';

export interface CameraDeviceInfo {
  deviceId: string;
  label: string;
}

export function useCameraStream(selectedCameraId: string, mirror: boolean) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [status, setStatus] = useState<'initializing' | 'ready' | 'unavailable'>('initializing');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [devices, setDevices] = useState<CameraDeviceInfo[]>([]);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = list
        .filter((d) => d.kind === 'videoinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `Camera ${idx + 1}`,
        }));
      setDevices(videoInputs);
    } catch {
      // Ignore device enumeration errors
    }
  }, []);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  const startStream = useCallback(
    async (cameraId?: string) => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus('unavailable');
        setErrorMessage('Camera API is unavailable on this device.');
        return false;
      }

      stopStream();
      setStatus('initializing');
      setErrorMessage('');

      const targetId = cameraId ?? selectedCameraId;
      const constraints: MediaStreamConstraints = {
        audio: false,
        video: targetId
          ? {
              deviceId: {exact: targetId},
              width: {ideal: 1280},
              height: {ideal: 960},
            }
          : {
              facingMode: 'user',
              width: {ideal: 1280},
              height: {ideal: 960},
            },
      };

      try {
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        streamRef.current = stream;
        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.srcObject = stream;
          await videoEl.play().catch(() => {});
        }
        setStatus('ready');
        await refreshDevices();
        return true;
      } catch (err) {
        // Fallback: retry without exact deviceId if USB webcam was unplugged
        if (targetId) {
          try {
            const fallbackStream = await navigator.mediaDevices.getUserMedia({
              audio: false,
              video: {facingMode: 'user', width: {ideal: 1280}, height: {ideal: 960}},
            });
            streamRef.current = fallbackStream;
            if (videoRef.current) {
              videoRef.current.srcObject = fallbackStream;
              await videoRef.current.play().catch(() => {});
            }
            setStatus('ready');
            await refreshDevices();
            return true;
          } catch {
            // Fall through to unavailable
          }
        }
        setStatus('unavailable');
        setErrorMessage(
          (err as Error)?.name === 'NotAllowedError'
            ? 'Camera permission denied. Allow camera access or use Studio Sample Mode.'
            : 'No camera detected. Connect a USB webcam or use Studio Sample Mode.',
        );
        return false;
      }
    },
    [refreshDevices, selectedCameraId, stopStream],
  );

  useEffect(() => {
    startStream(selectedCameraId);
    const handleDeviceChange = () => {
      refreshDevices();
    };
    navigator.mediaDevices?.addEventListener?.('devicechange', handleDeviceChange);
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', handleDeviceChange);
      stopStream();
    };
    // Keep camera warm: only restart if admin changes selectedCameraId
  }, [selectedCameraId, startStream, stopStream, refreshDevices]);

  /**
   * Captures current video frame directly into a downscaled 640×480 canvas -> Blob + ObjectURL.
   * Avoids storing 4K base64 strings in React state so Android tablets stay zero-lag.
   */
  const captureFrame = useCallback(async (): Promise<CapturedShot | null> => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || status !== 'ready') {
      return null;
    }

    const outW = 720;
    const outH = 540; // Crisp 4:3 matching thermal strip slot proportions
    if (!captureCanvasRef.current) {
      captureCanvasRef.current = document.createElement('canvas');
    }
    const canvas = captureCanvasRef.current;
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const vw = video.videoWidth || outW;
    const vh = video.videoHeight || outH;
    const srcRatio = vw / vh;
    const dstRatio = outW / outH;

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

    ctx.save();
    if (mirror) {
      ctx.translate(outW, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, outW, outH);
    ctx.restore();

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.9),
    );
    if (!blob) return null;

    return {
      id: `shot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      objectUrl: URL.createObjectURL(blob),
      blob,
      capturedAt: Date.now(),
      width: outW,
      height: outH,
    };
  }, [mirror, status]);

  return {
    videoRef,
    status,
    errorMessage,
    devices,
    startStream,
    captureFrame,
  };
}
