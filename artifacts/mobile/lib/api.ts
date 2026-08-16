/**
 * Lightweight API client for Synthetic Solutions Command Center.
 * Wraps fetch with auth headers and JSON handling.
 */

let _baseUrl = '';
let _getToken: (() => string | null) | null = null;

export function setApiBaseUrl(url: string) {
  _baseUrl = url;
}

export function setApiTokenGetter(getter: () => string | null) {
  _getToken = getter;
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

async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const token = _getToken?.();
  const url = `${_baseUrl}${path}`;

  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers as Record<string, string> | undefined),
    },
  });

  if (!res.ok) {
    let body: unknown;
    try {
      body = await res.json();
    } catch {}
    const message =
      (body as { message?: string })?.message ?? `HTTP ${res.status}`;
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

export type AppStatus =
  | 'DEPLOYING'
  | 'RUNNING'
  | 'STOPPED'
  | 'FAILED'
  | 'BUILDING';

export interface Application {
  id: number;
  serverId: number;
  name: string;
  domain?: string | null;
  status: AppStatus;
  deploymentType: string;
  source?: Record<string, unknown> | null;
  containerName?: string | null;
  internalPort?: number | null;
  createdAt: string;
  updatedAt: string;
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

export type BackupStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'SUCCESS'
  | 'FAILED'
  | 'VERIFYING';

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

// ─── Auth endpoints ───────────────────────────────────────────────────────────

export const api = {
  auth: {
    register: (body: {
      email: string;
      username: string;
      password: string;
      displayName?: string;
    }) =>
      request<AuthResponse>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify(body),
      }),

    login: (body: { email: string; password: string }) =>
      request<AuthResponse>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(body),
      }),

    refresh: (refreshToken: string) =>
      request<TokenPair>('/api/auth/refresh', {
        method: 'POST',
        body: JSON.stringify({ refreshToken }),
      }),

    logout: (refreshToken?: string) =>
      request<{ ok: boolean }>('/api/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refreshToken }),
      }),

    me: () => request<User>('/api/auth/me'),
  },

  servers: {
    list: () => request<Server[]>('/api/servers'),
    get: (id: number) => request<Server>(`/api/servers/${id}`),
    create: (body: { name: string; host: string; port?: number }) =>
      request<ServerWithEnrollment>('/api/servers', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    delete: (id: number) =>
      request<void>(`/api/servers/${id}`, { method: 'DELETE' }),
    enroll: (body: { code: string }) =>
      request<{ agentToken: string; serverId: number }>('/api/servers/enroll', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  },

  vms: {
    list: (serverId: number) =>
      request<Vm[]>(`/api/servers/${serverId}/vms`),
    action: (
      serverId: number,
      id: number,
      action: 'start' | 'stop' | 'restart' | 'delete',
    ) =>
      request<{ ok: boolean }>(
        `/api/servers/${serverId}/vms/${id}/${action}`,
        { method: 'POST' },
      ),
  },

  applications: {
    list: (serverId: number) =>
      request<Application[]>(`/api/servers/${serverId}/applications`),
  },

  domains: {
    list: (serverId: number) =>
      request<Domain[]>(`/api/servers/${serverId}/domains`),
  },

  nginx: {
    list: (serverId: number) =>
      request<NginxRule[]>(`/api/servers/${serverId}/nginx-rules`),
  },

  backups: {
    list: (serverId: number) =>
      request<Backup[]>(`/api/servers/${serverId}/backups`),
    create: (
      serverId: number,
      body: { name: string; type: string; destinationType?: string },
    ) =>
      request<{ backup: Backup; jobId: number }>(
        `/api/servers/${serverId}/backups`,
        { method: 'POST', body: JSON.stringify(body) },
      ),
  },

  credentials: {
    list: () => request<Credential[]>('/api/credentials'),
    create: (body: { name: string; service: string; value: string }) =>
      request<Credential>('/api/credentials', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    delete: (id: number) =>
      request<void>(`/api/credentials/${id}`, { method: 'DELETE' }),
  },

  audit: {
    list: (params?: { limit?: number; serverId?: number }) => {
      const qs = new URLSearchParams();
      if (params?.limit) qs.set('limit', String(params.limit));
      if (params?.serverId) qs.set('serverId', String(params.serverId));
      return request<AuditEvent[]>(`/api/audit?${qs}`);
    },
  },
};
