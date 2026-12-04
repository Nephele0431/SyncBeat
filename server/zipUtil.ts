import zlib from 'node:zlib';

export interface ZipEntry {
  name: string;
  isDirectory: boolean;
  data: Buffer;
}

export interface UnzipOptions {
  maxEntries?: number;
  maxTotalBytes?: number;
  maxEntryBytes?: number;
}

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

/**
 * Normalize a ZIP entry path and reject traversal / absolute paths.
 */
export function sanitizeZipEntryPath(rawName: string): string | null {
  if (!rawName || rawName.includes('\0')) return null;
  const normalized = rawName.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized) return null;
  const parts = normalized.split('/').filter((p) => p.length > 0);
  if (parts.length === 0) return null;
  for (const part of parts) {
    if (part === '.' || part === '..' || part.includes(':')) {
      return null;
    }
  }
  return parts.join('/') + (normalized.endsWith('/') ? '/' : '');
}

/**
 * Pure-Node ZIP archive extractor using built-in node:zlib.
 * Supports Store (0) and Deflate (8), with strict zip-slip and zip-bomb limits.
 */
export function extractZipEntries(zipBuffer: Buffer, options: UnzipOptions = {}): ZipEntry[] {
  const maxEntries = options.maxEntries ?? 200;
  const maxTotalBytes = options.maxTotalBytes ?? 32 * 1024 * 1024;
  const maxEntryBytes = options.maxEntryBytes ?? 16 * 1024 * 1024;

  if (zipBuffer.length < 22) {
    throw new Error('无效的 ZIP 压缩包（文件过小）');
  }

  // Locate End of Central Directory (EOCD) scanning backwards up to 64KB comment window
  const minOffset = Math.max(0, zipBuffer.length - 65557);
  let eocdOffset = -1;
  for (let i = zipBuffer.length - 22; i >= minOffset; i--) {
    if (zipBuffer.readUInt32LE(i) === EOCD_SIG) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('无法识别的 ZIP 格式（缺少中央目录记录）');
  }

  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdSize = zipBuffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  if (totalEntries > maxEntries) {
    throw new Error(`ZIP 文件数量超出限制（最多 ${maxEntries} 项）`);
  }
  if (cdOffset + cdSize > zipBuffer.length) {
    throw new Error('ZIP 中央目录已损坏或被截断');
  }

  const entries: ZipEntry[] = [];
  let cursor = cdOffset;
  let totalDecodedBytes = 0;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (cursor + 46 > zipBuffer.length || zipBuffer.readUInt32LE(cursor) !== CD_SIG) {
      throw new Error('ZIP 文件条目索引已损坏');
    }

    const compressionMethod = zipBuffer.readUInt16LE(cursor + 10);
    const compressedSize = zipBuffer.readUInt32LE(cursor + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(cursor + 24);
    const nameLen = zipBuffer.readUInt16LE(cursor + 28);
    const extraLen = zipBuffer.readUInt16LE(cursor + 30);
    const commentLen = zipBuffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = zipBuffer.readUInt32LE(cursor + 42);

    const rawName = zipBuffer.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    const safeName = sanitizeZipEntryPath(rawName);
    if (!safeName) {
      throw new Error(`检测到不安全的压缩包路径：${rawName.slice(0, 64)}`);
    }

    if (safeName.endsWith('/')) {
      entries.push({ name: safeName, isDirectory: true, data: Buffer.alloc(0) });
      continue;
    }

    if (uncompressedSize > maxEntryBytes) {
      throw new Error(`压缩包内单文件过大：${safeName}`);
    }

    if (
      localHeaderOffset + 30 > zipBuffer.length ||
      zipBuffer.readUInt32LE(localHeaderOffset) !== LFH_SIG
    ) {
      throw new Error(`ZIP 本地文件头损坏：${safeName}`);
    }

    const lfhNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
    const lfhExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
    const dataEnd = dataStart + compressedSize;

    if (dataEnd > zipBuffer.length) {
      throw new Error(`ZIP 文件数据被截断：${safeName}`);
    }

    const compressedSlice = zipBuffer.subarray(dataStart, dataEnd);
    let decoded: Buffer;
    if (compressionMethod === 0) {
      decoded = Buffer.from(compressedSlice);
    } else if (compressionMethod === 8) {
      decoded = zlib.inflateRawSync(compressedSlice, { maxOutputLength: maxEntryBytes });
    } else {
      throw new Error(`不支持的 ZIP 压缩算法（${compressionMethod}）：${safeName}`);
    }

    totalDecodedBytes += decoded.length;
    if (totalDecodedBytes > maxTotalBytes) {
      throw new Error('压缩包解压后总大小超出安全限制');
    }

    entries.push({ name: safeName, isDirectory: false, data: decoded });
  }

  return entries;
}
