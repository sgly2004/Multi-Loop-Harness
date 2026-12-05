import type { ReactNode } from "react";

export type BrowserSession = {
  id: string;
  title: string;
  cwd: string;
  updatedAt: number;
  pinned: boolean;
  running: boolean;
};

export type BrowserWorkspace = {
  id: string;
  title: string;
  path: string;
  sessions: BrowserSession[];
};

export type NativeHost = {
  openSession: (sessionId: string) => void;
  createSession: (workspaceId: string) => Promise<string>;
  sessionBrowser: () => { items: BrowserWorkspace[] };
  subscribeSessions: (listener: () => void) => () => void;
  renderMain: (name: "main", props: Record<string, never>, options: { entryKey: "conversation" }) => ReactNode;
};

export function nativeHost(): NativeHost | null {
  const host = (window as unknown as { __MLH_HOST__?: NativeHost }).__MLH_HOST__;
  if (!host?.renderMain || !host.openSession || !host.createSession || !host.sessionBrowser || !host.subscribeSessions) return null;
  return host;
}
