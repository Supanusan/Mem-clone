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

export function validateFileContent(mimeType: string, originalName: string, buffer: Buffer): void {
  const mime = mimeType.toLowerCase();
  if (!isAllowedUpload(mime, originalName)) {
    throw ApiError.badRequest(`Unsupported or unsafe file type: ${mimeType}`);
  }

  if (buffer.length === 0) {
    throw ApiError.badRequest('Empty files are not allowed');
  }

  if (mime === 'image/png') {
    if (!startsWithBytes(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
      throw ApiError.badRequest('File content does not match PNG signature');
    }
    return;
  }

  if (mime === 'image/jpeg') {
    if (!startsWithBytes(buffer, [0xff, 0xd8, 0xff])) {
      throw ApiError.badRequest('File content does not match JPEG signature');
    }
    return;
  }

  if (mime === 'image/gif') {
    const header = buffer.subarray(0, 6).toString('ascii');
    if (header !== 'GIF87a' && header !== 'GIF89a') {
      throw ApiError.badRequest('File content does not match GIF signature');
    }
    return;
  }

  if (mime === 'image/webp') {
    const riff = buffer.subarray(0, 4).toString('ascii');
    const webp = buffer.subarray(8, 12).toString('ascii');
    if (riff !== 'RIFF' || webp !== 'WEBP') {
      throw ApiError.badRequest('File content does not match WebP signature');
    }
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
