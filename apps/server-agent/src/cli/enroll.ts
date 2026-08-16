#!/usr/bin/env node
/**
 * synthetic-agent enroll
 *
 * Run on the Ubuntu server as root to generate a time-limited 6-digit
 * enrollment code that the mobile app uses to pair this server.
 *
 * Usage: sudo synthetic-agent enroll
 */

import { mkdir, writeFile, readFile, existsSync } from "fs";
import { promisify } from "util";
import crypto from "crypto";
import { join } from "path";

const mkdirAsync = promisify(mkdir);
const writeFileAsync = promisify(writeFile);
const readFileAsync = promisify(readFile);

const CONFIG_DIR = process.env.AGENT_CONFIG_DIR ?? "/etc/synthetic-agent";
const PENDING_ENROLLMENT_FILE = join(CONFIG_DIR, "pending-enrollment.json");
const TOKEN_FILE = join(CONFIG_DIR, "agent.token");

interface PendingEnrollment {
  code: string;
  codeHash: string;
  expiresAt: string;
  createdAt: string;
}

async function main() {
  console.log("\n╔══════════════════════════════════════════╗");
  console.log("║  Synthetic Solutions Server Agent        ║");
  console.log("║  Server Enrollment                       ║");
  console.log("╚══════════════════════════════════════════╝\n");

  if (process.getuid && process.getuid() !== 0) {
    console.error("❌ This command must be run as root: sudo synthetic-agent enroll");
    process.exit(1);
  }

  // Generate a 6-digit enrollment code
  const code = Math.floor(100000 + Math.random() * 900000).toString();
  const codeHash = crypto.createHash("sha256").update(code).digest("hex");
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

  const enrollment: PendingEnrollment = {
    code,
    codeHash,
    expiresAt: expiresAt.toISOString(),
    createdAt: new Date().toISOString(),
  };

  try {
    await mkdirAsync(CONFIG_DIR, { recursive: true, mode: 0o700 });
    await writeFileAsync(PENDING_ENROLLMENT_FILE, JSON.stringify(enrollment), {
      mode: 0o600,
    });
  } catch (err) {
    console.error("❌ Failed to write enrollment file:", err);
    process.exit(1);
  }

  console.log("╔══════════════════════════════════════════╗");
  console.log("║           ENROLLMENT CODE                ║");
  console.log("║                                          ║");
  console.log(`║          ►  ${code}  ◄               ║`);
  console.log("║                                          ║");
  console.log(`║  Expires in: 10 minutes                  ║`);
  console.log(`║  Expires at: ${expiresAt.toLocaleTimeString()}                  ║`);
  console.log("╚══════════════════════════════════════════╝\n");
  console.log("Enter this code in the Synthetic Solutions mobile app");
  console.log("under: Add Server → Enter Enrollment Code\n");
  console.log("⚠  This code expires in 10 minutes and can only be used once.\n");
}

main().catch((err) => {
  console.error("Enrollment failed:", err);
  process.exit(1);
});
