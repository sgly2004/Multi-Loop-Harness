export const queryKeys = {
  contextCards: (orgId: string, date: string) => ["context", orgId, "cards", date] as const,
  rudderPlugins: {
    directory: (orgId: string) => ["rudder-plugins", orgId] as const,
    catalog: (orgId: string) => ["rudder-plugins", orgId, "catalog"] as const,
    catalogDetail: (orgId: string, slug: string) => ["rudder-plugins", orgId, "catalog", slug] as const,
    previewDetail: (orgId: string, previewId: string) => ["rudder-plugins", orgId, "preview", previewId] as const,
    installed: (orgId: string, pluginId: string) => ["rudder-plugins", orgId, "installed", pluginId] as const,
  },
  organizations: {
    all: ["organizations"] as const,
    detail: (id: string) => ["organizations", id] as const,
    stats: ["organizations", "stats"] as const,
    intelligenceProfiles: (orgId: string) => ["organizations", orgId, "intelligence-profiles"] as const,
    resources: (orgId: string) => ["organizations", orgId, "resources"] as const,
    libraryDocuments: (orgId: string) => ["organizations", orgId, "library-documents"] as const,
    libraryDocument: (orgId: string, documentId: string) =>
      ["organizations", orgId, "library-document", documentId] as const,
    libraryEntry: (orgId: string, entryId: string) =>
      ["organizations", orgId, "library-entry", entryId] as const,
    libraryDocumentRevisions: (orgId: string, documentId: string) =>
      ["organizations", orgId, "library-document-revisions", documentId] as const,
    workspaceFiles: (orgId: string, directoryPath: string) =>
      ["organizations", orgId, "workspace-files", directoryPath] as const,
    workspaceFile: (orgId: string, filePath: string) =>
      ["organizations", orgId, "workspace-file", filePath] as const,
    workspaceMentionFiles: (orgId: string, query: string = "") =>
      ["organizations", orgId, "workspace-mention-files", query] as const,
    workspaceBackups: (orgId: string) =>
      ["organizations", orgId, "workspace-backups"] as const,
    workspaceBackupFiles: (orgId: string, backupId: string, directoryPath: string) =>
      ["organizations", orgId, "workspace-backup-files", backupId, directoryPath] as const,
    workspaceBackupFile: (orgId: string, backupId: string, filePath: string) =>
      ["organizations", orgId, "workspace-backup-file", backupId, filePath] as const,
    mcpProviders: (orgId: string) => ["organizations", orgId, "mcp-providers"] as const,
    mcpConnections: (orgId: string) => ["organizations", orgId, "mcp-connections"] as const,
    customIntegrations: (orgId: string) => ["organizations", orgId, "custom-integrations"] as const,
    mcpProviderStatus: (orgId: string) =>
      ["organizations", orgId, "mcp-provider-status"] as const,
    actionCatalog: (orgId: string) => ["organizations", orgId, "action-catalog"] as const,
    actionCatalogCompact: (orgId: string) =>
      ["organizations", orgId, "action-catalog", "compact"] as const,
    actionConnections: (orgId: string) => ["organizations", orgId, "action-connections"] as const,
    mcpConnectionTools: (orgId: string, connectionId: string) =>
      ["organizations", orgId, "mcp-connections", connectionId, "tools"] as const,
    mcpConnectionScopes: (orgId: string, connectionId: string) =>
      ["organizations", orgId, "mcp-connections", connectionId, "scopes"] as const,
  },
  organizationRuntimes: {
    list: (orgId: string) => ["organization-runtimes", orgId] as const,
    providers: (orgId: string, runtimeType: string) =>
      ["organization-runtimes", orgId, runtimeType, "providers"] as const,
  },
  organizationRuntimesHub: {
    detections: (orgId: string, adapterId?: string) =>
      ["organization-runtimes-hub", orgId, "detections", adapterId ?? "all"] as const,
    providers: (orgId: string, adapterId?: string) =>
      ["organization-runtimes-hub", orgId, "providers", adapterId ?? "all"] as const,
    provider: (orgId: string, providerId: string) =>
      ["organization-runtimes-hub", orgId, "provider", providerId] as const,
    localImport: (orgId: string, adapterId: string) =>
      ["organization-runtimes-hub", orgId, "local-import", adapterId] as const,
  },
  organizationSkills: {
    list: (orgId: string) => ["organization-skills", orgId] as const,
    detail: (orgId: string, skillId: string) => ["organization-skills", orgId, skillId] as const,
    updateStatus: (orgId: string, skillId: string) =>
      ["organization-skills", orgId, skillId, "update-status"] as const,
    file: (orgId: string, skillId: string, relativePath: string) =>
      ["organization-skills", orgId, skillId, "file", relativePath] as const,
  },
  memory: {
    providers: (orgId: string) => ["memory", orgId, "providers"] as const,
    overview: (orgId: string, providerId: string) => ["memory", orgId, providerId, "overview"] as const,
    console: (orgId: string, providerId: string) => ["memory", orgId, providerId, "console"] as const,
    fs: (orgId: string, providerId: string, uri: string) =>
      ["memory", orgId, providerId, "fs", uri] as const,
    content: (orgId: string, providerId: string, uri: string, level: string) =>
      ["memory", orgId, providerId, "content", uri, level] as const,
    records: (orgId: string, providerId: string, cursor?: string | null) =>
      ["memory", orgId, providerId, "records", cursor ?? ""] as const,
    logs: (orgId: string, providerId: string, tail = 200) =>
      ["memory", orgId, providerId, "logs", tail] as const,
    providerConfig: (orgId: string) => ["memory", orgId, "openviking", "provider-config"] as const,
    operationLogs: (orgId: string, providerId: string) =>
      ["memory", orgId, providerId, "operation-logs"] as const,
    paraFile: (orgId: string, agentId: string, relativePath: string) =>
      ["memory", orgId, "para-file", agentId, relativePath] as const,
  },
  agents: {
    actionConnections: (agentId: string) => ["agents", agentId, "action-connections"] as const,
    list: (orgId: string) => ["agents", orgId] as const,
    nameSuggestion: (orgId: string) => ["agents", orgId, "name-suggestion"] as const,
    detail: (id: string) => ["agents", "detail", id] as const,
    runtimeState: (id: string) => ["agents", "runtime-state", id] as const,
    taskSessions: (id: string) => ["agents", "task-sessions", id] as const,
    skills: (id: string) => ["agents", "skills", id] as const,
    integrations: (id: string) => ["agents", "integrations", id] as const,
    imChannelUserBindingMe: (agentId: string, integrationId: string) =>
      ["agents", "im-channel-user-binding-me", agentId, integrationId] as const,
    customIntegrations: (id: string) => ["agents", "custom-integrations", id] as const,
    mcpConnections: (id: string) => ["agents", "mcp-connections", id] as const,
    mcpProviderStatus: (id: string) => ["agents", "mcp-provider-status", id] as const,
    skillsAnalytics: (id: string) => ["agents", "skills-analytics", id] as const,
    instructionsBundle: (id: string) => ["agents", "instructions-bundle", id] as const,
    instructionsFile: (id: string, relativePath: string) =>
      ["agents", "instructions-bundle", id, "file", relativePath] as const,
    keys: (agentId: string) => ["agents", "keys", agentId] as const,
    configRevisions: (agentId: string) => ["agents", "config-revisions", agentId] as const,
    adapterModels: (orgId: string, agentRuntimeType: string, providerId?: string | null) =>
      ["agents", orgId, "adapter-models", agentRuntimeType, providerId ?? ""] as const,
    adapterAvailability: (orgId: string) =>
      ["agents", orgId, "adapter-availability"] as const,
  },
  issues: {
    list: (orgId: string) => ["issues", orgId] as const,
    listPreview: (orgId: string, limit: number) => ["issues", orgId, "preview", limit] as const,
    children: (orgId: string, parentId: string) => ["issues", orgId, "children", parentId] as const,
    follows: (orgId: string) => ["issues", orgId, "follows"] as const,
    search: (orgId: string, q: string, projectId?: string, searchFields: readonly string[] = ["title"]) =>
      ["issues", orgId, "search", q, projectId ?? "__all-projects__", searchFields.join(",")] as const,
    mentionCatalog: (orgId: string) => ["issues", orgId, "mention-catalog"] as const,
    listAssignedToMe: (orgId: string) => ["issues", orgId, "assigned-to-me"] as const,
    listTouchedByMe: (orgId: string) => ["issues", orgId, "touched-by-me"] as const,
    listUnreadTouchedByMe: (orgId: string) => ["issues", orgId, "unread-touched-by-me"] as const,
    labels: (orgId: string) => ["issues", orgId, "labels"] as const,
    listByProject: (orgId: string, projectId: string) =>
      ["issues", orgId, "project", projectId] as const,
    detail: (id: string) => ["issues", "detail", id] as const,
    comments: (issueId: string) => ["issues", "comments", issueId] as const,
    comment: (issueId: string, commentId: string) => ["issues", "comments", issueId, commentId] as const,
    attachments: (issueId: string) => ["issues", "attachments", issueId] as const,
    activity: (issueId: string) => ["issues", "activity", issueId] as const,
    runs: (issueId: string) => ["issues", "runs", issueId] as const,
    approvals: (issueId: string) => ["issues", "approvals", issueId] as const,
    liveRuns: (issueId: string) => ["issues", "live-runs", issueId] as const,
    activeRun: (issueId: string) => ["issues", "active-run", issueId] as const,
    workProducts: (issueId: string) => ["issues", "work-products", issueId] as const,
    schedulingProjection: (issueId: string) => ["issues", "scheduling-projection", issueId] as const,
    definitionVersions: (issueId: string) => ["issues", "definition-versions", issueId] as const,
    definitionVersion: (issueId: string, versionNumber: number) =>
      ["issues", "definition-version", issueId, versionNumber] as const,
    blackboard: (issueId: string) => ["issues", "blackboard", issueId] as const,
    reviewSubmissionLatest: (issueId: string) => ["issues", "review-submission-latest", issueId] as const,
    reviewSubmissionsForVersion: (issueId: string, issueVersionId: string) =>
      ["issues", "review-submissions", issueId, issueVersionId] as const,
    longTermLinks: (issueId: string) => ["issues", "long-term-links", issueId] as const,
    plannerConversation: (issueId: string) => ["issues", "planner-conversation", issueId] as const,
  },
  chats: {
    list: (orgId: string, status: "active" | "resolved" | "archived" | "all" = "active") =>
      ["chats", orgId, status] as const,
    listPreview: (
      orgId: string,
      status: "active" | "resolved" | "archived" | "all",
      limit: number,
      projectId?: string,
    ) => projectId
      ? ["chats", orgId, status, "preview", limit, "project", projectId] as const
      : ["chats", orgId, status, "preview", limit] as const,
    search: (orgId: string, q: string, status: "active" | "resolved" | "archived" | "all" = "all") =>
      ["chats", orgId, status, "search", q] as const,
    detail: (orgId: string, chatId: string) => ["chats", orgId, "detail", chatId] as const,
    messages: (orgId: string, chatId: string) => ["chats", orgId, "messages", chatId] as const,
    messageTranscript: (orgId: string, chatId: string, messageId: string) =>
      ["chats", orgId, "messages", chatId, "transcript", messageId] as const,
    workManifests: (orgId: string) => ["chats", orgId, "work-manifest"] as const,
    workManifest: (orgId: string, chatId: string) => ["chats", orgId, "work-manifest", chatId] as const,
    queue: (orgId: string, chatId: string) => ["chats", orgId, "queue", chatId] as const,
    longTermLinks: (orgId: string, chatId: string) => ["chats", orgId, "long-term-links", chatId] as const,
  },
  messenger: {
    threads: (orgId: string) => ["messenger", orgId, "threads"] as const,
    threadPages: (orgId: string, splitIssues?: boolean) =>
      splitIssues === undefined
        ? ["messenger", orgId, "threads", "pages"] as const
        : ["messenger", orgId, "threads", "pages", splitIssues ? "split-issues" : "aggregate-issues"] as const,
    threadPreview: (orgId: string) => ["messenger", orgId, "threads", "preview"] as const,
    savedViews: (
      orgId: string,
      visibility: "visible" | "hidden" | "all" = "visible",
      limit = 50,
      offset = 0,
    ) => ["messenger", orgId, "saved-views", visibility, limit, offset] as const,
    savedView: (orgId: string, savedViewId: string) =>
      ["messenger", orgId, "saved-views", "detail", savedViewId] as const,
    primaryRailPins: (orgId: string) =>
      ["messenger", orgId, "saved-views", "primary-rail-pins"] as const,
    customGroups: (orgId: string) => ["messenger", orgId, "groups"] as const,
    issues: (orgId: string) => ["messenger", orgId, "issues"] as const,
    approvals: (orgId: string) => ["messenger", orgId, "approvals"] as const,
    system: (orgId: string, threadKind: string) => ["messenger", orgId, "system", threadKind] as const,
  },
  localApps: {
    definitions: ["local-apps", "definitions"] as const,
    status: (localBindingId: string) => ["local-apps", "status", localBindingId] as const,
    logs: (localBindingId: string) => ["local-apps", "logs", localBindingId] as const,
  },
  appBuilder: {
    organization: (orgId: string) => ["app-builder", "organization", orgId] as const,
    project: (projectId: string) => ["app-builder", "project", projectId] as const,
  },
  calendar: {
    sources: (orgId: string) => ["calendar", orgId, "sources"] as const,
    googleConfig: (orgId: string) => ["calendar", orgId, "google-config"] as const,
    events: (
      orgId: string,
      start: string,
      end: string,
      layer?: string | null,
      agentIds?: string[],
      sourceIds?: string[],
      eventKinds?: string[],
      statuses?: string[],
    ) =>
      [
        "calendar",
        orgId,
        "events",
        start,
        end,
        layer ?? "",
        agentIds?.join(",") ?? "",
        sourceIds?.join(",") ?? "",
        eventKinds?.join(",") ?? "",
        statuses?.join(",") ?? "",
      ] as const,
  },
  runWorkspaces: {
    list: (orgId: string, filters?: Record<string, string | boolean | undefined>) =>
      ["run-workspaces", orgId, filters ?? {}] as const,
    detail: (id: string) => ["run-workspaces", "detail", id] as const,
  },
  projects: {
    list: (orgId: string) => ["projects", orgId] as const,
    detail: (id: string) => ["projects", "detail", id] as const,
    resources: (id: string) => ["projects", "detail", id, "resources"] as const,
  },
  longTerm: {
    list: (orgId: string, archived = false, q = "") =>
      ["long-term", orgId, "list", archived, q] as const,
    detail: (id: string, orgId?: string | null) =>
      ["long-term", "detail", id, orgId ?? ""] as const,
    knowledge: (id: string, orgId: string) => ["long-term", "knowledge", id, orgId] as const,
    aiSessions: (id: string, orgId: string, mode?: string, archived = false) =>
      ["long-term", "ai-sessions", id, orgId, mode ?? "", archived] as const,
  },
  goals: {
    list: (orgId: string) => ["goals", orgId] as const,
    detail: (id: string) => ["goals", "detail", id] as const,
    dependencies: (id: string) => ["goals", "detail", id, "dependencies"] as const,
  },
  budgets: {
    overview: (orgId: string) => ["budgets", "overview", orgId] as const,
  },
  approvals: {
    list: (orgId: string, status?: string) =>
      ["approvals", orgId, status] as const,
    detail: (approvalId: string) => ["approvals", "detail", approvalId] as const,
    issues: (approvalId: string) => ["approvals", "issues", approvalId] as const,
  },
  requests: {
    list: (orgId: string, status?: string, kind?: string) => ["requests", orgId, status, kind] as const,
    detail: (requestId: string) => ["requests", "detail", requestId] as const,
  },
  access: {
    joinRequests: (orgId: string, status: string = "pending_approval") =>
      ["access", "join-requests", orgId, status] as const,
    invite: (token: string) => ["access", "invite", token] as const,
    currentBoardAccess: ["access", "current-board-access"] as const,
  },
  auth: {
    session: ["auth", "session"] as const,
  },
  instance: {
    browserSettings: ["instance", "browser-settings"] as const,
    profileSettings: ["instance", "profile-settings"] as const,
    shortcutSettings: ["instance", "shortcut-settings"] as const,
    generalSettings: ["instance", "general-settings"] as const,
    schedulerHeartbeats: ["instance", "scheduler-heartbeats"] as const,
    productAnalyticsSettings: ["instance", "product-analytics"] as const,
    notificationSettings: ["instance", "notification-settings"] as const,
  },
  health: ["health"] as const,
  secrets: {
    list: (orgId: string) => ["secrets", orgId] as const,
    outboundBindings: (orgId: string) => ["secrets", "outbound-bindings", orgId] as const,
    vaultList: (orgId: string) => ["secrets", orgId, "vault"] as const,
    usageLog: (secretId: string) => ["secrets", secretId, "usage-log"] as const,
    providers: (orgId: string) => ["secret-providers", orgId] as const,
  },
  secretGrants: {
    list: (orgId: string, agentId: string) => ["secret-grants", orgId, agentId] as const,
  },
  dashboard: (orgId: string) => ["dashboard", orgId] as const,
  dashboardSkillsAnalytics: (orgId: string) => ["dashboard", orgId, "skills-analytics"] as const,
  sidebarBadges: (orgId: string) => ["sidebar-badges", orgId] as const,
  activityRoot: (orgId: string) => ["activity", orgId] as const,
  activity: (orgId: string, filtersKey: string = "all") => ["activity", orgId, filtersKey] as const,
  costs: (orgId: string, from?: string, to?: string) =>
    ["costs", orgId, from, to] as const,
  costTrend: (
    orgId: string,
    from?: string,
    to?: string,
    granularity: string = "day",
    scopeKind: string = "all",
    scopeId: string = "",
  ) =>
    ["costs", "trend", orgId, from, to, granularity, scopeKind, scopeId] as const,
  usageByProvider: (orgId: string, from?: string, to?: string) =>
    ["usage-by-provider", orgId, from, to] as const,
  usageByBiller: (orgId: string, from?: string, to?: string) =>
    ["usage-by-biller", orgId, from, to] as const,
  financeSummary: (orgId: string, from?: string, to?: string) =>
    ["finance-summary", orgId, from, to] as const,
  financeByBiller: (orgId: string, from?: string, to?: string) =>
    ["finance-by-biller", orgId, from, to] as const,
  financeByKind: (orgId: string, from?: string, to?: string) =>
    ["finance-by-kind", orgId, from, to] as const,
  financeEvents: (orgId: string, from?: string, to?: string, limit: number = 100) =>
    ["finance-events", orgId, from, to, limit] as const,
  usageWindowSpend: (orgId: string) =>
    ["usage-window-spend", orgId] as const,
  usageQuotaWindows: (orgId: string) =>
    ["usage-quota-windows", orgId] as const,
  agentRuns: (orgId: string, agentId?: string, limit?: number) =>
    agentId === undefined && limit === undefined
      ? ["agent-runs", orgId] as const
      : limit === undefined
      ? ["agent-runs", orgId, agentId] as const
      : ["agent-runs", orgId, agentId, limit] as const,
  agentRunsOverview: (orgId: string) => ["agent-runs", orgId, "overview"] as const,
  heartbeats: (orgId: string, agentId?: string, limit?: number) =>
    queryKeys.agentRuns(orgId, agentId, limit),
  runDetail: (runId: string) => ["agent-run", runId] as const,
  runEvents: (runId: string) => ["run-events", runId] as const,
  runWorkspaceOperations: (runId: string) => ["agent-run", runId, "workspace-operations"] as const,
  liveRuns: (orgId: string) => ["live-runs", orgId] as const,
  runIssues: (runId: string) => ["run-issues", runId] as const,
  org: (orgId: string) => ["org", orgId] as const,
  skills: {
    available: ["skills", "available"] as const,
  },
  cloudHosts: {
    list: (userId: string) => ["cloud-hosts", userId] as const,
  },
};
