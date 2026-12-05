import {
  organizationBoardRouteRootSet,
  organizationGlobalRouteRootSet,
} from "@collwe/shared";
import { coworkPathFromMessengerPath } from "./cowork-routes";

const BOARD_ROUTE_ROOTS = organizationBoardRouteRootSet();
const GLOBAL_ROUTE_ROOTS = organizationGlobalRouteRootSet();
const ORG_BOARD_DELIMITER = "@collwe";

export const DEFAULT_ORGANIZATION_HOME_PATH = "/cowork";

export function normalizeOrganizationPrefix(prefix: string): string {
  return prefix.trim().toUpperCase();
}

function normalizeOrganizationRouteKey(value: string): string {
  return value.trim().toLowerCase();
}

function stripOrganizationBoardDelimiter(segment: string): string {
  const trimmed = segment.trim();
  const lower = trimmed.toLowerCase();
  if (lower.endsWith(ORG_BOARD_DELIMITER)) {
    return trimmed.slice(0, -ORG_BOARD_DELIMITER.length).trim();
  }
  return trimmed;
}

/** Strip the board delimiter suffix React Router keeps on `:orgPrefix` (`acme@collwe`). */
export function normalizeOrganizationRouteParamPrefix(prefix: string | null | undefined): string | null {
  if (!prefix) return null;
  const trimmed = prefix.trim();
  if (!trimmed) return null;
  return stripOrganizationBoardDelimiter(trimmed) || null;
}

/** Normalize location pathnames to canonical board paths (`/issues`). */
export function organizationBoardPathFromLocationPathname(pathname: string): string {
  if (pathname.startsWith("/")) return pathname;
  return `/${pathname}`;
}

export function getOrganizationRouteKey(organization: { urlKey?: string | null; issuePrefix: string }): string {
  const urlKey = organization.urlKey?.trim();
  if (urlKey) return urlKey;
  return organization.issuePrefix;
}

/** Resolve organization from the first URL segment (canonical urlKey or historical urlKey alias). */
export function findOrganizationByPrefix<T extends { urlKey?: string | null; urlKeyAliases?: string[] }>(params: {
  organizations: T[];
  organizationPrefix: string | null | undefined;
}): T | null {
  if (!params.organizationPrefix) return null;
  const normalizedPrefix = normalizeOrganizationRouteKey(
    normalizeOrganizationRouteParamPrefix(params.organizationPrefix) ?? params.organizationPrefix,
  );
  return params.organizations.find((organization) => {
    if (typeof organization.urlKey === "string" && normalizeOrganizationRouteKey(organization.urlKey) === normalizedPrefix) {
      return true;
    }
    if (organization.urlKeyAliases?.some((alias) => normalizeOrganizationRouteKey(alias) === normalizedPrefix)) {
      return true;
    }
    return false;
  }) ?? null;
}

function splitPath(path: string): { pathname: string; search: string; hash: string } {
  const match = path.match(/^([^?#]*)(\?[^#]*)?(#.*)?$/);
  return {
    pathname: match?.[1] ?? path,
    search: match?.[2] ?? "",
    hash: match?.[3] ?? "",
  };
}

function boardRouteSegmentLabel(segment: string): string {
  return segment.replace(/^\/+/, "").trim();
}

function boardRouteSegments(pathname: string): string[] {
  return pathname.split("/").filter(Boolean).map(boardRouteSegmentLabel);
}

function expandBoardRouteSegments(pathname: string): string[] {
  return boardRouteSegments(pathname);
}

function toOrganizationBoardPathname(pathname: string): string | null {
  if (!pathname.startsWith("/")) return null;
  return pathname;
}

function getRootSegment(pathname: string): string | null {
  const segments = boardRouteSegments(pathname);
  return segments[0] ?? null;
}

function organizationPrefixedBoardPath(prefix: string, boardPath: string): string {
  const normalizedBoard = organizationBoardPathFromLocationPathname(boardPath);
  return `/${prefix}${ORG_BOARD_DELIMITER}${normalizedBoard}`;
}

export function isGlobalPath(pathname: string): boolean {
  if (pathname === "/") return true;
  const normalized = toOrganizationBoardPathname(pathname) ?? pathname;
  const withoutPrefix = normalized.replace(/^\/+/, "");
  const first = withoutPrefix.split("/").filter(Boolean)[0]?.toLowerCase();
  if (!first) return true;
  return GLOBAL_ROUTE_ROOTS.has(first);
}

export function isBoardPathWithoutPrefix(pathname: string): boolean {
  const root = getRootSegment(pathname);
  if (!root) return false;
  return BOARD_ROUTE_ROOTS.has(root.toLowerCase());
}

/** Collapse mistaken `/context/<board>...` when Context rail path is treated as org prefix. */
export function repairContextPrefixedBoardPath(pathname: string): string | null {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length < 2) return null;
  if (segments[0]!.toLowerCase() !== "context") return null;
  const second = segments[1]!.toLowerCase();
  if (!BOARD_ROUTE_ROOTS.has(second) || second === "context") return null;
  return `/${segments.slice(1).join("/")}`;
}

/**
 * Collapse mistaken `/@collwe/<board>/...` and `/org@collwe/@collwe/<board>/...` paths
 * produced when org prefixing treats the board delimiter as its own URL segment.
 */
export function repairMistakenDelimiterBoardSegment(pathname: string): string | null {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length < 2) return null;
  const delimiterOnlyIndex = segments.findIndex(
    (segment) => segment.toLowerCase() === ORG_BOARD_DELIMITER,
  );
  if (delimiterOnlyIndex < 0) return null;
  const boardRoot = segments[delimiterOnlyIndex + 1]?.toLowerCase();
  if (!boardRoot || !BOARD_ROUTE_ROOTS.has(boardRoot)) return null;
  const head = segments.slice(0, delimiterOnlyIndex);
  const tail = segments.slice(delimiterOnlyIndex + 1);
  if (head.length === 0) {
    return `/${tail.join("/")}`;
  }
  return `/${[...head, ...tail].join("/")}`;
}

/** Collapse mistaken `/messenger/messenger/...` paths from bad prefix resolution. */
export function repairDoubledMessengerBoardPath(pathname: string): string | null {
  const segments = expandBoardRouteSegments(pathname);
  const messengerIndex = segments.findIndex(
    (segment, index) =>
      segment.toLowerCase() === "messenger"
      && segments[index + 1]?.toLowerCase() === "messenger",
  );
  if (messengerIndex < 0) return null;
  const tail = segments.slice(messengerIndex + 2);
  return organizationBoardPathFromLocationPathname(
    coworkPathFromMessengerPath(tail.length > 0 ? `/messenger/${tail.join("/")}` : "/messenger"),
  );
}

function isCoworkSurfaceRelativePath(pathname: string): boolean {
  return (
    pathname === "/cowork"
    || pathname.startsWith("/cowork/chat")
    || pathname.startsWith("/cowork/approvals")
    || pathname.startsWith("/cowork/system")
    || pathname === "/messenger"
    || pathname.startsWith("/messenger/chat")
    || pathname.startsWith("/messenger/approvals")
    || pathname.startsWith("/messenger/system")
  );
}

function canonicalCoworkBoardMarkerFromRelative(relativePath: string): string | null {
  const { pathname, search, hash } = splitPath(relativePath);
  if (!isCoworkSurfaceRelativePath(pathname)) return null;
  if (pathname.startsWith("/messenger")) {
    return organizationBoardPathFromLocationPathname(coworkPathFromMessengerPath(`${pathname}${search}${hash}`));
  }
  return organizationBoardPathFromLocationPathname(`${pathname}${search}${hash}`);
}

function isUnprefixedMessengerBoardPath(pathname: string): boolean {
  const segments = expandBoardRouteSegments(pathname);
  if (segments.length === 0 || segments[0]!.toLowerCase() !== "messenger") return false;
  if (segments.length === 1) return true;
  const second = segments[1]!.toLowerCase();
  return second === "chat" || second === "issues" || second === "approvals" || second === "system";
}

function isUnprefixedCoworkBoardPath(pathname: string): boolean {
  const segments = expandBoardRouteSegments(pathname);
  if (segments.length === 0 || segments[0]!.toLowerCase() !== "cowork") return false;
  if (segments.length === 1) return true;
  const second = segments[1]!.toLowerCase();
  return second === "chat" || second === "issues" || second === "approvals" || second === "system";
}

const AGENTS_WORKSPACE_SUBMODULE_SEGMENTS = new Set(["skills", "runtimes", "connectors", "memory"]);

/** Agents workspace submodule URLs are board paths; `agents` must not be parsed as an org prefix. */
function isUnprefixedAgentsWorkspaceSubmoduleBoardPath(pathname: string): boolean {
  const segments = expandBoardRouteSegments(pathname);
  if (segments.length < 2) return false;
  return (
    segments[0]!.toLowerCase() === "agents"
    && AGENTS_WORKSPACE_SUBMODULE_SEGMENTS.has(segments[1]!.toLowerCase())
  );
}

export function extractOrganizationPrefixFromPath(pathname: string): string | null {
  const repaired =
    repairContextPrefixedBoardPath(pathname)
    ?? repairDoubledMessengerBoardPath(pathname)
    ?? repairMistakenDelimiterBoardSegment(pathname);
  const normalizedPathname = repaired ?? pathname;
  const segments = expandBoardRouteSegments(normalizedPathname);
  if (segments.length === 0) return null;
  const first = segments[0]!.toLowerCase();
  const firstRouteKey = stripOrganizationBoardDelimiter(segments[0]!);

  if (GLOBAL_ROUTE_ROOTS.has(first)) return null;

  if (isUnprefixedMessengerBoardPath(normalizedPathname)) return null;

  if (isUnprefixedCoworkBoardPath(normalizedPathname)) return null;

  if (isUnprefixedAgentsWorkspaceSubmoduleBoardPath(normalizedPathname)) return null;

  if (
    segments.length >= 2
    && segments[1]!.toLowerCase() === "settings"
    && first.endsWith(ORG_BOARD_DELIMITER)
  ) {
    return null;
  }

  if (!BOARD_ROUTE_ROOTS.has(first)) {
    return firstRouteKey;
  }

  if (segments.length >= 2) {
    const second = segments[1]!.toLowerCase();
    if (first === "messenger" && second === "chat") return null;
    if (second === "settings" && (BOARD_ROUTE_ROOTS.has(first) || first.endsWith(ORG_BOARD_DELIMITER))) {
      return null;
    }
    if (BOARD_ROUTE_ROOTS.has(second) && first !== second) {
      return firstRouteKey;
    }
    if (
      first === second
      && segments.length >= 3
      && BOARD_ROUTE_ROOTS.has(segments[2]!.toLowerCase())
    ) {
      return firstRouteKey;
    }
  }

  return null;
}

export function resolveOrganizationBoardPrefix(
  pathname: string,
  organization?: { urlKey?: string | null; issuePrefix: string } | null,
): string | null {
  return extractOrganizationPrefixFromPath(pathname)
    ?? (organization ? getOrganizationRouteKey(organization) : null);
}

export function applyOrganizationPrefixForOrganization(
  path: string,
  pathname: string,
  organization?: { urlKey?: string | null; issuePrefix: string } | null,
): string {
  return applyOrganizationPrefix(path, resolveOrganizationBoardPrefix(pathname, organization));
}

/** Repair mistaken `/org/org/...` URLs produced before prefix logic handled urlKey collisions. */
export function collapseDuplicateOrganizationRoutePrefix(
  pathname: string,
  organization: { urlKey?: string | null; issuePrefix: string },
): string | null {
  const routeKey = getOrganizationRouteKey(organization);
  const normalized = normalizeOrganizationRouteKey(routeKey);
  const segments = boardRouteSegments(pathname);
  if (segments.length < 2) return null;
  if (normalizeOrganizationRouteKey(stripOrganizationBoardDelimiter(segments[0]!)) !== normalized) return null;
  if (normalizeOrganizationRouteKey(stripOrganizationBoardDelimiter(segments[1]!)) !== normalized) return null;
  return organizationPrefixedBoardPath(routeKey, `/${segments.slice(2).join("/")}`);
}

export function applyOrganizationPrefix(path: string, organizationPrefix: string | null | undefined): string {
  const { pathname, search, hash } = splitPath(path);
  const boardPathname = toOrganizationBoardPathname(pathname);
  if (!boardPathname) return path;
  if (isGlobalPath(boardPathname)) return path;
  if (!organizationPrefix) return path;

  const prefix = normalizeOrganizationRouteParamPrefix(organizationPrefix) ?? organizationPrefix.trim();
  const normalizedPrefix = normalizeOrganizationRouteKey(prefix);
  const repairedPathname =
    repairContextPrefixedBoardPath(boardPathname)
    ?? repairDoubledMessengerBoardPath(boardPathname)
    ?? repairMistakenDelimiterBoardSegment(boardPathname)
    ?? boardPathname;
  const segments = expandBoardRouteSegments(repairedPathname);

  const existingOrgPrefix = extractOrganizationPrefixFromPath(repairedPathname);
  const boardRelativePath = toOrganizationRelativePath(repairedPathname);
  const coworkMarker = canonicalCoworkBoardMarkerFromRelative(boardRelativePath);
  if (!existingOrgPrefix && coworkMarker) {
    return `${organizationPrefixedBoardPath(prefix, coworkMarker)}${search}${hash}`;
  }

  const activePrefix = existingOrgPrefix ?? extractOrganizationPrefixFromPath(repairedPathname);
  if (
    segments.length >= 2
    && normalizeOrganizationRouteKey(stripOrganizationBoardDelimiter(segments[0]!)) === normalizedPrefix
  ) {
    const tail = segments.slice(1);
    if (tail.length === 1 && tail[0]!.toLowerCase() === "messenger") {
      return `${organizationPrefixedBoardPath(prefix, "/cowork")}${search}${hash}`;
    }
    return `${organizationPrefixedBoardPath(prefix, `/${tail.join("/")}`)}${search}${hash}`;
  }
  if (activePrefix) return `${repairedPathname}${search}${hash}`;

  if (repairContextPrefixedBoardPath(boardPathname)) {
    return `/${prefix}${repairedPathname}${search}${hash}`;
  }

  return `${organizationPrefixedBoardPath(prefix, repairedPathname)}${search}${hash}`;
}

export function organizationRoutePrefixMatchesKey(
  organization: { urlKey?: string | null; issuePrefix: string },
  organizationPrefix: string | null | undefined,
): boolean {
  if (!organizationPrefix) return false;
  return normalizeOrganizationRouteKey(getOrganizationRouteKey(organization))
    === normalizeOrganizationRouteKey(organizationPrefix);
}

/** Board route segments with org prefix and `@collwe` delimiter removed. */
export function boardPathSegmentsFromPathname(pathname: string): string[] {
  const slashSegments = pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    });
  if (slashSegments.length === 0) return slashSegments;

  const firstLower = slashSegments[0]!.toLowerCase();
  if (firstLower.endsWith(ORG_BOARD_DELIMITER)) {
    return slashSegments.slice(1);
  }

  const secondLower = slashSegments[1]?.toLowerCase();
  const thirdLower = slashSegments[2]?.toLowerCase();
  const isOrgPrefixedBoard =
    slashSegments.length >= 3
    && !GLOBAL_ROUTE_ROOTS.has(firstLower)
    && (
      secondLower === "issues"
      || secondLower === "cowork"
      || secondLower === "messenger"
      || secondLower === "settings"
      || secondLower === "library"
      || (secondLower ? BOARD_ROUTE_ROOTS.has(secondLower) : false)
    );
  if (isOrgPrefixedBoard) {
    return slashSegments.slice(1);
  }

  if (
    slashSegments.length >= 4
    && (secondLower === "cowork" || secondLower === "messenger")
    && thirdLower === "issues"
  ) {
    return slashSegments.slice(1);
  }

  return slashSegments;
}

export function toOrganizationRelativePath(path: string): string {
  const { pathname, search, hash } = splitPath(path);
  const repairedPathname =
    repairContextPrefixedBoardPath(pathname)
    ?? repairDoubledMessengerBoardPath(pathname)
    ?? repairMistakenDelimiterBoardSegment(pathname)
    ?? pathname;
  if (
    !extractOrganizationPrefixFromPath(repairedPathname)
    && isUnprefixedMessengerBoardPath(repairedPathname)
  ) {
    const boardOnly = organizationBoardPathFromLocationPathname(
      coworkPathFromMessengerPath(repairedPathname),
    );
    return `${boardOnly}${search}${hash}`;
  }
  let segments = expandBoardRouteSegments(repairedPathname);

  if (
    segments.length >= 3
    && normalizeOrganizationRouteKey(stripOrganizationBoardDelimiter(segments[0]!))
      === normalizeOrganizationRouteKey(stripOrganizationBoardDelimiter(segments[1]!))
    && BOARD_ROUTE_ROOTS.has(segments[2]!.toLowerCase())
  ) {
    segments = segments.slice(1);
  }

  if (segments.length >= 2) {
    const first = segments[0]!.toLowerCase();
    const second = segments[1]!.toLowerCase();
    if (first === "messenger" && second === "chat") {
      return `${organizationBoardPathFromLocationPathname(coworkPathFromMessengerPath(repairedPathname))}${search}${hash}`;
    }
    if (first === "cowork" && second === "chat") {
      return `${repairedPathname}${search}${hash}`;
    }
    if (first.endsWith(ORG_BOARD_DELIMITER) && second === "cowork") {
      return `/${segments.slice(1).join("/")}${search}${hash}`;
    }
    if (first.endsWith(ORG_BOARD_DELIMITER) && second === "settings") {
      if (segments.length > 2) {
        return `/${segments.slice(1).join("/")}${search}${hash}`;
      }
      return `/${stripOrganizationBoardDelimiter(segments[0]!)}/settings${search}${hash}`;
    }
    if (second === "settings") {
      return `/${segments.join("/")}${search}${hash}`;
    }
    if (!GLOBAL_ROUTE_ROOTS.has(first) && BOARD_ROUTE_ROOTS.has(second)) {
      return `/${segments.slice(1).join("/")}${search}${hash}`;
    }
    if (BOARD_ROUTE_ROOTS.has(first) && BOARD_ROUTE_ROOTS.has(second) && first !== second) {
      return `/${segments.slice(1).join("/")}${search}${hash}`;
    }
  }

  const boardOnly = toOrganizationBoardPathname(repairedPathname);
  if (boardOnly?.startsWith("/") && BOARD_ROUTE_ROOTS.has(boardRouteSegments(boardOnly)[0]?.toLowerCase() ?? "")) {
    return `${boardOnly}${search}${hash}`;
  }

  return `${repairedPathname}${search}${hash}`;
}

export function isLegacyOrganizationSettingsRedirectPath(path: string): boolean {
  const { pathname } = splitPath(toOrganizationRelativePath(path));
  const normalizedPathname = pathname.toLowerCase();
  return (
    normalizedPathname === "/org"
    || normalizedPathname === "/org/"
  );
}
