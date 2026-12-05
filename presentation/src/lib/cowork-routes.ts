/** co-Work canonical paths (Messenger implementation unchanged). */
export function isCoworkRoutePath(pathname: string): boolean {
  return /^\/(?:cowork|messenger|chat)(?:\/|$)/.test(pathname);
}

/** Canonical relative path for a new chat composer (no conversation id). */
export const COWORK_NEW_CHAT_PATH = "/cowork/chat";

/** Relative board path (`/cowork/chat/...`, `/messenger/chat/...`, or legacy `/chat`). */
export function resolveChatRouteBase(relativePath: string): string {
  if (relativePath.startsWith("/messenger/chat")) return "/messenger/chat";
  if (relativePath.startsWith("/cowork/chat")) return "/cowork/chat";
  if (relativePath.startsWith("/chat")) return "/chat";
  return "/cowork/chat";
}

export function isCoworkOrMessengerChatRelativePath(relativePath: string): boolean {
  return /^\/(?:cowork|messenger)\/chat(?:\/|$)/.test(relativePath);
}

export function coworkPathFromMessengerPath(path: string): string {
  if (!path.startsWith("/")) return path;
  if (/^\/chat(?:\/|$)/.test(path)) {
    return path.replace(/^\/chat\b/, "/cowork/chat");
  }
  return path.replace(/^\/messenger\b/, "/cowork");
}
