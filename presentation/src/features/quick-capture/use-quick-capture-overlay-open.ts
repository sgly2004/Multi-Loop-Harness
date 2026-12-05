import { useEffect, useState } from "react";
import {
  isQuickCaptureOverlayOpen,
  subscribeQuickCaptureOverlay,
} from "./quick-capture-overlay-state";

export function useQuickCaptureOverlayOpen(): boolean {
  const [open, setOpen] = useState(isQuickCaptureOverlayOpen);
  useEffect(() => subscribeQuickCaptureOverlay(() => setOpen(isQuickCaptureOverlayOpen())), []);
  return open;
}
