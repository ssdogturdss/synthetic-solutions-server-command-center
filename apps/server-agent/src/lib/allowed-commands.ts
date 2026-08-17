/**
 * Strict allowlist of commands the server agent may execute.
 * Any command NOT in this list is rejected at the runner level.
 *
 * Format: pattern string or RegExp matched against the full command string.
 * Uses prefix matching — the command must start with one of these prefixes.
 */

export const ALLOWED_COMMAND_PREFIXES: readonly string[] = [
  // System metrics
  "cat /proc/cpuinfo",
  "cat /proc/meminfo",
  "cat /proc/loadavg",
  "cat /proc/net/dev",
  "cat /proc/diskstats",
  "df -h",
  "df -k",
  "free -m",
  "free -b",
  "uptime",
  "uname -a",
  "hostname",
  "ip addr",
  "ip route",
  "lsb_release -a",
  // Process management
  "ps aux",
  "ps -ef",
  "kill -",
  // Service management (systemctl read-only)
  "systemctl status",
  "systemctl list-units",
  "systemctl is-active",
  // Service management (control - requires privileged helper)
  "systemctl start",
  "systemctl stop",
  "systemctl restart",
  "systemctl enable",
  "systemctl disable",
  // Journald logs (read-only)
  "journalctl",
  // Docker
  "docker ps",
  "docker images",
  "docker volume ls",
  "docker network ls",
  "docker stats",
  "docker inspect",
  "docker logs",
  "docker start",
  "docker stop",
  "docker restart",
  "docker rm",
  "docker rmi",
  "docker pull",
  "docker run",
  "docker build",
  "docker tag",
  "docker exec",
  "docker port",
  "docker rename",
  "docker-compose",
  "docker compose",
  // KVM/libvirt
  "virsh list",
  "virsh dominfo",
  "virsh start",
  "virsh shutdown",
  "virsh destroy",
  "virsh reboot",
  "virsh suspend",
  "virsh resume",
  "virsh snapshot-create-as",
  "virsh snapshot-list",
  "virsh snapshot-delete",
  "virsh snapshot-revert",
  "virsh autostart",
  "virsh clone",
  "virsh dumpxml",
  "virsh domstats",
  "virsh define",
  "virsh undefine",
  "virt-install",
  "qemu-img create",
  // NGINX
  "nginx -t",
  "nginx -s reload",
  "nginx -s stop",
  "systemctl start nginx",
  "systemctl stop nginx",
  "systemctl restart nginx",
  // Firewall
  "ufw status",
  "ufw allow",
  "ufw deny",
  "ufw delete",
  "ufw enable",
  "ufw disable",
  // SSL
  "certbot certonly",
  "certbot --nginx",
  "certbot renew",
  "certbot certificates",
  // Git
  "git clone",
  "git pull",
  "git checkout",
  "git fetch",
  "git log",
  // Node/Python version detection
  "node --version",
  "python3 --version",
  "python --version",
  "npm --version",
  // Disk/file info (read-only)
  "ls ",
  "ls -",
  "find ",
  "du -sh",
  "stat ",
  // Network
  "netstat -tlnp",
  "ss -tlnp",
  "curl --max-time",
  // Backup operations — narrowly scoped
  "tar -czf /var/backups/synthetic/",
  "tar -xzf /var/backups/synthetic/",
  "virsh snapshot-create-as",
  "docker export",
  "pg_dumpall",
] as const;

export function isCommandAllowed(command: string): boolean {
  const trimmed = command.trim();
  return ALLOWED_COMMAND_PREFIXES.some((prefix) =>
    trimmed.startsWith(prefix),
  );
}
