import type {
  Agent,
  AgentConfigRevision,
  AgentDetail,
  AgentInstructionsBundle,
  AgentInstructionsFileDetail,
  AgentIntegrationProviderRegion,
  AgentIntegrationSetupSession,
  AgentIntegrationSetupUrl,
  AgentIntegrationSummary,
  AgentKeyCreated,
  AgentRuntimeAvailability,
  AgentRuntimeEnvironmentTestResult,
  AgentRuntimeState,
  AgentSkillAnalytics,
  AgentSkillEntry,
  AgentSkillSnapshot,
  AgentTaskSession,
  Approval,
  ConnectAgentIntegration,
  CreateCustomIntegrationInput,
  CustomIntegrationSummary,
  HeartbeatRun,
  McpAgentAccessMode,
  McpAgentConnectionSummary,
  OrganizationSkillCreateRequest,
  UpdateAgentIntegrationSettings,
  UpdateCustomIntegrationBinding,
} from "@collwe/shared";
import { isUuidLike, normalizeAgentUrlKey } from "@collwe/shared";
import { ApiError, api } from "./client";

export interface AgentKey {
  id: string;
  name: string;
  createdAt: Date;
  revokedAt: Date | null;
}

export interface AgentRuntimeModel {
  id: string;
  label: string;
  variants?: string[];
  capabilities?: {
    reasoning?: boolean;
  };
}

export interface ClaudeLoginResult {
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  loginUrl: string | null;
  stdout: string;
  stderr: string;
}

export interface AgentHireResponse {
  agent: Agent;
  approval: Approval | null;
}

export interface AgentNameSuggestion {
  name: string;
}

export interface AgentPermissionUpdate {
  canCreateAgents: boolean;
  canManageSkills: boolean;
  canAssignTasks: boolean;
}

function withCompanyScope(path: string, orgId?: string) {
  if (!orgId) return path;
  const separator = path.includes("?") ? "&" : "?";
  return `${path}${separator}orgId=${encodeURIComponent(orgId)}`;
}

function agentPath(id: string, orgId?: string, suffix = "") {
  return withCompanyScope(`/agents/${encodeURIComponent(id)}${suffix}`, orgId);
}

export const agentsApi = {
  list: (orgId: string) => api.get<Agent[]>(`/orgs/${orgId}/agents`),
  suggestName: (orgId: string) =>
    api.get<AgentNameSuggestion>(`/orgs/${encodeURIComponent(orgId)}/agents/name-suggestion`),
  listConfigurations: (orgId: string) =>
    api.get<Record<string, unknown>[]>(`/orgs/${orgId}/agent-configurations`),
  get: async (id: string, orgId?: string) => {
    try {
      return await api.get<AgentDetail>(agentPath(id, orgId));
    } catch (error) {
      // Backward-compat fallback: if backend shortname lookup reports ambiguity,
      // resolve using organization agent list while ignoring terminated agents.
      if (
        !(error instanceof ApiError) ||
        error.status !== 409 ||
        !orgId ||
        isUuidLike(id)
      ) {
        throw error;
      }

      const urlKey = normalizeAgentUrlKey(id);
      if (!urlKey) throw error;

      const agents = await api.get<Agent[]>(`/orgs/${orgId}/agents`);
      const matches = agents.filter(
        (agent) => agent.status !== "terminated" && normalizeAgentUrlKey(agent.urlKey) === urlKey,
      );
      if (matches.length !== 1) throw error;
      return api.get<AgentDetail>(agentPath(matches[0]!.id, orgId));
    }
  },
  getConfiguration: (id: string, orgId?: string) =>
    api.get<Record<string, unknown>>(agentPath(id, orgId, "@collwe/configuration")),
  listIntegrations: (id: string, orgId?: string) =>
    api.get<AgentIntegrationSummary[]>(agentPath(id, orgId, "@collwe/integrations")),
  listImChannels: (id: string, orgId?: string) =>
    api.get<AgentIntegrationSummary[]>(agentPath(id, orgId, "@collwe/im/channels")),
  connectIntegration: (id: string, data: ConnectAgentIntegration, orgId?: string) =>
    api.post<AgentIntegrationSummary>(agentPath(id, orgId, "@collwe/integrations"), data),
  integrationSetupUrl: (
    id: string,
    data: { provider: "feishu"; providerRegion?: "feishu_cn" | "lark_global" },
    orgId?: string,
  ) => {
    const params = new URLSearchParams();
    params.set("providerRegion", data.providerRegion ?? "feishu_cn");
    return api.get<AgentIntegrationSetupUrl>(
      agentPath(id, orgId, `/integrations/${encodeURIComponent(data.provider)}/setup-url?${params.toString()}`),
    );
  },
  startFeishuSetupSession: (
    id: string,
    data: { providerRegion?: AgentIntegrationProviderRegion },
    orgId?: string,
  ) => api.post<AgentIntegrationSetupSession>(
    agentPath(id, orgId, "@collwe/integrations/feishu/setup-sessions"),
    data,
  ),
  startImFeishuSetupSession: (
    id: string,
    data: { providerRegion?: AgentIntegrationProviderRegion },
    orgId?: string,
  ) => api.post<AgentIntegrationSetupSession>(
    agentPath(id, orgId, "@collwe/im/channels/feishu/setup-sessions"),
    data,
  ),
  getFeishuSetupSession: (id: string, sessionId: string, orgId?: string) =>
    api.get<AgentIntegrationSetupSession>(
      agentPath(id, orgId, `/integrations/feishu/setup-sessions/${encodeURIComponent(sessionId)}`),
    ),
  getImFeishuSetupSession: (id: string, sessionId: string, orgId?: string) =>
    api.get<AgentIntegrationSetupSession>(
      agentPath(id, orgId, `/im/channels/feishu/setup-sessions/${encodeURIComponent(sessionId)}`),
    ),
  beginImWechatQrSetup: (id: string, orgId?: string, data?: { baseUrl?: string }) =>
    api.post<{ qrKey: string; qrUrl: string }>(
      agentPath(id, orgId, "@collwe/im/channels/wechat/setup-sessions/qr/begin"),
      data ?? {},
    ),
  pollImWechatQrSetup: (
    id: string,
    data: { qrKey: string; baseUrl?: string },
    orgId?: string,
  ) =>
    api.post<
      | { status: "wait" | "scaned" | "expired" }
      | {
          status: "confirmed";
          botToken: string;
          ilinkBotId?: string;
          baseUrl?: string;
          ilinkUserId?: string;
        }
    >(agentPath(id, orgId, "@collwe/im/channels/wechat/setup-sessions/qr/poll"), data),
  getImChannelUserBindingMe: (agentId: string, integrationId: string, orgId?: string) =>
    api.get<{
      linked: boolean;
      binding: { externalOpenId: string; linkedAt: string } | null;
    }>(agentPath(agentId, orgId, `/im/channels/${encodeURIComponent(integrationId)}/user-binding/me`)),
  redeemImChannelUserBinding: (
    agentId: string,
    integrationId: string,
    data: { token: string },
    orgId?: string,
  ) =>
    api.post<{ userId: string; externalOpenId: string; externalUnionId: string | null }>(
      agentPath(agentId, orgId, `/im/channels/${encodeURIComponent(integrationId)}/user-binding/redeem`),
      data,
    ),
  startImWechatSetupSession: (
    id: string,
    data: {
      ilinkToken: string;
      routeTag?: string;
      baseUrl?: string;
      ilinkBotId?: string;
      ilinkUserId?: string;
    },
    orgId?: string,
  ) =>
    api.post<AgentIntegrationSetupSession>(
      agentPath(id, orgId, "@collwe/im/channels/wechat/setup-sessions"),
      data,
    ),
  revokeIntegration: (id: string, integrationId: string, orgId?: string) =>
    api.delete<AgentIntegrationSummary>(
      agentPath(id, orgId, `/integrations/${encodeURIComponent(integrationId)}`),
    ),
  updateIntegrationSettings: (
    id: string,
    integrationId: string,
    data: UpdateAgentIntegrationSettings,
    orgId?: string,
  ) =>
    api.patch<AgentIntegrationSummary>(
      agentPath(id, orgId, `/integrations/${encodeURIComponent(integrationId)}/settings`),
      data,
    ),
  updateImChannelSettings: (
    id: string,
    integrationId: string,
    data: UpdateAgentIntegrationSettings,
    orgId?: string,
  ) =>
    api.patch<AgentIntegrationSummary>(
      agentPath(id, orgId, `/im/channels/${encodeURIComponent(integrationId)}/settings`),
      data,
    ),
  listCustomIntegrations: (id: string, orgId?: string) =>
    api.get<CustomIntegrationSummary[]>(agentPath(id, orgId, "@collwe/custom-integrations")),
  createCustomIntegration: (id: string, data: CreateCustomIntegrationInput, orgId?: string) =>
    api.post<CustomIntegrationSummary>(agentPath(id, orgId, "@collwe/custom-integrations"), data),
  updateCustomIntegrationBinding: (
    id: string,
    integrationId: string,
    data: UpdateCustomIntegrationBinding,
    orgId?: string,
  ) =>
    api.patch<CustomIntegrationSummary>(
      agentPath(id, orgId, `/custom-integrations/${encodeURIComponent(integrationId)}/binding`),
      data,
    ),
  revokeCustomIntegration: (id: string, integrationId: string, orgId?: string) =>
    api.delete<CustomIntegrationSummary>(
      agentPath(id, orgId, `/custom-integrations/${encodeURIComponent(integrationId)}`),
    ),
  listMcpConnections: (id: string, orgId?: string) =>
    api.get<McpAgentConnectionSummary[]>(agentPath(id, orgId, "@collwe/mcp-connections")),
  listMcpProviderStatus: (id: string, orgId?: string) =>
    api.get<[]>(agentPath(id, orgId, "@collwe/mcp-provider-status")),
  updateMcpConnectionBinding: (
    id: string,
    connectionId: string,
    data: {
      status?: "active" | "disabled" | "revoked";
      accessMode?: McpAgentAccessMode;
      expectedRevision?: number;
      enabledToolIds?: string[];
    },
    orgId?: string,
  ) => api.put<McpAgentConnectionSummary>(
    agentPath(id, orgId, `/mcp-connections/${encodeURIComponent(connectionId)}`),
    data,
  ),
  revokeMcpConnectionBinding: (id: string, connectionId: string, orgId?: string) =>
    api.delete<McpAgentConnectionSummary>(
      agentPath(id, orgId, `/mcp-connections/${encodeURIComponent(connectionId)}`),
    ),
  listConfigRevisions: (id: string, orgId?: string) =>
    api.get<AgentConfigRevision[]>(agentPath(id, orgId, "@collwe/config-revisions")),
  getConfigRevision: (id: string, revisionId: string, orgId?: string) =>
    api.get<AgentConfigRevision>(agentPath(id, orgId, `/config-revisions/${revisionId}`)),
  rollbackConfigRevision: (id: string, revisionId: string, orgId?: string) =>
    api.post<Agent>(agentPath(id, orgId, `/config-revisions/${revisionId}/rollback`), {}),
  create: (orgId: string, data: Record<string, unknown>) =>
    api.post<Agent>(`/orgs/${orgId}/agents`, data),
  hire: (orgId: string, data: Record<string, unknown>) =>
    api.post<AgentHireResponse>(`/orgs/${orgId}/agent-hires`, data),
  update: (id: string, data: Record<string, unknown>, orgId?: string) =>
    api.patch<Agent>(agentPath(id, orgId), data),
  uploadAvatar: async (id: string, file: File, orgId?: string) => {
    const buffer = await file.arrayBuffer();
    const safeFile = new File([buffer], file.name, { type: file.type });
    const form = new FormData();
    form.append("file", safeFile);
    return api.postForm<Agent>(agentPath(id, orgId, "@collwe/avatar"), form);
  },
  updatePermissions: (id: string, data: AgentPermissionUpdate, orgId?: string) =>
    api.patch<AgentDetail>(agentPath(id, orgId, "@collwe/permissions"), data),
  instructionsBundle: (id: string, orgId?: string) =>
    api.get<AgentInstructionsBundle>(agentPath(id, orgId, "@collwe/instructions-bundle")),
  updateInstructionsBundle: (
    id: string,
    data: {
      mode?: "managed" | "external";
      rootPath?: string | null;
      entryFile?: string;
      clearLegacyPromptTemplate?: boolean;
    },
    orgId?: string,
  ) => api.patch<AgentInstructionsBundle>(agentPath(id, orgId, "@collwe/instructions-bundle"), data),
  instructionsFile: (id: string, relativePath: string, orgId?: string) =>
    api.get<AgentInstructionsFileDetail>(
      agentPath(id, orgId, `/instructions-bundle/file?path=${encodeURIComponent(relativePath)}`),
    ),
  saveInstructionsFile: (
    id: string,
    data: { path: string; content: string; clearLegacyPromptTemplate?: boolean },
    orgId?: string,
  ) => api.put<AgentInstructionsFileDetail>(agentPath(id, orgId, "@collwe/instructions-bundle/file"), data),
  deleteInstructionsFile: (id: string, relativePath: string, orgId?: string) =>
    api.delete<AgentInstructionsBundle>(
      agentPath(id, orgId, `/instructions-bundle/file?path=${encodeURIComponent(relativePath)}`),
    ),
  pause: (id: string, orgId?: string) => api.post<Agent>(agentPath(id, orgId, "@collwe/pause"), {}),
  resume: (id: string, orgId?: string) => api.post<Agent>(agentPath(id, orgId, "@collwe/resume"), {}),
  terminate: (id: string, orgId?: string) => api.post<Agent>(agentPath(id, orgId, "@collwe/terminate"), {}),
  remove: (id: string, orgId?: string) => api.delete<{ ok: true }>(agentPath(id, orgId)),
  listKeys: (id: string, orgId?: string) => api.get<AgentKey[]>(agentPath(id, orgId, "@collwe/keys")),
  skills: (id: string, orgId?: string) =>
    api.get<AgentSkillSnapshot>(agentPath(id, orgId, "@collwe/skills")),
  skillsAnalytics: (
    id: string,
    options?: {
      orgId?: string;
      windowDays?: number;
      startDate?: string;
      endDate?: string;
      from?: string;
      to?: string;
      timezoneOffsetMinutes?: number;
    },
  ) => {
    const params = new URLSearchParams();
    if (options?.windowDays) params.set("windowDays", String(options.windowDays));
    if (options?.startDate) params.set("startDate", options.startDate);
    if (options?.endDate) params.set("endDate", options.endDate);
    if (options?.from) params.set("from", options.from);
    if (options?.to) params.set("to", options.to);
    if (options?.timezoneOffsetMinutes != null) {
      params.set("timezoneOffsetMinutes", String(options.timezoneOffsetMinutes));
    }
    const suffix = params.size > 0 ? `/skills/analytics?${params.toString()}` : "@collwe/skills/analytics";
    return api.get<AgentSkillAnalytics>(agentPath(id, options?.orgId, suffix));
  },
  createPrivateSkill: (id: string, payload: OrganizationSkillCreateRequest, orgId?: string) =>
    api.post<AgentSkillEntry>(agentPath(id, orgId, "@collwe/skills/private"), payload),
  syncSkills: (id: string, desiredSkills: string[], orgId?: string) =>
    api.post<AgentSkillSnapshot>(agentPath(id, orgId, "@collwe/skills/sync"), { desiredSkills }),
  createKey: (id: string, name: string, orgId?: string) =>
    api.post<AgentKeyCreated>(agentPath(id, orgId, "@collwe/keys"), { name }),
  revokeKey: (agentId: string, keyId: string, orgId?: string) =>
    api.delete<{ ok: true }>(agentPath(agentId, orgId, `/keys/${encodeURIComponent(keyId)}`)),
  runtimeState: (id: string, orgId?: string) =>
    api.get<AgentRuntimeState>(agentPath(id, orgId, "@collwe/runtime-state")),
  taskSessions: (id: string, orgId?: string) =>
    api.get<AgentTaskSession[]>(agentPath(id, orgId, "@collwe/task-sessions")),
  resetSession: (id: string, taskKey?: string | null, orgId?: string) =>
    api.post<void>(agentPath(id, orgId, "@collwe/runtime-state/reset-session"), { taskKey: taskKey ?? null }),
  adapterModels: (orgId: string, type: string, providerId?: string | null) =>
    api.get<AgentRuntimeModel[]>(
      `/orgs/${encodeURIComponent(orgId)}/adapters/${encodeURIComponent(type)}/models${
        providerId ? `?providerId=${encodeURIComponent(providerId)}` : ""
      }`,
    ),
  adapterAvailability: (orgId: string) =>
    api.get<AgentRuntimeAvailability[]>(
      `/orgs/${encodeURIComponent(orgId)}/adapters/availability`,
    ),
  testEnvironment: (
    orgId: string,
    type: string,
    data: { agentRuntimeConfig: Record<string, unknown>; providerId?: string },
  ) =>
    api.post<AgentRuntimeEnvironmentTestResult>(
      `/orgs/${orgId}/adapters/${type}/test-environment`,
      data,
    ),
  invoke: (id: string, orgId?: string) => api.post<HeartbeatRun>(agentPath(id, orgId, "@collwe/runs/manual-invoke"), {}),
  wakeup: (
    id: string,
    data: {
      source?: "timer" | "assignment" | "review" | "on_demand" | "system";
      triggerDetail?: "manual" | "ping" | "callback" | "system";
      reason?: string | null;
      payload?: Record<string, unknown> | null;
      idempotencyKey?: string | null;
    },
    orgId?: string,
  ) => api.post<HeartbeatRun | { status: "skipped" }>(agentPath(id, orgId, "@collwe/wakeup"), data),
  loginWithClaude: (id: string, orgId?: string) =>
    api.post<ClaudeLoginResult>(agentPath(id, orgId, "@collwe/claude-login"), {}),
  availableSkills: () =>
    api.get<{ skills: AvailableSkill[] }>("@collwe/skills/available"),
};

export interface AvailableSkill {
  name: string;
  description: string;
  isRudderManaged: boolean;
}
