import { describe, expect, it } from 'vitest';
import { ConflictError } from '../src/common/errors.js';
import {
  compareRanks,
  generateBalancedRanks,
  generateRankBetween,
  LEXORANK_ALPHABET,
  RankCollisionError,
} from '../src/ordering/lexorank.js';

describe('Lexorank pure generator (Base-62 ASCII)', () => {
  it('alphabet strictly matches ASCII ascending byte order', () => {
    for (let i = 1; i < LEXORANK_ALPHABET.length; i++) {
      expect(LEXORANK_ALPHABET.charCodeAt(i - 1)).toBeLessThan(
        LEXORANK_ALPHABET.charCodeAt(i),
      );
    }
    expect(LEXORANK_ALPHABET).toHaveLength(62);
  });

  it('handles all 4 insertion cases: empty, head, tail, and middle', () => {
    const first = generateRankBetween(null, null);
    expect(first).toBe('V');

    const head = generateRankBetween(null, first);
    expect(compareRanks(head, first)).toBe(-1);

    const tail = generateRankBetween(first, null);
    expect(compareRanks(first, tail)).toBe(-1);

    const mid = generateRankBetween(head, first);
    expect(compareRanks(head, mid)).toBe(-1);
    expect(compareRanks(mid, first)).toBe(-1);
  });

  it('rejects prevRank > nextRank with 409 ConflictError', () => {
    expect(() => generateRankBetween('z', 'A')).toThrow(ConflictError);
    try {
      generateRankBetween('a1', 'Z9');
    } catch (err) {
      expect(err).toBeInstanceOf(ConflictError);
      expect((err as ConflictError).statusCode).toBe(409);
      expect((err as ConflictError).code).toBe('STALE_ORDER_POSITION');
    }
  });

  it('throws RankCollisionError when prevRank === nextRank', () => {
    expect(() => generateRankBetween('V', 'V')).toThrow(RankCollisionError);
  });

  it('handles tight prefix boundaries without ever ending in "0"', () => {
    const cases: Array<[string | null, string | null]> = [
      [null, '1'],
      [null, '01'],
      ['A', 'B'],
      ['A', 'A1'],
      ['A', 'A01'],
      ['z', null],
      ['Az', 'B'],
    ];

    for (const [prev, next] of cases) {
      const rank = generateRankBetween(prev, next);
      expect(rank.endsWith('0')).toBe(false);
      if (prev !== null) expect(compareRanks(prev, rank)).toBe(-1);
      if (next !== null) expect(compareRanks(rank, next)).toBe(-1);
    }
  });

  it('maintains strict ordering across 100 consecutive insertions into the exact same slot', () => {
    const prev = 'F';
    let next = 'V';
    const inserted: string[] = [];

    for (let i = 0; i < 100; i++) {
      const r = generateRankBetween(prev, next);
      expect(compareRanks(prev, r)).toBe(-1);
      expect(compareRanks(r, next)).toBe(-1);
      expect(r.endsWith('0')).toBe(false);
      inserted.push(r);
      next = r; // Lần sau chèn ngay trước phần tử vừa tạo (giữa prev và phần tử mới nhất)
    }

    // Thứ tự mong đợi từ nhỏ đến lớn: [prev, inserted[99], inserted[98], ..., inserted[0], 'V']
    const expected = [...inserted].reverse();
    const sorted = [...inserted].sort(compareRanks);
    expect(sorted).toEqual(expected);
  });

  it('generates evenly spaced balanced ranks without trailing zeros', () => {
    for (const count of [1, 10, 100, 1500]) {
      const ranks = generateBalancedRanks(count);
      expect(ranks).toHaveLength(count);
      for (let i = 0; i < ranks.length; i++) {
        expect(ranks[i]!.endsWith('0')).toBe(false);
        if (i > 0) {
          expect(compareRanks(ranks[i - 1]!, ranks[i]!)).toBe(-1);
        }
      }
    }
  });
});
