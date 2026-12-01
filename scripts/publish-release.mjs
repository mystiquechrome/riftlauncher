#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const API_BASE = (
  process.env.RIFT_API_URL || "https://rift-api-production.up.railway.app"
).replace(/\/+$/, "");

function parseArgs(argv) {
  const out = { notes: "", version: "", merge: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--notes" && argv[i + 1]) {
      out.notes = argv[++i];
    } else if (arg === "--version" && argv[i + 1]) {
      out.version = argv[++i];
    } else if (arg === "--merge") {
      out.merge = true;
    }
  }
  return out;
}

function readTauriVersion() {
  const confPath = path.join(ROOT, "src-tauri", "tauri.conf.json");
  const conf = JSON.parse(fs.readFileSync(confPath, "utf8"));
  return String(conf.version).replace(/^v/i, "");
}

function resolveSigningKeyPath() {
  const defaultPath = path.join(os.homedir(), ".tauri", "rift.key");
  if (fs.existsSync(defaultPath)) return defaultPath;
  return null;
}

function signArtifact(filePath) {
  const sigPath = `${filePath}.sig`;
  const keyPath = resolveSigningKeyPath();
  if (!keyPath && !process.env.TAURI_SIGNING_PRIVATE_KEY) {
    if (fs.existsSync(sigPath)) {
      return fs.readFileSync(sigPath, "utf8").trim();
    }
    throw new Error(`No signing key found to sign ${filePath}`);
  }

  const tauriBin = path.join(ROOT, "node_modules", ".bin", "tauri");
  const args = ["signer", "sign"];
  if (keyPath) {
    args.push("-f", keyPath, "-p", process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? "");
  }
  args.push(filePath);

  execFileSync(tauriBin, args, {
    cwd: ROOT,
    stdio: "pipe",
    env: {
      ...process.env,
      TAURI_SIGNING_PRIVATE_KEY_PASSWORD:
        process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? "",
    },
  });

  if (!fs.existsSync(sigPath)) {
    throw new Error(`Expected signature file at ${sigPath}`);
  }
  return fs.readFileSync(sigPath, "utf8").trim();
}

function resolveAdminToken() {
  if (process.env.RIFT_ADMIN_TOKEN?.trim()) {
    return process.env.RIFT_ADMIN_TOKEN.trim();
  }
  const railwayBin = [
    path.join(process.env.HOME || "", ".railway", "bin", "railway"),
    "railway",
  ].find((candidate) => candidate === "railway" || fs.existsSync(candidate));

  const raw = execFileSync(
    railwayBin,
    [
      "variable",
      "list",
      "--project",
      "17f13e98-953c-4ad8-bb62-48a72865db5d",
      "--environment",
      "production",
      "--service",
      "rift-api",
      "--json",
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        RAILWAY_CALLER: "skill:use-railway@1.7.0",
        RAILWAY_AGENT_SESSION: "railway-skill-rift-release-1",
      },
    }
  );
  const vars = JSON.parse(raw);
  const token = vars.ADMIN_TOKEN;
  if (!token) {
    throw new Error("ADMIN_TOKEN not found in Railway rift-api variables");
  }
  return token;
}

function findFirstMatch(dir, predicate) {
  if (!fs.existsSync(dir)) return null;
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isFile() && predicate(name)) {
      return full;
    }
  }
  return null;
}

async function uploadFile(adminToken, localPath, s3Key) {
  const presignRes = await fetch(
    `${API_BASE}/api/v1/admin/releases/presign-upload`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Admin-Token": adminToken,
      },
      body: JSON.stringify({ key: s3Key, expiresSecs: 1800 }),
    }
  );

  if (!presignRes.ok) {
    const text = await presignRes.text();
    throw new Error(
      `Presign failed for ${s3Key} (${presignRes.status}): ${text}`
    );
  }

  const { uploadUrl, downloadPath } = await presignRes.json();
  const data = fs.readFileSync(localPath);
  const mb = (data.length / (1024 * 1024)).toFixed(2);
  console.log(`Uploading ${path.basename(localPath)} (${mb} MB) -> ${s3Key}`);

  const putRes = await fetch(uploadUrl, {
    method: "PUT",
    body: data,
  });

  if (!putRes.ok) {
    const text = await putRes.text();
    throw new Error(`S3 PUT failed for ${s3Key} (${putRes.status}): ${text}`);
  }

  return `${API_BASE}${downloadPath}`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const version = (args.version || readTauriVersion()).replace(/^v/i, "");
  const notes = args.notes || `Rift Launcher v${version}`;
  const adminToken = resolveAdminToken();

  const platforms = {};
  const downloads = {};
  let uploadedCount = 0;

  // 1. macOS ARM64
  const macArmBundle = path.join(
    ROOT,
    "target",
    "aarch64-apple-darwin",
    "release",
    "bundle"
  );
  const macArmDmg = findFirstMatch(
    path.join(macArmBundle, "dmg"),
    (n) => n.endsWith(".dmg") && n.includes(version)
  );
  if (macArmDmg) {
    const url = await uploadFile(
      adminToken,
      macArmDmg,
      `releases/${version}/${path.basename(macArmDmg)}`
    );
    downloads.macos = url;
    downloads["darwin-aarch64"] = url;
    uploadedCount += 1;
  }

  const macArmTar = path.join(macArmBundle, "macos", "Rift.app.tar.gz");
  const macArmSig = `${macArmTar}.sig`;
  if (fs.existsSync(macArmTar) && fs.existsSync(macArmSig)) {
    const url = await uploadFile(
      adminToken,
      macArmTar,
      `releases/${version}/Rift_${version}_aarch64.app.tar.gz`
    );
    const signature = fs.readFileSync(macArmSig, "utf8").trim();
    platforms["darwin-aarch64"] = { url, signature };
    uploadedCount += 1;
  }

  // 2. macOS Intel (optional if built)
  const macX64Bundle = path.join(
    ROOT,
    "target",
    "x86_64-apple-darwin",
    "release",
    "bundle"
  );
  const macX64Dmg = findFirstMatch(
    path.join(macX64Bundle, "dmg"),
    (n) => n.endsWith(".dmg") && n.includes(version)
  );
  if (macX64Dmg) {
    const url = await uploadFile(
      adminToken,
      macX64Dmg,
      `releases/${version}/${path.basename(macX64Dmg)}`
    );
    downloads["darwin-x86_64"] = url;
    if (!downloads.macos) downloads.macos = url;
    uploadedCount += 1;
  }

  const macX64Tar = path.join(macX64Bundle, "macos", "Rift.app.tar.gz");
  const macX64Sig = `${macX64Tar}.sig`;
  if (fs.existsSync(macX64Tar) && fs.existsSync(macX64Sig)) {
    const url = await uploadFile(
      adminToken,
      macX64Tar,
      `releases/${version}/Rift_${version}_x64.app.tar.gz`
    );
    const signature = fs.readFileSync(macX64Sig, "utf8").trim();
    platforms["darwin-x86_64"] = { url, signature };
    uploadedCount += 1;
  }

  // 3. Windows x64: custom branded Rift-Setup.exe installer
  const customInstallerExe = path.join(
    ROOT,
    "installer",
    "target",
    "x86_64-pc-windows-msvc",
    "release",
    "rift-installer.exe"
  );
  if (fs.existsSync(customInstallerExe)) {
    const installerKey = `releases/${version}/Rift_${version}_x64-setup.exe`;
    const signature = signArtifact(customInstallerExe);
    const url = await uploadFile(adminToken, customInstallerExe, installerKey);
    downloads.windows = url;
    downloads["windows-x86_64"] = url;
    // Also expose signed /S-capable installer for legacy v0.1.0 Tauri updater clients
    platforms["windows-x86_64"] = { url, signature };
    uploadedCount += 1;
  }

  // 4. Windows x64: direct silent in-place updater payload (compressed Rift.exe only, NO setup.exe)
  const winLauncherExe = path.join(
    ROOT,
    "target",
    "x86_64-pc-windows-msvc",
    "release",
    "rift-launcher.exe"
  );
  if (fs.existsSync(winLauncherExe)) {
    const gzLocal = path.join(
      ROOT,
      "target",
      "x86_64-pc-windows-msvc",
      "release",
      `Rift_${version}_x64.exe.gz`
    );
    console.log(`Compressing ${path.basename(winLauncherExe)} -> ${path.basename(gzLocal)}`);
    const rawExe = fs.readFileSync(winLauncherExe);
    const compressed = zlib.gzipSync(rawExe, { level: 9 });
    fs.writeFileSync(gzLocal, compressed);

    const signature = signArtifact(gzLocal);
    const url = await uploadFile(
      adminToken,
      gzLocal,
      `releases/${version}/Rift_${version}_x64.exe.gz`
    );
    platforms["windows-direct-x86_64"] = { url, signature };
    uploadedCount += 1;
  }

  if (uploadedCount === 0) {
    throw new Error(`No release artifacts found for version ${version}`);
  }

  const pubRes = await fetch(`${API_BASE}/api/v1/admin/releases`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Admin-Token": adminToken,
    },
    body: JSON.stringify({
      version,
      notes,
      isLatest: true,
      merge: args.merge,
      platforms,
      downloads,
    }),
  });

  if (!pubRes.ok) {
    const text = await pubRes.text();
    throw new Error(`Publish failed (${pubRes.status}): ${text}`);
  }

  const published = await pubRes.json();
  console.log("\nPublished release successfully:");
  console.log(JSON.stringify(published, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
