import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";

export const PRIVATE_PRIMARY_SOURCES_BUCKET = "primary-sources" as const;

export interface StoredArtifactReceipt {
  bucket: string;
  object_key: string;
  byte_size: number;
  content_sha256: string;
  mime_type: string;
  action: "uploaded_and_verified" | "reused_verified" | "dry_run_planned";
  roundtrip_verified: boolean;
}

export interface ArtifactStorageClient {
  ensureUploadedAndVerified(params: {
    localFilePath: string;
    objectKey: string;
    mimeType: string;
    expectedSha256?: string;
    dryRun?: boolean;
  }): Promise<StoredArtifactReceipt>;
}

export function sha256Buffer(buf: Buffer | Uint8Array): string {
  return createHash("sha256").update(buf).digest("hex");
}

/**
 * Builds a deterministic, collision-resistant object key that embeds
 * `source_id`, `artifact_version`, and a 12-char content SHA-256 prefix so
 * revised files NEVER overwrite an earlier version's stored object.
 */
export function buildArtifactObjectKey(params: {
  archiveSlug: string;
  sourceId: string;
  artifactVersion: string;
  contentSha256: string;
  localFilePath: string;
}): string {
  const safeArchive = params.archiveSlug
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "") || "archive";
  const extMatch = /\.([a-zA-Z0-9]{1,8})$/.exec(basename(params.localFilePath));
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : ".bin";
  const shortHash = params.contentSha256.slice(0, 12);
  return `${safeArchive}/${params.sourceId}/${params.artifactVersion}/${shortHash}${ext}`;
}

/**
 * Local in-memory storage double for deterministic unit tests (idempotency,
 * round-trip hash verification, and upload-then-DB-fail isolation).
 */
export class InMemoryArtifactStorage implements ArtifactStorageClient {
  readonly objects = new Map<string, { bytes: Buffer; mimeType: string }>();
  uploadCalls = 0;

  async ensureUploadedAndVerified(params: {
    localFilePath: string;
    objectKey: string;
    mimeType: string;
    expectedSha256?: string;
    dryRun?: boolean;
  }): Promise<StoredArtifactReceipt> {
    const bytes = readFileSync(params.localFilePath);
    const localSha = sha256Buffer(bytes);
    if (params.expectedSha256 && params.expectedSha256.toLowerCase() !== localSha) {
      throw new Error(
        `Local file SHA-256 mismatch for ${params.localFilePath}: expected ${params.expectedSha256}, got ${localSha}`,
      );
    }
    if (params.dryRun) {
      return {
        bucket: PRIVATE_PRIMARY_SOURCES_BUCKET,
        object_key: params.objectKey,
        byte_size: bytes.byteLength,
        content_sha256: localSha,
        mime_type: params.mimeType,
        action: "dry_run_planned",
        roundtrip_verified: false,
      };
    }

    const existing = this.objects.get(params.objectKey);
    if (existing) {
      const existingSha = sha256Buffer(existing.bytes);
      if (
        existingSha !== localSha ||
        existing.bytes.byteLength !== bytes.byteLength
      ) {
        throw new Error(
          `Stored object hash/size conflict at ${params.objectKey}: refusing to overwrite.`,
        );
      }
      return {
        bucket: PRIVATE_PRIMARY_SOURCES_BUCKET,
        object_key: params.objectKey,
        byte_size: bytes.byteLength,
        content_sha256: localSha,
        mime_type: params.mimeType,
        action: "reused_verified",
        roundtrip_verified: true,
      };
    }

    this.uploadCalls++;
    this.objects.set(params.objectKey, {
      bytes: Buffer.from(bytes),
      mimeType: params.mimeType,
    });
    const roundtrip = this.objects.get(params.objectKey)!;
    const roundtripSha = sha256Buffer(roundtrip.bytes);
    if (
      roundtripSha !== localSha ||
      roundtrip.bytes.byteLength !== bytes.byteLength
    ) {
      throw new Error(`Round-trip verification failed for ${params.objectKey}.`);
    }

    return {
      bucket: PRIVATE_PRIMARY_SOURCES_BUCKET,
      object_key: params.objectKey,
      byte_size: bytes.byteLength,
      content_sha256: localSha,
      mime_type: params.mimeType,
      action: "uploaded_and_verified",
      roundtrip_verified: true,
    };
  }
}

/**
 * Private Supabase Storage client (`primary-sources` bucket, `service_role` secret key only).
 * Always checks for an existing identical object before uploading, refuses overwrites
 * (`x-upsert: false`), and re-downloads every newly uploaded file to verify byte size + SHA-256.
 */
export class SupabasePrivateStorageClient implements ArtifactStorageClient {
  private readonly baseUrl: string;
  private readonly serviceKey: string;
  private readonly bucket: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: {
    supabaseUrl: string;
    serviceIngestKey: string;
    bucket?: string;
    fetchImpl?: typeof fetch;
  }) {
    const trimmedUrl = (options.supabaseUrl ?? "").trim();
    if (!trimmedUrl.startsWith("https://")) {
      throw new Error("SUPABASE_URL must be an https:// URL.");
    }
    const trimmedKey = (options.serviceIngestKey ?? "").trim();
    if (!trimmedKey || trimmedKey.startsWith("sb_publishable_")) {
      throw new Error(
        "SUPABASE_SERVICE_INGEST_KEY must be a server secret key, not a publishable key.",
      );
    }
    this.baseUrl = trimmedUrl.replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");
    this.serviceKey = trimmedKey;
    this.bucket = options.bucket ?? PRIVATE_PRIMARY_SOURCES_BUCKET;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private authHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      apikey: this.serviceKey,
      ...(extra ?? {}),
    };
    if (!this.serviceKey.startsWith("sb_secret_")) {
      headers.Authorization = `Bearer ${this.serviceKey}`;
    }
    return headers;
  }

  private objectUrl(objectKey: string): string {
    const encodedPath = objectKey
      .split("/")
      .map((seg) => encodeURIComponent(seg))
      .join("/");
    return `${this.baseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}/${encodedPath}`;
  }

  private async downloadObject(objectKey: string): Promise<Buffer | null> {
    const url = this.objectUrl(objectKey);
    let res = await this.fetchImpl(url, {
      method: "GET",
      headers: this.authHeaders(),
    });
    if (res.status === 401 || res.status === 403) {
      res = await this.fetchImpl(url, {
        method: "GET",
        headers: {
          apikey: this.serviceKey,
          Authorization: `Bearer ${this.serviceKey}`,
        },
      });
    }
    if (res.status === 404 || res.status === 400) {
      return null;
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(
        `Storage GET ${this.bucket}/${objectKey} failed (${res.status}): ${body.slice(0, 180)}`,
      );
    }
    return Buffer.from(await res.arrayBuffer());
  }

  async ensureUploadedAndVerified(params: {
    localFilePath: string;
    objectKey: string;
    mimeType: string;
    expectedSha256?: string;
    dryRun?: boolean;
  }): Promise<StoredArtifactReceipt> {
    const stat = statSync(params.localFilePath);
    if (!stat.isFile() || stat.size <= 0) {
      throw new Error(`Invalid local artifact file: ${params.localFilePath}`);
    }
    const bytes = readFileSync(params.localFilePath);
    const localSha = sha256Buffer(bytes);

    if (params.expectedSha256 && params.expectedSha256.toLowerCase() !== localSha) {
      throw new Error(
        `Local file SHA-256 mismatch for ${params.localFilePath}: expected ${params.expectedSha256}, got ${localSha}`,
      );
    }

    if (params.dryRun) {
      return {
        bucket: this.bucket,
        object_key: params.objectKey,
        byte_size: bytes.byteLength,
        content_sha256: localSha,
        mime_type: params.mimeType,
        action: "dry_run_planned",
        roundtrip_verified: false,
      };
    }

    // 1. Check if already stored (avoid duplicate upload & verify integrity)
    const existingBytes = await this.downloadObject(params.objectKey);
    if (existingBytes !== null) {
      const existingSha = sha256Buffer(existingBytes);
      if (
        existingSha !== localSha ||
        existingBytes.byteLength !== bytes.byteLength
      ) {
        throw new Error(
          `Existing object at ${this.bucket}/${params.objectKey} has different SHA-256 or byte size; refusing overwrite.`,
        );
      }
      return {
        bucket: this.bucket,
        object_key: params.objectKey,
        byte_size: bytes.byteLength,
        content_sha256: localSha,
        mime_type: params.mimeType,
        action: "reused_verified",
        roundtrip_verified: true,
      };
    }

    // 2. Upload with x-upsert: false (never overwrite an existing object key)
    const url = this.objectUrl(params.objectKey);
    let uploadRes = await this.fetchImpl(url, {
      method: "POST",
      headers: this.authHeaders({
        "Content-Type": params.mimeType,
        "x-upsert": "false",
      }),
      body: bytes,
    });
    if (uploadRes.status === 401 || uploadRes.status === 403) {
      uploadRes = await this.fetchImpl(url, {
        method: "POST",
        headers: {
          apikey: this.serviceKey,
          Authorization: `Bearer ${this.serviceKey}`,
          "Content-Type": params.mimeType,
          "x-upsert": "false",
        },
        body: bytes,
      });
    }
    if (!uploadRes.ok) {
      const errBody = await uploadRes.text().catch(() => "");
      throw new Error(
        `Storage upload ${this.bucket}/${params.objectKey} failed (${uploadRes.status}): ${errBody.slice(0, 200)}`,
      );
    }

    // 3. Re-download and verify byte size + SHA-256 round-trip
    const roundtripBytes = await this.downloadObject(params.objectKey);
    if (!roundtripBytes) {
      throw new Error(
        `Round-trip download returned empty/404 for ${this.bucket}/${params.objectKey}.`,
      );
    }
    const roundtripSha = sha256Buffer(roundtripBytes);
    if (
      roundtripSha !== localSha ||
      roundtripBytes.byteLength !== bytes.byteLength
    ) {
      throw new Error(
        `Round-trip verification mismatch for ${this.bucket}/${params.objectKey}: expected ${bytes.byteLength}B/${localSha}, got ${roundtripBytes.byteLength}B/${roundtripSha}.`,
      );
    }

    return {
      bucket: this.bucket,
      object_key: params.objectKey,
      byte_size: bytes.byteLength,
      content_sha256: localSha,
      mime_type: params.mimeType,
      action: "uploaded_and_verified",
      roundtrip_verified: true,
    };
  }
}
