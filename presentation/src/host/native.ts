import type { ReactNode } from "react";

export type BrowserSession = {
  id: string;
  title: string;
  cwd: string;
  updatedAt: number;
  pinned: boolean;
  running: boolean;
  blank: boolean;
  origin: string;
  archived: boolean;
};

export type BrowserWorkspace = {
  id: string;
  title: string;
  path: string;
  sessions: BrowserSession[];
};

export type LayoutSnapshot = {
  rightbar: number | null;
  rightbarShown: boolean;
  rightbarTrack: boolean;
  rightbarFullscreen: boolean;
  viewportWidth: number;
};

export type RightbarProps = {
  width: number;
  viewportWidth: number;
  canShow: boolean;
};

export type NativeHost = {
  openSession: (sessionId: string) => void;
  createSession: (workspaceId: string) => Promise<string>;
  sessionBrowser: () => { items: BrowserWorkspace[] };
  subscribeSessions: (listener: () => void) => () => void;
  pinSession: (sessionId: string) => Promise<void>;
  unpinSession: (sessionId: string) => Promise<void>;
  archiveSession: (sessionId: string) => Promise<void>;
  unarchiveSession: (sessionId: string) => Promise<void>;
  renameSession: (sessionId: string, title: string) => Promise<void>;
  stopSession?: (sessionId: string) => Promise<{ stopped: boolean; detail: string }>;
  continueSession?: (sessionId: string) => Promise<{ continued: boolean; detail: string }>;
  renderSettings?: (id: string) => ReactNode;
  revealPath: (path: string) => Promise<unknown>;
  layoutSnapshot: () => LayoutSnapshot | null;
  subscribeLayout: (listener: () => void) => () => void;
  setRightbarWidth: (px: number) => void;
  renderMain: (name: "main", props: Record<string, never>, options: { entryKey: "conversation" }) => ReactNode;
  renderPanel?: (id: string) => ReactNode;
  mountSlot?: (container: HTMLElement, key: string, props: { size: number; active: boolean }, options: { only: string }) => () => void;
  renderRightbar: (props: RightbarProps) => ReactNode;
  renderOverlay: () => ReactNode;
  renderBottom: () => ReactNode;
  renderLeading: () => ReactNode;
};

export type PluginPanel = {
  id: string;
  label: string;
  order: number;
  hasMain: boolean;
};

const EMPTY_PANELS: PluginPanel[] = [];

export function pluginPanels(): PluginPanel[] {
  const bridge = (window as unknown as { __MLH_PLUGIN_PANELS__?: { snapshot?: () => PluginPanel[] } }).__MLH_PLUGIN_PANELS__;
  return bridge?.snapshot?.() ?? EMPTY_PANELS;
}

export function subscribePluginPanels(listener: () => void): () => void {
  const bridge = (window as unknown as { __MLH_PLUGIN_PANELS__?: { subscribe?: (listener: () => void) => () => void } }).__MLH_PLUGIN_PANELS__;
  return bridge?.subscribe?.(listener) ?? (() => {});
}

export function nativeHost(): NativeHost | null {
  const host = (window as unknown as { __MLH_HOST__?: Partial<NativeHost> }).__MLH_HOST__;
  if (!host?.renderMain || !host.openSession || !host.createSession || !host.sessionBrowser || !host.subscribeSessions) return null;
  return host as NativeHost;
}
