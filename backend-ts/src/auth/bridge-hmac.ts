import { createHmac, timingSafeEqual } from 'node:crypto';

export interface BridgeSignaturePayload {
  userId: string;
  workspaceId: string;
  timestamp: string;
  signature: string;
}

export function computeBridgeHmac(
  secret: string,
  userId: string,
  workspaceId: string,
  timestamp: string,
): string {
  return createHmac('sha256', secret)
    .update(`${userId}:${workspaceId}:${timestamp}`)
    .digest('hex');
}

export function signBridgeHeaders(params: {
  secret: string;
  userId: string | number;
  workspaceId: string | number;
  timestampSec?: number;
}): {
  'x-bridge-user-id': string;
  'x-bridge-workspace-id': string;
  'x-bridge-timestamp': string;
  'x-bridge-signature': string;
} {
  const userId = String(params.userId);
  const workspaceId = String(params.workspaceId);
  const timestamp = String(params.timestampSec ?? Math.floor(Date.now() / 1000));
  const signature = computeBridgeHmac(params.secret, userId, workspaceId, timestamp);

  return {
    'x-bridge-user-id': userId,
    'x-bridge-workspace-id': workspaceId,
    'x-bridge-timestamp': timestamp,
    'x-bridge-signature': signature,
  };
}

/**
 * Kiểm tra chữ ký HMAC từ Reverse Proxy / Laravel Auth Bridge (chống timing attack & replay attack).
 */
export function verifyBridgeHeaders(
  payload: BridgeSignaturePayload,
  secret: string,
  maxSkewSeconds = 60,
): boolean {
  if (!secret || !payload.userId || !payload.timestamp || !payload.signature) {
    return false;
  }

  const tsNum = Number(payload.timestamp);
  if (!Number.isFinite(tsNum)) return false;

  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > maxSkewSeconds) {
    return false;
  }

  const expectedHex = computeBridgeHmac(
    secret,
    payload.userId,
    payload.workspaceId,
    payload.timestamp,
  );
  const expectedBuf = Buffer.from(expectedHex, 'utf8');
  const providedBuf = Buffer.from(payload.signature, 'utf8');

  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }

  return timingSafeEqual(expectedBuf, providedBuf);
}
