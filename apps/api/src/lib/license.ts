import crypto, { type JsonWebKey, type KeyObject } from 'node:crypto';
import { installationIdRegex } from '@school-erp/contracts';
import { env } from '../config/env.js';
import { prisma } from './prisma.js';

export interface OfflineLicenseData {
  schoolSlug: string;
  schoolName: string;
  expiresAt: string;
  graceDays: number;
  modules: string[];
}

export interface VerifiedLicenseResult {
  valid: boolean;
  status: 'valid' | 'grace' | 'expired' | 'invalid_signature';
  data?: OfflineLicenseData;
}

export function signOfflineLicense(
  data: OfflineLicenseData,
  signingSecret = env.SESSION_SECRET,
): { payload: string; signature: string } {
  const payload = Buffer.from(JSON.stringify(data), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', signingSecret).update(payload).digest('hex');
  return { payload, signature };
}

export function verifyOfflineLicense(
  payload: string,
  signature: string,
  signingSecret = env.SESSION_SECRET,
  now = new Date(),
): VerifiedLicenseResult {
  const expectedSig = crypto.createHmac('sha256', signingSecret).update(payload).digest('hex');
  const bufA = Buffer.from(signature);
  const bufB = Buffer.from(expectedSig);
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return { valid: false, status: 'invalid_signature' };
  }

  const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as OfflineLicenseData;
  const expiryMs = new Date(parsed.expiresAt).getTime();
  const graceMs = expiryMs + (parsed.graceDays ?? 14) * 24 * 60 * 60 * 1000;
  const nowMs = now.getTime();

  if (nowMs <= expiryMs) return { valid: true, status: 'valid', data: parsed };
  if (nowMs <= graceMs) return { valid: true, status: 'grace', data: parsed };
  return { valid: false, status: 'expired', data: parsed };
}

const INST_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const DAY_MS = 24 * 60 * 60 * 1000;
const LICENSE_KEYPAIR_SETTING = 'platform_license_keypair';
const WHATSAPP_CONFIG_SETTING = 'whatsapp_billing_config';

export interface SignedLicensePayload {
  installationId: string;
  expiry: number;
  plan: string;
  planCode?: string;
  clientDetails?: string;
  signature: string;
}

export interface DeactivationPayload {
  type: 'deactivation';
  oldInstallationId: string;
  oldLicenseKey: string;
  deactivatedAt: string;
  signature?: string;
}

export interface WhatsappBillingConfig {
  whatsappNumber: string;
  paymentInstructions: string;
}

/** Deterministic school-scoped Installation ID matching ARS-INST-XXXX-XXXX-XXXX format. */
export function getSchoolInstallationId(schoolId: string): string {
  const digest = crypto.createHash('sha256').update(`sms-inst:${schoolId}`).digest();
  let chars = '';
  for (let i = 0; i < 12; i += 1) {
    chars += INST_ALPHABET[digest[i]! % INST_ALPHABET.length];
  }
  return `SMS-INST-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export function hashLicenseKey(licenseKey: string): string {
  return crypto.createHash('sha256').update(licenseKey.trim()).digest('hex');
}

function parseKeyInput(raw: string, kind: 'private' | 'public'): KeyObject {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    const jwk = JSON.parse(trimmed) as JsonWebKey;
    return crypto.createPrivateKey({ key: jwk, format: 'jwk' });
  }
  if (trimmed.includes('BEGIN ')) {
    return kind === 'private' ? crypto.createPrivateKey(trimmed) : crypto.createPublicKey(trimmed);
  }
  const decoded = Buffer.from(trimmed, 'base64').toString('utf8');
  if (decoded.trim().startsWith('{')) {
    const jwk = JSON.parse(decoded) as JsonWebKey;
    return kind === 'private'
      ? crypto.createPrivateKey({ key: jwk, format: 'jwk' })
      : crypto.createPublicKey({ key: jwk, format: 'jwk' });
  }
  return kind === 'private' ? crypto.createPrivateKey(decoded) : crypto.createPublicKey(decoded);
}

function parsePublicKeyInput(raw: string): KeyObject {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    return crypto.createPublicKey({ key: JSON.parse(trimmed) as JsonWebKey, format: 'jwk' });
  }
  if (trimmed.includes('BEGIN ')) {
    return crypto.createPublicKey(trimmed);
  }
  const decoded = Buffer.from(trimmed, 'base64').toString('utf8');
  return decoded.trim().startsWith('{')
    ? crypto.createPublicKey({ key: JSON.parse(decoded) as JsonWebKey, format: 'jwk' })
    : crypto.createPublicKey(decoded);
}

/** Loads ECDSA P-256 keypair from env or persists one in system_settings for platform signing. */
export async function getPlatformLicenseKeypair(): Promise<{
  privateKey: KeyObject;
  publicKey: KeyObject;
  publicJwk: JsonWebKey;
}> {
  if (env.LICENSE_PRIVATE_KEY) {
    const privateKey = parseKeyInput(env.LICENSE_PRIVATE_KEY, 'private');
    const publicKey = env.LICENSE_PUBLIC_KEY
      ? parsePublicKeyInput(env.LICENSE_PUBLIC_KEY)
      : crypto.createPublicKey(privateKey);
    return { privateKey, publicKey, publicJwk: publicKey.export({ format: 'jwk' }) };
  }

  const existing = await prisma.systemSetting.findUnique({ where: { key: LICENSE_KEYPAIR_SETTING } });
  const stored = existing?.value as { privateJwk?: JsonWebKey; publicJwk?: JsonWebKey } | null;
  if (stored?.privateJwk && stored?.publicJwk) {
    return {
      privateKey: crypto.createPrivateKey({ key: stored.privateJwk, format: 'jwk' }),
      publicKey: crypto.createPublicKey({ key: stored.publicJwk, format: 'jwk' }),
      publicJwk: stored.publicJwk,
    };
  }

  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const privateJwk = privateKey.export({ format: 'jwk' });
  const publicJwk = publicKey.export({ format: 'jwk' });

  await prisma.systemSetting.upsert({
    where: { key: LICENSE_KEYPAIR_SETTING },
    update: {},
    create: { key: LICENSE_KEYPAIR_SETTING, value: { privateJwk, publicJwk } as object },
  });

  // Re-read in case a concurrent startup request inserted first.
  const latest = await prisma.systemSetting.findUnique({ where: { key: LICENSE_KEYPAIR_SETTING } });
  const val = latest?.value as { privateJwk: JsonWebKey; publicJwk: JsonWebKey };
  return {
    privateKey: crypto.createPrivateKey({ key: val.privateJwk, format: 'jwk' }),
    publicKey: crypto.createPublicKey({ key: val.publicJwk, format: 'jwk' }),
    publicJwk: val.publicJwk,
  };
}

export async function getVerificationPublicKey(): Promise<KeyObject> {
  if (env.LICENSE_PUBLIC_KEY) {
    return parsePublicKeyInput(env.LICENSE_PUBLIC_KEY);
  }
  const { publicKey } = await getPlatformLicenseKeypair();
  return publicKey;
}

/** Signs `{installationId}|{expiry}|{plan}` with ECDSA P-256 SHA-256 (WebCrypto IEEE-P1363 compatible). */
export function buildSignedLicenseKey(
  input: {
    installationId: string;
    expiry: number;
    plan: string;
    planCode?: string;
    clientDetails?: string;
  },
  privateKey: KeyObject,
): string {
  const msg = `${input.installationId}|${input.expiry}|${input.plan}`;
  const sig = crypto.sign('sha256', Buffer.from(msg, 'utf8'), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  const payload: SignedLicensePayload = {
    installationId: input.installationId,
    expiry: input.expiry,
    plan: input.plan,
    ...(input.planCode ? { planCode: input.planCode } : {}),
    ...(input.clientDetails ? { clientDetails: input.clientDetails } : {}),
    signature: sig.toString('base64'),
  };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
}

export function decodeSignedLicenseKey(rawKey: string): SignedLicensePayload {
  let token = rawKey.trim();
  if (token.startsWith('SMS-LIC-')) token = token.slice('SMS-LIC-'.length);
  else if (token.startsWith('ARS-LIC-')) token = token.slice('ARS-LIC-'.length);

  const json = Buffer.from(token, 'base64').toString('utf8');
  const parsed = JSON.parse(json) as Partial<SignedLicensePayload>;
  if (
    typeof parsed.installationId !== 'string' ||
    !installationIdRegex.test(parsed.installationId) ||
    typeof parsed.expiry !== 'number' ||
    !Number.isFinite(parsed.expiry) ||
    typeof parsed.plan !== 'string' ||
    !parsed.plan.trim() ||
    typeof parsed.signature !== 'string' ||
    !parsed.signature.trim()
  ) {
    throw new Error('Malformed license key payload');
  }
  return parsed as SignedLicensePayload;
}

export function verifySignedLicenseKey(
  rawKey: string,
  opts: {
    publicKey: KeyObject;
    expectedInstallationId?: string;
    nowMs?: number;
  },
): {
  valid: boolean;
  status: 'valid' | 'expired' | 'invalid_signature' | 'installation_mismatch' | 'malformed';
  payload?: SignedLicensePayload;
  error?: string;
} {
  let payload: SignedLicensePayload;
  try {
    payload = decodeSignedLicenseKey(rawKey);
  } catch (err) {
    return {
      valid: false,
      status: 'malformed',
      error: err instanceof Error ? err.message : 'Invalid license key format',
    };
  }

  const msg = Buffer.from(`${payload.installationId}|${payload.expiry}|${payload.plan}`, 'utf8');
  const sigBuf = Buffer.from(payload.signature, 'base64');

  // Support IEEE-P1363 (64-byte WebCrypto standard) and fallback DER encoding.
  let sigOk = false;
  try {
    sigOk = crypto.verify(
      'sha256',
      msg,
      { key: opts.publicKey, dsaEncoding: sigBuf.length === 64 ? 'ieee-p1363' : 'der' },
      sigBuf,
    );
  } catch {
    sigOk = false;
  }

  if (!sigOk) {
    return { valid: false, status: 'invalid_signature', payload, error: 'Invalid license signature' };
  }

  if (opts.expectedInstallationId && payload.installationId !== opts.expectedInstallationId) {
    return {
      valid: false,
      status: 'installation_mismatch',
      payload,
      error: `License is bound to ${payload.installationId}, expected ${opts.expectedInstallationId}`,
    };
  }

  const nowMs = opts.nowMs ?? Date.now();
  if (payload.expiry <= nowMs) {
    return { valid: false, status: 'expired', payload, error: 'License key has expired' };
  }

  return { valid: true, status: 'valid', payload };
}

function deactivationSignMessage(oldInstallationId: string, oldLicenseKey: string, deactivatedAt: string): Buffer {
  return Buffer.from(`deactivation|${oldInstallationId}|${hashLicenseKey(oldLicenseKey)}|${deactivatedAt}`, 'utf8');
}

export function buildDeactivationCode(
  input: {
    oldInstallationId: string;
    oldLicenseKey: string;
    deactivatedAt?: string;
  },
  privateKey?: KeyObject,
): string {
  const oldLicenseKey = input.oldLicenseKey.trim();
  const deactivatedAt = input.deactivatedAt ?? new Date().toISOString();
  const signature = privateKey
    ? crypto
        .sign('sha256', deactivationSignMessage(input.oldInstallationId, oldLicenseKey, deactivatedAt), {
          key: privateKey,
          dsaEncoding: 'ieee-p1363',
        })
        .toString('base64')
    : undefined;
  const payload: DeactivationPayload = {
    type: 'deactivation',
    oldInstallationId: input.oldInstallationId,
    oldLicenseKey,
    deactivatedAt,
    ...(signature ? { signature } : {}),
  };
  return `SMS-DEACT-${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')}`;
}

export function verifyDeactivationCode(deact: DeactivationPayload, publicKey: KeyObject): boolean {
  if (typeof deact.signature !== 'string' || !deact.signature.trim()) return false;
  const sigBuf = Buffer.from(deact.signature, 'base64');
  try {
    return crypto.verify(
      'sha256',
      deactivationSignMessage(deact.oldInstallationId, deact.oldLicenseKey, deact.deactivatedAt),
      { key: publicKey, dsaEncoding: sigBuf.length === 64 ? 'ieee-p1363' : 'der' },
      sigBuf,
    );
  } catch {
    return false;
  }
}

export function parseDeactivationCode(rawCode: string): DeactivationPayload {
  const trimmed = rawCode.trim();
  const prefix = trimmed.startsWith('ARS-DEACT-')
    ? 'ARS-DEACT-'
    : trimmed.startsWith('SMS-DEACT-')
      ? 'SMS-DEACT-'
      : null;
  if (!prefix) {
    throw new Error('Deactivation code must start with SMS-DEACT- or ARS-DEACT-');
  }
  const parsed = JSON.parse(Buffer.from(trimmed.slice(prefix.length), 'base64').toString('utf8')) as Partial<DeactivationPayload>;
  if (
    parsed.type !== 'deactivation' ||
    typeof parsed.oldInstallationId !== 'string' ||
    typeof parsed.oldLicenseKey !== 'string' ||
    typeof parsed.deactivatedAt !== 'string'
  ) {
    throw new Error('Malformed deactivation code payload');
  }
  return parsed as DeactivationPayload;
}

export function normalizeWhatsappDigits(raw: string | undefined | null): string {
  return (raw ?? '').replace(/\D/g, '');
}

export function buildWhatsappUrl(phone: string | undefined | null, message: string): string | null {
  const digits = normalizeWhatsappDigits(phone);
  if (digits.length < 7) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export async function getWhatsappBillingConfig(): Promise<WhatsappBillingConfig> {
  const row = await prisma.systemSetting.findUnique({ where: { key: WHATSAPP_CONFIG_SETTING } });
  const val = (row?.value ?? {}) as Partial<WhatsappBillingConfig>;
  return {
    whatsappNumber: (val.whatsappNumber ?? env.WHATSAPP_BILLING_NUMBER ?? '').trim(),
    paymentInstructions: (val.paymentInstructions ?? '').trim(),
  };
}

export async function saveWhatsappBillingConfig(config: WhatsappBillingConfig): Promise<WhatsappBillingConfig> {
  const clean: WhatsappBillingConfig = {
    whatsappNumber: config.whatsappNumber.trim(),
    paymentInstructions: config.paymentInstructions.trim(),
  };
  await prisma.systemSetting.upsert({
    where: { key: WHATSAPP_CONFIG_SETTING },
    update: { value: clean as object },
    create: { key: WHATSAPP_CONFIG_SETTING, value: clean as object },
  });
  return clean;
}
