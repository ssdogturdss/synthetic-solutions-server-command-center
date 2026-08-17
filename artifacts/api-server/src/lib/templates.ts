/**
 * Curated self-hosted app template registry.
 *
 * Every template is a single-container Docker deployment that maps directly
 * onto the existing deploy pipeline — no Compose orchestration required.
 *
 * Adding a new template: add an entry to TEMPLATES and redeploy the API server.
 * No DB migration is needed; templates are static config.
 */

export interface TemplateEnvVar {
  key: string;
  label: string;
  description: string;
  required: boolean;
  /** Render as a password input on the mobile form */
  secret: boolean;
  default?: string;
}

/**
 * The UID/GID that must own the bind-mounted data directory on the host.
 * The agent chowns the directory to these IDs before starting the container so
 * non-root container users can write their data.
 * Only specify when the image's runtime user is not root (0:0).
 */
export interface DataOwner {
  uid: number;
  gid: number;
}

export interface AppTemplate {
  id: string;
  name: string;
  /** One-line value prop shown on the gallery card */
  tagline: string;
  /** Longer description shown on the deploy form */
  description: string;
  category: 'cms' | 'automation' | 'storage' | 'monitoring' | 'security' | 'dev' | 'productivity';
  /** Emoji used as the gallery card icon (no external image fetch required) */
  emoji: string;
  /** Accent colour for the card background tint */
  color: string;
  dockerImage: string;
  /** The port the container listens on internally */
  defaultPort: number;
  envVars: TemplateEnvVar[];
  /**
   * Default host path for persistent data. The agent mounts this as a bind
   * volume at `containerMountPath`. Use `/opt/data/<id>` by convention.
   */
  defaultDataDir: string;
  containerMountPath: string;
  /**
   * UID/GID to chown the data directory to before mounting.
   * Required when the container image runs as a non-root user.
   * Values come from the trusted template registry — never from user input.
   */
  dataOwner?: DataOwner;
  notes?: string;
}

export const TEMPLATES: AppTemplate[] = [
  // ── CMS ──────────────────────────────────────────────────────────────────────
  {
    id: "wordpress",
    name: "WordPress",
    tagline: "The world's most popular CMS",
    description:
      "Self-hosted blog, portfolio, or business website. Uses Bitnami's all-in-one image with a built-in SQLite option — or connect to an existing MySQL server.",
    category: "cms",
    emoji: "📝",
    color: "#21759B",
    dockerImage: "bitnami/wordpress:latest",
    defaultPort: 8080,
    envVars: [
      { key: "WORDPRESS_DATABASE_HOST", label: "MySQL Host", description: "Hostname or IP of your MySQL server (must be reachable from this server — not localhost)", required: true, secret: false },
      { key: "WORDPRESS_DATABASE_PORT_NUMBER", label: "MySQL Port", description: "MySQL port", required: false, secret: false, default: "3306" },
      { key: "WORDPRESS_DATABASE_NAME", label: "Database Name", description: "MySQL database name (must exist)", required: true, secret: false, default: "wordpress" },
      { key: "WORDPRESS_DATABASE_USER", label: "Database User", description: "MySQL username", required: true, secret: false, default: "wordpress" },
      { key: "WORDPRESS_DATABASE_PASSWORD", label: "Database Password", description: "MySQL password", required: true, secret: true },
      { key: "WORDPRESS_BLOG_NAME", label: "Site Name", description: "Title of your WordPress site", required: false, secret: false, default: "My WordPress Site" },
      { key: "WORDPRESS_USERNAME", label: "Admin Username", description: "WordPress admin login", required: false, secret: false, default: "admin" },
      { key: "WORDPRESS_PASSWORD", label: "Admin Password", description: "WordPress admin password", required: true, secret: true },
      { key: "WORDPRESS_EMAIL", label: "Admin Email", description: "Admin account email address", required: true, secret: false, default: "admin@example.com" },
    ],
    defaultDataDir: "/opt/data/wordpress",
    containerMountPath: "/bitnami/wordpress",
    dataOwner: { uid: 1001, gid: 1001 }, // bitnami user
    notes: "Requires an existing MySQL/MariaDB server reachable from this host (not 127.0.0.1 — that points inside the container). Create the database first: CREATE DATABASE wordpress; GRANT ALL ON wordpress.* TO 'wordpress'@'%' IDENTIFIED BY 'yourpassword';",
  },

  {
    id: "ghost",
    name: "Ghost",
    tagline: "Modern publishing platform",
    description:
      "Professional blogging and newsletter platform used by millions. Clean, fast, and SEO-optimised out of the box.",
    category: "cms",
    emoji: "👻",
    color: "#738A94",
    dockerImage: "ghost:5-alpine",
    defaultPort: 2368,
    envVars: [
      { key: "url", label: "Site URL", description: "Public URL where Ghost will be accessed (e.g. https://blog.example.com)", required: true, secret: false, default: "http://localhost:2368" },
      { key: "database__client", label: "Database Type", description: "Use sqlite3 for simple setups, mysql for production", required: false, secret: false, default: "sqlite3" },
      { key: "mail__transport", label: "Mail Transport", description: "SMTP transport for email", required: false, secret: false, default: "SMTP" },
    ],
    defaultDataDir: "/opt/data/ghost",
    containerMountPath: "/var/lib/ghost/content",
    dataOwner: { uid: 1000, gid: 1000 }, // node user
    notes: "SQLite works for personal blogs. Switch to MySQL for high-traffic sites.",
  },

  // ── Automation ────────────────────────────────────────────────────────────────
  {
    id: "n8n",
    name: "n8n",
    tagline: "Workflow automation with 400+ integrations",
    description:
      "Visual workflow builder for automating business processes. Connect APIs, databases, and services without code.",
    category: "automation",
    emoji: "⚡",
    color: "#FF6D5A",
    dockerImage: "n8nio/n8n:latest",
    defaultPort: 5678,
    envVars: [
      { key: "N8N_BASIC_AUTH_ACTIVE", label: "Enable Basic Auth", description: "Set to true to password-protect n8n", required: false, secret: false, default: "true" },
      { key: "N8N_BASIC_AUTH_USER", label: "Username", description: "Basic auth username", required: false, secret: false, default: "admin" },
      { key: "N8N_BASIC_AUTH_PASSWORD", label: "Password", description: "Basic auth password", required: true, secret: true },
      { key: "WEBHOOK_URL", label: "Webhook URL", description: "Public URL for incoming webhooks (e.g. https://n8n.example.com)", required: false, secret: false },
      { key: "N8N_ENCRYPTION_KEY", label: "Encryption Key", description: "32-char random key to encrypt credentials at rest", required: true, secret: true },
    ],
    defaultDataDir: "/opt/data/n8n",
    containerMountPath: "/home/node/.n8n",
    dataOwner: { uid: 1000, gid: 1000 }, // node user
  },

  // ── Storage ───────────────────────────────────────────────────────────────────
  {
    id: "nextcloud",
    name: "Nextcloud",
    tagline: "Self-hosted Google Drive alternative",
    description:
      "Files, photos, calendars, contacts, and video calls — all on your own server. Works with desktop and mobile sync clients.",
    category: "storage",
    emoji: "☁️",
    color: "#0082C9",
    dockerImage: "nextcloud:28-apache",
    defaultPort: 80,
    envVars: [
      { key: "NEXTCLOUD_ADMIN_USER", label: "Admin Username", description: "Nextcloud administrator login", required: true, secret: false, default: "admin" },
      { key: "NEXTCLOUD_ADMIN_PASSWORD", label: "Admin Password", description: "Administrator password", required: true, secret: true },
      { key: "NEXTCLOUD_TRUSTED_DOMAINS", label: "Trusted Domains", description: "Space-separated list of allowed hostnames", required: false, secret: false },
      { key: "SQLITE_DATABASE", label: "SQLite DB Path", description: "Use SQLite for simple installs (leave blank to use default)", required: false, secret: false },
    ],
    defaultDataDir: "/opt/data/nextcloud",
    containerMountPath: "/var/www/html",
    dataOwner: { uid: 33, gid: 33 }, // www-data
    notes: "For production use, configure an external PostgreSQL or MySQL database.",
  },

  // ── Monitoring ────────────────────────────────────────────────────────────────
  {
    id: "grafana",
    name: "Grafana",
    tagline: "Dashboards for any data source",
    description:
      "The open platform for observability. Beautiful dashboards for metrics, logs, and traces from Prometheus, InfluxDB, and 100+ more sources.",
    category: "monitoring",
    emoji: "📊",
    color: "#F46800",
    dockerImage: "grafana/grafana:latest",
    defaultPort: 3000,
    envVars: [
      { key: "GF_SECURITY_ADMIN_USER", label: "Admin Username", description: "Grafana admin login", required: false, secret: false, default: "admin" },
      { key: "GF_SECURITY_ADMIN_PASSWORD", label: "Admin Password", description: "Admin password (change immediately after first login)", required: true, secret: true },
      { key: "GF_SERVER_ROOT_URL", label: "Root URL", description: "Public URL for Grafana (e.g. https://grafana.example.com)", required: false, secret: false },
      { key: "GF_USERS_ALLOW_SIGN_UP", label: "Allow Sign-Up", description: "Allow users to register themselves", required: false, secret: false, default: "false" },
    ],
    defaultDataDir: "/opt/data/grafana",
    containerMountPath: "/var/lib/grafana",
    dataOwner: { uid: 472, gid: 472 }, // grafana user
  },

  {
    id: "uptime-kuma",
    name: "Uptime Kuma",
    tagline: "Self-hosted uptime monitoring",
    description:
      "Monitor websites, TCP ports, DNS, and Docker containers. Get alerts via Telegram, Slack, email, and 90+ notification services.",
    category: "monitoring",
    emoji: "🟢",
    color: "#5CDD8B",
    dockerImage: "louislam/uptime-kuma:1",
    defaultPort: 3001,
    envVars: [],
    defaultDataDir: "/opt/data/uptime-kuma",
    containerMountPath: "/app/data",
    dataOwner: { uid: 1000, gid: 1000 }, // node user
    notes: "No env vars required — configure everything through the web UI on first launch.",
  },

  // ── Security ──────────────────────────────────────────────────────────────────
  {
    id: "vaultwarden",
    name: "Vaultwarden",
    tagline: "Self-hosted Bitwarden-compatible password manager",
    description:
      "Unofficial Bitwarden server written in Rust. Works with all official Bitwarden clients — browser extensions, mobile apps, and desktop.",
    category: "security",
    emoji: "🔐",
    color: "#175DDC",
    dockerImage: "vaultwarden/server:latest",
    defaultPort: 80,
    envVars: [
      { key: "DOMAIN", label: "Domain", description: "Full public URL including scheme (e.g. https://vault.example.com). Required for WebAuthn and push notifications.", required: true, secret: false },
      { key: "ADMIN_TOKEN", label: "Admin Token", description: "Argon2 or bcrypt hash of your admin panel password. Leave blank to disable admin panel.", required: false, secret: true },
      { key: "SIGNUPS_ALLOWED", label: "Allow Signups", description: "Allow new user registrations", required: false, secret: false, default: "false" },
      { key: "INVITATION_ORG_NAME", label: "Organisation Name", description: "Org name shown in invitation emails", required: false, secret: false, default: "My Vault" },
    ],
    defaultDataDir: "/opt/data/vaultwarden",
    containerMountPath: "/data",
    dataOwner: { uid: 65534, gid: 65534 }, // nobody / nonroot
    notes: "Must be served over HTTPS for the Bitwarden clients to connect. Enable SSL when setting the domain.",
  },

  // ── Dev ───────────────────────────────────────────────────────────────────────
  {
    id: "gitea",
    name: "Gitea",
    tagline: "Lightweight self-hosted Git service",
    description:
      "GitHub-like Git hosting on your own server. Issues, pull requests, CI/CD via Gitea Actions, package registry, and more.",
    category: "dev",
    emoji: "🐙",
    color: "#609926",
    dockerImage: "gitea/gitea:latest",
    defaultPort: 3000,
    envVars: [
      { key: "GITEA__database__DB_TYPE", label: "Database Type", description: "sqlite3, mysql, or postgres", required: false, secret: false, default: "sqlite3" },
      { key: "GITEA__server__ROOT_URL", label: "Root URL", description: "Public URL (e.g. https://git.example.com/)", required: true, secret: false },
      { key: "GITEA__server__DOMAIN", label: "Domain", description: "Hostname for SSH clone URLs", required: false, secret: false },
      { key: "GITEA__service__DISABLE_REGISTRATION", label: "Disable Registration", description: "Prevent public user signups", required: false, secret: false, default: "true" },
    ],
    defaultDataDir: "/opt/data/gitea",
    containerMountPath: "/data",
    dataOwner: { uid: 1000, gid: 1000 }, // git user
  },
];

/** Fast O(1) lookup by id */
const TEMPLATE_MAP = new Map(TEMPLATES.map((t) => [t.id, t]));

export function getTemplate(id: string): AppTemplate | undefined {
  return TEMPLATE_MAP.get(id);
}

/** Returns the full template list (strip nothing — secrets are in envVar metadata, not values) */
export function listTemplates(): AppTemplate[] {
  return TEMPLATES;
}
