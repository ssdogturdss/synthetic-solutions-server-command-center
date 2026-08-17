/**
 * Lightweight API client for Synthetic Solutions Command Center.
 * Wraps fetch with auth headers and JSON handling.
 */

let _baseUrl = '';
let _getToken: (() => string | null) | null = null;
/** Registered by AuthContext — called when a 401 is received to silently refresh. */
let _refreshToken: (() => Promise<string | null>) | null = null;
/** Prevents concurrent refresh storms: only one refresh in-flight at a time. */
let _refreshPromise: Promise<string | null> | null = null;

export function setApiBaseUrl(url: string) {
  _baseUrl = url;
}

export function setApiTokenGetter(getter: () => string | null) {
  _getToken = getter;
}

/** Register the refresh callback from AuthContext so api.ts can auto-recover 401s. */
export function setApiTokenRefresher(refresher: () => Promise<string | null>) {
  _refreshToken = refresher;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public body?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function doFetch(path: string, options: RequestInit, token: string | null) {
  const url = `${_baseUrl}${path}`;
  return fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers as Record<string, string> | undefined),
    },
  });
}

async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  // Skip auto-refresh for auth endpoints to avoid infinite loops
  const isAuthEndpoint = path.startsWith('/api/auth/');

  let token = _getToken?.() ?? null;
  let res = await doFetch(path, options, token);

  // On 401, attempt a silent token refresh once, then retry the original request
  if (res.status === 401 && !isAuthEndpoint && _refreshToken) {
    // Deduplicate concurrent refresh attempts
    if (!_refreshPromise) {
      _refreshPromise = _refreshToken().finally(() => { _refreshPromise = null; });
    }
    const fresh = await _refreshPromise;
    if (fresh) {
      // Retry the original request with the new token
      res = await doFetch(path, options, fresh);
    }
  }

  if (!res.ok) {
    let body: unknown;
    try {
      body = await res.json();
    } catch {}
    const message =
      (body as { message?: string; error?: string })?.message ??
      (body as { message?: string; error?: string })?.error ??
      `HTTP ${res.status}`;
    throw new ApiError(res.status, message, body);
  }

  if (res.status === 204) return undefined as unknown as T;

  return res.json() as Promise<T>;
}

// ─── Types ────────────────────────────────────────────────────────────────────

export type UserRole = 'OWNER' | 'ADMIN' | 'OPERATOR' | 'VIEWER';

export interface User {
  id: number;
  email: string;
  username: string;
  role: UserRole;
  displayName?: string | null;
}

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  user: User;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

export type ServerStatus = 'PENDING' | 'ONLINE' | 'OFFLINE' | 'ERROR';

export interface Server {
  id: number;
  name: string;
  host: string;
  port: number;
  scheme: 'https' | 'http';
  status: ServerStatus;
  capabilities?: Record<string, unknown> | null;
  osInfo?: string | null;
  lastSeenAt?: string | null;
  createdAt: string;
}

export interface ServerWithEnrollment {
  server: Server;
  enrollmentCode: string;
  expiresAt: string;
}

export type VmStatus =
  | 'CREATING'
  | 'RUNNING'
  | 'STOPPED'
  | 'PAUSED'
  | 'CRASHED'
  | 'DELETING'
  | 'UNKNOWN';

export interface Vm {
  id: number;
  serverId: number;
  name: string;
  status: VmStatus;
  cpuCount: number;
  ramMb: number;
  diskGb: number;
  network: string;
  os?: string | null;
  osVersion?: string | null;
  autostart: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface VmCreateInput {
  name: string;
  os?: string;
  osVersion?: string;
  cpuCount?: number;
  ramMb?: number;
  diskGb?: number;
  network?: string;
  autostart?: boolean;
}

export interface BackgroundJob {
  id: number;
  type: string;
  serverId: number;
  status: 'QUEUED' | 'RUNNING' | 'SUCCESS' | 'FAILED' | 'CANCELLED';
  progress: number;
  currentStep?: string | null;
  error?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  createdAt: string;
}

// Docker types
export type ContainerState = 'running' | 'exited' | 'paused' | 'created' | 'restarting' | 'removing' | 'dead' | string;

export interface DockerPort {
  hostPort: number;
  containerPort: number;
  protocol: string;
}

export interface DockerContainer {
  id: string;
  name: string;
  image: string;
  imageId: string;
  state: ContainerState;
  status: string;
  ports: DockerPort[];
  cpuPercent: number;
  memUsageMb: number;
  memLimitMb: number;
  netRxMb: number;
  netTxMb: number;
  createdAt: string;
}

export interface DockerImage {
  id: string;
  tags: string[];
  sizeMb: number;
  createdAt: string;
}

export interface DockerVolume {
  name: string;
  driver: string;
  mountpoint: string;
  sizeMb?: number;
  createdAt: string;
}

export interface DockerNetwork {
  id: string;
  name: string;
  driver: string;
  scope: string;
  subnet?: string;
  gateway?: string;
  containers: number;
}

// System monitoring types
export interface SystemProcess {
  pid: number;
  name: string;
  user: string;
  cpuPercent: number;
  memPercent: number;
  memRssMb: number;
  status: string;
  command: string;
}

export interface SystemService {
  name: string;
  displayName: string;
  activeState: 'active' | 'inactive' | 'failed' | 'activating' | 'deactivating' | 'unknown';
  subState: string;
  description?: string;
}

export interface CpuCore {
  core: number;
  percent: number;
}

export interface MountPoint {
  device: string;
  mountpoint: string;
  totalGb: number;
  usedGb: number;
  usedPercent: number;
}

export interface NetInterface {
  name: string;
  ip: string;
  rxMbps: number;
  txMbps: number;
  rxTotalMb: number;
  txTotalMb: number;
}

export interface SystemMemory {
  totalGb: number;
  usedGb: number;
  freeGb: number;
  swapTotalGb?: number;
  swapUsedGb?: number;
}

export interface SystemData {
  memory?: SystemMemory;
  processes: SystemProcess[];
  services: SystemService[];
  cpuCores: CpuCore[];
  mountPoints: MountPoint[];
  netInterfaces: NetInterface[];
  updatedAt: number;
}

// Existing types
export type AppStatus = 'DEPLOYING' | 'RUNNING' | 'STOPPED' | 'FAILED' | 'BUILDING';

export interface Application {
  id: number;
  serverId: number;
  name: string;
  domain?: string | null;
  status: 'DEPLOYING' | 'RUNNING' | 'STOPPED' | 'FAILED' | 'BUILDING';
  deploymentType: string;
  source?: Record<string, unknown> | null;
  containerName?: string | null;
  internalPort?: number | null;
  webhookSecret?: string | null;
  autoDeploy?: boolean;
  deployBranch?: string;
  lastWebhookAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

// ─── Template types ───────────────────────────────────────────────────────────

export interface TemplateEnvVar {
  key: string;
  label: string;
  description: string;
  required: boolean;
  secret: boolean;
  default?: string;
}

export interface AppTemplate {
  id: string;
  name: string;
  tagline: string;
  description: string;
  category: 'cms' | 'automation' | 'storage' | 'monitoring' | 'security' | 'dev' | 'productivity';
  emoji: string;
  color: string;
  dockerImage: string;
  defaultPort: number;
  envVars: TemplateEnvVar[];
  defaultDataDir: string;
  containerMountPath: string;
  notes?: string;
}

export interface WebhookInfo {
  webhookUrl: string;
  secret: string;
  autoDeploy: boolean;
  deployBranch: string;
  lastWebhookAt?: string | null;
}

export interface Deployment {
  id: number;
  applicationId: number;
  serverId: number;
  status: 'QUEUED' | 'CLONING' | 'BUILDING' | 'STARTING' | 'CONFIGURING' | 'HEALTH_CHECK' | 'SUCCESS' | 'FAILED' | 'ROLLED_BACK';
  source?: Record<string, unknown> | null;
  commitSha?: string | null;
  commitMessage?: string | null;
  triggerSource?: 'manual' | 'github-push';
  log?: string | null;
  triggeredBy?: number | null;
  startedAt?: string | null;
  completedAt?: string | null;
  createdAt: string;
}

export interface NginxConfig {
  name: string;
  isEnabled: boolean;
  path: string;
  mtime?: string | null;
}

export interface SslCert {
  name: string;
  domains: string[];
  expiresAt: string | null;
  path: string | null;
}

export interface DnsRecord {
  id: number;
  domainId: number;
  type: 'A' | 'AAAA' | 'CNAME' | 'TXT' | 'MX' | 'NS' | 'SRV';
  name: string;
  value: string;
  ttl: number;
  priority?: number | null;
  createdAt: string;
}

export interface Domain {
  id: number;
  serverId: number;
  name: string;
  dnsProvider?: string | null;
  sslStatus: 'NONE' | 'PENDING' | 'ACTIVE' | 'EXPIRED' | 'FAILED';
  sslExpiresAt?: string | null;
  createdAt: string;
}

export interface NginxRule {
  id: number;
  serverId: number;
  applicationId?: number | null;
  domain: string;
  target: string;
  sslEnabled: number;
  isActive: number;
  createdAt: string;
  updatedAt: string;
}

export type BackupStatus = 'PENDING' | 'RUNNING' | 'SUCCESS' | 'FAILED' | 'VERIFYING';

export interface Backup {
  id: number;
  serverId: number;
  name: string;
  type: string;
  status: BackupStatus;
  sizeBytes?: number | null;
  destination?: string | null;
  destinationType: string;
  completedAt?: string | null;
  verifiedAt?: string | null;
  error?: string | null;
  createdAt: string;
}

export interface Credential {
  id: number;
  name: string;
  service: string;
  serverId?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuditEvent {
  id: number;
  userId?: number | null;
  serverId?: number | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  result: string;
  ipAddress?: string | null;
  createdAt: string;
}

export interface Session {
  id: number;
  userAgent?: string | null;
  ipAddress?: string | null;
  expiresAt: string;
  createdAt: string;
}

// GitHub types
export interface GitHubStatus {
  connected: boolean;
  login?: string;
  name?: string;
  avatarUrl?: string;
}

export interface GitHubRepo {
  id: number;
  fullName: string;
  name: string;
  private: boolean;
  description?: string | null;
  url: string;
  defaultBranch: string;
  updatedAt: string;
  language?: string | null;
  stars: number;
}

export interface GitHubBranch {
  name: string;
  sha: string;
}

// AI assistant types
export interface AiOperation {
  id: string;
  type: string;
  description: string;
  destructive: boolean;
  resourceName?: string | null;
  endpoint: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  payload?: Record<string, unknown>;
}

export interface AiPlan {
  intent: string;
  operations: AiOperation[];
  summary: string;
  requiresConfirmation: boolean;
  clarifyQuestion?: string | null;
}

export interface AiPlanResponse {
  plan: AiPlan;
  serverId: number;
}

export interface AiExecuteResult {
  operationId: string;
  status: number;
  ok: boolean;
  body?: unknown;
}

// ─── Conversation types ───────────────────────────────────────────────────────

export interface ConversationMessage {
  id: number;
  conversationId: number;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export interface Conversation {
  id: number;
  title: string;
  createdAt: string;
}

export interface ConversationWithMessages extends Conversation {
  messages: ConversationMessage[];
}

// ─── File manager types ───────────────────────────────────────────────────────

export interface FileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  isFile: boolean;
  isSymlink: boolean;
  size: number | null;
  mtime: string | null;
  mode: number | null;
  mime: string | null;
  isText: boolean;
  isProtected: boolean;
}

export interface FileListResult {
  path: string;
  items: FileEntry[];
  isProtected: boolean;
}

export interface FileReadResult {
  path: string;
  content: string;
  size: number;
  mtime: string | null;
  mime: string | null;
  isText: boolean;
}

export interface FileSearchResult {
  path: string;
  query: string;
  results: string[];
}

// ─── Log viewer types ─────────────────────────────────────────────────────────

export interface LogLine {
  line: string;
  severity: string;
  ts?: string;
}

export interface LogResult {
  source: string;
  lines: LogLine[];
  service?: string;
  containerId?: string;
  type?: string;
}

// ─── API client ───────────────────────────────────────────────────────────────

export const api = {
  auth: {
    register: (body: {
      email: string;
      username: string;
      password: string;
      displayName?: string;
    }) => request<AuthResponse>('/api/auth/register', { method: 'POST', body: JSON.stringify(body) }),
    login: (body: { email: string; password: string }) =>
      request<AuthResponse>('/api/auth/login', { method: 'POST', body: JSON.stringify(body) }),
    refresh: (refreshToken: string) =>
      request<TokenPair>('/api/auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken }) }),
    logout: (refreshToken?: string) =>
      request<{ ok: boolean }>('/api/auth/logout', { method: 'POST', body: JSON.stringify({ refreshToken }) }),
    me: () => request<User>('/api/auth/me'),
    /** Passwordless login — only works when ADMIN_AUTO_LOGIN=true on the server. */
    autoLogin: () => request<AuthResponse>('/api/auth/auto-login', { method: 'POST' }),
  },

  servers: {
    list: () => request<Server[]>('/api/servers'),
    get: (id: number) => request<Server>(`/api/servers/${id}`),
    create: (body: { name: string; host: string; port?: number; scheme?: 'https' | 'http' }) =>
      request<ServerWithEnrollment>('/api/servers', { method: 'POST', body: JSON.stringify(body) }),
    delete: (id: number) => request<void>(`/api/servers/${id}`, { method: 'DELETE' }),
    enroll: (body: { code: string }) =>
      request<{ agentToken: string; serverId: number }>('/api/servers/enroll', {
        method: 'POST', body: JSON.stringify(body),
      }),
  },

  vms: {
    list: (serverId: number) => request<Vm[]>(`/api/servers/${serverId}/vms`),
    get: (serverId: number, id: number) => request<Vm>(`/api/servers/${serverId}/vms/${id}`),
    create: (serverId: number, body: VmCreateInput) =>
      request<{ vm: Vm; jobId: number }>(`/api/servers/${serverId}/vms`, {
        method: 'POST', body: JSON.stringify(body),
      }),
    action: (serverId: number, id: number, action: 'start' | 'stop' | 'restart' | 'delete') =>
      request<{ ok: boolean }>(`/api/servers/${serverId}/vms/${id}/${action}`, { method: 'POST' }),
    delete: (serverId: number, id: number) =>
      request<void>(`/api/servers/${serverId}/vms/${id}`, { method: 'DELETE' }),
  },

  jobs: {
    list: (serverId: number, limit = 20) =>
      request<BackgroundJob[]>(`/api/servers/${serverId}/jobs?limit=${limit}`),
    get: (serverId: number, id: number) =>
      request<BackgroundJob>(`/api/servers/${serverId}/jobs/${id}`),
  },

  docker: {
    containers: (serverId: number) =>
      request<DockerContainer[]>(`/api/servers/${serverId}/docker/containers`),
    containerAction: (
      serverId: number,
      name: string,
      action: 'start' | 'stop' | 'restart' | 'remove' | 'pause' | 'unpause',
    ) =>
      request<{ ok: boolean }>(
        `/api/servers/${serverId}/docker/containers/${encodeURIComponent(name)}/${action}`,
        { method: 'POST' },
      ),
    containerLogs: (serverId: number, name: string, tail = 100) =>
      request<{ lines: string[] }>(
        `/api/servers/${serverId}/docker/containers/${encodeURIComponent(name)}/logs?tail=${tail}`,
      ),
    images: (serverId: number) => request<DockerImage[]>(`/api/servers/${serverId}/docker/images`),
    pullImage: (serverId: number, image: string) =>
      request<{ ok: boolean }>(`/api/servers/${serverId}/docker/images/pull`, {
        method: 'POST', body: JSON.stringify({ image }),
      }),
    removeImage: (serverId: number, id: string) =>
      request<{ ok: boolean }>(`/api/servers/${serverId}/docker/images/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
    // Volumes — agent supports GET only (no create/delete via API)
    volumes: (serverId: number) => request<DockerVolume[]>(`/api/servers/${serverId}/docker/volumes`),
    // Networks — agent supports GET only (no create/delete via API)
    networks: (serverId: number) => request<DockerNetwork[]>(`/api/servers/${serverId}/docker/networks`),
  },

  system: {
    get: (serverId: number) => request<SystemData>(`/api/servers/${serverId}/system`),
    processes: (serverId: number) => request<SystemProcess[]>(`/api/servers/${serverId}/system/processes`),
    services: (serverId: number) => request<SystemService[]>(`/api/servers/${serverId}/system/services`),
    serviceAction: (serverId: number, name: string, action: 'start' | 'stop' | 'restart' | 'enable' | 'disable') =>
      request<{ ok: boolean }>(
        `/api/servers/${serverId}/system/services/${encodeURIComponent(name)}/${action}`,
        { method: 'POST' },
      ),
  },

  applications: {
    list: (serverId: number) => request<Application[]>(`/api/servers/${serverId}/applications`),
    get: (serverId: number, id: number) => request<Application>(`/api/servers/${serverId}/applications/${id}`),
    create: (serverId: number, body: {
      name: string;
      source: { type: string; url?: string; repo?: string; branch?: string; image?: string };
      deploymentType?: string;
      domain?: string;
      enableSsl?: boolean;
      internalPort?: number;
    }) =>
      request<{ application: Application; deployment: Deployment; jobId: number }>(
        `/api/servers/${serverId}/applications`,
        { method: 'POST', body: JSON.stringify(body) },
      ),
    action: (serverId: number, id: number, action: 'start' | 'stop' | 'restart' | 'redeploy') =>
      request<{ ok: boolean; action: string; jobId?: number }>(
        `/api/servers/${serverId}/applications/${id}/${action}`,
        { method: 'POST', body: JSON.stringify({}) },
      ),
    deployments: (serverId: number, appId: number) =>
      request<Deployment[]>(`/api/servers/${serverId}/applications/${appId}/deployments`),
    delete: (serverId: number, id: number) =>
      request<void>(`/api/servers/${serverId}/applications/${id}`, { method: 'DELETE' }),
    getWebhook: (serverId: number, id: number) =>
      request<WebhookInfo>(`/api/servers/${serverId}/applications/${id}/webhook`),
    updateWebhook: (serverId: number, id: number, body: { autoDeploy?: boolean; deployBranch?: string }) =>
      request<{ ok: boolean }>(`/api/servers/${serverId}/applications/${id}/webhook`, {
        method: 'PATCH', body: JSON.stringify(body),
      }),
    regenerateWebhookSecret: (serverId: number, id: number) =>
      request<{ ok: boolean; secret: string }>(`/api/servers/${serverId}/applications/${id}/webhook/regenerate`, {
        method: 'POST', body: JSON.stringify({}),
      }),
    createFromTemplate: (serverId: number, body: {
      name: string;
      templateId: string;
      envVars?: Record<string, string>;
      dataDir?: string;
      domain?: string;
      enableSsl?: boolean;
    }) =>
      request<{ application: Application; deployment: Deployment; jobId: number }>(
        `/api/servers/${serverId}/applications`,
        { method: 'POST', body: JSON.stringify(body) },
      ),
  },

  templates: {
    list: () => request<AppTemplate[]>('/api/templates'),
  },

  domains: {
    list: (serverId: number) => request<Domain[]>(`/api/servers/${serverId}/domains`),
    create: (serverId: number, body: { name: string; dnsProvider?: string }) =>
      request<Domain>(`/api/servers/${serverId}/domains`, { method: 'POST', body: JSON.stringify(body) }),
    records: (serverId: number, domainId: number) =>
      request<DnsRecord[]>(`/api/servers/${serverId}/domains/${domainId}/records`),
    createRecord: (serverId: number, domainId: number, body: { type: string; name: string; value: string; ttl?: number; priority?: number }) =>
      request<DnsRecord>(`/api/servers/${serverId}/domains/${domainId}/records`, {
        method: 'POST', body: JSON.stringify(body),
      }),
    deleteRecord: (serverId: number, domainId: number, recordId: number) =>
      request<void>(`/api/servers/${serverId}/domains/${domainId}/records/${recordId}`, { method: 'DELETE' }),
  },

  nginx: {
    /** DB-backed nginx rules */
    list: (serverId: number) => request<NginxRule[]>(`/api/servers/${serverId}/nginx-rules`),
    deleteRule: (serverId: number, id: number) =>
      request<void>(`/api/servers/${serverId}/nginx-rules/${id}`, { method: 'DELETE' }),

    /** Live agent NGINX config management */
    configs: (serverId: number) =>
      request<NginxConfig[]>(`/api/servers/${serverId}/nginx/configs`),
    writeConfig: (serverId: number, body: { name: string; domain: string; target: string; sslEnabled?: boolean }) =>
      request<{ ok: boolean; name: string }>(`/api/servers/${serverId}/nginx/configs`, {
        method: 'POST', body: JSON.stringify(body),
      }),
    reload: (serverId: number) =>
      request<{ ok: boolean }>(`/api/servers/${serverId}/nginx/reload`, {
        method: 'POST', body: JSON.stringify({}),
      }),
    enable: (serverId: number, name: string) =>
      request<{ ok: boolean; name: string }>(
        `/api/servers/${serverId}/nginx/enable/${encodeURIComponent(name)}`,
        { method: 'POST', body: JSON.stringify({}) },
      ),
    disable: (serverId: number, name: string) =>
      request<{ ok: boolean; name: string }>(
        `/api/servers/${serverId}/nginx/disable/${encodeURIComponent(name)}`,
        { method: 'POST', body: JSON.stringify({}) },
      ),
    deleteConfig: (serverId: number, name: string) =>
      request<{ ok: boolean; name: string }>(
        `/api/servers/${serverId}/nginx/configs/${encodeURIComponent(name)}`,
        { method: 'DELETE' },
      ),
    sslCerts: (serverId: number) =>
      request<{ certs: SslCert[] }>(`/api/servers/${serverId}/nginx/ssl/certs`),
    sslIssue: (serverId: number, body: { domain: string; email?: string; useNginxPlugin?: boolean }) =>
      request<{ ok: boolean; domain: string; certPath?: string; keyPath?: string }>(
        `/api/servers/${serverId}/nginx/ssl/issue`,
        { method: 'POST', body: JSON.stringify(body) },
      ),
    sslRenew: (serverId: number, body?: { domain?: string; force?: boolean }) =>
      request<{ ok: boolean; output?: string }>(`/api/servers/${serverId}/nginx/ssl/renew`, {
        method: 'POST', body: JSON.stringify(body ?? {}),
      }),
  },

  backups: {
    list: (serverId: number) => request<Backup[]>(`/api/servers/${serverId}/backups`),
    get: (serverId: number, id: number) => request<Backup>(`/api/servers/${serverId}/backups/${id}`),
    create: (serverId: number, body: { name: string; type: string; destinationType?: string; destination?: string; targetId?: string }) =>
      request<{ backup: Backup; jobId: number }>(`/api/servers/${serverId}/backups`, {
        method: 'POST', body: JSON.stringify(body),
      }),
    delete: (serverId: number, id: number) =>
      request<void>(`/api/servers/${serverId}/backups/${id}`, { method: 'DELETE' }),
    restore: (serverId: number, id: number) =>
      request<{ ok: boolean; jobId: number }>(`/api/servers/${serverId}/backups/${id}/restore`, {
        method: 'POST', body: JSON.stringify({ confirmed: true }),
      }),
  },

  credentials: {
    list: () => request<Credential[]>('/api/credentials'),
    create: (body: { name: string; service: string; value: string; serverId?: number }) =>
      request<Credential>('/api/credentials', { method: 'POST', body: JSON.stringify(body) }),
    rotate: (id: number, value: string) =>
      request<{ ok: boolean }>(`/api/credentials/${id}/rotate`, { method: 'POST', body: JSON.stringify({ value }) }),
    delete: (id: number) => request<void>(`/api/credentials/${id}`, { method: 'DELETE' }),
  },

  audit: {
    list: (params?: { limit?: number; serverId?: number; result?: string; action?: string }) => {
      const qs = new URLSearchParams();
      if (params?.limit) qs.set('limit', String(params.limit));
      if (params?.serverId) qs.set('serverId', String(params.serverId));
      if (params?.result) qs.set('result', params.result);
      if (params?.action) qs.set('action', params.action);
      return request<AuditEvent[]>(`/api/audit?${qs}`);
    },
  },

  sessions: {
    list: () => request<Session[]>('/api/sessions'),
    revoke: (id: number) => request<void>(`/api/sessions/${id}`, { method: 'DELETE' }),
    revokeAll: (refreshToken?: string) =>
      request<{ ok: boolean; revoked: number }>('/api/sessions', {
        method: 'DELETE', body: JSON.stringify({ refreshToken }),
      }),
  },

  github: {
    status: () => request<GitHubStatus>('/api/github/status'),
    authUrl: () => request<{ url: string; callbackUrl: string }>('/api/github/auth-url'),
    connectPat: (token: string) =>
      request<{ ok: boolean; login: string; name: string; avatarUrl: string }>('/api/github/connect', {
        method: 'POST', body: JSON.stringify({ token }),
      }),
    disconnect: () => request<{ ok: boolean }>('/api/github/disconnect', { method: 'DELETE' }),
    repos: (page = 1) => request<GitHubRepo[]>(`/api/github/repos?page=${page}`),
    branches: (owner: string, repo: string) =>
      request<GitHubBranch[]>(`/api/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches`),
  },

  ai: {
    plan: (serverId: number, message: string, history?: Array<{ role: 'user' | 'assistant'; content: string }>) =>
      request<AiPlanResponse>(`/api/servers/${serverId}/ai/plan`, {
        method: 'POST', body: JSON.stringify({ message, history }),
      }),
    execute: (serverId: number, operation: AiOperation, confirmed = false) =>
      request<AiExecuteResult>(`/api/servers/${serverId}/ai/execute`, {
        method: 'POST', body: JSON.stringify({ operation, confirmed }),
      }),
  },

  files: {
    list: (serverId: number, path: string) =>
      request<FileListResult>(`/api/servers/${serverId}/files?path=${encodeURIComponent(path)}`),

    read: (serverId: number, path: string) =>
      request<FileReadResult>(`/api/servers/${serverId}/files/read?path=${encodeURIComponent(path)}`),

    search: (serverId: number, dirPath: string, q: string) =>
      request<FileSearchResult>(
        `/api/servers/${serverId}/files/search?path=${encodeURIComponent(dirPath)}&q=${encodeURIComponent(q)}`,
      ),

    write: (serverId: number, path: string, content: string, confirmed = false) =>
      request<{ ok: boolean; path: string }>(`/api/servers/${serverId}/files/write`, {
        method: 'POST',
        body: JSON.stringify({ path, content, confirmed }),
      }),

    mkdir: (serverId: number, path: string) =>
      request<{ ok: boolean; path: string }>(`/api/servers/${serverId}/files/mkdir`, {
        method: 'POST',
        body: JSON.stringify({ path }),
      }),

    delete: (serverId: number, path: string, confirmed = false) =>
      request<{ ok: boolean; path: string }>(`/api/servers/${serverId}/files/delete`, {
        method: 'POST',
        body: JSON.stringify({ path, confirmed }),
      }),

    rename: (serverId: number, from: string, to: string) =>
      request<{ ok: boolean; from: string; to: string }>(`/api/servers/${serverId}/files/rename`, {
        method: 'POST',
        body: JSON.stringify({ from, to }),
      }),

    copy: (serverId: number, from: string, to: string, confirmed = false) =>
      request<{ ok: boolean; from: string; to: string }>(`/api/servers/${serverId}/files/copy`, {
        method: 'POST',
        body: JSON.stringify({ from, to, confirmed }),
      }),
  },

  pushTokens: {
    register: (token: string, deviceId?: string) =>
      request<{ ok: boolean }>('/api/push-tokens', {
        method: 'POST',
        body: JSON.stringify({ token, deviceId }),
      }),
    unregister: (token: string) =>
      request<{ ok: boolean }>(`/api/push-tokens/${encodeURIComponent(token)}`, {
        method: 'DELETE',
      }),
    getPrefs: () =>
      request<{
        registered: boolean;
        alertServerDown: boolean;
        alertHighCpu: boolean;
        alertHighDisk: boolean;
        alertHighMemory: boolean;
        alertDeploySuccess: boolean;
        alertDeployFail: boolean;
        alertBackupSuccess: boolean;
        alertBackupFail: boolean;
        quietHoursEnabled: boolean;
        quietHoursStart: number;
        quietHoursEnd: number;
      }>('/api/push-tokens/prefs'),
    updatePrefs: (prefs: {
      alertServerDown?: boolean;
      alertHighCpu?: boolean;
      alertHighDisk?: boolean;
      alertHighMemory?: boolean;
      alertDeploySuccess?: boolean;
      alertDeployFail?: boolean;
      alertBackupSuccess?: boolean;
      alertBackupFail?: boolean;
      quietHoursEnabled?: boolean;
      quietHoursStart?: number;
      quietHoursEnd?: number;
    }) =>
      request<{ ok: boolean }>('/api/push-tokens/prefs/all', {
        method: 'PATCH',
        body: JSON.stringify(prefs),
      }),
  },

  conversations: {
    recent: () =>
      request<ConversationWithMessages | null>('/api/conversations/recent'),

    create: (title: string) =>
      request<Conversation>('/api/conversations', {
        method: 'POST',
        body: JSON.stringify({ title }),
      }),

    addMessage: (conversationId: number, role: 'user' | 'assistant', content: string) =>
      request<ConversationMessage>(`/api/conversations/${conversationId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ role, content }),
      }),

    delete: (id: number) =>
      request<void>(`/api/conversations/${id}`, { method: 'DELETE' }),
  },

  logs: {
    system: (serverId: number, params?: { lines?: number; unit?: string; since?: string }) => {
      const qs = new URLSearchParams();
      if (params?.lines) qs.set('lines', String(params.lines));
      if (params?.unit) qs.set('unit', params.unit);
      if (params?.since) qs.set('since', params.since);
      return request<LogResult>(`/api/servers/${serverId}/logs/system?${qs}`);
    },

    service: (serverId: number, name: string, params?: { lines?: number }) => {
      const qs = new URLSearchParams();
      if (params?.lines) qs.set('lines', String(params.lines));
      return request<LogResult>(
        `/api/servers/${serverId}/logs/service/${encodeURIComponent(name)}?${qs}`,
      );
    },

    docker: (serverId: number, containerId: string, params?: { lines?: number }) => {
      const qs = new URLSearchParams();
      if (params?.lines) qs.set('lines', String(params.lines));
      return request<LogResult>(
        `/api/servers/${serverId}/logs/docker/${encodeURIComponent(containerId)}?${qs}`,
      );
    },

    nginx: (serverId: number, params?: { type?: 'access' | 'error'; lines?: number }) => {
      const qs = new URLSearchParams();
      if (params?.type) qs.set('type', params.type);
      if (params?.lines) qs.set('lines', String(params.lines));
      return request<LogResult>(`/api/servers/${serverId}/logs/nginx?${qs}`);
    },

    vm: (serverId: number, vmName: string, params?: { lines?: number }) => {
      const qs = new URLSearchParams();
      if (params?.lines) qs.set('lines', String(params.lines));
      return request<LogResult>(
        `/api/servers/${serverId}/logs/vm/${encodeURIComponent(vmName)}?${qs}`,
      );
    },
  },
};
