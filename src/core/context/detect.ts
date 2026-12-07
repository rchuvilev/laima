import { open } from 'node:fs/promises';
import { extname, basename } from 'node:path';
import type { Modality } from '../../contracts/types.ts';

/**
 * Format detection (F02). Extension gives a hypothesis; magic bytes confirm or
 * override it. A mismatch is reported rather than silently trusted, because a
 * container extension is not proof of content (F04).
 */

export interface DetectedType {
  mimeType: string;
  modality: Modality;
  /** 'magic' when confirmed from file content, 'extension' when only guessed. */
  source: 'magic' | 'extension' | 'unknown';
  /** True when the extension claimed one type and the bytes said another. */
  mismatch: boolean;
  extensionMime: string | null;
}

const EXT_MAP: Record<string, { mime: string; modality: Modality }> = {
  '.txt': { mime: 'text/plain', modality: 'text' },
  '.md': { mime: 'text/markdown', modality: 'text' },
  '.html': { mime: 'text/html', modality: 'text' },
  '.srt': { mime: 'application/x-subrip', modality: 'text' },
  '.vtt': { mime: 'text/vtt', modality: 'text' },
  '.ts': { mime: 'text/x-typescript', modality: 'code' },
  '.tsx': { mime: 'text/x-typescript', modality: 'code' },
  '.js': { mime: 'text/javascript', modality: 'code' },
  '.py': { mime: 'text/x-python', modality: 'code' },
  '.rs': { mime: 'text/x-rust', modality: 'code' },
  '.go': { mime: 'text/x-go', modality: 'code' },
  '.c': { mime: 'text/x-c', modality: 'code' },
  '.h': { mime: 'text/x-c', modality: 'code' },
  '.cpp': { mime: 'text/x-c++', modality: 'code' },
  '.java': { mime: 'text/x-java', modality: 'code' },
  '.sh': { mime: 'text/x-shellscript', modality: 'code' },
  '.pdf': { mime: 'application/pdf', modality: 'document' },
  '.docx': { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', modality: 'document' },
  '.epub': { mime: 'application/epub+zip', modality: 'document' },
  '.png': { mime: 'image/png', modality: 'image' },
  '.jpg': { mime: 'image/jpeg', modality: 'image' },
  '.jpeg': { mime: 'image/jpeg', modality: 'image' },
  '.webp': { mime: 'image/webp', modality: 'image' },
  '.tif': { mime: 'image/tiff', modality: 'image' },
  '.tiff': { mime: 'image/tiff', modality: 'image' },
  '.gif': { mime: 'image/gif', modality: 'image' },
  '.wav': { mime: 'audio/wav', modality: 'audio' },
  '.mp3': { mime: 'audio/mpeg', modality: 'audio' },
  '.flac': { mime: 'audio/flac', modality: 'audio' },
  '.m4a': { mime: 'audio/mp4', modality: 'audio' },
  '.ogg': { mime: 'audio/ogg', modality: 'audio' },
  '.mp4': { mime: 'video/mp4', modality: 'video' },
  '.mov': { mime: 'video/quicktime', modality: 'video' },
  '.webm': { mime: 'video/webm', modality: 'video' },
  '.mkv': { mime: 'video/x-matroska', modality: 'video' },
  '.glb': { mime: 'model/gltf-binary', modality: 'mesh' },
  '.gltf': { mime: 'model/gltf+json', modality: 'mesh' },
  '.obj': { mime: 'model/obj', modality: 'mesh' },
  '.ply': { mime: 'model/ply', modality: 'mesh' },
  '.stl': { mime: 'model/stl', modality: 'mesh' },
  '.csv': { mime: 'text/csv', modality: 'table' },
  '.tsv': { mime: 'text/tab-separated-values', modality: 'table' },
  '.json': { mime: 'application/json', modality: 'json' },
  '.jsonl': { mime: 'application/jsonl', modality: 'json' },
  '.npy': { mime: 'application/x-npy', modality: 'tensor' },
  '.safetensors': { mime: 'application/x-safetensors', modality: 'tensor' },
};

interface MagicRule {
  mime: string;
  modality: Modality;
  offset: number;
  bytes: number[];
  /** Extra check for container formats that share a prefix. */
  refine?: (head: Uint8Array) => { mime: string; modality: Modality } | null;
}

const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));

const MAGIC: MagicRule[] = [
  { mime: 'image/png', modality: 'image', offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mime: 'image/jpeg', modality: 'image', offset: 0, bytes: [0xff, 0xd8, 0xff] },
  { mime: 'image/gif', modality: 'image', offset: 0, bytes: ascii('GIF8') },
  { mime: 'application/pdf', modality: 'document', offset: 0, bytes: ascii('%PDF-') },
  { mime: 'audio/flac', modality: 'audio', offset: 0, bytes: ascii('fLaC') },
  { mime: 'audio/ogg', modality: 'audio', offset: 0, bytes: ascii('OggS') },
  { mime: 'video/x-matroska', modality: 'video', offset: 0, bytes: [0x1a, 0x45, 0xdf, 0xa3] },
  { mime: 'application/x-npy', modality: 'tensor', offset: 0, bytes: [0x93, ...ascii('NUMPY')] },
  {
    // RIFF container: WAV vs WEBP decided by the form type at offset 8.
    mime: 'application/x-riff', modality: 'mixed', offset: 0, bytes: ascii('RIFF'),
    refine: (head) => {
      const form = String.fromCharCode(...head.slice(8, 12));
      if (form === 'WAVE') return { mime: 'audio/wav', modality: 'audio' };
      if (form === 'WEBP') return { mime: 'image/webp', modality: 'image' };
      return null;
    },
  },
  {
    // ISO-BMFF: `ftyp` at offset 4, brand at offset 8 separates mp4/mov/m4a.
    mime: 'video/mp4', modality: 'video', offset: 4, bytes: ascii('ftyp'),
    refine: (head) => {
      const brand = String.fromCharCode(...head.slice(8, 12));
      if (brand.startsWith('qt')) return { mime: 'video/quicktime', modality: 'video' };
      if (brand === 'M4A ') return { mime: 'audio/mp4', modality: 'audio' };
      return { mime: 'video/mp4', modality: 'video' };
    },
  },
  {
    // ZIP container: docx/epub/plain zip all start PK\x03\x04.
    mime: 'application/zip', modality: 'document', offset: 0, bytes: [0x50, 0x4b, 0x03, 0x04],
  },
];

export function typeFromExtension(path: string): { mime: string; modality: Modality } | null {
  const ext = extname(path).toLowerCase();
  return EXT_MAP[ext] ?? null;
}

export async function readHead(path: string, bytes = 64): Promise<Uint8Array> {
  const handle = await open(path, 'r');
  try {
    const buf = new Uint8Array(bytes);
    const { bytesRead } = await handle.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

export function typeFromMagic(head: Uint8Array): { mime: string; modality: Modality } | null {
  for (const rule of MAGIC) {
    const end = rule.offset + rule.bytes.length;
    if (head.length < end) continue;
    let ok = true;
    for (let i = 0; i < rule.bytes.length; i++) {
      if (head[rule.offset + i] !== rule.bytes[i]) { ok = false; break; }
    }
    if (!ok) continue;
    if (rule.refine) {
      const refined = rule.refine(head);
      if (refined) return refined;
      if (rule.mime === 'application/x-riff') continue;
    }
    return { mime: rule.mime, modality: rule.modality };
  }
  return null;
}

/** Heuristic: a head with no NUL bytes that decodes as UTF-8 is text. */
export function looksLikeText(head: Uint8Array): boolean {
  if (head.length === 0) return true;
  if (head.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(head);
    return true;
  } catch {
    return false;
  }
}

export async function detectType(path: string): Promise<DetectedType> {
  const byExt = typeFromExtension(path);
  let head: Uint8Array;
  try {
    head = await readHead(path);
  } catch {
    return {
      mimeType: byExt?.mime ?? 'application/octet-stream',
      modality: byExt?.modality ?? 'mixed',
      source: byExt ? 'extension' : 'unknown',
      mismatch: false,
      extensionMime: byExt?.mime ?? null,
    };
  }

  const byMagic = typeFromMagic(head);
  if (byMagic) {
    // A zip container matching a .docx/.epub extension is consistent, not a mismatch.
    const zipAliases = new Set([
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/epub+zip',
    ]);
    const consistent =
      !byExt ||
      byExt.mime === byMagic.mime ||
      (byMagic.mime === 'application/zip' && zipAliases.has(byExt.mime));
    return {
      mimeType: consistent && byExt ? byExt.mime : byMagic.mime,
      modality: consistent && byExt ? byExt.modality : byMagic.modality,
      source: 'magic',
      mismatch: !consistent,
      extensionMime: byExt?.mime ?? null,
    };
  }

  if (byExt) {
    // Text formats have no magic number; confirm the bytes are at least textual.
    const textual = byExt.modality === 'text' || byExt.modality === 'code' ||
      byExt.modality === 'table' || byExt.modality === 'json';
    if (textual) {
      return {
        mimeType: byExt.mime,
        modality: byExt.modality,
        source: looksLikeText(head) ? 'magic' : 'extension',
        mismatch: !looksLikeText(head),
        extensionMime: byExt.mime,
      };
    }
    return { mimeType: byExt.mime, modality: byExt.modality, source: 'extension', mismatch: false, extensionMime: byExt.mime };
  }

  if (looksLikeText(head)) {
    return { mimeType: 'text/plain', modality: 'text', source: 'magic', mismatch: false, extensionMime: null };
  }
  return { mimeType: 'application/octet-stream', modality: 'mixed', source: 'unknown', mismatch: false, extensionMime: null };
}

/** Control/metadata files that are never model input unless explicitly selected (F02). */
const CONTROL_NAMES = new Set([
  '.DS_Store', 'Thumbs.db', 'desktop.ini', '.gitignore', '.gitattributes', '.gitkeep',
]);
const CONTROL_DIRS = new Set(['.git', '.laima', 'node_modules', '.svn', '.hg', '__pycache__']);

export function isControlFile(path: string): boolean {
  return CONTROL_NAMES.has(basename(path));
}

export function isControlDir(name: string): boolean {
  return CONTROL_DIRS.has(name);
}
