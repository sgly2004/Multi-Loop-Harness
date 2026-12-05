type Listener = () => void;

let overlayOpen = false;
const listeners = new Set<Listener>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

export function isQuickCaptureOverlayOpen(): boolean {
  return overlayOpen;
}

export function setQuickCaptureOverlayOpen(next: boolean): void {
  if (overlayOpen === next) return;
  overlayOpen = next;
  emit();
}

export function toggleQuickCaptureOverlay(): void {
  setQuickCaptureOverlayOpen(!overlayOpen);
}

export function subscribeQuickCaptureOverlay(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
