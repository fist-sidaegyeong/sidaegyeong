import type { DbPublicMediaRow, R2SignerConfig } from "./read-types.ts";

const DEFAULT_SIGNED_URL_TTL = 300; // 5 minutes
const MIN_SIGNED_URL_TTL = 60;
const MAX_SIGNED_URL_TTL = 300;

/** Validates that an external URL is strictly `https://` with no embedded credentials. */
export function isSafePublicHttpsUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.trim().length === 0) return false;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    return true;
  } catch {
    return false;
  }
}

/** Prevents path traversal, query injection, or control chars in R2 object keys. */
export function isSafeR2Key(key: unknown): key is string {
  if (typeof key !== "string" || key.length === 0) return false;
  if (
    key.startsWith("/") ||
    key.includes("\\") ||
    key.includes("..") ||
    key.includes("//")
  ) {
    return false;
  }
  if (key.includes("?") || key.includes("#") || /[\u0000-\u001f]/.test(key)) {
    return false;
  }
  return true;
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function encodeR2Path(key: string): string {
  return key.split("/").map(encodeRfc3986).join("/");
}

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256Hex(message: string): Promise<string> {
  const data = new TextEncoder().encode(message);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return toHex(digest);
}

async function hmacSha256(
  key: Uint8Array | string,
  message: string,
): Promise<ArrayBuffer> {
  const keyBytes =
    typeof key === "string"
      ? new TextEncoder().encode(key)
      : (key as Uint8Array);
  const keyCopy = new Uint8Array(keyBytes.byteLength);
  keyCopy.set(keyBytes);
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    keyCopy,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(message));
}

function formatAmzDate(now: Date): { amzDate: string; dateStamp: string } {
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8),
  };
}

/**
 * Creates an AWS SigV4 Presigned GET URL for a Cloudflare R2 object (`access_mode: signed_url`).
 * Uses Web Crypto only (compatible with Node 22/24 and Vercel server runtimes).
 */
export async function createR2PresignedGetUrl(
  config: R2SignerConfig,
  objectKey: string,
  now: Date = new Date(),
): Promise<string | null> {
  if (!isSafeR2Key(objectKey)) return null;
  if (
    !config.accountId ||
    !config.bucketName ||
    !config.accessKeyId ||
    !config.secretAccessKey
  ) {
    return null;
  }

  const rawTtl = config.signedUrlTtlSeconds ?? DEFAULT_SIGNED_URL_TTL;
  const ttl = Math.min(MAX_SIGNED_URL_TTL, Math.max(MIN_SIGNED_URL_TTL, Math.floor(rawTtl)));
  const region = "auto";
  const service = "s3";
  const host = `${config.accountId}.r2.cloudflarestorage.com`;
  const canonicalUri = `/${encodeRfc3986(config.bucketName)}/${encodeR2Path(objectKey)}`;
  const { amzDate, dateStamp } = formatAmzDate(now);
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;

  const queryParams: Array<[string, string]> = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${config.accessKeyId}/${credentialScope}`],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(ttl)],
    ["X-Amz-SignedHeaders", "host"],
  ];
  queryParams.sort(([a], [b]) => a.localeCompare(b));
  const canonicalQuery = queryParams
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .join("&");

  const canonicalHeaders = `host:${host}\n`;
  const canonicalRequest = [
    "GET",
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = await hmacSha256(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = await hmacSha256(new Uint8Array(kDate), region);
  const kService = await hmacSha256(new Uint8Array(kRegion), service);
  const kSigning = await hmacSha256(new Uint8Array(kService), "aws4_request");
  const signature = toHex(await hmacSha256(new Uint8Array(kSigning), stringToSign));

  return `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

export function buildPublicCdnUrl(
  publicBaseUrl: string | null | undefined,
  objectKey: string,
): string | null {
  if (!publicBaseUrl || !isSafePublicHttpsUrl(publicBaseUrl)) return null;
  const parsedBase = new URL(publicBaseUrl);
  if (
    parsedBase.hostname === "example.com" ||
    parsedBase.hostname.endsWith(".example.com")
  ) {
    return null;
  }
  if (!isSafeR2Key(objectKey)) return null;
  const trimmedBasePath = parsedBase.pathname.replace(/^\/+|\/+$/g, "");
  if (
    trimmedBasePath.length > 0 &&
    (objectKey === trimmedBasePath ||
      objectKey.startsWith(`${trimmedBasePath}/`))
  ) {
    // Reject duplicate path prefix (e.g. base ending in `/glb` + key `glb/...`)
    return null;
  }
  const base = publicBaseUrl.replace(/\/+$/, "");
  const full = `${base}/${encodeR2Path(objectKey)}`;
  return isSafePublicHttpsUrl(full) ? full : null;
}

export function isR2SigningConfigured(config: Partial<R2SignerConfig> | null): boolean {
  if (!config) return false;
  return Boolean(
    config.accountId &&
      config.bucketName &&
      config.accessKeyId &&
      config.secretAccessKey,
  );
}

/**
 * Resolves a single approved, non-revoked `public_media` row into a safe visitor URL.
 * Fails closed: returns `null` if R2 signing is required and unconfigured, or if the key is unsafe.
 */
export async function resolveMediaUrl(
  media: DbPublicMediaRow,
  config: R2SignerConfig | null,
  now: Date = new Date(),
): Promise<string | null> {
  if (!isSafeR2Key(media.r2_key)) return null;
  if (media.access_mode === "signed_url") {
    if (!config || !isR2SigningConfigured(config)) return null;
    return createR2PresignedGetUrl(config, media.r2_key, now);
  }
  return buildPublicCdnUrl(config?.publicBaseUrl, media.r2_key);
}
