import { describe, expect, it } from 'vitest';
import { splitTextIntoChunks } from '../services/search.service.js';

describe('Stage 5.3 note chunking', () => {
  it('keeps short notes in a single chunk', () => {
    expect(splitTextIntoChunks('A short note.')).toEqual(['A short note.']);
  });

  it('splits long text into bounded, overlapping chunks deterministically', () => {
    const words = Array.from({ length: 2400 }, (_, index) => `token${index}`);
    const source = words.join(' ');
    const first = splitTextIntoChunks(source, 1000, 100);
    const second = splitTextIntoChunks(source, 1000, 100);

    expect(first.length).toBeGreaterThan(1);
    expect(first).toEqual(second);
    expect(first.every((chunk) => chunk.length <= 1000)).toBe(true);
    expect(first[0]!.startsWith('token0')).toBe(true);
    expect(first[first.length - 1]!.endsWith(`token${words.length - 1}`)).toBe(true);

    for (const word of words) {
      expect(first.some((chunk) => chunk.split(' ').includes(word))).toBe(true);
    }
  });

  it('prefers paragraph boundaries when they fit the chunk budget', () => {
    const source = 'A'.repeat(650) + '\n\n' + 'B'.repeat(650) + '\n\n' + 'C'.repeat(650);
    const chunks = splitTextIntoChunks(source, 1000, 100);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join('\n')).toContain('A'.repeat(650));
    expect(chunks.join('\n')).toContain('C'.repeat(650));
  });

  it('rejects invalid chunk sizes and overlap values', () => {
    expect(() => splitTextIntoChunks('text', 10, 1)).toThrow();
    expect(() => splitTextIntoChunks('text', 100, 100)).toThrow();
    expect(() => splitTextIntoChunks('text', 100, -1)).toThrow();
  });
});
