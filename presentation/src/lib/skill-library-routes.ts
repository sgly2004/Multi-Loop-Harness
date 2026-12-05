import { AGENTS_SKILLS_INDEX_HREF, buildAgentsSkillHref, legacySkillRouteToAgentsSkillsHref, parseAgentsSkillRoute } from "./agent-skills-routes";

/** @deprecated Library no longer hosts org skill management; use {@link AGENTS_SKILLS_INDEX_HREF}. */
export const SKILLS_LIBRARY_DIRECTORY_HREF = AGENTS_SKILLS_INDEX_HREF;

function encodeSkillFilePath(filePath: string) {
  return filePath.split("/").map((segment) => encodeURIComponent(segment)).join("/");
}

export function buildLibrarySkillHref(skillId: string, filePath: string = "SKILL.md") {
  return buildAgentsSkillHref(skillId, filePath);
}

export function parseLegacySkillRoute(routePath: string | undefined) {
  return parseAgentsSkillRoute(routePath);
}

export function legacySkillRouteToLibraryHref(routePath: string | undefined) {
  return legacySkillRouteToAgentsSkillsHref(routePath);
}

export function legacySkillFileRoute(skillId: string, filePath?: string | null) {
  return buildAgentsSkillHref(skillId, filePath ?? "SKILL.md");
}

export { encodeSkillFilePath };
