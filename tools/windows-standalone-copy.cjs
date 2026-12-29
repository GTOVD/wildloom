"use strict";

// Next.js standalone output recreates pnpm links with fs.symlink. On Windows
// that requires Developer Mode or elevation and fails with EPERM. Keep the
// standalone tree relocatable: copy real package files into the mirrored
// standalone path, then point the original link location at that copy with a
// junction. Junctions do not need Developer Mode.

const fs = require("fs");
const fsp = fs.promises;
const path = require("path");

const PATCHED = Symbol.for("wildloom.windowsStandaloneCopy");
const pendingMapped = new Map();

function fallbackCodes(err) {
  return err && (err.code === "EPERM" || err.code === "EACCES");
}

function resolveLinkTarget(target, dest) {
  return path.isAbsolute(target) ? target : path.resolve(path.dirname(dest), target);
}

function findStandaloneRoot(dest) {
  const normalized = path.resolve(dest);
  const marker = `${path.sep}standalone${path.sep}`;
  const index = normalized.toLowerCase().lastIndexOf(marker.toLowerCase());
  if (index < 0) return null;
  return normalized.slice(0, index + marker.length - 1);
}

function findTracingRoot(standaloneRoot) {
  let current = path.dirname(standaloneRoot);
  for (let i = 0; i < 8; i += 1) {
    if (
      fs.existsSync(path.join(current, "pnpm-lock.yaml")) ||
      fs.existsSync(path.join(current, "pnpm-workspace.yaml"))
    ) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

function mapIntoStandalone(absPath, dest) {
  const standaloneRoot = findStandaloneRoot(dest);
  if (!standaloneRoot) return null;
  const tracingRoot = findTracingRoot(standaloneRoot);
  if (!tracingRoot) return null;
  const relative = path.relative(tracingRoot, absPath);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    return null;
  }
  return path.join(standaloneRoot, relative);
}

async function copyResolved(src, dest, seen) {
  const real = await fsp.realpath(src);
  const existing = seen.get(real);
  if (existing) {
    if (path.resolve(existing) === path.resolve(dest)) return;
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    const stat = await fsp.stat(real);
    if (stat.isDirectory() && process.platform === "win32") {
      try {
        await fsp.symlink(existing, dest, "junction");
        return;
      } catch (err) {
        if (err && err.code === "EEXIST") return;
      }
    }
    await copyResolved(existing, dest, new Map());
    return;
  }
  seen.set(real, dest);

  const stat = await fsp.stat(real);
  if (stat.isDirectory()) {
    await fsp.mkdir(dest, { recursive: true });
    const entries = await fsp.readdir(real);
    for (const name of entries) {
      await copyResolved(path.join(real, name), path.join(dest, name), seen);
    }
    return;
  }
  if (stat.isFile()) {
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.copyFile(real, dest);
  }
}

function copyResolvedSync(src, dest, seen) {
  const real = fs.realpathSync(src);
  const existing = seen.get(real);
  if (existing) {
    if (path.resolve(existing) === path.resolve(dest)) return;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const stat = fs.statSync(real);
    if (stat.isDirectory() && process.platform === "win32") {
      try {
        fs.symlinkSync(existing, dest, "junction");
        return;
      } catch (err) {
        if (err && err.code === "EEXIST") return;
      }
    }
    copyResolvedSync(existing, dest, new Map());
    return;
  }
  seen.set(real, dest);

  const stat = fs.statSync(real);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const name of fs.readdirSync(real)) {
      copyResolvedSync(path.join(real, name), path.join(dest, name), seen);
    }
    return;
  }
  if (stat.isFile()) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(real, dest);
  }
}

async function ensureMappedCopy(src, mapped) {
  const key = path.resolve(mapped);
  if (pendingMapped.has(key)) {
    await pendingMapped.get(key);
    return;
  }
  const job = (async () => {
    try {
      const stat = await fsp.lstat(mapped);
      if (stat.isFile()) return;
      await fsp.lstat(path.join(mapped, "package.json"));
      return;
    } catch {
      // Mapped package path is missing or incomplete; copy the real files.
    }
    await copyResolved(src, mapped, new Map());
  })();
  pendingMapped.set(key, job);
  try {
    await job;
  } finally {
    pendingMapped.delete(key);
  }
}

function ensureMappedCopySync(src, mapped) {
  try {
    const stat = fs.lstatSync(mapped);
    if (stat.isFile()) return;
    fs.lstatSync(path.join(mapped, "package.json"));
    return;
  } catch {
    // Mapped package path is missing or incomplete; copy the real files.
  }
  copyResolvedSync(src, mapped, new Map());
}

async function junctionOrCopy(target, dest) {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  if (process.platform === "win32") {
    const stat = await fsp.stat(target);
    if (stat.isDirectory()) {
      await fsp.symlink(path.resolve(target), dest, "junction");
      return;
    }
  }
  await copyResolved(target, dest, new Map());
}

function junctionOrCopySync(target, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (process.platform === "win32") {
    const stat = fs.statSync(target);
    if (stat.isDirectory()) {
      fs.symlinkSync(path.resolve(target), dest, "junction");
      return;
    }
  }
  copyResolvedSync(target, dest, new Map());
}

async function materializeLink(target, dest) {
  const src = resolveLinkTarget(target, dest);
  const mapped = mapIntoStandalone(src, dest);
  if (mapped && path.resolve(mapped) !== path.resolve(dest)) {
    await ensureMappedCopy(src, mapped);
    await junctionOrCopy(mapped, dest);
    return;
  }
  await copyResolved(src, dest, new Map());
}

function materializeLinkSync(target, dest) {
  const src = resolveLinkTarget(target, dest);
  const mapped = mapIntoStandalone(src, dest);
  if (mapped && path.resolve(mapped) !== path.resolve(dest)) {
    ensureMappedCopySync(src, mapped);
    junctionOrCopySync(mapped, dest);
    return;
  }
  copyResolvedSync(src, dest, new Map());
}

if (!fs[PATCHED]) {
  fs[PATCHED] = true;

  const origPromiseSymlink = fsp.symlink.bind(fsp);
  fsp.symlink = async function patchedPromiseSymlink(target, dest, type) {
    try {
      return await origPromiseSymlink(target, dest, type);
    } catch (err) {
      if (!fallbackCodes(err)) throw err;
      try {
        await fsp.lstat(dest);
        return;
      } catch {
        // Destination is missing; materialize a Windows-safe replacement.
      }
      await materializeLink(String(target), String(dest));
    }
  };

  const origSymlink = fs.symlink.bind(fs);
  fs.symlink = function patchedSymlink(target, dest, type, cb) {
    if (typeof type === "function") {
      cb = type;
      type = undefined;
    }
    origSymlink(target, dest, type, (err) => {
      if (!err) {
        cb(null);
        return;
      }
      if (!fallbackCodes(err)) {
        cb(err);
        return;
      }
      fs.lstat(dest, (statErr) => {
        if (!statErr) {
          cb(null);
          return;
        }
        materializeLink(String(target), String(dest)).then(
          () => cb(null),
          (copyErr) => cb(copyErr),
        );
      });
    });
  };

  const origSymlinkSync = fs.symlinkSync.bind(fs);
  fs.symlinkSync = function patchedSymlinkSync(target, dest, type) {
    try {
      return origSymlinkSync(target, dest, type);
    } catch (err) {
      if (!fallbackCodes(err)) throw err;
      try {
        fs.lstatSync(dest);
        return;
      } catch {
        // Destination is missing; materialize a Windows-safe replacement.
      }
      materializeLinkSync(String(target), String(dest));
    }
  };
}
