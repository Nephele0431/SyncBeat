import fs from 'node:fs';
import path from 'node:path';
import type { BuiltinOverlaySkin, OverlaySkinMod, OverlaySkinModTokens } from '../src/types.ts';
import { extractZipEntries } from './zipUtil.ts';

const VALID_MOD_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{1,47}$/;
const VALID_LAYOUTS = new Set<BuiltinOverlaySkin>(['glass', 'minimal', 'vinyl', 'video']);
const MAX_MANIFEST_BYTES = 32 * 1024;
const MAX_CSS_BYTES = 64 * 1024;
const MAX_ZIP_UPLOAD_BYTES = 2 * 1024 * 1024;
const TEMPLATE_FOLDER_NAME = '_template-custom-skin';

function getDataDir(): string {
  return process.env.SYNCBEAT_DATA_DIR
    ? path.resolve(process.env.SYNCBEAT_DATA_DIR)
    : path.resolve(process.cwd(), 'data');
}

export function getUserSkinModsDir(): string {
  return path.resolve(getDataDir(), 'skin-mods');
}

export function getBuiltinSkinModsDir(): string {
  if (process.env.SYNCBEAT_BUILTIN_SKIN_MODS_DIR) {
    const envDir = path.resolve(process.env.SYNCBEAT_BUILTIN_SKIN_MODS_DIR);
    if (fs.existsSync(envDir)) return envDir;
  }
  // When bundled into dist-server/server.cjs, __dirname is <pkg>/dist-server
  const fromBundle =
    typeof __dirname !== 'undefined' ? path.resolve(__dirname, '..', 'skin-mods') : '';
  if (fromBundle && fs.existsSync(fromBundle)) {
    return fromBundle;
  }
  return path.resolve(process.cwd(), 'skin-mods');
}

function sanitizeTokenValue(value: unknown, maxLen = 280): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().slice(0, maxLen);
  if (!trimmed) return undefined;
  // Block CSS injection vectors inside custom property values
  if (/[<>{};]|url\s*\(|expression\s*\(|javascript:/i.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

function sanitizeCssNumber(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function sanitizeModCss(rawCss: string): string {
  const sliced = rawCss.slice(0, MAX_CSS_BYTES);
  return sliced
    .replace(/<\/style/gi, '')
    .replace(/@import\b[^;]*;?/gi, '')
    .replace(/@charset\b[^;]*;?/gi, '')
    .replace(/expression\s*\([^)]*\)/gi, '')
    .replace(/javascript\s*:/gi, '')
    .replace(/vbscript\s*:/gi, '')
    .replace(/data\s*:\s*text\/html/gi, '')
    .replace(/behavior\s*:[^;{}]+;?/gi, '')
    .replace(/-moz-binding\s*:[^;{}]+;?/gi, '')
    .trim();
}

function copyFileIfMissing(src: string, dest: string): void {
  if (fs.existsSync(src) && !fs.existsSync(dest)) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

export function ensureUserSkinModsFolder(): string {
  const userDir = getUserSkinModsDir();
  const builtinDir = getBuiltinSkinModsDir();
  try {
    if (!fs.existsSync(userDir)) {
      fs.mkdirSync(userDir, { recursive: true });
    }

    // Always seed README.md (and refresh it if missing or empty)
    const builtinReadme = path.join(builtinDir, 'README.md');
    const readmeDest = path.join(userDir, 'README.md');
    if (fs.existsSync(builtinReadme)) {
      if (!fs.existsSync(readmeDest)) {
        fs.copyFileSync(builtinReadme, readmeDest);
      } else {
        // Refresh guide if it was an older short version
        const existingStat = fs.statSync(readmeDest);
        const builtinStat = fs.statSync(builtinReadme);
        if (existingStat.size < builtinStat.size) {
          fs.copyFileSync(builtinReadme, readmeDest);
        }
      }
    }

    // Seed _template-custom-skin/ so users immediately see an editable reference template
    const templateSrcDir = path.join(builtinDir, TEMPLATE_FOLDER_NAME);
    const templateDestDir = path.join(userDir, TEMPLATE_FOLDER_NAME);
    if (fs.existsSync(templateSrcDir)) {
      fs.mkdirSync(templateDestDir, { recursive: true });
      copyFileIfMissing(
        path.join(templateSrcDir, 'manifest.json'),
        path.join(templateDestDir, 'manifest.json'),
      );
      copyFileIfMissing(
        path.join(templateSrcDir, 'skin.css'),
        path.join(templateDestDir, 'skin.css'),
      );
    }
  } catch {
    // non-fatal if directory is read-only
  }
  return userDir;
}

function parseModManifest(
  rawManifest: Record<string, unknown>,
  fallbackId: string,
  customCss: string | undefined,
  sourceDir: 'builtin' | 'user',
): OverlaySkinMod {
  const rawId = typeof rawManifest.id === 'string' ? rawManifest.id.trim() : fallbackId;
  const id = VALID_MOD_ID.test(rawId) ? rawId : fallbackId;
  const name =
    typeof rawManifest.name === 'string' && rawManifest.name.trim()
      ? rawManifest.name.trim().slice(0, 40)
      : id;
  const version =
    typeof rawManifest.version === 'string' && rawManifest.version.trim()
      ? rawManifest.version.trim().slice(0, 16)
      : '1.0.0';
  const author =
    typeof rawManifest.author === 'string' && rawManifest.author.trim()
      ? rawManifest.author.trim().slice(0, 32)
      : '自定义作者';
  const description =
    typeof rawManifest.description === 'string'
      ? rawManifest.description.trim().slice(0, 140)
      : '';
  const rawLayout = String(rawManifest.baseLayout || 'glass') as BuiltinOverlaySkin;
  const baseLayout: BuiltinOverlaySkin = VALID_LAYOUTS.has(rawLayout) ? rawLayout : 'glass';
  const previewSwatch = sanitizeTokenValue(rawManifest.previewSwatch, 64) || '#a855f7';

  const rawTokens =
    rawManifest.tokens && typeof rawManifest.tokens === 'object'
      ? (rawManifest.tokens as Record<string, unknown>)
      : {};
  const tokens: OverlaySkinModTokens = {
    surfaceBg: sanitizeTokenValue(rawTokens.surfaceBg),
    borderColor: sanitizeTokenValue(rawTokens.borderColor, 120),
    textPrimary: sanitizeTokenValue(rawTokens.textPrimary, 80),
    textSecondary: sanitizeTokenValue(rawTokens.textSecondary, 80),
    textMuted: sanitizeTokenValue(rawTokens.textMuted, 80),
    dividerColor: sanitizeTokenValue(rawTokens.dividerColor, 120),
    progressTrackBg: sanitizeTokenValue(rawTokens.progressTrackBg, 120),
    accentColor: sanitizeTokenValue(rawTokens.accentColor, 80),
    blurPx: sanitizeCssNumber(rawTokens.blurPx, 0, 48),
    borderRadiusPx: sanitizeCssNumber(rawTokens.borderRadiusPx, 0, 40),
    boxShadow: sanitizeTokenValue(rawTokens.boxShadow, 260),
  };

  return {
    id,
    name,
    version,
    author,
    description,
    baseLayout,
    previewSwatch,
    tokens,
    customCss,
    sourceDir,
  };
}

function loadModsFromDirectory(
  rootDir: string,
  sourceDir: 'builtin' | 'user',
): OverlaySkinMod[] {
  const found: OverlaySkinMod[] = [];
  if (!fs.existsSync(rootDir)) return found;

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return found;
  }

  const resolvedRoot = path.resolve(rootDir);

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const folderName = entry.name;
    // Skip reference template folders starting with '_' and invalid IDs
    if (folderName.startsWith('_') || !VALID_MOD_ID.test(folderName)) continue;

    const modDir = path.resolve(resolvedRoot, folderName);
    if (!modDir.startsWith(resolvedRoot + path.sep)) continue;

    const manifestPath = path.resolve(modDir, 'manifest.json');
    if (!manifestPath.startsWith(modDir + path.sep) || !fs.existsSync(manifestPath)) {
      continue;
    }

    try {
      const stat = fs.statSync(manifestPath);
      if (stat.size > MAX_MANIFEST_BYTES) continue;

      const rawManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<
        string,
        unknown
      >;

      let customCss: string | undefined;
      const cssPath = path.resolve(modDir, 'skin.css');
      if (cssPath.startsWith(modDir + path.sep) && fs.existsSync(cssPath)) {
        const cssStat = fs.statSync(cssPath);
        if (cssStat.size <= MAX_CSS_BYTES) {
          const sanitized = sanitizeModCss(fs.readFileSync(cssPath, 'utf8'));
          if (sanitized) customCss = sanitized;
        }
      }

      found.push(parseModManifest(rawManifest, folderName, customCss, sourceDir));
    } catch {
      // skip malformed mod manifests gracefully
    }
  }

  return found;
}

export function loadAllSkinMods(): {
  mods: OverlaySkinMod[];
  builtinModsDir: string;
  userModsDir: string;
} {
  const builtinModsDir = getBuiltinSkinModsDir();
  const userModsDir = ensureUserSkinModsFolder();

  const merged = new Map<string, OverlaySkinMod>();
  for (const mod of loadModsFromDirectory(builtinModsDir, 'builtin')) {
    merged.set(mod.id, mod);
  }
  // User mods in data/skin-mods override built-in mods with the same ID
  for (const mod of loadModsFromDirectory(userModsDir, 'user')) {
    merged.set(mod.id, mod);
  }

  return {
    mods: Array.from(merged.values()),
    builtinModsDir,
    userModsDir,
  };
}

/**
 * Create a ready-to-edit custom skin Mod folder in userModsDir based on _template-custom-skin.
 */
export function createSkinModTemplate(preferredName?: string): {
  mod: OverlaySkinMod;
  modDir: string;
  mods: OverlaySkinMod[];
  userModsDir: string;
} {
  const userModsDir = ensureUserSkinModsFolder();
  const builtinModsDir = getBuiltinSkinModsDir();

  const slugBase =
    typeof preferredName === 'string'
      ? preferredName
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, '-')
          .replace(/^[-_]+|[-_]+$/g, '')
          .slice(0, 32)
      : '';

  let modId = slugBase && VALID_MOD_ID.test(slugBase) ? slugBase : '';
  if (!modId) {
    for (let i = 1; i <= 99; i++) {
      const candidate = `custom-skin-${i}`;
      if (!fs.existsSync(path.resolve(userModsDir, candidate))) {
        modId = candidate;
        break;
      }
    }
  } else if (fs.existsSync(path.resolve(userModsDir, modId))) {
    modId = `${modId.slice(0, 38)}-${Date.now().toString().slice(-4)}`;
  }

  if (!modId || !VALID_MOD_ID.test(modId)) {
    throw new Error('无法生成有效的皮肤模板 ID');
  }

  const destDir = path.resolve(userModsDir, modId);
  if (!destDir.startsWith(userModsDir + path.sep)) {
    throw new Error('非法的皮肤目标路径');
  }

  const templateDir = path.resolve(builtinModsDir, TEMPLATE_FOLDER_NAME);
  let manifestObj: Record<string, unknown> = {
    id: modId,
    name: `自定义皮肤 ${modId.replace(/^custom-skin-/, '#')}`,
    version: '1.0.0',
    author: '主播自定义',
    description: '已自动生成，直接编辑文件夹内的 manifest.json 与 skin.css 后点击刷新即可生效',
    baseLayout: 'glass',
    previewSwatch: '#38bdf8',
    tokens: {
      surfaceBg: 'linear-gradient(135deg, rgba(15, 23, 42, 0.82) 0%, rgba(30, 41, 59, 0.78) 100%)',
      borderColor: 'rgba(56, 189, 248, 0.45)',
      textPrimary: '#f8fafc',
      textSecondary: 'rgba(226, 232, 240, 0.86)',
      textMuted: 'rgba(148, 163, 184, 0.82)',
      dividerColor: 'rgba(148, 163, 184, 0.24)',
      progressTrackBg: 'rgba(148, 163, 184, 0.22)',
      accentColor: '#38bdf8',
      blurPx: 18,
      borderRadiusPx: 18,
      boxShadow: '0 14px 36px rgba(15, 23, 42, 0.42)',
    },
  };

  let cssContent = `/* 自定义皮肤样式 (${modId}) */\n[data-skin-mod="${modId}"] {\n  position: relative;\n}\n`;

  const tplManifestPath = path.join(templateDir, 'manifest.json');
  if (fs.existsSync(tplManifestPath)) {
    try {
      const tplParsed = JSON.parse(fs.readFileSync(tplManifestPath, 'utf8')) as Record<
        string,
        unknown
      >;
      manifestObj = {
        ...tplParsed,
        id: modId,
        name: `自定义皮肤 (${modId})`,
        description: '基于官方模板生成，直接编辑 manifest.json 与 skin.css 后点击刷新 Mod 即可预览。',
      };
    } catch {
      // keep default
    }
  }

  const tplCssPath = path.join(templateDir, 'skin.css');
  if (fs.existsSync(tplCssPath)) {
    try {
      cssContent = fs
        .readFileSync(tplCssPath, 'utf8')
        .replace(/my-custom-skin/g, modId);
    } catch {
      // keep default
    }
  }

  fs.mkdirSync(destDir, { recursive: true });
  fs.writeFileSync(path.join(destDir, 'manifest.json'), JSON.stringify(manifestObj, null, 2), 'utf8');
  fs.writeFileSync(path.join(destDir, 'skin.css'), cssContent, 'utf8');

  const all = loadAllSkinMods();
  const created = all.mods.find((m) => m.id === modId) || parseModManifest(manifestObj, modId, sanitizeModCss(cssContent), 'user');
  return {
    mod: created,
    modDir: destDir,
    mods: all.mods,
    userModsDir: all.userModsDir,
  };
}

/**
 * Safely import a skin Mod from a .zip buffer (supports flat zip or single-folder zip).
 * Only manifest.json and skin.css are persisted after strict validation and CSS sanitization.
 */
export function importSkinModFromZip(zipBuffer: Buffer): {
  mod: OverlaySkinMod;
  mods: OverlaySkinMod[];
  userModsDir: string;
} {
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length === 0) {
    throw new Error('请选择有效的 .zip 皮肤压缩包');
  }
  if (zipBuffer.length > MAX_ZIP_UPLOAD_BYTES) {
    throw new Error('皮肤压缩包体积过大（最大支持 2MB）');
  }

  const entries = extractZipEntries(zipBuffer, {
    maxEntries: 32,
    maxTotalBytes: 2 * 1024 * 1024,
    maxEntryBytes: 256 * 1024,
  });

  // Ignore macOS metadata entries
  const validFiles = entries.filter(
    (e) =>
      !e.isDirectory &&
      !e.name.startsWith('__MACOSX/') &&
      !path.posix.basename(e.name).startsWith('._'),
  );

  // Find manifest.json (at root or inside a single top-level directory)
  const manifestEntry = validFiles.find((e) => {
    const parts = e.name.split('/');
    return (parts.length === 1 && parts[0] === 'manifest.json') || (parts.length === 2 && parts[1] === 'manifest.json');
  });

  if (!manifestEntry) {
    throw new Error('压缩包中未找到 manifest.json（请确保位于根目录或单层皮肤文件夹内）');
  }

  if (manifestEntry.data.length > MAX_MANIFEST_BYTES) {
    throw new Error('manifest.json 文件体积超过 32KB 限制');
  }

  let rawManifest: Record<string, unknown>;
  try {
    const parsed = JSON.parse(manifestEntry.data.toString('utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('invalid');
    }
    rawManifest = parsed as Record<string, unknown>;
  } catch {
    throw new Error('manifest.json 格式无效，请检查 JSON 语法');
  }

  const manifestPrefix = manifestEntry.name.includes('/')
    ? manifestEntry.name.slice(0, manifestEntry.name.lastIndexOf('/') + 1)
    : '';
  const folderHint = manifestPrefix ? manifestPrefix.replace(/\/$/, '') : '';
  const rawId = typeof rawManifest.id === 'string' ? rawManifest.id.trim() : folderHint;
  const cleanedId = rawId
    .replace(/^_+/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .slice(0, 48);

  if (!VALID_MOD_ID.test(cleanedId)) {
    throw new Error('皮肤 ID 格式无效（需为 2~48 位英文字母、数字、- 或 _，且不能以下划线开头）');
  }

  const cssEntry = validFiles.find((e) => e.name === `${manifestPrefix}skin.css`);
  let safeCss: string | undefined;
  if (cssEntry) {
    if (cssEntry.data.length > MAX_CSS_BYTES) {
      throw new Error('skin.css 文件体积超过 64KB 限制');
    }
    safeCss = sanitizeModCss(cssEntry.data.toString('utf8'));
  }

  const userModsDir = ensureUserSkinModsFolder();
  const destDir = path.resolve(userModsDir, cleanedId);
  if (!destDir.startsWith(userModsDir + path.sep)) {
    throw new Error('皮肤目标路径非法');
  }

  const normalizedManifest: Record<string, unknown> = {
    ...rawManifest,
    id: cleanedId,
  };

  fs.mkdirSync(destDir, { recursive: true });
  fs.writeFileSync(
    path.join(destDir, 'manifest.json'),
    JSON.stringify(normalizedManifest, null, 2),
    'utf8',
  );
  if (safeCss !== undefined) {
    fs.writeFileSync(path.join(destDir, 'skin.css'), safeCss, 'utf8');
  }

  const all = loadAllSkinMods();
  const imported =
    all.mods.find((m) => m.id === cleanedId) ||
    parseModManifest(normalizedManifest, cleanedId, safeCss, 'user');

  return {
    mod: imported,
    mods: all.mods,
    userModsDir: all.userModsDir,
  };
}
