import { useCallback, useEffect, useRef, useState } from 'react';

interface LockableOrientation {
  lock?: (orientation: 'landscape' | 'portrait') => Promise<void>;
  unlock?: () => void;
}

function isNaturalLandscape(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(orientation: landscape)').matches;
}

export function useMobileLandscape() {
  const [active, setActive] = useState(false);
  const activeRef = useRef(false);

  const syncRotationClass = useCallback(() => {
    document.body.classList.toggle('force-landscape', activeRef.current && !isNaturalLandscape());
  }, []);

  const exit = useCallback(async () => {
    activeRef.current = false;
    setActive(false);
    document.body.classList.remove('force-landscape');
    try {
      (screen.orientation as unknown as LockableOrientation | undefined)?.unlock?.();
    } catch {
      // Screen Orientation API is optional.
    }
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // Ignore browsers that reject programmatic fullscreen exit.
      }
    }
  }, []);

  const enter = useCallback(async () => {
    activeRef.current = true;
    setActive(true);
    syncRotationClass();
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen?.();
      }
    } catch {
      // Fullscreen is optional; the CSS rotation fallback still works.
    }
    try {
      const orientation = screen.orientation as unknown as LockableOrientation | undefined;
      if (orientation?.lock) await orientation.lock('landscape');
    } catch {
      // Keep the CSS rotation fallback when orientation lock is unsupported.
    }
    syncRotationClass();
  }, [syncRotationClass]);

  useEffect(() => {
    const onFullscreenChange = () => {
      if (activeRef.current && !document.fullscreenElement) {
        void exit();
      }
    };
    const onViewportChange = () => syncRotationClass();
    document.addEventListener('fullscreenchange', onFullscreenChange);
    window.addEventListener('orientationchange', onViewportChange);
    window.addEventListener('resize', onViewportChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      window.removeEventListener('orientationchange', onViewportChange);
      window.removeEventListener('resize', onViewportChange);
      document.body.classList.remove('force-landscape');
      try {
        (screen.orientation as unknown as LockableOrientation | undefined)?.unlock?.();
      } catch {
        // Ignore unsupported browsers during cleanup.
      }
    };
  }, [exit, syncRotationClass]);

  return { active, enter, exit };
}
