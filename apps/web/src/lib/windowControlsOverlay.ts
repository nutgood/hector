import { useSyncExternalStore } from 'react';

interface WindowControlsOverlayLike {
  readonly visible: boolean;
  getTitlebarAreaRect(): DOMRect;
  addEventListener(type: 'geometrychange', listener: EventListener): void;
  removeEventListener(type: 'geometrychange', listener: EventListener): void;
}

function getWindowControlsOverlay(): WindowControlsOverlayLike | null {
  if (typeof navigator === 'undefined') {
    return null;
  }
  return (navigator as Navigator & { windowControlsOverlay?: WindowControlsOverlayLike }).windowControlsOverlay ?? null;
}

function subscribeTitlebarArea(listener: () => void): () => void {
  const overlay = getWindowControlsOverlay();
  overlay?.addEventListener('geometrychange', listener);
  return () => overlay?.removeEventListener('geometrychange', listener);
}

function getNativeTitlebarHeight(): number {
  const overlay = getWindowControlsOverlay();
  return overlay?.visible ? overlay.getTitlebarAreaRect().bottom : 0;
}

export function useNativeTitlebarHeight(): number {
  return useSyncExternalStore(subscribeTitlebarArea, getNativeTitlebarHeight, () => 0);
}
