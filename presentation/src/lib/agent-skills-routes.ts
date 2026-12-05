function encodeSkillFilePath(filePath: string) {
  return filePath.split("/").map((segment) => encodeURIComponent(segment)).join("/");
}

function decodeSkillFilePath(filePath: string | undefined) {
  if (!filePath) return "SKILL.md";
  return filePath
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join("/");
}

export const AGENTS_SKILLS_INDEX_HREF = "/agents/skills";

export function buildAgentsSkillHref(skillId: string, filePath: string = "SKILL.md") {
  if (filePath === "SKILL.md") {
    return `${AGENTS_SKILLS_INDEX_HREF}/${encodeURIComponent(skillId)}`;
  }
  return `${AGENTS_SKILLS_INDEX_HREF}/${encodeURIComponent(skillId)}/files/${encodeSkillFilePath(filePath)}`;
}

export function parseAgentsSkillRoute(routePath: string | undefined) {
  const segments = (routePath ?? "").split("/").filter(Boolean);
  if (segments.length === 0) {
    return { skillId: null, filePath: "SKILL.md" };
  }

  const [rawSkillId, rawMode, ...rest] = segments;
  const skillId = rawSkillId ? decodeURIComponent(rawSkillId) : null;
  if (!skillId) {
    return { skillId: null, filePath: "SKILL.md" };
  }

  if (rawMode === "files") {
    return {
      skillId,
      filePath: decodeSkillFilePath(rest.join("/")),
    };
  }

  return { skillId, filePath: "SKILL.md" };
}

export function legacySkillRouteToAgentsSkillsHref(routePath: string | undefined) {
  const parsed = parseAgentsSkillRoute(routePath);
  if (!parsed.skillId) return AGENTS_SKILLS_INDEX_HREF;
  return buildAgentsSkillHref(parsed.skillId, parsed.filePath);
}
