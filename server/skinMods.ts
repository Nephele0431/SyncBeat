import fs from 'node:fs';
import path from 'node:path';
import type { BuiltinOverlaySkin, OverlaySkinMod, OverlaySkinModTokens } from '../src/types.ts';

const VALID_MOD_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{1,47}$/;
const VALID_LAYOUTS = new Set<BuiltinOverlaySkin>(['glass', 'minimal', 'vinyl', 'video']);
const MAX_MANIFEST_BYTES = 32 * 1024;
const MAX_CSS_BYTES = 64 * 1024;

function getDataDir(): string {
  return process.env.SYNCBEAT_DATA_DIR
    ? path.resolve(process.env.SYNCBEAT_DATA_DIR)
    : path.resolve(process.cwd(), 'data');
}

export function getUserSkinModsDir(): string {
  return path.resolve(getDataDir(), 'skin-mods');
}

export function getBuiltinSkinModsDir(): string {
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

export function ensureUserSkinModsFolder(): string {
  const userDir = getUserSkinModsDir();
  try {
    if (!fs.existsSync(userDir)) {
      fs.mkdirSync(userDir, { recursive: true });
    }
    const readmeDest = path.join(userDir, 'README.md');
    if (!fs.existsSync(readmeDest)) {
      const builtinReadme = path.join(getBuiltinSkinModsDir(), 'README.md');
      if (fs.existsSync(builtinReadme)) {
        fs.copyFileSync(builtinReadme, readmeDest);
      }
    }
  } catch {
    // non-fatal if directory is read-only
  }
  return userDir;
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
    if (!VALID_MOD_ID.test(folderName)) continue;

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
      const rawId = typeof rawManifest.id === 'string' ? rawManifest.id.trim() : folderName;
      const id = VALID_MOD_ID.test(rawId) ? rawId : folderName;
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
      const previewSwatch =
        sanitizeTokenValue(rawManifest.previewSwatch, 64) || '#a855f7';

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

      let customCss: string | undefined;
      const cssPath = path.resolve(modDir, 'skin.css');
      if (cssPath.startsWith(modDir + path.sep) && fs.existsSync(cssPath)) {
        const cssStat = fs.statSync(cssPath);
        if (cssStat.size <= MAX_CSS_BYTES) {
          const sanitized = sanitizeModCss(fs.readFileSync(cssPath, 'utf8'));
          if (sanitized) customCss = sanitized;
        }
      }

      found.push({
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
      });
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
