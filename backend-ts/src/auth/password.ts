import bcrypt from 'bcryptjs';

const BCRYPT_REGEX = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

/**
 * Chuẩn hóa prefix `$2y$` của PHP/Laravel `password_hash()` sang `$2b$`
 * để tương thích 100% với thuật toán Blowfish trong JavaScript (`bcryptjs`).
 */
export function normalizeLaravelBcryptHash(hash: string): string {
  if (hash.startsWith('$2y$')) {
    return `$2b$${hash.slice(4)}`;
  }
  return hash;
}

/**
 * Xác thực mật khẩu plain-text với hash `$2y$`, `$2b$` hoặc `$2a$` từ Laravel/Node.
 */
export async function verifyLaravelBcrypt(
  plainPassword: string,
  storedHash: string,
): Promise<boolean> {
  if (!plainPassword || !storedHash || !BCRYPT_REGEX.test(storedHash)) {
    return false;
  }

  const normalized = normalizeLaravelBcryptHash(storedHash);
  return bcrypt.compare(plainPassword, normalized);
}

/**
 * Tạo mật khẩu bcrypt mới (mặc định cost = 12 khớp `BCRYPT_ROUNDS=12` của dự án).
 */
export async function hashPassword(plainPassword: string, rounds = 12): Promise<string> {
  return bcrypt.hash(plainPassword, rounds);
}
