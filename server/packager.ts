import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const APP_ROOT = path.resolve(process.cwd());

const ALLOWLIST_FILES: Array<{ src: string; dest: string }> = [
  { src: 'package.local.json', dest: 'package.json' },
  { src: 'README.md', dest: 'README.md' },
  { src: 'start-windows.bat', dest: 'start-windows.bat' },
  { src: 'build-windows-exe.bat', dest: 'build-windows-exe.bat' },
  { src: 'start-mac-linux.sh', dest: 'start-mac-linux.sh' },
  { src: '.env.example', dest: '.env.example' },
  { src: 'index.html', dest: 'index.html' },
  { src: 'tsconfig.json', dest: 'tsconfig.json' },
  { src: 'vite.config.ts', dest: 'vite.config.ts' },
  { src: 'metadata.json', dest: 'metadata.json' },
  { src: 'server.ts', dest: 'server.ts' },
];

const ALLOWLIST_DIRS = ['dist', 'dist-server', 'electron', 'server', 'src'];

// Precomputed CRC32 table for standard ZIP format
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

interface CollectedEntry {
  zipPath: string;
  data: Buffer;
  mode: number;
}

function collectDirectoryFiles(dirRel: string, out: CollectedEntry[]): void {
  const absDir = path.resolve(APP_ROOT, dirRel);
  if (!absDir.startsWith(APP_ROOT + path.sep) || !fs.existsSync(absDir)) return;

  const entries = fs.readdirSync(absDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.DS_Store' || entry.name === 'Thumbs.db') continue;
    const childRel = path.posix.join(dirRel.replace(/\\/g, '/'), entry.name);
    const childAbs = path.resolve(APP_ROOT, childRel);
    if (!childAbs.startsWith(APP_ROOT + path.sep)) continue;

    if (entry.isDirectory()) {
      collectDirectoryFiles(childRel, out);
    } else if (entry.isFile()) {
      out.push({
        zipPath: `SyncBeat-Live/${childRel}`,
        data: fs.readFileSync(childAbs),
        mode: 0o644,
      });
    }
  }
}

function buildZipBuffer(entries: CollectedEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.zipPath, 'utf8');
    const uncompressed = entry.data;
    const compressed = zlib.deflateRawSync(uncompressed, { level: 6 });
    const crc = crc32(uncompressed);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(0x0314, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE((entry.mode << 16) >>> 0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

export function createPortableZipPackage(): { buffer: Buffer; fileCount: number } {
  const entries: CollectedEntry[] = [];

  for (const mapping of ALLOWLIST_FILES) {
    const absFile = path.resolve(APP_ROOT, mapping.src);
    if (!absFile.startsWith(APP_ROOT + path.sep) || !fs.existsSync(absFile)) continue;
    const isExec = mapping.dest.endsWith('.sh');
    entries.push({
      zipPath: `SyncBeat-Live/${mapping.dest}`,
      data: fs.readFileSync(absFile),
      mode: isExec ? 0o755 : 0o644,
    });
  }

  for (const dirRel of ALLOWLIST_DIRS) {
    collectDirectoryFiles(dirRel, entries);
  }

  return {
    buffer: buildZipBuffer(entries),
    fileCount: entries.length,
  };
}
