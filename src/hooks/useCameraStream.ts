import {useCallback, useEffect, useRef, useState} from 'react';
import type {CapturedShot} from '../types';

export interface CameraDeviceInfo {
  deviceId: string;
  label: string;
}

export interface RecordedClip {
  blob: Blob;
  url: string;
  mimeType: string;
}

function pickSupportedVideoMime(): string {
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

export function useCameraStream(selectedCameraId: string, mirror: boolean) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const clipChunksRef = useRef<BlobPart[]>([]);
  const clipMimeRef = useRef<string>('video/webm');

  const [status, setStatus] = useState<'initializing' | 'ready' | 'unavailable'>('initializing');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [devices, setDevices] = useState<CameraDeviceInfo[]>([]);
  const [isRecordingClip, setIsRecordingClip] = useState<boolean>(false);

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

  const abortClipRecording = useCallback(() => {
    const rec = recorderRef.current;
    recorderRef.current = null;
    clipChunksRef.current = [];
    setIsRecordingClip(false);
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        // Ignore stop race
      }
    }
  }, []);

  const stopStream = useCallback(() => {
    abortClipRecording();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, [abortClipRecording]);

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
  }, [selectedCameraId, startStream, stopStream, refreshDevices]);

  /**
   * Starts silently recording a short clip from the warm webcam MediaStream
   * (called during the last 1.5s of each photo countdown).
   */
  const startClipRecording = useCallback((): boolean => {
    const stream = streamRef.current;
    if (
      !stream ||
      typeof MediaRecorder === 'undefined' ||
      status !== 'ready' ||
      recorderRef.current
    ) {
      return false;
    }

    try {
      const mimeType = pickSupportedVideoMime();
      const options: MediaRecorderOptions = mimeType
        ? {mimeType, videoBitsPerSecond: 1_200_000}
        : {videoBitsPerSecond: 1_200_000};
      const rec = new MediaRecorder(stream, options);
      clipChunksRef.current = [];
      clipMimeRef.current = mimeType || rec.mimeType || 'video/webm';

      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          clipChunksRef.current.push(ev.data);
        }
      };

      recorderRef.current = rec;
      rec.start(120);
      setIsRecordingClip(true);
      return true;
    } catch {
      recorderRef.current = null;
      clipChunksRef.current = [];
      setIsRecordingClip(false);
      return false;
    }
  }, [status]);

  /**
   * Stops the active countdown clip recorder and resolves the paired video Blob + ObjectURL.
   */
  const stopClipRecording = useCallback(async (): Promise<RecordedClip | null> => {
    const rec = recorderRef.current;
    if (!rec) return null;

    recorderRef.current = null;
    setIsRecordingClip(false);

    if (rec.state === 'inactive') {
      const chunks = clipChunksRef.current;
      clipChunksRef.current = [];
      if (!chunks.length) return null;
      const mimeType = clipMimeRef.current || 'video/webm';
      const blob = new Blob(chunks, {type: mimeType});
      return {blob, url: URL.createObjectURL(blob), mimeType};
    }

    return new Promise<RecordedClip | null>((resolve) => {
      const timeout = window.setTimeout(() => {
        const chunks = clipChunksRef.current;
        clipChunksRef.current = [];
        if (!chunks.length) return resolve(null);
        const mimeType = clipMimeRef.current || 'video/webm';
        const blob = new Blob(chunks, {type: mimeType});
        resolve({blob, url: URL.createObjectURL(blob), mimeType});
      }, 900);

      rec.onstop = () => {
        window.clearTimeout(timeout);
        const chunks = clipChunksRef.current;
        clipChunksRef.current = [];
        if (!chunks.length) {
          resolve(null);
          return;
        }
        const mimeType = clipMimeRef.current || rec.mimeType || 'video/webm';
        const blob = new Blob(chunks, {type: mimeType});
        resolve({blob, url: URL.createObjectURL(blob), mimeType});
      };

      try {
        rec.stop();
      } catch {
        window.clearTimeout(timeout);
        clipChunksRef.current = [];
        resolve(null);
      }
    });
  }, []);

  /**
   * Captures current video frame directly into a downscaled 720×540 canvas -> Blob + ObjectURL.
   */
  const captureFrame = useCallback(async (): Promise<CapturedShot | null> => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || status !== 'ready') {
      return null;
    }

    const outW = 720;
    const outH = 540;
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
    isRecordingClip,
    startStream,
    captureFrame,
    startClipRecording,
    stopClipRecording,
    abortClipRecording,
  };
}
