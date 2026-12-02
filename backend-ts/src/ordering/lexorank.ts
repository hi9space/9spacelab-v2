import { ConflictError, ValidationError } from '../common/errors.js';

/**
 * Bảng chữ cái Base-62 theo đúng thứ tự mã ASCII (48..57, 65..90, 97..122),
 * khớp 100% với `COLLATE "C"` trong PostgreSQL.
 */
export const LEXORANK_ALPHABET =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
export const LEXORANK_BASE = LEXORANK_ALPHABET.length; // 62
export const MAX_RANK_LENGTH = 32;

const MID_INDEX = Math.floor(LEXORANK_BASE / 2); // 31 -> 'V'
const MID_CHAR = LEXORANK_ALPHABET[MID_INDEX]!;

/** Lỗi nội bộ báo hiệu cần rebalance (prevRank === nextRank hoặc biên bị kẹt). */
export class RankCollisionError extends Error {
  constructor(message = 'Rank collision detected; section rebalance required.') {
    super(message);
    this.name = 'RankCollisionError';
  }
}

/** So sánh 2 chuỗi rank theo đúng byte-order ASCII (tương đương COLLATE "C"). */
export function compareRanks(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function charIndex(ch: string): number {
  const idx = LEXORANK_ALPHABET.indexOf(ch);
  if (idx === -1) {
    throw new ValidationError(`Invalid Lexorank character: "${ch}"`, 'INVALID_RANK');
  }
  return idx;
}

function assertValidRank(rank: string, label: string): void {
  if (rank.length === 0) {
    throw new ValidationError(`${label} must not be empty`, 'INVALID_RANK');
  }
  for (let i = 0; i < rank.length; i++) {
    charIndex(rank[i]!);
  }
}

/** Sinh chuỗi rank nhỏ hơn `next` theo thứ tự từ điển (kết thúc khác '0'). */
function generateLessThan(next: string): string {
  for (let i = 0; i < next.length; i++) {
    const d = charIndex(next[i]!);
    if (d > 1) {
      return next.slice(0, i) + LEXORANK_ALPHABET[Math.floor(d / 2)]!;
    }
    if (d === 1) {
      return next.slice(0, i) + '0' + MID_CHAR;
    }
  }
  throw new RankCollisionError('Cannot generate rank before boundary ending with "0".');
}

/** Sinh chuỗi rank lớn hơn `prev` theo thứ tự từ điển (kết thúc khác '0'). */
function generateGreaterThan(prev: string): string {
  if (prev.length === 0) {
    return MID_CHAR;
  }
  for (let i = 0; i < prev.length; i++) {
    const d = charIndex(prev[i]!);
    if (d < LEXORANK_BASE - 1) {
      const nextDigit = Math.floor((d + LEXORANK_BASE) / 2);
      return prev.slice(0, i) + LEXORANK_ALPHABET[nextDigit]!;
    }
  }
  return prev + MID_CHAR;
}

/**
 * Tạo chuỗi Lexorank nằm giữa `prevRank` và `nextRank` theo thứ tự ASCII Base-62 (`COLLATE "C"`).
 * Hỗ trợ đầy đủ 4 trường hợp: danh sách rỗng, chèn đầu, chèn cuối và chèn giữa 2 phần tử.
 * Duy trì bất biến ký tự cuối luôn khác `'0'` để không gian thứ tự luôn trù mật.
 */
export function generateRankBetween(
  prevRank: string | null,
  nextRank: string | null,
): string {
  if (prevRank === null && nextRank === null) {
    return MID_CHAR;
  }
  if (prevRank === null && nextRank !== null) {
    assertValidRank(nextRank, 'nextRank');
    return generateLessThan(nextRank);
  }
  if (prevRank !== null && nextRank === null) {
    assertValidRank(prevRank, 'prevRank');
    return generateGreaterThan(prevRank);
  }

  const prev = prevRank!;
  const next = nextRank!;
  assertValidRank(prev, 'prevRank');
  assertValidRank(next, 'nextRank');

  const cmp = compareRanks(prev, next);
  if (cmp > 0) {
    throw new ConflictError(
      'Invalid ordering bounds: prevRank is greater than nextRank. Please refresh and retry.',
      'STALE_ORDER_POSITION',
      { prevRank: prev, nextRank: next, action: 'REFRESH_REQUIRED' },
    );
  }
  if (cmp === 0) {
    throw new RankCollisionError('prevRank equals nextRank; rebalance required.');
  }

  const minLen = Math.min(prev.length, next.length);
  for (let i = 0; i < minLen; i++) {
    const a = charIndex(prev[i]!);
    const b = charIndex(next[i]!);
    if (a === b) continue;
    if (b - a > 1) {
      return prev.slice(0, i) + LEXORANK_ALPHABET[Math.floor((a + b) / 2)]!;
    }
    return prev.slice(0, i + 1) + generateGreaterThan(prev.slice(i + 1));
  }

  // `prev` là tiền tố thực sự của `next`
  return prev + generateLessThan(next.slice(minLen));
}

/**
 * Sinh dãy `count` chuỗi rank giãn cách đều nhau (kết thúc khác '0') để rebalance toàn bộ section.
 */
export function generateBalancedRanks(count: number): string[] {
  if (count <= 0) return [];

  let width = 4;
  while (Math.floor(LEXORANK_BASE ** width / (count + 1)) < 64 && width < 8) {
    width++;
  }

  const step = Math.floor(LEXORANK_BASE ** width / (count + 1));
  const ranks: string[] = [];

  for (let i = 1; i <= count; i++) {
    let val = i * step;
    if (val % LEXORANK_BASE === 0) {
      val += 1;
    }
    let encoded = '';
    for (let p = 0; p < width; p++) {
      encoded = LEXORANK_ALPHABET[val % LEXORANK_BASE]! + encoded;
      val = Math.floor(val / LEXORANK_BASE);
    }
    ranks.push(encoded);
  }
  return ranks;
}
