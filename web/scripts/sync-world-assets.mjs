import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(webDir, "..");

const srcModelsDir = path.join(repoRoot, "world", "models");
const dstModelsDir = path.join(webDir, "public", "models");

const srcDracoDir = path.join(
  webDir,
  "node_modules",
  "three",
  "examples",
  "jsm",
  "libs",
  "draco",
  "gltf",
);
const dstDracoDir = path.join(webDir, "public", "draco");

function copyIfChanged(srcPath, dstPath) {
  const srcStat = fs.statSync(srcPath);
  if (fs.existsSync(dstPath)) {
    const dstStat = fs.statSync(dstPath);
    if (dstStat.size === srcStat.size && dstStat.mtimeMs >= srcStat.mtimeMs) {
      return false;
    }
  }
  fs.copyFileSync(srcPath, dstPath);
  return true;
}

function syncDirectory(srcDir, dstDir, filterFn, label) {
  if (!fs.existsSync(srcDir)) {
    if (fs.existsSync(dstDir) && fs.readdirSync(dstDir).filter(filterFn).length > 0) {
      console.log(`[sync-world-assets] ${label}: source not present, using existing ${dstDir}`);
      return { copied: 0, total: fs.readdirSync(dstDir).filter(filterFn).length };
    }
    throw new Error(`[sync-world-assets] Missing required source directory: ${srcDir}`);
  }

  fs.mkdirSync(dstDir, { recursive: true });
  const entries = fs.readdirSync(srcDir).filter(filterFn).sort();
  let copied = 0;
  for (const name of entries) {
    if (copyIfChanged(path.join(srcDir, name), path.join(dstDir, name))) {
      copied += 1;
    }
  }
  return { copied, total: entries.length };
}

const models = syncDirectory(
  srcModelsDir,
  dstModelsDir,
  (name) => name.endsWith(".glb"),
  "world models",
);
const draco = syncDirectory(
  srcDracoDir,
  dstDracoDir,
  (name) => name.endsWith(".js") || name.endsWith(".wasm"),
  "draco decoders",
);

console.log(
  `[sync-world-assets] models: ${models.total} total (${models.copied} copied), draco: ${draco.total} total (${draco.copied} copied)`,
);
