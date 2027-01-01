import {useCallback, useEffect, useRef, useState} from 'react';

/**
 * Resets an unattended session back to IDLE after `timeoutSeconds` without pointer activity.
 */
export function useIdleTimer(
  timeoutSeconds: number,
  enabled: boolean,
  onTimeout: () => void,
) {
  const [secondsLeft, setSecondsLeft] = useState(timeoutSeconds);
  const lastActivityRef = useRef<number>(Date.now());
  const onTimeoutRef = useRef(onTimeout);
  onTimeoutRef.current = onTimeout;

  useEffect(() => {
    if (!enabled || timeoutSeconds <= 0) {
      setSecondsLeft(timeoutSeconds);
      return;
    }

    lastActivityRef.current = Date.now();
    setSecondsLeft(timeoutSeconds);

    const handleActivity = () => {
      lastActivityRef.current = Date.now();
      setSecondsLeft(timeoutSeconds);
    };

    window.addEventListener('pointerdown', handleActivity, {passive: true});
    window.addEventListener('keydown', handleActivity, {passive: true});

    const interval = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - lastActivityRef.current) / 1000);
      const remaining = Math.max(0, timeoutSeconds - elapsed);
      setSecondsLeft(remaining);
      if (remaining === 0) {
        onTimeoutRef.current();
      }
    }, 500);

    return () => {
      window.removeEventListener('pointerdown', handleActivity);
      window.removeEventListener('keydown', handleActivity);
      window.clearInterval(interval);
    };
  }, [timeoutSeconds, enabled]);

  return secondsLeft;
}

/**
 * Keeps the Android tablet display awake continuously during booth operation.
 */
export function useWakeLock() {
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);

  useEffect(() => {
    let active = true;

    const requestLock = async () => {
      if (!active || !('wakeLock' in navigator)) return;
      try {
        wakeLockRef.current = await navigator.wakeLock.request('screen');
      } catch {
        // Browsers may reject wakeLock in background tabs or low battery
      }
    };

    requestLock();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        requestLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', handleVisibility);
      wakeLockRef.current?.release?.().catch(() => {});
    };
  }, []);
}

/**
 * Attempts fullscreen mode on first tap of the IDLE screen if not already standalone.
 */
export function useFullscreen() {
  const enterFullscreen = useCallback(() => {
    if (typeof document === 'undefined') return;
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as {standalone?: boolean}).standalone === true;
    if (isStandalone || document.fullscreenElement) return;
    document.documentElement.requestFullscreen?.().catch(() => {
      // Safe no-op in iframe sandboxes or iOS Safari
    });
  }, []);

  return {enterFullscreen};
}

/**
 * Tracks browser connectivity for offline QR fallback banner.
 */
export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return isOnline;
}

/**
 * Hidden 3-second long press detector (e.g. top-left brand wordmark opens Admin PIN overlay).
 */
export function useLongPress(onTrigger: () => void, durationMs = 2800) {
  const timerRef = useRef<number | null>(null);
  const [pressing, setPressing] = useState(false);

  const clear = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setPressing(false);
  }, []);

  const handlers = {
    onPointerDown: () => {
      clear();
      setPressing(true);
      timerRef.current = window.setTimeout(() => {
        setPressing(false);
        onTrigger();
      }, durationMs);
    },
    onPointerUp: clear,
    onPointerLeave: clear,
    onPointerCancel: clear,
  };

  useEffect(() => clear, [clear]);

  return {handlers, pressing};
}
