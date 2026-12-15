import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AccountProfile } from '../src/types.ts';

export interface PersistedHostSessionEntry {
  tokenHash: string; // sha256 hex of opaque session token
  expiresAt: number;
}

export interface PersistedRoomCredentials {
  bilibiliCookie?: string;
  neteaseCookie?: string;
  qqmusicCookie?: string;
  kugouCookie?: string;
  foliaToken?: string;
  accounts?: {
    bilibili?: AccountProfile;
    netease?: AccountProfile;
    qqmusic?: AccountProfile;
    kugou?: AccountProfile;
  };
  hostSessions?: PersistedHostSessionEntry[];
}

export interface PersistedVaultPayload {
  schemaVersion: 1;
  lastActiveRoomCode?: string;
  rooms: Record<string, PersistedRoomCredentials>;
}

const VAULT_FILE_NAME = '.credentials.enc';
const VAULT_KEY_FILE_NAME = '.vault-key';
const VAULT_ALGO = 'aes-256-gcm';

let cachedVaultKey: Buffer | null = null;
let cachedVaultKeyDir = '';

function ensureInsideDataDir(dataDir: string, targetPath: string): boolean {
  const resolvedDir = path.resolve(dataDir);
  const resolvedTarget = path.resolve(targetPath);
  return resolvedTarget.startsWith(resolvedDir + path.sep);
}

function deriveKeyBuffer(rawSecret: string): Buffer {
  const trimmed = rawSecret.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  return crypto.createHash('sha256').update(`syncbeat-vault-v1:${trimmed}`).digest();
}

function getVaultKey(dataDir: string): Buffer | null {
  const envKey = (process.env.SYNCBEAT_VAULT_KEY || '').trim();
  if (envKey) {
    return deriveKeyBuffer(envKey);
  }
  const resolvedDir = path.resolve(dataDir);
  if (cachedVaultKey && cachedVaultKeyDir === resolvedDir) {
    return cachedVaultKey;
  }

  try {
    if (!fs.existsSync(resolvedDir)) {
      fs.mkdirSync(resolvedDir, { recursive: true });
    }
    const keyPath = path.resolve(resolvedDir, VAULT_KEY_FILE_NAME);
    if (!ensureInsideDataDir(resolvedDir, keyPath)) {
      return null;
    }
    if (fs.existsSync(keyPath)) {
      const raw = fs.readFileSync(keyPath, 'utf8').trim();
      if (raw.length >= 32) {
        cachedVaultKey = deriveKeyBuffer(raw);
        cachedVaultKeyDir = resolvedDir;
        return cachedVaultKey;
      }
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(keyPath, generated, { encoding: 'utf8', mode: 0o600 });
    cachedVaultKey = Buffer.from(generated, 'hex');
    cachedVaultKeyDir = resolvedDir;
    return cachedVaultKey;
  } catch {
    return null;
  }
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function loadEncryptedVault(dataDir: string): PersistedVaultPayload {
  const empty: PersistedVaultPayload = { schemaVersion: 1, rooms: {} };
  try {
    const resolvedDir = path.resolve(dataDir);
    const vaultPath = path.resolve(resolvedDir, VAULT_FILE_NAME);
    if (!ensureInsideDataDir(resolvedDir, vaultPath) || !fs.existsSync(vaultPath)) {
      return empty;
    }
    const key = getVaultKey(resolvedDir);
    if (!key) return empty;

    const raw = fs.readFileSync(vaultPath, 'utf8').trim();
    if (!raw) return empty;
    const envelope = JSON.parse(raw) as {
      v?: number;
      iv?: string;
      tag?: string;
      data?: string;
    };
    if (envelope.v !== 1 || !envelope.iv || !envelope.tag || !envelope.data) {
      return empty;
    }

    const decipher = crypto.createDecipheriv(
      VAULT_ALGO,
      key,
      Buffer.from(envelope.iv, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(envelope.data, 'base64')),
      decipher.final(),
    ]).toString('utf8');

    const parsed = JSON.parse(decrypted) as Partial<PersistedVaultPayload>;
    if (!parsed || typeof parsed !== 'object') return empty;
    return {
      schemaVersion: 1,
      lastActiveRoomCode:
        typeof parsed.lastActiveRoomCode === 'string' ? parsed.lastActiveRoomCode : undefined,
      rooms: parsed.rooms && typeof parsed.rooms === 'object' ? parsed.rooms : {},
    };
  } catch {
    return empty;
  }
}

export function saveEncryptedVault(dataDir: string, payload: PersistedVaultPayload): void {
  try {
    const resolvedDir = path.resolve(dataDir);
    if (!fs.existsSync(resolvedDir)) {
      fs.mkdirSync(resolvedDir, { recursive: true });
    }
    const vaultPath = path.resolve(resolvedDir, VAULT_FILE_NAME);
    if (!ensureInsideDataDir(resolvedDir, vaultPath)) return;

    const key = getVaultKey(resolvedDir);
    if (!key) return;

    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(VAULT_ALGO, key, iv);
    const plaintext = JSON.stringify(payload);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();

    const envelope = JSON.stringify({
      v: 1,
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      data: encrypted.toString('base64'),
    });

    const tmpPath = `${vaultPath}.tmp`;
    try {
      fs.writeFileSync(tmpPath, envelope, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, vaultPath);
    } catch {
      fs.writeFileSync(vaultPath, envelope, { encoding: 'utf8', mode: 0o600 });
    }
  } catch {
    // Non-fatal on read-only containers
  }
}
