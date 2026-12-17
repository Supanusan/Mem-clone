import path from 'node:path';
import { ApiError } from './ApiError.js';

export const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

const BLOCKED_EXTENSIONS = new Set(['.svg', '.svgz', '.html', '.htm', '.xhtml', '.js', '.mjs']);

const SAFE_INLINE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'application/pdf',
]);

export function isAllowedUpload(mimeType: string, originalName: string): boolean {
  const ext = path.extname(originalName).toLowerCase();
  if (BLOCKED_EXTENSIONS.has(ext)) return false;
  return ALLOWED_MIME_TYPES.has(mimeType.toLowerCase());
}

function startsWithBytes(buf: Buffer, bytes: number[]): boolean {
  if (buf.length < bytes.length) return false;
  return bytes.every((b, idx) => buf[idx] === b);
}

function validatePng(buffer: Buffer): void {
  if (
    buffer.length < 57 ||
    !startsWithBytes(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  ) {
    throw ApiError.badRequest('Malformed PNG image: invalid signature or size');
  }

  let offset = 8;
  let sawIhdr = false;
  let sawIdat = false;
  let sawIend = false;

  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    const chunkEnd = offset + 12 + length;

    if (chunkEnd > buffer.length) {
      throw ApiError.badRequest('Malformed PNG image: truncated chunk');
    }

    if (!sawIhdr) {
      if (type !== 'IHDR' || length !== 13) {
        throw ApiError.badRequest('Malformed PNG image: missing or invalid IHDR chunk');
      }
      const width = buffer.readUInt32BE(offset + 8);
      const height = buffer.readUInt32BE(offset + 12);
      const bitDepth = buffer[offset + 16]!;
      const colorType = buffer[offset + 17]!;
      const compression = buffer[offset + 18]!;
      const filter = buffer[offset + 19]!;
      const interlace = buffer[offset + 20]!;
      if (
        width === 0 ||
        height === 0 ||
        ![1, 2, 4, 8, 16].includes(bitDepth) ||
        ![0, 2, 3, 4, 6].includes(colorType) ||
        compression !== 0 ||
        filter !== 0 ||
        (interlace !== 0 && interlace !== 1)
      ) {
        throw ApiError.badRequest('Malformed PNG image: invalid IHDR metadata');
      }
      sawIhdr = true;
    }

    if (type === 'IDAT' && length > 0) {
      sawIdat = true;
    }

    if (type === 'IEND') {
      if (length !== 0) {
        throw ApiError.badRequest('Malformed PNG image: invalid IEND chunk');
      }
      sawIend = true;
      offset = chunkEnd;
      break;
    }

    offset = chunkEnd;
  }

  if (!sawIhdr || !sawIdat || !sawIend || offset !== buffer.length) {
    throw ApiError.badRequest('Malformed PNG image: incomplete chunk structure');
  }
}

function validateJpeg(buffer: Buffer): void {
  if (buffer.length < 4 || !startsWithBytes(buffer, [0xff, 0xd8, 0xff])) {
    throw ApiError.badRequest('Malformed JPEG image: invalid SOI header');
  }

  if (buffer[buffer.length - 2] !== 0xff || buffer[buffer.length - 1] !== 0xd9) {
    throw ApiError.badRequest('Malformed JPEG image: missing EOI marker');
  }

  let offset = 2;
  let sawSof = false;
  let sawSos = false;
  while (offset + 1 < buffer.length - 2) {
    if (buffer[offset] !== 0xff) {
      throw ApiError.badRequest('Malformed JPEG image: invalid marker alignment');
    }
    const marker = buffer[offset + 1]!;
    if (marker === 0xd9) break;
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2;
      continue;
    }
    if (offset + 3 >= buffer.length) {
      throw ApiError.badRequest('Malformed JPEG image: truncated segment');
    }
    const segLen = buffer.readUInt16BE(offset + 2);
    if (segLen < 2 || offset + 2 + segLen > buffer.length) {
      throw ApiError.badRequest('Malformed JPEG image: invalid segment length');
    }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      sawSof = true;
    }
    if (marker === 0xda) {
      sawSos = true;
      break;
    }
    offset += 2 + segLen;
  }

  if (!sawSof || !sawSos) {
    throw ApiError.badRequest('Malformed JPEG image: missing frame or scan data');
  }
}

function validateGif(buffer: Buffer): void {
  if (buffer.length < 24) {
    throw ApiError.badRequest('Malformed GIF image: file too small');
  }
  const header = buffer.subarray(0, 6).toString('ascii');
  if (header !== 'GIF87a' && header !== 'GIF89a') {
    throw ApiError.badRequest('Malformed GIF image: invalid header');
  }
  const width = buffer.readUInt16LE(6);
  const height = buffer.readUInt16LE(8);
  if (width === 0 || height === 0) {
    throw ApiError.badRequest('Malformed GIF image: invalid dimensions');
  }
  if (buffer[buffer.length - 1] !== 0x3b) {
    throw ApiError.badRequest('Malformed GIF image: missing trailer');
  }

  const packed = buffer[10]!;
  let offset = 13;
  if ((packed & 0x80) !== 0) {
    const gctSize = 3 * (1 << ((packed & 0x07) + 1));
    offset += gctSize;
  }
  if (offset >= buffer.length - 1) {
    throw ApiError.badRequest('Malformed GIF image: truncated color table');
  }

  const nextByte = buffer[offset]!;
  if (nextByte !== 0x2c && nextByte !== 0x21) {
    throw ApiError.badRequest('Malformed GIF image: missing image or extension block');
  }
}

function validateWebp(buffer: Buffer): void {
  if (buffer.length < 24) {
    throw ApiError.badRequest('Malformed WebP image: file too small');
  }
  const riff = buffer.subarray(0, 4).toString('ascii');
  const webp = buffer.subarray(8, 12).toString('ascii');
  if (riff !== 'RIFF' || webp !== 'WEBP') {
    throw ApiError.badRequest('Malformed WebP image: invalid RIFF/WEBP header');
  }
  const riffSize = buffer.readUInt32LE(4);
  if (riffSize + 8 !== buffer.length) {
    throw ApiError.badRequest('Malformed WebP image: RIFF size mismatch');
  }
  const chunkFourCC = buffer.subarray(12, 16).toString('ascii');
  if (!['VP8 ', 'VP8L', 'VP8X'].includes(chunkFourCC)) {
    throw ApiError.badRequest('Malformed WebP image: missing VP8/VP8L/VP8X chunk');
  }
  const chunkSize = buffer.readUInt32LE(16);
  if (chunkSize === 0 || (chunkFourCC === 'VP8X' && chunkSize < 10) || 20 + chunkSize > buffer.length) {
    throw ApiError.badRequest('Malformed WebP image: invalid or truncated image chunk');
  }
}

export function validateFileContent(mimeType: string, originalName: string, buffer: Buffer): void {
  const mime = mimeType.toLowerCase();
  if (!isAllowedUpload(mime, originalName)) {
    throw ApiError.badRequest(`Unsupported or unsafe file type: ${mimeType}`);
  }

  if (buffer.length === 0) {
    throw ApiError.badRequest('Empty files are not allowed');
  }

  if (mime === 'image/png') {
    validatePng(buffer);
    return;
  }

  if (mime === 'image/jpeg') {
    validateJpeg(buffer);
    return;
  }

  if (mime === 'image/gif') {
    validateGif(buffer);
    return;
  }

  if (mime === 'image/webp') {
    validateWebp(buffer);
    return;
  }

  if (mime === 'application/pdf') {
    if (!buffer.subarray(0, 5).toString('ascii').startsWith('%PDF-')) {
      throw ApiError.badRequest('File content does not match PDF signature');
    }
    return;
  }

  if (
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) {
    if (!startsWithBytes(buffer, [0x50, 0x4b, 0x03, 0x04])) {
      throw ApiError.badRequest('File content does not match Office OpenXML signature');
    }
    return;
  }

  if (mime === 'application/msword' || mime === 'application/vnd.ms-excel') {
    if (!startsWithBytes(buffer, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
      throw ApiError.badRequest('File content does not match legacy Office signature');
    }
    return;
  }

  if (mime.startsWith('text/') || mime === 'application/json') {
    if (buffer.includes(0x00)) {
      throw ApiError.badRequest('Binary content is not allowed in text files');
    }
    const text = buffer.toString('utf8');
    if (/<(?:svg|script|html|iframe|object|embed)\b|<!doctype\s+html/i.test(text)) {
      throw ApiError.badRequest('Active HTML/SVG markup is not allowed in text uploads');
    }
    if (mime === 'application/json') {
      try {
        JSON.parse(text);
      } catch {
        throw ApiError.badRequest('Invalid JSON file content');
      }
    }
  }
}

export function buildContentDisposition(mimeType: string, originalName: string): string {
  const dispositionType = SAFE_INLINE_MIMES.has(mimeType.toLowerCase()) ? 'inline' : 'attachment';
  const asciiFallback = originalName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\;\r\n]/g, '_');
  const encoded = encodeURIComponent(originalName);
  return `${dispositionType}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}
