import { describe, expect, it } from 'vitest';
import { signBridgeHeaders, verifyBridgeHeaders } from '../src/auth/bridge-hmac.js';
import {
  hashPassword,
  normalizeLaravelBcryptHash,
  verifyLaravelBcrypt,
} from '../src/auth/password.js';

describe('Auth Password ($2y$ Laravel Bcrypt) Unit Tests', () => {
  // Hash chuẩn do Laravel UserFactory tạo cho mật khẩu 'password'
  const LARAVEL_FACTORY_PASSWORD_HASH =
    '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi';

  it('chuẩn hóa prefix $2y$ của PHP sang $2b$ và giữ nguyên $2a$/$2b$', () => {
    expect(normalizeLaravelBcryptHash('$2y$12$abcdefghij')).toBe('$2b$12$abcdefghij');
    expect(normalizeLaravelBcryptHash('$2b$12$abcdefghij')).toBe('$2b$12$abcdefghij');
    expect(normalizeLaravelBcryptHash('$2a$10$abcdefghij')).toBe('$2a$10$abcdefghij');
  });

  it('xác thực chính xác vector hash $2y$ chuẩn của Laravel', async () => {
    await expect(verifyLaravelBcrypt('password', LARAVEL_FACTORY_PASSWORD_HASH)).resolves.toBe(
      true,
    );
    await expect(verifyLaravelBcrypt('wrong-pass', LARAVEL_FACTORY_PASSWORD_HASH)).resolves.toBe(
      false,
    );
  });

  it('tạo và xác thực hash UTF-8 khi chuyển đổi $2b$ <-> $2y$', async () => {
    const plain = 'MậtKhẩu@9Space#2026!';
    const bHash = await hashPassword(plain, 10);
    expect(bHash.startsWith('$2b$10$')).toBe(true);

    const phpStyleHash = bHash.replace(/^\$2b\$/, '$2y$');
    await expect(verifyLaravelBcrypt(plain, phpStyleHash)).resolves.toBe(true);
    await expect(verifyLaravelBcrypt('SaiMatKhau', phpStyleHash)).resolves.toBe(false);
  });

  it('từ chối an toàn các hash rỗng hoặc sai định dạng', async () => {
    await expect(verifyLaravelBcrypt('', LARAVEL_FACTORY_PASSWORD_HASH)).resolves.toBe(false);
    await expect(verifyLaravelBcrypt('password', '')).resolves.toBe(false);
    await expect(verifyLaravelBcrypt('password', 'not-a-bcrypt-hash')).resolves.toBe(false);
    await expect(verifyLaravelBcrypt('password', '$2y$10$short')).resolves.toBe(false);
  });
});

describe('Auth Bridge HMAC Signature Unit Tests', () => {
  const SECRET = 'bridge-super-secret-key-at-least-32-chars';

  it('ký và xác thực hợp lệ header Auth Bridge trong cửa sổ thời gian', () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const headers = signBridgeHeaders({
      secret: SECRET,
      userId: 42,
      workspaceId: 1,
      timestampSec: nowSec,
    });

    const ok = verifyBridgeHeaders(
      {
        userId: headers['x-bridge-user-id'],
        workspaceId: headers['x-bridge-workspace-id'],
        timestamp: headers['x-bridge-timestamp'],
        signature: headers['x-bridge-signature'],
      },
      SECRET,
      60,
    );

    expect(ok).toBe(true);
  });

  it('từ chối replay attack khi timestamp vượt quá maxSkewSeconds', () => {
    const oldSec = Math.floor(Date.now() / 1000) - 120;
    const headers = signBridgeHeaders({
      secret: SECRET,
      userId: '42',
      workspaceId: '1',
      timestampSec: oldSec,
    });

    expect(
      verifyBridgeHeaders(
        {
          userId: headers['x-bridge-user-id'],
          workspaceId: headers['x-bridge-workspace-id'],
          timestamp: headers['x-bridge-timestamp'],
          signature: headers['x-bridge-signature'],
        },
        SECRET,
        60,
      ),
    ).toBe(false);

    const futureSec = Math.floor(Date.now() / 1000) + 120;
    const futureHeaders = signBridgeHeaders({
      secret: SECRET,
      userId: '42',
      workspaceId: '1',
      timestampSec: futureSec,
    });

    expect(
      verifyBridgeHeaders(
        {
          userId: futureHeaders['x-bridge-user-id'],
          workspaceId: futureHeaders['x-bridge-workspace-id'],
          timestamp: futureHeaders['x-bridge-timestamp'],
          signature: futureHeaders['x-bridge-signature'],
        },
        SECRET,
        60,
      ),
    ).toBe(false);
  });

  it('từ chối nếu userId, workspaceId, signature hoặc secret bị giả mạo', () => {
    const headers = signBridgeHeaders({
      secret: SECRET,
      userId: '42',
      workspaceId: '1',
    });

    expect(
      verifyBridgeHeaders(
        {
          userId: '999',
          workspaceId: headers['x-bridge-workspace-id'],
          timestamp: headers['x-bridge-timestamp'],
          signature: headers['x-bridge-signature'],
        },
        SECRET,
      ),
    ).toBe(false);

    expect(
      verifyBridgeHeaders(
        {
          userId: headers['x-bridge-user-id'],
          workspaceId: '2',
          timestamp: headers['x-bridge-timestamp'],
          signature: headers['x-bridge-signature'],
        },
        SECRET,
      ),
    ).toBe(false);

    const origSig = headers['x-bridge-signature'];
    const tamperedSig = origSig.slice(0, -1) + (origSig.endsWith('0') ? '1' : '0');

    expect(
      verifyBridgeHeaders(
        {
          userId: headers['x-bridge-user-id'],
          workspaceId: headers['x-bridge-workspace-id'],
          timestamp: headers['x-bridge-timestamp'],
          signature: tamperedSig,
        },
        SECRET,
      ),
    ).toBe(false);

    expect(
      verifyBridgeHeaders(
        {
          userId: headers['x-bridge-user-id'],
          workspaceId: headers['x-bridge-workspace-id'],
          timestamp: headers['x-bridge-timestamp'],
          signature: headers['x-bridge-signature'],
        },
        'wrong-secret',
      ),
    ).toBe(false);
  });
});
