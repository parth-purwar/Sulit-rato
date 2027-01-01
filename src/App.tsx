import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  Download,
  ExternalLink,
  Film,
  Loader2,
  Printer,
  RotateCcw,
  Upload,
  WifiOff,
} from 'lucide-react';
import type {
  BoothConfig,
  CapturedShot,
  FilterPresetId,
  FrameTemplateId,
  PrintJobState,
  ScreenId,
  StripLayout,
  TemplateDetails,
} from './types';
import {
  DEMO_STUDIO_IMAGES,
  createDefaultTemplateDetails,
  generateReceiptNumber,
  loadConfig,
  saveConfig,
} from './lib/config';
import {boothAudio} from './lib/audio';
import {
  FILTER_PRESETS,
  FRAME_TEMPLATES,
  getBestThermalFrameForLayout,
  getRequiredShotCount,
} from './lib/presets';
import {canvasToBlob, renderStripToCanvas} from './lib/stripRenderer';
import {thermalPrinter} from './lib/escpos';
import {
  DIGITAL_UNAVAILABLE_MESSAGE,
  type DownloadViewPayload,
  parseDownloadViewHash,
  uploadSessionMediaForQr,
} from './lib/qrUpload';
import {recordCompositeVideoStrip} from './lib/videoComposer';
import {useCameraStream} from './hooks/useCameraStream';
import {
  useFullscreen,
  useIdleTimer,
  useLongPress,
  useOnlineStatus,
  useWakeLock,
} from './hooks/useKioskGuards';
import {StripPreview} from './components/StripPreview';
import {AdminDrawer} from './components/AdminDrawer';
import {QrCanvas} from './components/QrCanvas';
import {PWAInstallButton} from './components/PWAInstallButton';
import {DownloadView} from './components/DownloadView';

const SCREEN_TIMEOUTS: Record<ScreenId, number> = {
  IDLE: 0,
  LAYOUT: 45,
  FRAME: 45,
  SHOOT: 0, // Managed by capture sequence + 15s camera safety fallback
  SELECT: 60,
  FILTER: 45,
  PRINT: 60,
};

const STEP_LABELS: Record<Exclude<ScreenId, 'IDLE'>, {index: number; label: string}> = {
  LAYOUT: {index: 1, label: 'Layout'},
  FRAME: {index: 2, label: 'Frame'},
  SHOOT: {index: 3, label: 'Shoot'},
  SELECT: {index: 4, label: 'Select'},
  FILTER: {index: 5, label: 'Filter'},
  PRINT: {index: 6, label: 'Print'},
};

export default function App() {
  const [config, setConfig] = useState<BoothConfig>(() => loadConfig());
  const [screen, setScreen] = useState<ScreenId>('IDLE');
  const [layout, setLayout] = useState<StripLayout>('1x4');
  const [copies, setCopies] = useState<1 | 2>(1);
  const [shotCountTarget, setShotCountTarget] = useState<6 | 8>(
    () => loadConfig().totalShots,
  );
  const [frameId, setFrameId] = useState<FrameTemplateId>('retro-receipt');
  const [filterId, setFilterId] = useState<FilterPresetId>('original');
  const [templateDetails, setTemplateDetails] = useState<TemplateDetails>(() =>
    createDefaultTemplateDetails(),
  );
  const [previewMode, setPreviewMode] = useState<'digital' | 'thermal'>('digital');

  const [shots, setShots] = useState<CapturedShot[]>([]);
  const [selectedIds, setSelectedIds] = useState<Array<string | null>>([
    null,
    null,
    null,
    null,
  ]);
  const [activeSlot, setActiveSlot] = useState<number | null>(null);

  // Shooting state
  const [countdown, setCountdown] = useState<number | null>(null);
  const [flashKey, setFlashKey] = useState<number>(0);
  const [sampleMode, setSampleMode] = useState<boolean>(false);
  const [shootingActive, setShootingActive] = useState<boolean>(false);
  const [captureError, setCaptureError] = useState<string>('');

  // Rendered outputs for PRINT screen & @media print fallback
  const [digitalUrl, setDigitalUrl] = useState<string>('');
  const [thermalUrl, setThermalUrl] = useState<string>('');
  const [compositeVideoUrl, setCompositeVideoUrl] = useState<string>('');
  const [compositeVideoExt, setCompositeVideoExt] = useState<'webm' | 'mp4'>('webm');
  const [printPreviewTab, setPrintPreviewTab] = useState<'receipt' | 'video'>('receipt');
  const [thermalCanvasRefState, setThermalCanvasRefState] =
    useState<HTMLCanvasElement | null>(null);
  const [printJob, setPrintJob] = useState<PrintJobState>({
    status: 'idle',
    message: '',
    qrUrl: config.staticQrUrl,
    qrSource: 'static',
    videoStatus: 'idle',
  });
  const [receiptNumber, setReceiptNumber] = useState<string>(() =>
    generateReceiptNumber(),
  );

  // Hash-routed Download View (opened when guests scan the QR code) + local kiosk preview
  const [downloadRoute, setDownloadRoute] = useState<DownloadViewPayload | null>(() =>
    typeof window !== 'undefined' ? parseDownloadViewHash(window.location.hash) : null,
  );
  const [localDownloadOpen, setLocalDownloadOpen] = useState<boolean>(false);

  const [adminOpen, setAdminOpen] = useState(false);

  const uploadAbortRef = useRef<AbortController | null>(null);
  const shootLoopRef = useRef<{cancelled: boolean}>({cancelled: false});
  const manualShutterResolverRef = useRef<(() => void) | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const shotsRef = useRef<CapturedShot[]>([]);
  shotsRef.current = shots;

  const isOnline = useOnlineStatus();
  const {enterFullscreen} = useFullscreen();
  useWakeLock();

  const {
    videoRef,
    status: cameraStatus,
    errorMessage: cameraError,
    devices: cameraDevices,
    startStream,
    captureFrame,
    startClipRecording,
    stopClipRecording,
    abortClipRecording,
  } = useCameraStream(config.selectedCameraId, config.mirrorCamera);

  // Listen for hash route changes to open/close DownloadView
  useEffect(() => {
    const onHashChange = () => {
      setDownloadRoute(parseDownloadViewHash(window.location.hash));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const updateConfig = useCallback((next: BoothConfig) => {
    setConfig(next);
    saveConfig(next);
  }, []);

  const revokeShots = useCallback((list: CapturedShot[]) => {
    list.forEach((s) => {
      if (s.objectUrl.startsWith('blob:')) {
        URL.revokeObjectURL(s.objectUrl);
      }
      if (s.clipUrl && s.clipUrl.startsWith('blob:')) {
        URL.revokeObjectURL(s.clipUrl);
      }
    });
  }, []);

  const revokeOutputs = useCallback(() => {
    setDigitalUrl((prev) => {
      if (prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return '';
    });
    setThermalUrl((prev) => {
      if (prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return '';
    });
    setCompositeVideoUrl((prev) => {
      if (prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return '';
    });
  }, []);

  const resetSession = useCallback(() => {
    shootLoopRef.current.cancelled = true;
    abortClipRecording();
    manualShutterResolverRef.current?.();
    manualShutterResolverRef.current = null;
    uploadAbortRef.current?.abort();
    uploadAbortRef.current = null;

    revokeShots(shotsRef.current);
    revokeOutputs();

    setShots([]);
    setSelectedIds([null, null, null, null]);
    setActiveSlot(null);
    setCountdown(null);
    setShootingActive(false);
    setSampleMode(false);
    setCaptureError('');
    setPreviewMode('digital');
    setPrintPreviewTab('receipt');
    setLocalDownloadOpen(false);
    setTemplateDetails(createDefaultTemplateDetails());
    setThermalCanvasRefState(null);
    setPrintJob({
      status: 'idle',
      message: '',
      qrUrl: config.staticQrUrl,
      qrSource: 'static',
      qrUploading: false,
      videoStatus: 'idle',
    });
    setReceiptNumber(generateReceiptNumber());
    setScreen('IDLE');
  }, [abortClipRecording, config.staticQrUrl, revokeOutputs, revokeShots]);

  // Keyboard shortcut Ctrl+Shift+A for Admin overlay on desktop
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setAdminOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Hidden 3-second long press on top-left logo opens Admin
  const logoLongPress = useLongPress(() => setAdminOpen(true), 2600);

  // Build studio sample shot (used only when no webcam is present or user selects Sample Mode)
  const captureSampleFrame = useCallback(
    async (index: number): Promise<CapturedShot> => {
      const sourceUrl = DEMO_STUDIO_IMAGES[index % DEMO_STUDIO_IMAGES.length];
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.crossOrigin = 'anonymous';
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = sourceUrl;
      });
      const outW = 720;
      const outH = 540;
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.save();
        if (index >= 4) {
          // Slight horizontal mirror & crop variation for shots 5-8
          ctx.translate(outW, 0);
          ctx.scale(-1, 1);
        }
        ctx.drawImage(img, 0, 0, outW, outH);
        ctx.restore();
      }
      const blob = await canvasToBlob(canvas, 'image/jpeg', 0.9);
      return {
        id: `sample-${Date.now()}-${index}`,
        objectUrl: URL.createObjectURL(blob),
        blob,
        sourceUrl,
        capturedAt: Date.now(),
        width: outW,
        height: outH,
      };
    },
    [],
  );

  const requiredShots = getRequiredShotCount(layout);

  // Deterministic auto-fill of required shots (1 for single portrait, 4 for 4-cut)
  const ensureRequiredSelected = useCallback(
    (
      available: CapturedShot[],
      current: Array<string | null>,
      needed: number,
    ) => {
      const next = [...current];
      for (let slot = 0; slot < needed; slot++) {
        if (!next[slot] || !available.some((s) => s.id === next[slot])) {
          const unused = available.find((s) => !next.slice(0, needed).includes(s.id));
          next[slot] = unused?.id ?? available[slot % available.length]?.id ?? null;
        }
      }
      return next;
    },
    [],
  );

  const selectedImageUrls = useMemo(() => {
    return selectedIds
      .slice(0, requiredShots)
      .map((id) => shots.find((s) => s.id === id)?.objectUrl ?? null);
  }, [requiredShots, selectedIds, shots]);

  // Execute parallel print & async QR upload when entering PRINT
  const startPrintAndUpload = useCallback(
    async (chosenShots: CapturedShot[]) => {
      if (chosenShots.length < requiredShots) return;
      const rxNo = generateReceiptNumber();
      const now = new Date();
      setReceiptNumber(rxNo);
      const willUpload = config.qrMode === 'apps-script';
      setPrintJob({
        status: 'rendering',
        message: 'Please wait while we create your digital copy.',
        qrUrl: '',
        qrSource: 'static',
        qrUploading: willUpload,
        videoStatus: 'recording',
      });

      const controller = new AbortController();
      uploadAbortRef.current = controller;

      try {
        // 1. Render Color Digital Strip, initial Thermal Strip (no QR yet) & 1.5s Live Video in parallel
        const compositePromise = recordCompositeVideoStrip({
          shots: chosenShots,
          layout,
          frameId,
          filterId,
          config,
          templateDetails,
          receiptNumber: rxNo,
          timestamp: now,
          durationMs: 1500,
        }).catch(() => null);

        const [digitalCanvas, initialThermalCanvas] = await Promise.all([
          renderStripToCanvas({
            shots: chosenShots,
            layout,
            frameId,
            filterId,
            config,
            templateDetails,
            qrValue: undefined,
            mode: 'digital',
            receiptNumber: rxNo,
            timestamp: now,
          }),
          renderStripToCanvas({
            shots: chosenShots,
            layout,
            frameId,
            filterId,
            config,
            templateDetails,
            qrValue: undefined,
            mode: 'thermal',
            receiptNumber: rxNo,
            timestamp: now,
          }),
        ]);

        const [digitalBlob, digitalJpegBlob, thermalBlob] = await Promise.all([
          canvasToBlob(digitalCanvas, 'image/png', 0.94),
          canvasToBlob(digitalCanvas, 'image/jpeg', 0.9),
          canvasToBlob(initialThermalCanvas, 'image/png', 1),
        ]);

        revokeOutputs();
        const dUrl = URL.createObjectURL(digitalBlob);
        const tUrl = URL.createObjectURL(thermalBlob);
        setDigitalUrl(dUrl);
        setThermalUrl(tUrl);
        setThermalCanvasRefState(initialThermalCanvas);

        // 2. Finish 1.5s composite video before uploading digital copy
        const videoResult = await compositePromise;
        if (controller.signal.aborted) {
          if (videoResult?.url.startsWith('blob:')) {
            URL.revokeObjectURL(videoResult.url);
          }
          return;
        }

        if (videoResult) {
          setCompositeVideoUrl(videoResult.url);
          setCompositeVideoExt(videoResult.mimeType.includes('mp4') ? 'mp4' : 'webm');
        }

        const nextVideoStatus = videoResult ? 'ready' : 'unavailable';

        setPrintJob((prev) => ({
          ...prev,
          qrUploading: willUpload,
          videoStatus: nextVideoStatus,
        }));

        // 3. Create digital copy (POST JPEG strip + 1.5s video data URLs to Google Apps Script)
        let qrResult: {
          url: string;
          photoUrl?: string;
          videoUrl?: string;
          expiresAt?: number;
          source: 'dynamic' | 'static';
          error?: string;
        };
        try {
          qrResult = await uploadSessionMediaForQr({
            photoBlob: digitalJpegBlob,
            videoBlob: videoResult?.blob ?? null,
            videoMime: videoResult?.mimeType,
            config,
            receiptNumber: rxNo,
            signal: controller.signal,
          });
        } catch {
          qrResult = {
            url: '',
            source: 'static',
            error: DIGITAL_UNAVAILABLE_MESSAGE,
          };
        }

        if (controller.signal.aborted) return;

        const hasValidQr = Boolean(qrResult.url);

        // 4. Re-render final 576px thermal receipt (and promo digital strip) with QR or fallback message
        const finalThermal = await renderStripToCanvas({
          shots: chosenShots,
          layout,
          frameId,
          filterId,
          config,
          templateDetails,
          qrValue: hasValidQr ? qrResult.url : undefined,
          qrFallbackMessage: hasValidQr ? undefined : DIGITAL_UNAVAILABLE_MESSAGE,
          mode: 'thermal',
          receiptNumber: rxNo,
          timestamp: now,
        });
        const finalThermalBlob = await canvasToBlob(finalThermal, 'image/png', 1);
        setThermalUrl((prev) => {
          if (prev.startsWith('blob:')) URL.revokeObjectURL(prev);
          return URL.createObjectURL(finalThermalBlob);
        });
        setThermalCanvasRefState(finalThermal);

        if (frameId === 'promo-qr') {
          const finalDigital = await renderStripToCanvas({
            shots: chosenShots,
            layout,
            frameId,
            filterId,
            config,
            templateDetails,
            qrValue: hasValidQr ? qrResult.url : undefined,
            qrFallbackMessage: hasValidQr ? undefined : DIGITAL_UNAVAILABLE_MESSAGE,
            mode: 'digital',
            receiptNumber: rxNo,
            timestamp: now,
          });
          const finalDigitalBlob = await canvasToBlob(finalDigital, 'image/png', 0.94);
          setDigitalUrl((prev) => {
            if (prev.startsWith('blob:')) URL.revokeObjectURL(prev);
            return URL.createObjectURL(finalDigitalBlob);
          });
        }

        if (config.soundEnabled) boothAudio.playPrintStart();

        // 5. Only auto-print after QR generation finishes (success or fallback)
        let printedMode: 'webusb' | 'failed' | 'ready' = 'ready';
        if (thermalPrinter.isConnected()) {
          setPrintJob({
            status: 'printing',
            message: `Printing ${copies} ${copies === 1 ? 'copy' : 'copies'}...`,
            qrUrl: qrResult.url,
            qrSource: qrResult.source,
            qrUploading: false,
            qrError: qrResult.error,
            videoStatus: nextVideoStatus,
            photoRemoteUrl: qrResult.photoUrl,
            videoRemoteUrl: qrResult.videoUrl,
            expiresAt: qrResult.expiresAt,
          });
          try {
            await thermalPrinter.printCanvas(finalThermal, copies);
            printedMode = 'webusb';
          } catch {
            printedMode = 'failed';
          }
        }

        if (printedMode === 'webusb') {
          setPrintJob({
            status: 'done',
            message: `Printed ${copies} ${copies === 1 ? 'copy' : 'copies'}.`,
            qrUrl: qrResult.url,
            qrSource: qrResult.source,
            qrUploading: false,
            qrError: qrResult.error,
            videoStatus: nextVideoStatus,
            photoRemoteUrl: qrResult.photoUrl,
            videoRemoteUrl: qrResult.videoUrl,
            expiresAt: qrResult.expiresAt,
          });
        } else if (printedMode === 'failed') {
          setPrintJob({
            status: 'fallback',
            message: 'Printer busy — please tap Print to try again.',
            qrUrl: qrResult.url,
            qrSource: qrResult.source,
            qrUploading: false,
            qrError: qrResult.error,
            videoStatus: nextVideoStatus,
            photoRemoteUrl: qrResult.photoUrl,
            videoRemoteUrl: qrResult.videoUrl,
            expiresAt: qrResult.expiresAt,
          });
        } else {
          setPrintJob({
            status: 'fallback',
            message: 'Your receipt is ready to print.',
            qrUrl: qrResult.url,
            qrSource: qrResult.source,
            qrUploading: false,
            qrError: qrResult.error,
            videoStatus: nextVideoStatus,
            photoRemoteUrl: qrResult.photoUrl,
            videoRemoteUrl: qrResult.videoUrl,
            expiresAt: qrResult.expiresAt,
          });
        }
      } catch (err) {
        setPrintJob({
          status: 'error',
          message: (err as Error)?.message || 'Failed to prepare your photo strip.',
          qrUrl: '',
          qrSource: 'static',
          qrUploading: false,
          qrError: DIGITAL_UNAVAILABLE_MESSAGE,
          videoStatus: 'unavailable',
        });
      }
    },
    [config, copies, filterId, frameId, layout, requiredShots, revokeOutputs, templateDetails],
  );

  const handleGoToPrint = useCallback(() => {
    const filled = ensureRequiredSelected(shotsRef.current, selectedIds, requiredShots);
    setSelectedIds(filled);
    const chosen = filled
      .slice(0, requiredShots)
      .map((id) => shotsRef.current.find((s) => s.id === id))
      .filter((s): s is CapturedShot => Boolean(s));
    setScreen('PRINT');
    startPrintAndUpload(chosen);
  }, [ensureRequiredSelected, requiredShots, selectedIds, startPrintAndUpload]);

  // Idle timer guard (PRINT 60s countdown starts only after digital copy QR generation completes)
  const isQrProcessing =
    screen === 'PRINT' &&
    (Boolean(printJob.qrUploading) ||
      printJob.status === 'rendering' ||
      printJob.status === 'idle');
  const isPrintReady = screen === 'PRINT' && !isQrProcessing;
  const idleTimeout = SCREEN_TIMEOUTS[screen];
  const secondsLeft = useIdleTimer(
    idleTimeout,
    screen !== 'IDLE' && !adminOpen && (screen !== 'PRINT' || isPrintReady),
    () => {
      if (screen === 'SELECT') {
        const filled = ensureRequiredSelected(shotsRef.current, selectedIds, requiredShots);
        setSelectedIds(filled);
        setScreen('FILTER');
      } else if (screen === 'FILTER') {
        handleGoToPrint();
      } else {
        resetSession();
      }
    },
  );

  // Shooting sequence runner
  const runShootSequence = useCallback(
    async (useSamples: boolean, startIndex = 0) => {
      shootLoopRef.current = {cancelled: false};
      const loopToken = shootLoopRef.current;
      setShootingActive(true);
      setSampleMode(useSamples);
      setCaptureError('');

      const captured: CapturedShot[] =
        startIndex > 0 ? shotsRef.current.slice(0, startIndex) : [];
      if (startIndex === 0) {
        revokeShots(shotsRef.current);
        setShots([]);
        setSelectedIds([null, null, null, null]);
      }

      for (let i = startIndex; i < shotCountTarget; i++) {
        if (loopToken.cancelled) return;

        // Countdown loop with manual "Shoot Now" skip & silent 1.5s Live Video recording
        let skipRequested = false;
        let clipTimer: number | null = null;
        let clipStarted = false;

        for (let sec: number = config.countdownSeconds; sec >= 1; sec--) {
          if (loopToken.cancelled || skipRequested) break;
          setCountdown(sec);
          if (config.soundEnabled) boothAudio.playTick(sec === 1);

          // Silently begin recording during the last ~1.5s (400ms into sec=2 through end of sec=1)
          if (!useSamples && !clipStarted) {
            if (sec === 2) {
              clipTimer = window.setTimeout(() => {
                clipTimer = null;
                if (!loopToken.cancelled && !skipRequested) {
                  clipStarted = startClipRecording();
                }
              }, 400);
            } else if (sec === 1) {
              clipStarted = startClipRecording();
            }
          }

          await new Promise<void>((resolve) => {
            const t = window.setTimeout(() => {
              manualShutterResolverRef.current = null;
              resolve();
            }, 950);
            manualShutterResolverRef.current = () => {
              skipRequested = true;
              if (clipTimer !== null) {
                window.clearTimeout(clipTimer);
                clipTimer = null;
              }
              window.clearTimeout(t);
              manualShutterResolverRef.current = null;
              resolve();
            };
          });
        }

        if (clipTimer !== null) {
          window.clearTimeout(clipTimer);
          clipTimer = null;
        }

        if (loopToken.cancelled) {
          abortClipRecording();
          return;
        }
        setCountdown(null);
        setFlashKey((k) => k + 1);
        if (config.soundEnabled) boothAudio.playShutter();

        let shot: CapturedShot | null = null;
        if (useSamples) {
          shot = await captureSampleFrame(i);
        } else {
          shot = await captureFrame();
          if (!shot) {
            // Never silently replace a guest's failed capture with stock demo photos
            abortClipRecording();
            setShootingActive(false);
            setCountdown(null);
            setCaptureError(
              'We could not capture that photo from the camera. Please check the camera and try again.',
            );
            return;
          }
        }

        const recordedClip = useSamples ? null : await stopClipRecording();
        if (recordedClip) {
          shot = {
            ...shot,
            clipBlob: recordedClip.blob,
            clipUrl: recordedClip.url,
            clipMimeType: recordedClip.mimeType,
          };
        }

        if (loopToken.cancelled) {
          URL.revokeObjectURL(shot.objectUrl);
          if (shot.clipUrl && shot.clipUrl.startsWith('blob:')) {
            URL.revokeObjectURL(shot.clipUrl);
          }
          return;
        }

        captured.push(shot);
        setShots([...captured]);

        // Brief pause after shutter flash so guests see their pose & reset
        await new Promise((resolve) => window.setTimeout(resolve, 680));
      }

      if (loopToken.cancelled) return;
      setShootingActive(false);
      setCountdown(null);
      setSelectedIds([null, null, null, null]);
      setActiveSlot(0);
      setScreen('SELECT');
    },
    [
      abortClipRecording,
      captureFrame,
      captureSampleFrame,
      config.countdownSeconds,
      config.soundEnabled,
      revokeShots,
      shotCountTarget,
      startClipRecording,
      stopClipRecording,
    ],
  );

  // Start shooting automatically if camera is warm when entering SHOOT
  useEffect(() => {
    if (screen === 'SHOOT' && !shootingActive && shots.length === 0 && !captureError) {
      if (cameraStatus === 'ready') {
        runShootSequence(false);
      }
    }
    return () => {
      if (screen !== 'SHOOT') {
        shootLoopRef.current.cancelled = true;
        abortClipRecording();
      }
    };
  }, [
    screen,
    cameraStatus,
    shootingActive,
    shots.length,
    captureError,
    runShootSequence,
    abortClipRecording,
  ]);

  const handleTapStart = () => {
    boothAudio.unlock();
    if (config.soundEnabled) boothAudio.playTap();
    enterFullscreen();
    setShotCountTarget(config.totalShots);
    setScreen('LAYOUT');
  };

  const handleToggleThumbnail = (shotId: string) => {
    if (config.soundEnabled) boothAudio.playTap();
    setSelectedIds((prev) => {
      const slice = prev.slice(0, requiredShots);
      const existingIdx = slice.indexOf(shotId);
      if (existingIdx !== -1) {
        const next = [...prev];
        next[existingIdx] = null;
        setActiveSlot(existingIdx);
        return next;
      }
      const next = [...prev];
      if (requiredShots === 1) {
        next[0] = shotId;
        setActiveSlot(null);
        return next;
      }
      const targetIdx =
        activeSlot !== null && activeSlot >= 0 && activeSlot < requiredShots
          ? activeSlot
          : next.slice(0, requiredShots).findIndex((x) => x === null);
      if (targetIdx === -1) {
        next[requiredShots - 1] = shotId;
        setActiveSlot(null);
      } else {
        next[targetIdx] = shotId;
        const nextEmpty = next.slice(0, requiredShots).findIndex((x) => x === null);
        setActiveSlot(nextEmpty === -1 ? null : nextEmpty);
      }
      return next;
    });
  };

  const handleSlotClick = (slotIdx: number) => {
    if (config.soundEnabled) boothAudio.playTap();
    setSelectedIds((prev) => {
      if (prev[slotIdx]) {
        const next = [...prev];
        next[slotIdx] = null;
        setActiveSlot(slotIdx);
        return next;
      }
      setActiveSlot(slotIdx);
      return prev;
    });
  };

  const handleUploadPhotos = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []).slice(0, 8);
    if (!files.length) return;
    shootLoopRef.current.cancelled = true;
    revokeShots(shotsRef.current);

    const newShots: CapturedShot[] = [];
    for (let i = 0; i < Math.max(4, files.length); i++) {
      const f = files[i % files.length];
      const url = URL.createObjectURL(f);
      newShots.push({
        id: `upload-${Date.now()}-${i}`,
        objectUrl: url,
        blob: f,
        capturedAt: Date.now(),
        width: 720,
        height: 540,
      });
    }
    setShots(newShots);
    setSelectedIds([
      newShots[0]?.id ?? null,
      newShots[1]?.id ?? null,
      newShots[2]?.id ?? null,
      newShots[3]?.id ?? null,
    ]);
    setShootingActive(false);
    setScreen('SELECT');
    e.target.value = '';
  };

  const handleDownloadUrl = (url: string, filename: string) => {
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
  };

  const handleSystemOrUsbPrint = async () => {
    if (thermalPrinter.isConnected() && thermalCanvasRefState) {
      try {
        setPrintJob((p) => ({
          ...p,
          status: 'printing',
          message: `Printing ${copies} ${copies === 1 ? 'copy' : 'copies'}...`,
        }));
        await thermalPrinter.printCanvas(thermalCanvasRefState, copies);
        setPrintJob((p) => ({
          ...p,
          status: 'done',
          message: `Printed ${copies} ${copies === 1 ? 'copy' : 'copies'} via WebUSB.`,
        }));
        return;
      } catch {
        // Fall through to window.print()
      }
    }
    window.print();
  };

  const selectedCount = selectedIds.slice(0, requiredShots).filter(Boolean).length;
  const currentStep = screen === 'IDLE' ? null : STEP_LABELS[screen];

  // Standalone Download View (scanned from expiring QR or previewed locally from Print screen)
  if (downloadRoute) {
    return (
      <DownloadView
        payload={downloadRoute}
        onBackToBooth={() => {
          window.location.hash = '';
          setDownloadRoute(null);
        }}
      />
    );
  }

  if (localDownloadOpen) {
    const fallbackExpiry =
      printJob.expiresAt ??
      Date.now() + (config.imgbbExpirationSeconds || 86400) * 1000;
    return (
      <DownloadView
        payload={{
          photoUrl: printJob.photoRemoteUrl || digitalUrl,
          videoUrl: printJob.videoRemoteUrl || compositeVideoUrl,
          storeName: config.storeName,
          receiptNumber,
          expiresAt: fallbackExpiry,
        }}
        onBackToBooth={() => setLocalDownloadOpen(false)}
      />
    );
  }

  return (
    <>
      <div className="no-print relative h-full w-full overflow-hidden bg-[#F6F7F9] text-[#111317] flex flex-col">
        {/* Global Top Bar (compact, calm, hidden on IDLE or minimal) */}
        <header className="relative z-20 flex items-center justify-between gap-4 px-5 sm:px-8 h-14 border-b border-[#E2E5EB] bg-[#F6F7F9]/95 backdrop-blur-sm shrink-0">
          <button
            type="button"
            {...logoLongPress.handlers}
            onContextMenu={(e) => e.preventDefault()}
            className="relative font-display text-base font-bold tracking-[0.14em] uppercase text-[#111317] whitespace-nowrap shrink-0 cursor-pointer py-2"
            title="Hold 3 seconds to open Booth Admin"
          >
            {config.storeName}
            {logoLongPress.pressing && (
              <span className="absolute left-0 right-0 bottom-0 h-0.5 bg-[#2F5BEA] transition-all duration-[2500ms] ease-linear origin-left scale-x-100" />
            )}
          </button>

          {currentStep ? (
            <div className="flex items-center gap-2 font-mono text-xs text-[#5F6672] whitespace-nowrap">
              <span className="text-[#111317] font-medium">
                0{currentStep.index}
              </span>
              <span aria-hidden="true">/</span>
              <span>06</span>
              <span aria-hidden="true" className="hidden sm:inline">
                ·
              </span>
              <span className="hidden sm:inline font-sans font-medium text-[#111317]">
                {currentStep.label}
              </span>
            </div>
          ) : (
            <div className="hidden sm:flex items-center gap-2 text-xs text-[#5F6672] whitespace-nowrap">
              <span>Self-Photo Booth</span>
              <span aria-hidden="true">·</span>
              <span>80mm Thermal Receipt</span>
            </div>
          )}

          <div className="flex items-center gap-3 shrink-0">
            {screen !== 'IDLE' &&
              idleTimeout > 0 &&
              (screen !== 'PRINT' || isPrintReady) &&
              secondsLeft <= 15 && (
                <span className="font-mono text-xs text-[#2F5BEA] font-medium whitespace-nowrap">
                  {secondsLeft}s
                </span>
              )}
            {screen !== 'IDLE' ? (
              <button
                type="button"
                onClick={resetSession}
                className="min-h-[40px] px-3 text-xs font-medium text-[#5F6672] hover:text-[#111317] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Exit
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAdminOpen(true)}
                className="min-h-[40px] px-3 text-xs font-medium text-[#5F6672] hover:text-[#111317] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Admin
              </button>
            )}
          </div>
        </header>

        {/* Main Virtual View Container (all 7 screens mounted for 0ms transitions) */}
        <main className="relative flex-1 min-h-0 overflow-hidden">
          {/* Warm Hidden/Live Camera Video Element mounted once so stream NEVER drops */}
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            aria-hidden={screen !== 'SHOOT'}
            className={
              screen === 'SHOOT' && cameraStatus === 'ready' && !sampleMode
                ? `fixed inset-0 w-full h-full object-cover z-0 ${
                    config.mirrorCamera ? '-scale-x-100' : ''
                  }`
                : 'pointer-events-none fixed -left-[9999px] top-0 w-[1px] h-[1px] opacity-0'
            }
          />

          {/* SCREEN 1: IDLE (ATTRACT) */}
          <section
            data-active={screen === 'IDLE'}
            className="kiosk-screen bg-[#F6F7F9] overflow-y-auto"
          >
            <div className="flex-1 w-full max-w-6xl mx-auto px-6 sm:px-10 py-8 sm:py-12 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
              {/* Left Column: Brand & Primary CTA */}
              <div className="lg:col-span-6 flex flex-col items-start justify-center">
                <p className="font-mono text-xs tracking-[0.12em] uppercase text-[#5F6672] mb-4">
                  Seoul 4-Cut · Direct Thermal Print
                </p>
                <h1 className="font-display text-[clamp(2.6rem,5.5vw,4.6rem)] font-bold leading-[1.03] tracking-tight text-[#111317] text-balance">
                  Four frames, printed like a receipt.
                </h1>
                <p className="mt-5 text-base sm:text-lg text-[#5F6672] leading-relaxed max-w-md">
                  Step in front of the lens for a quick 4-cut session. Take home an instant monochrome thermal strip and scan the QR code for the full-color digital copy.
                </p>

                <div className="mt-9 flex flex-wrap items-center gap-4 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={handleTapStart}
                    className="w-full sm:w-auto min-h-[64px] px-10 rounded-xl bg-[#111317] text-white font-display text-lg font-semibold tracking-wide hover:bg-[#2F5BEA] active:scale-[0.98] transition-all inline-flex items-center justify-center gap-3 cursor-pointer"
                  >
                    Tap to Start
                    <ArrowRight className="w-5 h-5" />
                  </button>
                  <PWAInstallButton />
                </div>

                <div className="mt-8 pt-6 border-t border-[#E2E5EB] flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#5F6672]">
                  <span>1×4, 2×2 & Single</span>
                  <span aria-hidden="true">·</span>
                  <span>11 Frame Styles</span>
                  <span aria-hidden="true">·</span>
                  <span>5 Studio Filters</span>
                  <span aria-hidden="true">·</span>
                  <span>576px Thermal Ready</span>
                </div>
              </div>

              {/* Right Column: Animated Dual Demo 4-Cut Strips */}
              <div className="lg:col-span-6 flex items-center justify-center min-h-[420px] sm:min-h-[520px] relative">
                <div className="relative flex items-center justify-center w-full max-w-[460px]">
                  <div className="w-[188px] sm:w-[218px] animate-strip-float-a shadow-[0_20px_50px_rgba(17,19,23,0.12)] z-10 -mr-10 sm:-mr-12">
                    <StripPreview
                      layout="1x4"
                      frameId="minimal-white"
                      filterId="soft-glow"
                      images={[...DEMO_STUDIO_IMAGES]}
                      storeName={config.storeName}
                      footerText={config.receiptFooter}
                    />
                  </div>
                  <div className="w-[180px] sm:w-[206px] animate-strip-float-b shadow-[0_18px_42px_rgba(17,19,23,0.14)] mt-12">
                    <StripPreview
                      layout="1x4"
                      frameId="retro-receipt"
                      filterId="classic-dither"
                      images={[...DEMO_STUDIO_IMAGES].reverse()}
                      storeName={config.storeName}
                      headerText={config.receiptHeader}
                      footerText={config.receiptFooter}
                      thermalPreview
                    />
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* SCREEN 2: LAYOUT */}
          <section
            data-active={screen === 'LAYOUT'}
            className="kiosk-screen bg-[#F6F7F9] overflow-y-auto"
          >
            <div className="flex-1 w-full max-w-5xl mx-auto px-6 sm:px-10 py-8 flex flex-col justify-between gap-8">
              <div>
                <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#111317]">
                  Choose your format
                </h2>
                <p className="mt-2 text-sm sm:text-base text-[#5F6672]">
                  Select strip orientation, capture count, and number of receipt copies.
                </p>

                {/* Layout cards */}
                <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-4">
                  {(
                    [
                      {
                        id: '1x4' as StripLayout,
                        title: '1×4 Vertical Strip',
                        desc: 'Signature Korean 4-cut strip',
                        thermalNote: 'Best: Retro Receipt',
                      },
                      {
                        id: '2x2' as StripLayout,
                        title: '2×2 Classic Grid',
                        desc: 'Balanced 4-frame receipt card',
                        thermalNote: 'Best: Contact Sheet',
                      },
                      {
                        id: '1x1' as StripLayout,
                        title: '1×1 Single Portrait',
                        desc: 'Bold solo ticket print',
                        thermalNote: 'Best: Portrait Ticket',
                      },
                    ] as const
                  ).map((item) => {
                    const active = layout === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          if (config.soundEnabled) boothAudio.playTap();
                          setLayout(item.id);
                          // Automatically pair each layout with its sharpest 203 DPI thermal template
                          setFrameId(getBestThermalFrameForLayout(item.id));
                        }}
                        className={`flex flex-col items-start gap-4 p-5 rounded-2xl border text-left transition-all cursor-pointer active:scale-[0.99] ${
                          active
                            ? 'bg-white border-[#2F5BEA] ring-1 ring-[#2F5BEA]'
                            : 'bg-white border-[#E2E5EB] hover:border-[#111317]/30'
                        }`}
                      >
                        <div className="w-full h-32 bg-[#F6F7F9] border border-[#E2E5EB] p-3 flex items-center justify-center shrink-0">
                          {item.id === '1x4' ? (
                            <div className="flex flex-col gap-1 h-full w-9 justify-center">
                              {[0, 1, 2, 3].map((i) => (
                                <div
                                  key={i}
                                  className={`flex-1 ${
                                    active ? 'bg-[#2F5BEA]' : 'bg-[#111317]'
                                  }`}
                                />
                              ))}
                            </div>
                          ) : item.id === '2x2' ? (
                            <div className="grid grid-cols-2 gap-1.5 w-24 aspect-[4/3.6]">
                              {[0, 1, 2, 3].map((i) => (
                                <div
                                  key={i}
                                  className={active ? 'bg-[#2F5BEA]' : 'bg-[#111317]'}
                                />
                              ))}
                            </div>
                          ) : (
                            <div
                              className={`w-20 aspect-[4/4.3] ${
                                active ? 'bg-[#2F5BEA]' : 'bg-[#111317]'
                              }`}
                            />
                          )}
                        </div>
                        <div className="w-full min-w-0">
                          <div className="font-display text-lg font-semibold text-[#111317]">
                            {item.title}
                          </div>
                          <p className="mt-1 text-sm text-[#5F6672]">{item.desc}</p>
                          <p className="mt-2 font-mono text-[11px] text-[#5F6672]">
                            {item.thermalNote}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Copies & Shot Count Controls */}
                <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-6 pt-6 border-t border-[#E2E5EB]">
                  <div>
                    <span className="block text-sm font-medium text-[#111317] mb-3">
                      Print Copies
                    </span>
                    <div className="grid grid-cols-2 gap-2.5">
                      {([1, 2] as const).map((cnt) => (
                        <button
                          key={cnt}
                          type="button"
                          onClick={() => {
                            if (config.soundEnabled) boothAudio.playTap();
                            setCopies(cnt);
                          }}
                          className={`min-h-[54px] rounded-xl border text-base font-medium transition-colors cursor-pointer ${
                            copies === cnt
                              ? 'bg-[#111317] border-[#111317] text-white'
                              : 'bg-white border-[#E2E5EB] text-[#111317] hover:bg-[#EEF0F4]'
                          }`}
                        >
                          {cnt} {cnt === 1 ? 'Copy' : 'Copies'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <span className="block text-sm font-medium text-[#111317] mb-3">
                      Shots to Capture
                    </span>
                    <div className="grid grid-cols-2 gap-2.5">
                      {([6, 8] as const).map((cnt) => (
                        <button
                          key={cnt}
                          type="button"
                          onClick={() => {
                            if (config.soundEnabled) boothAudio.playTap();
                            setShotCountTarget(cnt);
                          }}
                          className={`min-h-[54px] rounded-xl border text-base font-medium transition-colors cursor-pointer ${
                            shotCountTarget === cnt
                              ? 'bg-[#111317] border-[#111317] text-white'
                              : 'bg-white border-[#E2E5EB] text-[#111317] hover:bg-[#EEF0F4]'
                          }`}
                        >
                          {cnt} Shots
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Navigation Footer */}
              <div className="flex items-center justify-between gap-4 pt-4 border-t border-[#E2E5EB]">
                <button
                  type="button"
                  onClick={() => setScreen('IDLE')}
                  className="inline-flex items-center gap-2 min-h-[54px] px-5 rounded-xl border border-[#E2E5EB] bg-white text-sm font-medium text-[#111317] hover:bg-[#EEF0F4] cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (config.soundEnabled) boothAudio.playTap();
                    setScreen('FRAME');
                  }}
                  className="inline-flex items-center gap-2 min-h-[56px] px-9 rounded-xl bg-[#2F5BEA] text-white font-display text-base font-semibold hover:bg-[#2449C7] active:scale-[0.98] transition cursor-pointer"
                >
                  Choose Frame
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </section>

          {/* SCREEN 3: FRAME */}
          <section
            data-active={screen === 'FRAME'}
            className="kiosk-screen bg-[#F6F7F9] overflow-y-auto"
          >
            <div className="flex-1 w-full max-w-6xl mx-auto px-6 sm:px-10 py-6 flex flex-col justify-between gap-6">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                {/* Left: Frame Templates (11 styles incl. thermal tickets, boarding pass, newspaper, wanted) */}
                <div className="lg:col-span-7">
                  <h2 className="font-display text-3xl font-bold tracking-tight text-[#111317]">
                    Pick a frame style
                  </h2>
                  <p className="mt-1.5 text-sm text-[#5F6672]">
                    Includes thermal tickets, boarding passes, newspaper cuttings, and wanted posters.
                  </p>

                  <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-2.5 max-h-[430px] overflow-y-auto pr-1">
                    {FRAME_TEMPLATES.map((tpl) => {
                      const active = frameId === tpl.id;
                      const isRecommendedThermal = Boolean(
                        tpl.thermalBest && tpl.recommendedFor?.includes(layout),
                      );
                      return (
                        <button
                          key={tpl.id}
                          type="button"
                          onClick={() => {
                            if (config.soundEnabled) boothAudio.playTap();
                            setFrameId(tpl.id);
                          }}
                          className={`group flex flex-col items-center p-2.5 rounded-xl border text-left transition-all cursor-pointer active:scale-[0.98] overflow-hidden ${
                            active
                              ? 'bg-white border-[#2F5BEA] ring-1 ring-[#2F5BEA]'
                              : 'bg-white border-[#E2E5EB] hover:border-[#111317]/30'
                          }`}
                        >
                          <div className="w-full flex items-center justify-center h-32 bg-[#F6F7F9] rounded-lg p-2 mb-2 overflow-hidden">
                            <StripPreview
                              layout={layout}
                              frameId={tpl.id}
                              filterId="original"
                              images={[...DEMO_STUDIO_IMAGES]}
                              storeName={config.storeName}
                              templateDetails={templateDetails}
                              compact
                              className={
                                layout === '1x4'
                                  ? 'w-[36px] shadow-xs'
                                  : layout === '1x1'
                                    ? 'w-[66px] shadow-xs'
                                    : 'w-[84px] shadow-xs'
                              }
                            />
                          </div>
                          <div className="w-full min-w-0">
                            <div className="text-xs font-semibold text-[#111317] truncate">
                              {tpl.name}
                            </div>
                            <div className="text-[11px] text-[#5F6672] truncate">
                              {isRecommendedThermal ? 'Best for thermal' : tpl.subtitle}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Contextual Live Personalization Panel for Boarding Pass, Newspaper & Wanted */}
                  {(frameId === 'boarding-pass' ||
                    frameId === 'newspaper' ||
                    frameId === 'wanted-poster') && (
                    <div className="mt-4 p-4 rounded-xl bg-white border border-[#E2E5EB]">
                      <div className="text-xs font-semibold text-[#111317] mb-3">
                        {frameId === 'boarding-pass'
                          ? 'Personalize Boarding Pass'
                          : frameId === 'newspaper'
                            ? 'Personalize Newspaper Headline'
                            : 'Personalize Wanted Poster'}
                      </div>

                      {frameId === 'boarding-pass' && (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                          <label className="col-span-2 block">
                            <span className="text-[11px] text-[#5F6672]">Passenger Name</span>
                            <input
                              type="text"
                              maxLength={22}
                              value={templateDetails.guestName}
                              onChange={(e) =>
                                setTemplateDetails((d) => ({...d, guestName: e.target.value}))
                              }
                              placeholder="PASSENGER 01"
                              className="mt-1 w-full min-h-[42px] px-3 rounded-lg border border-[#E2E5EB] text-sm font-mono uppercase"
                            />
                          </label>
                          <label className="block">
                            <span className="text-[11px] text-[#5F6672]">From</span>
                            <input
                              type="text"
                              maxLength={4}
                              value={templateDetails.fromCode}
                              onChange={(e) =>
                                setTemplateDetails((d) => ({...d, fromCode: e.target.value.toUpperCase()}))
                              }
                              placeholder="MNL"
                              className="mt-1 w-full min-h-[42px] px-3 rounded-lg border border-[#E2E5EB] text-sm font-mono uppercase"
                            />
                          </label>
                          <label className="block">
                            <span className="text-[11px] text-[#5F6672]">To</span>
                            <input
                              type="text"
                              maxLength={4}
                              value={templateDetails.toCode}
                              onChange={(e) =>
                                setTemplateDetails((d) => ({...d, toCode: e.target.value.toUpperCase()}))
                              }
                              placeholder="SEL"
                              className="mt-1 w-full min-h-[42px] px-3 rounded-lg border border-[#E2E5EB] text-sm font-mono uppercase"
                            />
                          </label>
                          <label className="col-span-1 sm:col-span-2 block">
                            <span className="text-[11px] text-[#5F6672]">Flight No.</span>
                            <input
                              type="text"
                              maxLength={10}
                              value={templateDetails.flightNo}
                              onChange={(e) =>
                                setTemplateDetails((d) => ({...d, flightNo: e.target.value.toUpperCase()}))
                              }
                              placeholder="SR-404"
                              className="mt-1 w-full min-h-[42px] px-3 rounded-lg border border-[#E2E5EB] text-sm font-mono uppercase"
                            />
                          </label>
                          <label className="col-span-1 sm:col-span-2 block">
                            <span className="text-[11px] text-[#5F6672]">Date</span>
                            <input
                              type="date"
                              value={templateDetails.travelDate}
                              onChange={(e) =>
                                setTemplateDetails((d) => ({...d, travelDate: e.target.value}))
                              }
                              className="mt-1 w-full min-h-[42px] px-3 rounded-lg border border-[#E2E5EB] text-sm font-mono"
                            />
                          </label>
                        </div>
                      )}

                      {frameId === 'newspaper' && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <label className="sm:col-span-2 block">
                            <span className="text-[11px] text-[#5F6672]">Headline</span>
                            <input
                              type="text"
                              maxLength={36}
                              value={templateDetails.headline}
                              onChange={(e) =>
                                setTemplateDetails((d) => ({...d, headline: e.target.value}))
                              }
                              placeholder="LOCAL ICONS SPOTTED"
                              className="mt-1 w-full min-h-[42px] px-3 rounded-lg border border-[#E2E5EB] text-sm font-display font-semibold uppercase"
                            />
                          </label>
                          <label className="sm:col-span-2 block">
                            <span className="text-[11px] text-[#5F6672]">Caption</span>
                            <input
                              type="text"
                              maxLength={70}
                              value={templateDetails.subline}
                              onChange={(e) =>
                                setTemplateDetails((d) => ({...d, subline: e.target.value}))
                              }
                              placeholder="Caught smiling inside the Sulit-rato booth"
                              className="mt-1 w-full min-h-[42px] px-3 rounded-lg border border-[#E2E5EB] text-sm"
                            />
                          </label>
                          <label className="block">
                            <span className="text-[11px] text-[#5F6672]">Byline / Name</span>
                            <input
                              type="text"
                              maxLength={24}
                              value={templateDetails.guestName}
                              onChange={(e) =>
                                setTemplateDetails((d) => ({...d, guestName: e.target.value}))
                              }
                              className="mt-1 w-full min-h-[42px] px-3 rounded-lg border border-[#E2E5EB] text-sm"
                            />
                          </label>
                          <label className="block">
                            <span className="text-[11px] text-[#5F6672]">Issue Date</span>
                            <input
                              type="date"
                              value={templateDetails.travelDate}
                              onChange={(e) =>
                                setTemplateDetails((d) => ({...d, travelDate: e.target.value}))
                              }
                              className="mt-1 w-full min-h-[42px] px-3 rounded-lg border border-[#E2E5EB] text-sm font-mono"
                            />
                          </label>
                        </div>
                      )}

                      {frameId === 'wanted-poster' && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <label className="block">
                            <span className="text-[11px] text-[#5F6672]">Name / Alias</span>
                            <input
                              type="text"
                              maxLength={24}
                              value={templateDetails.guestName}
                              onChange={(e) =>
                                setTemplateDetails((d) => ({...d, guestName: e.target.value}))
                              }
                              placeholder="YOUR NAME"
                              className="mt-1 w-full min-h-[42px] px-3 rounded-lg border border-[#E2E5EB] text-sm font-mono uppercase"
                            />
                          </label>
                          <label className="block">
                            <span className="text-[11px] text-[#5F6672]">Reward</span>
                            <input
                              type="text"
                              maxLength={16}
                              value={templateDetails.reward}
                              onChange={(e) =>
                                setTemplateDetails((d) => ({...d, reward: e.target.value}))
                              }
                              placeholder="₱1,000,000"
                              className="mt-1 w-full min-h-[42px] px-3 rounded-lg border border-[#E2E5EB] text-sm font-mono uppercase"
                            />
                          </label>
                          <label className="sm:col-span-2 block">
                            <span className="text-[11px] text-[#5F6672]">Wanted For / Note</span>
                            <input
                              type="text"
                              maxLength={42}
                              value={templateDetails.subline}
                              onChange={(e) =>
                                setTemplateDetails((d) => ({...d, subline: e.target.value}))
                              }
                              placeholder="Armed with good vibes"
                              className="mt-1 w-full min-h-[42px] px-3 rounded-lg border border-[#E2E5EB] text-sm"
                            />
                          </label>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Right: Live Frame Preview */}
                <div className="lg:col-span-5 flex flex-col items-center justify-center bg-white border border-[#E2E5EB] rounded-2xl p-6 min-h-[420px]">
                  <div
                    className={
                      layout === '1x4'
                        ? 'w-[196px]'
                        : layout === '1x1'
                          ? 'w-full max-w-[270px]'
                          : 'w-full max-w-[300px]'
                    }
                  >
                    <StripPreview
                      layout={layout}
                      frameId={frameId}
                      filterId="original"
                      images={[...DEMO_STUDIO_IMAGES]}
                      storeName={config.storeName}
                      headerText={config.receiptHeader}
                      footerText={config.receiptFooter}
                      templateDetails={templateDetails}
                    />
                  </div>
                  {getBestThermalFrameForLayout(layout) === frameId && (
                    <p className="mt-4 font-mono text-[11px] text-[#5F6672]">
                      Optimized for 80mm thermal printing
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 pt-4 border-t border-[#E2E5EB]">
                <button
                  type="button"
                  onClick={() => setScreen('LAYOUT')}
                  className="inline-flex items-center gap-2 min-h-[54px] px-5 rounded-xl border border-[#E2E5EB] bg-white text-sm font-medium text-[#111317] hover:bg-[#EEF0F4] cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (config.soundEnabled) boothAudio.playTap();
                    setShots([]);
                    setShootingActive(false);
                    setScreen('SHOOT');
                  }}
                  className="inline-flex items-center gap-2 min-h-[56px] px-9 rounded-xl bg-[#2F5BEA] text-white font-display text-base font-semibold hover:bg-[#2449C7] active:scale-[0.98] transition cursor-pointer"
                >
                  Start Shooting
                  <Camera className="w-4 h-4" />
                </button>
              </div>
            </div>
          </section>

          {/* SCREEN 4: SHOOT */}
          <section
            data-active={screen === 'SHOOT'}
            className="kiosk-screen bg-transparent"
          >
            {/* Dark backdrop only when live video isn't filling screen */}
            {(cameraStatus !== 'ready' || sampleMode) && (
              <div className="absolute inset-0 bg-[#111317] z-0">
                {sampleMode && (
                  <img
                    src={
                      DEMO_STUDIO_IMAGES[
                        Math.min(shots.length, DEMO_STUDIO_IMAGES.length - 1)
                      ]
                    }
                    alt="Studio sample preview"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover opacity-80"
                  />
                )}
              </div>
            )}

            {/* Flash Overlay */}
            {flashKey > 0 && (
              <div
                key={flashKey}
                className="pointer-events-none fixed inset-0 z-30 bg-white animate-shutter-flash"
              />
            )}

            {/* Measured Scrim & HUD */}
            <div className="relative z-10 flex-1 flex flex-col justify-between p-5 sm:p-8 bg-gradient-to-b from-black/45 via-transparent to-black/65">
              {/* Top Shot Counter */}
              <div className="flex items-center justify-between text-white">
                <div className="font-mono text-sm sm:text-base font-semibold tracking-wider bg-black/45 px-4 py-2 rounded-lg backdrop-blur-sm">
                  {Math.min(shots.length + 1, shotCountTarget)} / {shotCountTarget}
                </div>

                <div className="flex items-center gap-2">
                  {shootingActive && (
                    <button
                      type="button"
                      onClick={() => manualShutterResolverRef.current?.()}
                      className="min-h-[44px] px-4 rounded-lg bg-white/90 text-[#111317] text-sm font-medium hover:bg-white cursor-pointer"
                    >
                      Shoot Now
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      shootLoopRef.current.cancelled = true;
                      abortClipRecording();
                      manualShutterResolverRef.current?.();
                      manualShutterResolverRef.current = null;
                      setShootingActive(false);
                      setCountdown(null);
                      setScreen('FRAME');
                    }}
                    className="min-h-[44px] px-4 rounded-lg bg-black/45 text-white text-sm font-medium hover:bg-black/65 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>

              {/* Center Countdown OR Capture Error OR Camera Fallback Prompt */}
              <div className="flex-1 flex flex-col items-center justify-center text-center">
                {captureError ? (
                  <div className="max-w-md bg-white text-[#111317] rounded-2xl p-7 border border-[#E2E5EB] shadow-2xl">
                    <h2 className="font-display text-2xl font-bold">
                      Photo capture failed
                    </h2>
                    <p className="mt-2 text-sm text-[#5F6672] leading-relaxed">
                      {captureError}
                    </p>
                    <div className="mt-6 flex flex-col gap-2.5">
                      <button
                        type="button"
                        onClick={async () => {
                          setCaptureError('');
                          if (cameraStatus !== 'ready') {
                            const ok = await startStream(config.selectedCameraId);
                            if (!ok) {
                              setCaptureError(
                                'Camera is still unavailable. Please check the connection and retry.',
                              );
                              return;
                            }
                          }
                          runShootSequence(false, shots.length);
                        }}
                        className="w-full min-h-[52px] rounded-xl bg-[#2F5BEA] text-white font-display text-base font-semibold hover:bg-[#2449C7] cursor-pointer"
                      >
                        Retry Shot {Math.min(shots.length + 1, shotCountTarget)}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCaptureError('');
                          runShootSequence(false, 0);
                        }}
                        className="w-full min-h-[48px] rounded-xl border border-[#E2E5EB] bg-white text-sm font-medium text-[#111317] hover:bg-[#F6F7F9] cursor-pointer"
                      >
                        Restart Shoot
                      </button>
                    </div>
                  </div>
                ) : countdown !== null ? (
                  <div
                    key={`${shots.length}-${countdown}`}
                    className="font-display text-[9rem] sm:text-[13rem] font-bold leading-none text-white drop-shadow-[0_12px_40px_rgba(0,0,0,0.5)] animate-countdown-pop"
                  >
                    {countdown}
                  </div>
                ) : !shootingActive && cameraStatus !== 'ready' ? (
                  <div className="max-w-md bg-white text-[#111317] rounded-2xl p-7 border border-[#E2E5EB] shadow-2xl">
                    <h2 className="font-display text-2xl font-bold">
                      No camera detected
                    </h2>
                    <p className="mt-2 text-sm text-[#5F6672] leading-relaxed">
                      {cameraError ||
                        'Connect a USB webcam or grant camera permission. You can also test the full booth flow right now using Studio Samples or uploading photos.'}
                    </p>
                    <div className="mt-6 flex flex-col gap-2.5">
                      <button
                        type="button"
                        onClick={() => runShootSequence(true)}
                        className="w-full min-h-[52px] rounded-xl bg-[#2F5BEA] text-white font-display text-base font-semibold hover:bg-[#2449C7] cursor-pointer"
                      >
                        Shoot with Studio Samples
                      </button>
                      <button
                        type="button"
                        onClick={() => uploadInputRef.current?.click()}
                        className="w-full min-h-[48px] rounded-xl border border-[#E2E5EB] bg-white text-sm font-medium text-[#111317] hover:bg-[#F6F7F9] inline-flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Upload className="w-4 h-4" />
                        Upload 4–8 Photos
                      </button>
                      <button
                        type="button"
                        onClick={() => startStream(config.selectedCameraId)}
                        className="w-full min-h-[44px] text-sm font-medium text-[#5F6672] hover:text-[#111317] cursor-pointer"
                      >
                        Retry Camera
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Bottom Captured Thumbnail Strip */}
              <div className="flex items-center justify-center gap-2 sm:gap-3 overflow-x-auto pb-1">
                {Array.from({length: shotCountTarget}).map((_, i) => {
                  const shot = shots[i];
                  return (
                    <div
                      key={i}
                      className={`w-16 h-12 sm:w-20 sm:h-14 rounded-md overflow-hidden border shrink-0 flex items-center justify-center font-mono text-xs ${
                        shot
                          ? 'border-white bg-black'
                          : 'border-white/35 bg-black/35 text-white/70'
                      }`}
                    >
                      {shot ? (
                        <img
                          src={shot.objectUrl}
                          alt={`Captured shot ${i + 1}`}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        i + 1
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            <input
              ref={uploadInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handleUploadPhotos}
              className="hidden"
            />
          </section>

          {/* SCREEN 5: SELECT (6-8 -> 1 or 4) */}
          <section
            data-active={screen === 'SELECT'}
            className="kiosk-screen bg-[#F6F7F9] overflow-y-auto"
          >
            <div className="flex-1 w-full max-w-6xl mx-auto px-6 sm:px-10 py-6 flex flex-col justify-between gap-6">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                {/* Left: Grid of Captured Shots */}
                <div className="lg:col-span-7">
                  <div className="flex flex-wrap items-baseline justify-between gap-3">
                    <div>
                      <h2 className="font-display text-3xl font-bold tracking-tight text-[#111317]">
                        {requiredShots === 1 ? 'Select your hero photo' : 'Select your 4 cuts'}
                      </h2>
                      <p className="mt-1 text-sm text-[#5F6672]">
                        {requiredShots === 1
                          ? 'Tap your favorite shot to feature it on the single-photo ticket.'
                          : 'Tap photos to assign them in order. Tap a slot on the right to remove.'}
                      </p>
                    </div>
                    <span className="font-mono text-sm font-semibold text-[#2F5BEA]">
                      {selectedCount} / {requiredShots}
                    </span>
                  </div>

                  <div className="mt-5 grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {shots.map((shot, idx) => {
                      const slotPos = selectedIds.slice(0, requiredShots).indexOf(shot.id);
                      const isSelected = slotPos !== -1;
                      return (
                        <button
                          key={shot.id}
                          type="button"
                          onClick={() => handleToggleThumbnail(shot.id)}
                          className={`relative aspect-[4/3] rounded-xl overflow-hidden border-2 transition-all cursor-pointer active:scale-[0.97] ${
                            isSelected
                              ? 'border-[#2F5BEA]'
                              : 'border-transparent hover:border-[#111317]/30'
                          }`}
                        >
                          <img
                            src={shot.objectUrl}
                            alt={`Shot ${idx + 1}`}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                          {isSelected && (
                            <span className="absolute top-2 right-2 w-8 h-8 rounded-full bg-[#2F5BEA] text-white font-mono text-sm font-semibold flex items-center justify-center shadow">
                              {requiredShots === 1 ? '✓' : slotPos + 1}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Right: Interactive Strip Preview */}
                <div className="lg:col-span-5 flex flex-col items-center justify-center bg-white border border-[#E2E5EB] rounded-2xl p-6">
                  <div
                    className={
                      layout === '1x4'
                        ? 'w-[196px]'
                        : layout === '1x1'
                          ? 'w-full max-w-[270px]'
                          : 'w-full max-w-[300px]'
                    }
                  >
                    <StripPreview
                      layout={layout}
                      frameId={frameId}
                      filterId={filterId}
                      images={selectedImageUrls}
                      storeName={config.storeName}
                      headerText={config.receiptHeader}
                      footerText={config.receiptFooter}
                      templateDetails={templateDetails}
                      onSlotClick={handleSlotClick}
                      activeSlotIndex={activeSlot}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const filled = ensureRequiredSelected(shots, selectedIds, requiredShots);
                      setSelectedIds(filled);
                      setActiveSlot(null);
                    }}
                    className="mt-4 text-xs font-medium text-[#5F6672] hover:text-[#111317] cursor-pointer"
                  >
                    {requiredShots === 1 ? 'Pick first shot automatically' : 'Auto-fill remaining slots'}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 pt-4 border-t border-[#E2E5EB]">
                <button
                  type="button"
                  onClick={() => {
                    setShots([]);
                    setShootingActive(false);
                    setScreen('SHOOT');
                  }}
                  className="inline-flex items-center gap-2 min-h-[54px] px-5 rounded-xl border border-[#E2E5EB] bg-white text-sm font-medium text-[#111317] hover:bg-[#EEF0F4] cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  Retake
                </button>
                <button
                  type="button"
                  disabled={selectedCount < requiredShots}
                  onClick={() => {
                    if (config.soundEnabled) boothAudio.playTap();
                    setScreen('FILTER');
                  }}
                  className="inline-flex items-center gap-2 min-h-[56px] px-9 rounded-xl bg-[#2F5BEA] text-white font-display text-base font-semibold hover:bg-[#2449C7] disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
                >
                  Choose Filter
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </section>

          {/* SCREEN 6: FILTER */}
          <section
            data-active={screen === 'FILTER'}
            className="kiosk-screen bg-[#F6F7F9] overflow-y-auto"
          >
            <div className="flex-1 w-full max-w-6xl mx-auto px-6 sm:px-10 py-6 flex flex-col justify-between gap-6">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                {/* Left: Live Strip Preview + Color/Thermal Toggle */}
                <div className="lg:col-span-6 flex flex-col items-center bg-white border border-[#E2E5EB] rounded-2xl p-6">
                  <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#EEF0F4] mb-5 w-full max-w-[280px]">
                    <button
                      type="button"
                      onClick={() => setPreviewMode('digital')}
                      className={`min-h-[40px] rounded-md text-xs font-medium cursor-pointer transition-colors ${
                        previewMode === 'digital'
                          ? 'bg-white text-[#111317]'
                          : 'text-[#5F6672]'
                      }`}
                    >
                      Digital Color
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewMode('thermal')}
                      className={`min-h-[40px] rounded-md text-xs font-medium cursor-pointer transition-colors ${
                        previewMode === 'thermal'
                          ? 'bg-white text-[#111317]'
                          : 'text-[#5F6672]'
                      }`}
                    >
                      576px Thermal
                    </button>
                  </div>

                  <div
                    className={
                      layout === '1x4'
                        ? 'w-[206px]'
                        : layout === '1x1'
                          ? 'w-full max-w-[290px]'
                          : 'w-full max-w-[320px]'
                    }
                  >
                    <StripPreview
                      layout={layout}
                      frameId={frameId}
                      filterId={filterId}
                      images={selectedImageUrls}
                      storeName={config.storeName}
                      headerText={config.receiptHeader}
                      footerText={config.receiptFooter}
                      templateDetails={templateDetails}
                      thermalPreview={previewMode === 'thermal'}
                    />
                  </div>
                </div>

                {/* Right: 5 One-Tap Filter Recipes */}
                <div className="lg:col-span-6 flex flex-col">
                  <h2 className="font-display text-3xl font-bold tracking-tight text-[#111317]">
                    Apply a filter
                  </h2>
                  <p className="mt-1.5 text-sm text-[#5F6672]">
                    Your digital QR keepsake saves in full tone while the receipt prints crisp 203 DPI monochrome.
                  </p>

                  <div className="mt-6 space-y-2.5">
                    {FILTER_PRESETS.map((preset) => {
                      const active = filterId === preset.id;
                      const sampleThumb =
                        selectedImageUrls[0] ?? DEMO_STUDIO_IMAGES[0];
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            if (config.soundEnabled) boothAudio.playTap();
                            setFilterId(preset.id);
                            if (preset.ditherPreview) setPreviewMode('thermal');
                          }}
                          className={`w-full flex items-center gap-4 p-3 rounded-xl border text-left transition-all cursor-pointer active:scale-[0.99] ${
                            active
                              ? 'bg-white border-[#2F5BEA] ring-1 ring-[#2F5BEA]'
                              : 'bg-white border-[#E2E5EB] hover:border-[#111317]/30'
                          }`}
                        >
                          <div className="w-16 h-12 rounded-md overflow-hidden shrink-0 bg-[#EAECEF]">
                            <img
                              src={sampleThumb}
                              alt={preset.name}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                              style={{filter: preset.cssFilter}}
                            />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="text-base font-semibold text-[#111317]">
                              {preset.name}
                            </div>
                            <div className="text-xs text-[#5F6672]">
                              {preset.note}
                            </div>
                          </div>
                          {active && (
                            <Check className="w-5 h-5 text-[#2F5BEA] shrink-0 mr-1" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 pt-4 border-t border-[#E2E5EB]">
                <button
                  type="button"
                  onClick={() => setScreen('SELECT')}
                  className="inline-flex items-center gap-2 min-h-[54px] px-5 rounded-xl border border-[#E2E5EB] bg-white text-sm font-medium text-[#111317] hover:bg-[#EEF0F4] cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back
                </button>
                <button
                  type="button"
                  onClick={handleGoToPrint}
                  className="inline-flex items-center gap-2.5 min-h-[58px] px-10 rounded-xl bg-[#111317] text-white font-display text-base font-semibold hover:bg-[#2F5BEA] active:scale-[0.98] transition cursor-pointer"
                >
                  <Printer className="w-5 h-5" />
                  Print {copies} {copies === 1 ? 'Receipt' : 'Receipts'}
                </button>
              </div>
            </div>
          </section>

          {/* SCREEN 7: PRINT (COMPLETE + QR DOWNLOAD) */}
          <section
            data-active={screen === 'PRINT'}
            className="kiosk-screen bg-[#F6F7F9] overflow-y-auto"
          >
            <div className="flex-1 w-full max-w-5xl mx-auto px-6 sm:px-10 py-6 flex flex-col justify-between gap-6">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                {/* Left: Receipt Dispensing Slot / 3s Live Video Toggle */}
                <div className="lg:col-span-6 flex flex-col items-center">
                  <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#EEF0F4] mb-5 w-full max-w-[272px]">
                    <button
                      type="button"
                      onClick={() => setPrintPreviewTab('receipt')}
                      className={`min-h-[40px] rounded-md text-xs font-medium cursor-pointer transition-colors ${
                        printPreviewTab === 'receipt'
                          ? 'bg-white text-[#111317]'
                          : 'text-[#5F6672]'
                      }`}
                    >
                      Receipt
                    </button>
                    <button
                      type="button"
                      onClick={() => setPrintPreviewTab('video')}
                      className={`min-h-[40px] rounded-md text-xs font-medium cursor-pointer transition-colors inline-flex items-center justify-center gap-1.5 ${
                        printPreviewTab === 'video'
                          ? 'bg-white text-[#111317]'
                          : 'text-[#5F6672]'
                      }`}
                    >
                      <Film className="w-3.5 h-3.5" />
                      Live Video
                    </button>
                  </div>

                  {printPreviewTab === 'receipt' ? (
                    <>
                      <div className="w-full max-w-[300px] h-5 rounded-full bg-[#111317] shadow-inner relative z-20" />
                      <div className="w-full max-w-[272px] overflow-hidden -mt-2 pb-4 relative z-10">
                        {thermalUrl ? (
                          <div className="bg-white shadow-[0_20px_50px_rgba(17,19,23,0.16)] animate-receipt-dispense">
                            <img
                              src={thermalUrl}
                              alt="576px dithered thermal receipt preview"
                              className="w-full h-auto block"
                              style={{imageRendering: 'pixelated'}}
                            />
                            <div className="h-3 bg-[#F6F7F9] receipt-edge-bottom" />
                          </div>
                        ) : (
                          <div className="bg-white border border-[#E2E5EB] p-8 text-center">
                            <p className="font-mono text-xs text-[#5F6672]">
                              Rendering receipt...
                            </p>
                          </div>
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="w-full max-w-[320px] bg-white border border-[#E2E5EB] rounded-2xl p-4 shadow-[0_20px_50px_rgba(17,19,23,0.12)] flex flex-col items-center">
                      {compositeVideoUrl ? (
                        <video
                          src={compositeVideoUrl}
                          autoPlay
                          loop
                          muted
                          playsInline
                          className="w-full h-auto max-h-[460px] object-contain border border-[#E2E5EB] bg-black"
                        />
                      ) : printJob.videoStatus === 'recording' ? (
                        <div className="w-full py-20 text-center bg-[#F6F7F9] rounded-xl">
                          <p className="font-mono text-xs text-[#5F6672]">
                            Preparing your video...
                          </p>
                        </div>
                      ) : (
                        <div className="w-full py-20 text-center bg-[#F6F7F9] rounded-xl px-4">
                          <p className="font-mono text-xs text-[#5F6672]">
                            Live video recording unavailable on this browser.
                          </p>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Right: QR Download & Actions */}
                <div className="lg:col-span-6 flex flex-col justify-center bg-white border border-[#E2E5EB] rounded-2xl p-7">
                  <p className="font-mono text-xs tracking-[0.08em] uppercase text-[#5F6672]">
                    {receiptNumber}
                  </p>
                  <h2 className="mt-1 font-display text-3xl font-bold tracking-tight text-[#111317]">
                    {isQrProcessing
                      ? 'Creating your digital copy'
                      : printJob.status === 'done'
                        ? 'Receipt printed'
                        : 'Your keepsake is ready'}
                  </h2>
                  <p className="mt-2 text-sm text-[#5F6672]">
                    {isQrProcessing
                      ? 'Please wait while we create your digital copy.'
                      : printJob.message}
                  </p>

                  {/* QR Code Card */}
                  <div className="mt-6 flex flex-col sm:flex-row items-center gap-5 p-4 rounded-xl bg-[#F6F7F9] border border-[#E2E5EB]">
                    {isQrProcessing ? (
                      <>
                        <div className="p-2 bg-white border border-[#E2E5EB] shrink-0 w-[152px] h-[152px] flex items-center justify-center">
                          <div className="flex flex-col items-center justify-center gap-2 text-[#5F6672]">
                            <Loader2 className="w-7 h-7 animate-spin text-[#2F5BEA]" />
                            <span className="text-xs font-medium">Please wait...</span>
                          </div>
                        </div>
                        <div className="text-center sm:text-left min-w-0">
                          <div className="text-base font-semibold text-[#111317]">
                            Please wait while we create your digital copy
                          </div>
                          <p className="mt-1 text-xs text-[#5F6672] leading-relaxed">
                            Your QR code and print button will be ready in just a moment.
                          </p>
                        </div>
                      </>
                    ) : printJob.qrUrl ? (
                      <>
                        <div className="p-2 bg-white border border-[#E2E5EB] shrink-0 w-[152px] h-[152px] flex items-center justify-center">
                          <QrCanvas value={printJob.qrUrl} size={136} />
                        </div>
                        <div className="text-center sm:text-left min-w-0">
                          <div className="text-base font-semibold text-[#111317]">
                            {printJob.qrSource === 'dynamic'
                              ? 'Scan for your digital copy'
                              : config.staticQrLabel}
                          </div>
                          <p className="mt-1 text-xs text-[#5F6672] leading-relaxed">
                            {printJob.qrSource === 'dynamic'
                              ? 'Scan with your phone camera to download your photo and video.'
                              : 'Scan with your phone camera to open the download link.'}
                          </p>
                        </div>
                      </>
                    ) : (
                      <div className="w-full py-6 px-4 text-center">
                        <p className="text-sm font-medium text-[#111317]">
                          {DIGITAL_UNAVAILABLE_MESSAGE}
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Direct Actions */}
                  <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={isQrProcessing || !thermalCanvasRefState}
                      onClick={handleSystemOrUsbPrint}
                      className="min-h-[50px] px-4 rounded-xl bg-[#111317] text-white text-sm font-medium hover:bg-[#232730] disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {isQrProcessing ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Printer className="w-4 h-4" />
                      )}
                      {isQrProcessing
                        ? 'Please wait...'
                        : thermalPrinter.isConnected()
                          ? 'Reprint USB'
                          : 'Print 80mm'}
                    </button>
                    <button
                      type="button"
                      disabled={!digitalUrl}
                      onClick={() =>
                        handleDownloadUrl(digitalUrl, `sulitrato-color-${receiptNumber}.png`)
                      }
                      className="min-h-[50px] px-4 rounded-xl border border-[#E2E5EB] bg-white text-[#111317] text-sm font-medium hover:bg-[#F6F7F9] disabled:opacity-40 inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                      Save Photo PNG
                    </button>
                    <button
                      type="button"
                      disabled={!compositeVideoUrl}
                      onClick={() =>
                        handleDownloadUrl(
                          compositeVideoUrl,
                          `sulitrato-live-${receiptNumber}.${compositeVideoExt}`,
                        )
                      }
                      className="min-h-[48px] px-4 rounded-xl border border-[#E2E5EB] bg-white text-[#111317] text-sm font-medium hover:bg-[#F6F7F9] disabled:opacity-40 inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Film className="w-4 h-4" />
                      Save Video
                    </button>
                    <button
                      type="button"
                      disabled={isQrProcessing || !thermalUrl}
                      onClick={() =>
                        handleDownloadUrl(thermalUrl, `sulitrato-thermal-576px-${receiptNumber}.png`)
                      }
                      className="min-h-[48px] px-4 rounded-xl border border-[#E2E5EB] bg-white text-[#5F6672] text-sm font-medium hover:text-[#111317] hover:bg-[#F6F7F9] disabled:opacity-40 inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                      Save Thermal PNG
                    </button>
                    {!isQrProcessing && printJob.qrSource === 'dynamic' && printJob.qrUrl ? (
                      <a
                        href={printJob.qrUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="sm:col-span-2 min-h-[46px] px-4 rounded-xl border border-[#2F5BEA]/30 bg-[#EEF2FF] text-[#2F5BEA] text-sm font-medium hover:bg-[#E0E7FF] inline-flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <ExternalLink className="w-4 h-4" />
                        Open Drive Link
                      </a>
                    ) : (
                      <button
                        type="button"
                        disabled={!digitalUrl && !compositeVideoUrl}
                        onClick={() => setLocalDownloadOpen(true)}
                        className="sm:col-span-2 min-h-[46px] px-4 rounded-xl border border-[#2F5BEA]/30 bg-[#EEF2FF] text-[#2F5BEA] text-sm font-medium hover:bg-[#E0E7FF] disabled:opacity-40 inline-flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <ExternalLink className="w-4 h-4" />
                        Open Download Page
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={resetSession}
                    className="mt-6 w-full min-h-[56px] rounded-xl bg-[#2F5BEA] text-white font-display text-base font-semibold hover:bg-[#2449C7] active:scale-[0.98] transition cursor-pointer"
                  >
                    {isPrintReady ? `Done (${secondsLeft}s)` : 'Done'}
                  </button>
                </div>
              </div>
            </div>
          </section>
        </main>

        {/* Subtle Offline Banner (only shown when offline) */}
        {!isOnline && (
          <div className="fixed bottom-4 left-4 z-40 flex items-center gap-2 rounded-lg bg-[#111317] text-white px-3.5 py-2 text-xs font-medium shadow-lg">
            <WifiOff className="w-3.5 h-3.5" />
            Offline mode — printing & static QR remain active
          </div>
        )}
      </div>

      {/* PIN-Locked Admin Drawer */}
      <AdminDrawer
        isOpen={adminOpen}
        config={config}
        cameraDevices={cameraDevices}
        cameraStatus={cameraStatus}
        onUpdateConfig={updateConfig}
        onRefreshCamera={(id) => startStream(id)}
        onClose={() => setAdminOpen(false)}
      />

      {/* Hidden 80mm thermal receipt image used by window.print() / RawBT fallback */}
      <div className="print-receipt-only" aria-hidden="true">
        {thermalUrl &&
          Array.from({length: copies}).map((_, i) => (
            <img key={i} src={thermalUrl} alt="" />
          ))}
      </div>
    </>
  );
}
