// The Kent update engine: discover, verify, stage, check, back up, write, roll
// back. It lives in kent-updater, which is not part of the manifest it installs;
// a broken Kent release therefore cannot take the repair path down with it.

import { appHome, exec, readTextFile, writeTextFile, setShared, updates, window, notify } from "herdr";
import * as fs from "fs/promises";
import { bootstrapPath, canonicalText, compareVersions, managedPath, sha256Hex, utf8Length, validVersion, validateManifest } from "./core.js";

export const REPO = "bioShaun/herdr-kent";
export const REF = "main";
const MANIFEST = "manifest.json";
const LOCAL_MANIFEST = "kent-version.json";
const STAGING = "data/kent-update";
const USER_AGENT = "Kent-Updater";

const homePath = (path) => `${appHome().replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\..+$/, "") + "-" + Math.floor(Math.random() * 1000);

const REQUEST_TIMEOUT_MS = 15000;

// The mod shell's fetch rejects an AbortSignal option, so cancellation has to
// come from the view's cx.timer. The underlying request may still finish; its
// result is ignored once this race has failed. A plain timeout cannot stop a
// host call that never settles, but the window's watchdog lets the person
// leave that state.
function withTimeout(promise, timeout, ms = REQUEST_TIMEOUT_MS, message = null) {
  if (typeof timeout !== "function") return promise;
  return Promise.race([
    promise,
    timeout(ms).then(() => {
      throw new Error(message ?? `GitHub did not answer within ${ms / 1000}s. Check the network and try again.`);
    }),
  ]);
}

// The view owns the flag so a click can stop the work between two files. The
// install checks it before each write, so a cancellation cannot leave a
// half-installed release behind.
function ensureActive(control) {
  if (control?.cancelled) throw new Error("Update cancelled.");
}

async function getText(url, timeout = null) {
  const res = await withTimeout(fetch(url, {
    headers: { "User-Agent": USER_AGENT, "Accept": "application/vnd.github+json" },
  }), timeout);
  if (!res.ok) throw new Error(`HTTP ${res.status} while fetching ${url}`);
  return res.text();
}

const rawUrl = (path, ref, cacheBust) =>
  `https://raw.githubusercontent.com/${REPO}/${ref}/${path}${cacheBust ? `?t=${Date.now()}` : ""}`;
const contentsUrl = (path, ref) =>
  `https://api.github.com/repos/${REPO}/contents/${path}?ref=${ref}`;

const getRawText = (path, ref, timeout, cacheBust = true) => getText(rawUrl(path, ref, cacheBust), timeout);

// raw.githubusercontent.com is unreachable on some networks. The contents API
// on api.github.com serves the same bytes with the raw media type, so it is the
// fallback (and, once it answers, the preferred transport for the whole install).
async function getApiText(path, ref, timeout = null) {
  const url = contentsUrl(path, ref);
  const res = await withTimeout(fetch(url, {
    headers: { "User-Agent": USER_AGENT, "Accept": "application/vnd.github.raw+json" },
  }), timeout);
  if (!res.ok) throw new Error(`HTTP ${res.status} while fetching ${url}`);
  return res.text();
}

async function getFileText(path, ref, viaApi, timeout) {
  if (viaApi) {
    try { return await getApiText(path, ref, timeout); }
    catch { return await getRawText(path, ref, timeout); }
  }
  try { return await getRawText(path, ref, timeout); }
  catch { return await getApiText(path, ref, timeout); }
}

function parseManifest(raw, ref) {
  let manifest;
  try {
    manifest = JSON.parse(raw);
  } catch (error) {
    throw new Error(`manifest.json is not valid JSON: ${error?.message ?? error}`);
  }
  const problems = validateManifest(manifest);
  if (problems.length) throw new Error(`manifest.json is invalid:\n  ${problems.join("\n  ")}`);
  return { manifest, raw, ref, sha256: sha256Hex(raw) };
}

async function readManifestAt(ref, cacheBust, timeout = null) {
  return parseManifest(await getRawText(MANIFEST, ref, timeout, cacheBust), ref);
}

async function readManifestViaApi(ref, timeout = null) {
  return parseManifest(await getApiText(MANIFEST, ref, timeout), ref);
}

// Read the manifest at the commit named by the branch first: a raw main URL can
// be a CDN-cached copy from before the release. Prefer api.github.com (reachable
// where raw.githubusercontent.com is blocked); fall back to raw when the API is
// rate-limited or unreachable. `viaApi` tells the install which transport to use.
export async function fetchRemoteManifest(timeout = null) {
  let ref = REF;
  try {
    const response = await withTimeout(fetch(`https://api.github.com/repos/${REPO}/commits/${REF}`, {
      headers: { "User-Agent": USER_AGENT, "Accept": "application/vnd.github+json" },
    }), timeout);
    if (response.ok) {
      const data = await response.json().catch(() => null);
      if (data?.sha) ref = String(data.sha);
    }
  } catch {
    ref = REF;
  }
  if (ref !== REF) {
    try { return { ...(await readManifestViaApi(ref, timeout)), viaApi: true }; } catch {}
    try { return { ...(await readManifestAt(ref, false, timeout)), viaApi: false }; } catch {}
  }
  try { return { ...(await readManifestViaApi(REF, timeout)), viaApi: true }; } catch {}
  return { ...(await readManifestAt(REF, true, timeout)), viaApi: false };
}

export async function readLocalManifest() {
  const raw = await readTextFile(homePath(LOCAL_MANIFEST)).catch(() => null);
  if (!raw) return { manifest: { version: "0.0.0", files: [], deleted: [] }, raw: null };
  try {
    const manifest = JSON.parse(raw);
    if (manifest && typeof manifest === "object") return { manifest, raw };
  } catch {}
  return { manifest: { version: "0.0.0", files: [], deleted: [] }, raw, malformed: true };
}

function appVersion() {
  try {
    return String(updates()?.app?.version ?? "");
  } catch {
    return "";
  }
}

export async function checkForUpdate(timeout = null) {
  const local = await readLocalManifest();
  let remote;
  try {
    remote = await fetchRemoteManifest(timeout);
  } catch (error) {
    const info = {
      status: "error",
      error: String(error?.message ?? error),
      currentVersion: local.manifest.version ?? "0.0.0",
      checkedAt: Date.now(),
    };
    setShared("kent.update", info);
    return { info, remote: null };
  }

  const latest = remote.manifest.version;
  const current = local.manifest.version ?? "0.0.0";
  const newer = compareVersions(latest, current) > 0;
  const minHerdr = remote.manifest.minHerdr ?? null;
  const currentApp = appVersion();
  const compatible = !minHerdr || !currentApp || compareVersions(currentApp, minHerdr) >= 0;
  const status = newer ? (compatible ? "available" : "unsupported") : "current";
  const bootstrapLatest = validVersion(remote.manifest.bootstrap?.version) ? remote.manifest.bootstrap.version : null;
  const bootstrapCurrent = validVersion(local.manifest?.bootstrap?.version) ? local.manifest.bootstrap.version : "0.0.0";
  const info = {
    status,
    version: latest,
    currentVersion: current,
    notes: String(remote.manifest.notes ?? ""),
    minHerdr,
    appVersion: currentApp,
    bootstrapVersion: bootstrapLatest,
    bootstrapUpdate: Boolean(bootstrapLatest) && compareVersions(bootstrapLatest, bootstrapCurrent) > 0,
    checkedAt: Date.now(),
  };
  setShared("kent.update", info);
  return { info, remote };
}

function psQuote(value) {
  return String(value).replace(/'/g, "''");
}

async function runHerdrCheck(modDir, stageRoot, session, timeout) {
  const limit = 60000;
  if (window()?.platform === "windows") {
    const command = `$env:HERDR_APP_HOME='${psQuote(stageRoot)}'; $env:HC_SESSION='${session}'; & herdr-app check '${psQuote(modDir)}'`;
    return withTimeout(exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", command], { timeout: limit }), timeout, limit + 5000, "herdr-app check did not finish in 60s.");
  }
  return withTimeout(
    exec(
      "sh",
      ["-c", 'HERDR_APP_HOME="$1" HC_SESSION="$2" herdr-app check "$3"', "sh", stageRoot, session, modDir],
      { timeout: limit },
    ),
    timeout,
    limit + 5000,
    "herdr-app check did not finish in 60s.",
  );
}

async function stopStagedCore(stageRoot, session, timeout) {
  const limit = 15000;
  try {
    if (window()?.platform === "windows") {
      const command = `$env:HERDR_APP_HOME='${psQuote(stageRoot)}'; $env:HC_SESSION='${session}'; & hc server stop`;
      await withTimeout(
        exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", command], { timeout: limit }),
        timeout, limit + 2000, "hc server stop did not finish in 15s.",
      );
    } else {
      await withTimeout(
        exec("sh", ["-c", 'HERDR_APP_HOME="$1" HC_SESSION="$2" hc server stop', "sh", stageRoot, session], { timeout: limit }),
        timeout, limit + 2000, "hc server stop did not finish in 15s.",
      );
    }
  } catch {
    // The check already passed or failed; a leftover one-shot core is not fatal.
  }
}

async function checkStagedMods(stageRoot, mods, log, timeout, control) {
  const sessions = [];
  let done = 0;
  try {
    // The mods are independent read-only checks; run them at once so the
    // stage gate costs one check's wall time, not one per mod.
    await Promise.all(mods.map(async (mod) => {
      ensureActive(control);
      const session = `kent-update-${Date.now()}-${Math.floor(Math.random() * 1000000)}`;
      sessions.push(session);
      log(`Checking staged mods/${mod}...`, { phase: "stage", current: done, total: mods.length });
      const result = await runHerdrCheck(`${stageRoot}/mods/${mod}`, stageRoot, session, timeout).catch((error) => {
        throw new Error(`could not run herdr-app check: ${error?.message ?? error}`);
      });
      ensureActive(control);
      if (result.code !== 0) {
        const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
        throw new Error(`staged mods/${mod} failed herdr-app check${output ? `:\n${output}` : ""}`);
      }
      done += 1;
      log(`Staged mods/${mod} passed.`, { phase: "stage", current: done, total: mods.length });
    }));
  } finally {
    for (const session of sessions) await stopStagedCore(stageRoot, session, timeout);
  }
}

// The mod shell's fs/promises shim has no access() (and Node has no exists()),
// so ask the directory itself: a plain file or a missing path lands in the
// unlink branch, where a missing path is a successful no-op.
async function removePath(path) {
  let entries;
  try {
    entries = await fs.readdir(path, { withFileTypes: true });
  } catch {
    await fs.unlink(path).catch(() => {});
    return;
  }
  for (const entry of entries) {
    const child = `${path}/${entry.name}`;
    if (entry.isDirectory()) await removePath(child);
    else await fs.unlink(child).catch(() => {});
  }
  await fs.rmdir(path).catch(() => {});
}

async function writeBackup(backupDir, path, content) {
  const target = `${backupDir}/${path}`;
  await fs.mkdir(target.slice(0, target.lastIndexOf("/")), { recursive: true });
  await fs.writeFile(target, content);
}

async function restore(path, old) {
  const full = homePath(path);
  const current = await readTextFile(full).catch(() => null);
  if (old === null || old === undefined) {
    await removePath(full);
    return;
  }
  try {
    await writeTextFile(full, old, current);
  } catch {
    // A rollback must land even if another writer moved the file: write past CAS.
    await fs.mkdir(full.slice(0, full.lastIndexOf("/")), { recursive: true });
    await fs.writeFile(full, old);
  }
}

async function writeManaged(path, content, old) {
  await writeTextFile(homePath(path), content, old ?? null);
}

export async function installUpdate(remote, log = () => {}, timeout = null, control = null) {
  ensureActive(control);
  const manifest = remote?.manifest;
  const problems = validateManifest(manifest);
  if (problems.length) throw new Error(`manifest.json is invalid:\n  ${problems.join("\n  ")}`);
  // A local read that never settles is the one stall the progress line cannot
  // explain, so bound it like a request: the file is tiny and local.
  const local = await withTimeout(readLocalManifest(), timeout, REQUEST_TIMEOUT_MS, "Reading kent-version.json did not finish in 15s.");
  log("Preparing the update...", { phase: "prepare", current: 0, total: 1 });
  const oldFiles = new Map();

  // The updater's own files are replaced only when the release ships a newer
  // bootstrap than the installed marker records. An updater that predates this
  // section never reaches here with one, so it keeps repairing Kent with the
  // code it was installed with.
  const installedBootstrap = validVersion(local.manifest?.bootstrap?.version) ? local.manifest.bootstrap.version : "0.0.0";
  const bootstrap = manifest.bootstrap && compareVersions(manifest.bootstrap.version, installedBootstrap) > 0
    ? manifest.bootstrap.files
    : [];
  const entries = [...manifest.files, ...bootstrap];
  const bootstrapPaths = new Set(bootstrap.map((entry) => entry.path));

  const union = new Set([
    ...entries.map((entry) => entry.path),
    ...(manifest.deleted ?? []),
    ...(Array.isArray(local.manifest.files) ? local.manifest.files.map((entry) => entry.path) : []),
  ]);
  // The old bytes are only needed for backup and CAS at write time, so read
  // them beside the download instead of holding up the first byte.
  const prepOld = (async () => {
    for (const path of union) {
      ensureActive(control);
      if (!managedPath(path) && !bootstrapPath(path)) continue;
      const old = await withTimeout(
        readTextFile(homePath(path)).catch(() => null),
        timeout, REQUEST_TIMEOUT_MS, `Reading ${path} did not finish in 15s.`,
      );
      oldFiles.set(path, old);
    }
  })();

  const totalFiles = entries.length;
  // Progress is weighted by bytes, not files: main.js is a hundred times the
  // size of mod.json, so file counting would sprint through the small files
  // and then look stuck on the big one.
  const totalBytes = entries.reduce((sum, entry) => sum + entry.size, 0) || 1;
  let bytesDone = 0;
  let filesDone = 0;
  log(`Downloading ${totalFiles} files from ${String(remote.ref).slice(0, 8)}...`, { phase: "download", current: 0, total: totalBytes, file: 0, files: totalFiles });
  const nextFiles = new Map();
  // A small worker pool: one file at a time makes the download most of the
  // install, while eleven parallel requests would be rude to raw.githubusercontent.
  const downloadOne = async (entry) => {
    ensureActive(control);
    const content = canonicalText(await getFileText(entry.path, remote.ref, remote.viaApi, timeout));
    ensureActive(control);
    if (sha256Hex(content) !== entry.sha256) throw new Error(`${entry.path}: SHA-256 does not match the manifest`);
    if (utf8Length(content) !== entry.size) throw new Error(`${entry.path}: size does not match the manifest`);
    nextFiles.set(entry.path, content);
    bytesDone += entry.size;
    filesDone += 1;
    log(`Downloaded ${entry.path} (${filesDone}/${totalFiles}).`, { phase: "download", current: bytesDone, total: totalBytes, file: filesDone, files: totalFiles });
  };
  const queue = [...entries];
  const downloading = Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
    while (queue.length) {
      ensureActive(control);
      const entry = queue.shift();
      if (!entry) break;
      await downloadOne(entry);
    }
  }));
  await Promise.all([prepOld, downloading]);
  ensureActive(control);
  log(`Verified ${nextFiles.size} files.`, { phase: "verify", current: totalFiles, total: totalFiles });

  try {
    JSON.parse(nextFiles.get("layouts/kent.json"));
  } catch (error) {
    throw new Error(`layouts/kent.json is not valid JSON: ${error?.message ?? error}`);
  }

  const stagedMods = ["kent", "kent-agents"];
  if (bootstrap.length) stagedMods.push("kent-updater");
  const stageRoot = homePath(`${STAGING}/staging-${stamp()}`);
  await fs.mkdir(stageRoot, { recursive: true });
  try {
    for (const [path, content] of nextFiles) {
      if (!path.startsWith("mods/")) continue;
      const target = `${stageRoot}/${path}`;
      await fs.mkdir(target.slice(0, target.lastIndexOf("/")), { recursive: true });
      await fs.writeFile(target, content);
    }
    log("Checking the staged mods...", { phase: "stage", current: 0, total: stagedMods.length });
    ensureActive(control);
    await checkStagedMods(stageRoot, stagedMods, log, timeout, control);
    ensureActive(control);
    log("Staged mods check passed.", { phase: "stage", current: stagedMods.length, total: stagedMods.length });
  } finally {
    await removePath(stageRoot).catch(() => {});
  }

  ensureActive(control);
  const backupDir = homePath(`kent-backup-${stamp()}`);
  log("Backing up the installed files...", { phase: "write", current: 0, total: 2 });
  for (const [path, old] of oldFiles) {
    ensureActive(control);
    if (old !== null && old !== undefined) await writeBackup(backupDir, path, old);
  }
  if (local.raw !== null && local.raw !== undefined) await writeBackup(backupDir, LOCAL_MANIFEST, local.raw);
  ensureActive(control);
  log(`Backed up the installed files to ${backupDir}.`, { phase: "write", current: 1, total: 2 });

  const written = [];
  const removed = [];
  log("Writing the new files...", { phase: "write", current: 1, total: 2 });
  try {
    for (const [path, content] of nextFiles) {
      ensureActive(control);
      if (!path.startsWith("mods/") || bootstrapPaths.has(path)) continue;
      await writeManaged(path, content, oldFiles.get(path));
      written.push(path);
    }
    for (const path of manifest.deleted ?? []) {
      ensureActive(control);
      if (!managedPath(path)) continue;
      await removePath(homePath(path));
      removed.push(path);
    }
    for (const [path, content] of nextFiles) {
      ensureActive(control);
      if (!path.startsWith("layouts/")) continue;
      await writeManaged(path, content, oldFiles.get(path));
      written.push(path);
    }
    // The updater's own files go after everything else they repair: if the
    // write fails here, the rollback below still has the old bootstrap in the
    // backup directory and in memory.
    for (const [path, content] of nextFiles) {
      ensureActive(control);
      if (!bootstrapPaths.has(path)) continue;
      await writeManaged(path, content, oldFiles.get(path));
      written.push(path);
    }
    ensureActive(control);
    // The version marker goes last: a half-finished update must keep asking to
    // be retried, not claim it is already current.
    const installed = {
      ...manifest,
      installedAt: Date.now(),
      manifestSha256: remote.sha256 ?? sha256Hex(remote.raw ?? ""),
    };
    const localText = JSON.stringify(installed, null, 2) + "\n";
    await writeTextFile(homePath(LOCAL_MANIFEST), localText, local.raw ?? null);
    written.push(LOCAL_MANIFEST);
  } catch (error) {
    for (const path of written.reverse()) await restore(path, oldFiles.get(path)).catch(() => {});
    for (const path of removed.reverse()) {
      const old = oldFiles.get(path);
      if (old !== null && old !== undefined) await restore(path, old).catch(() => {});
    }
    if (local.raw === null || local.raw === undefined) await removePath(homePath(LOCAL_MANIFEST)).catch(() => {});
    else await restore(LOCAL_MANIFEST, local.raw).catch(() => {});
    throw new Error(`update failed and was rolled back: ${error?.message ?? error}\nBackup: ${backupDir}`);
  }

  const info = {
    status: "current",
    version: manifest.version,
    currentVersion: manifest.version,
    notes: String(manifest.notes ?? ""),
    bootstrapVersion: manifest.bootstrap?.version ?? null,
    checkedAt: Date.now(),
  };
  setShared("kent.update", info);
  setShared("kent.dismissed-version", manifest.version);
  setShared("kent.notified-version", manifest.version);
  setShared("kent.last-install", { version: manifest.version, at: Date.now(), backupDir });
  notify({
    title: "Kent updated",
    body: `Kent ${manifest.version} is installed. Herdr reloads the layout in place.`,
    level: "success",
    timeout: 8000,
  });
  log(`Updated to ${manifest.version}. Backup: ${backupDir}`, { phase: "done", current: 1, total: 1 });
  return {
    ok: true,
    version: manifest.version,
    backupDir,
    changed: written.length,
    removed: removed.length,
    bootstrap: bootstrap.length ? manifest.bootstrap.version : null,
  };
}
