import 'server-only';
import { inflateRawSync } from 'node:zlib';

// Minimal, bounded ZIP reader for member-uploaded archives (e.g. a LinkedIn data export). It reads the central
// directory, extracts only the entries `wanted` selects, and refuses encrypted, ZIP64, oversized or malformed
// entries. Inflation is capped per entry (maxOutputLength), so a zip bomb cannot exhaust memory.

export type ZipLimits = { maxEntries: number; maxEntryBytes: number; maxTotalBytes: number };
export const DEFAULT_ZIP_LIMITS: ZipLimits = { maxEntries: 2_000, maxEntryBytes: 4 * 1024 * 1024, maxTotalBytes: 12 * 1024 * 1024 };

export class ZipError extends Error {
  constructor(message: string) { super(message); this.name = 'ZipError'; }
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;

export function isZip(bytes: Buffer): boolean {
  return bytes.length >= 4 && bytes.readUInt32LE(0) === LOCAL_SIGNATURE;
}

function findEndOfCentralDirectory(bytes: Buffer): number {
  // The record is 22 bytes plus a comment of at most 65535 bytes at the end of the file.
  const stop = Math.max(0, bytes.length - 22 - 0xffff);
  for (let offset = bytes.length - 22; offset >= stop; offset--) if (bytes.readUInt32LE(offset) === EOCD_SIGNATURE) return offset;
  throw new ZipError('Not a ZIP archive');
}

/** Returns the selected entries' bytes keyed by their path inside the archive. */
export function readZipEntries(bytes: Buffer, wanted: (path: string) => boolean, limits: ZipLimits = DEFAULT_ZIP_LIMITS): Map<string, Buffer> {
  if (bytes.length < 22) throw new ZipError('Not a ZIP archive');
  const eocd = findEndOfCentralDirectory(bytes);
  const entries = bytes.readUInt16LE(eocd + 10);
  const size = bytes.readUInt32LE(eocd + 12);
  const start = bytes.readUInt32LE(eocd + 16);
  if (entries === 0xffff || size === 0xffffffff || start === 0xffffffff) throw new ZipError('ZIP64 archives are not supported');
  if (entries > limits.maxEntries || start + size > eocd) throw new ZipError('Malformed ZIP directory');
  const out = new Map<string, Buffer>();
  let total = 0;
  let offset = start;
  for (let index = 0; index < entries; index++) {
    if (offset + 46 > bytes.length || bytes.readUInt32LE(offset) !== CENTRAL_SIGNATURE) throw new ZipError('Malformed ZIP directory');
    const flags = bytes.readUInt16LE(offset + 8);
    const method = bytes.readUInt16LE(offset + 10);
    const compressedSize = bytes.readUInt32LE(offset + 20);
    const uncompressedSize = bytes.readUInt32LE(offset + 24);
    const nameLength = bytes.readUInt16LE(offset + 28);
    const extraLength = bytes.readUInt16LE(offset + 30);
    const commentLength = bytes.readUInt16LE(offset + 32);
    const localOffset = bytes.readUInt32LE(offset + 42);
    const path = bytes.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
    offset += 46 + nameLength + extraLength + commentLength;
    if (path.endsWith('/') || !wanted(path)) continue;
    if (flags & 0x1) throw new ZipError('Encrypted ZIP entries are not supported');
    if (uncompressedSize > limits.maxEntryBytes || total + uncompressedSize > limits.maxTotalBytes) throw new ZipError('ZIP entry is too large');
    if (localOffset + 30 > bytes.length || bytes.readUInt32LE(localOffset) !== LOCAL_SIGNATURE) throw new ZipError('Malformed ZIP entry');
    const dataStart = localOffset + 30 + bytes.readUInt16LE(localOffset + 26) + bytes.readUInt16LE(localOffset + 28);
    if (dataStart + compressedSize > bytes.length) throw new ZipError('Malformed ZIP entry');
    const data = bytes.subarray(dataStart, dataStart + compressedSize);
    let content: Buffer;
    if (method === 0) content = Buffer.from(data);
    else if (method === 8) {
      try { content = inflateRawSync(data, { maxOutputLength: limits.maxEntryBytes }); } catch { throw new ZipError('ZIP entry could not be decompressed'); }
    } else throw new ZipError('Unsupported ZIP compression');
    if (content.length !== uncompressedSize) throw new ZipError('ZIP entry size mismatch');
    total += content.length;
    out.set(path, content);
  }
  return out;
}
