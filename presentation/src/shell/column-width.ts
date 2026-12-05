// Extracted from CollWe ui/src/components/Layout.tsx @ 920709366690ea7a075abafade517e1e604ecb05
// (WORKSPACE_COLUMN_* constants and clamp/remember helpers). Behavior unchanged.

export const WORKSPACE_COLUMN_WIDTH_KEY_PREFIX = "rudder.workspace.contextWidth.v2";
const WORKSPACE_LIST_COLUMN_WIDTH = 268;

export type WorkspaceColumnFamily = "issues" | "messenger" | "long-term" | "context" | "plugins" | "settings";

const DEFAULTS: Record<WorkspaceColumnFamily, number> = {
  issues: WORKSPACE_LIST_COLUMN_WIDTH,
  messenger: WORKSPACE_LIST_COLUMN_WIDTH,
  "long-term": WORKSPACE_LIST_COLUMN_WIDTH,
  context: WORKSPACE_LIST_COLUMN_WIDTH,
  plugins: WORKSPACE_LIST_COLUMN_WIDTH,
  settings: WORKSPACE_LIST_COLUMN_WIDTH,
};

const LIMITS: Record<WorkspaceColumnFamily, { min: number; max: number; maxViewportFraction?: number }> = {
  issues: { min: 220, max: 340, maxViewportFraction: 1 / 3 },
  messenger: { min: 236, max: 360 },
  "long-term": { min: 236, max: 360 },
  context: { min: 236, max: 360 },
  plugins: { min: 236, max: 360 },
  settings: { min: 236, max: 360 },
};

function viewportWidth(): number | null {
  if (typeof window === "undefined") return null;
  return window.innerWidth;
}

export function getWorkspaceColumnMaxWidth(family: WorkspaceColumnFamily, width: number | null = viewportWidth()): number {
  const { max, maxViewportFraction } = LIMITS[family];
  if (!maxViewportFraction || width === null || !Number.isFinite(width)) return max;
  return Math.max(max, Math.floor(width * maxViewportFraction));
}

export function clampWorkspaceColumnWidth(family: WorkspaceColumnFamily, value: number, width: number | null = viewportWidth()): number {
  const { min } = LIMITS[family];
  const max = getWorkspaceColumnMaxWidth(family, width);
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function readRememberedWorkspaceColumnWidth(family: WorkspaceColumnFamily): number {
  const fallback = DEFAULTS[family];
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(`${WORKSPACE_COLUMN_WIDTH_KEY_PREFIX}.${family}`);
    const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
    if (!Number.isFinite(parsed)) return fallback;
    return clampWorkspaceColumnWidth(family, parsed);
  } catch {
    return fallback;
  }
}

export function rememberWorkspaceColumnWidth(family: WorkspaceColumnFamily, value: number) {
  try {
    window.localStorage.setItem(`${WORKSPACE_COLUMN_WIDTH_KEY_PREFIX}.${family}`, String(value));
  } catch {
    /* private mode */
  }
}
