import {
  DEFAULT_SCENE_DATE,
  DEFAULT_SCENE_ID,
} from "../../types/sidaegyeong.ts";
import { SupabaseReadRepository } from "./read-store.ts";
import type { ReadApiDeps } from "./read-service.ts";
import type { R2SignerConfig } from "./read-types.ts";

/**
 * Builds server-only read API dependencies from environment variables.
 * Uses `SUPABASE_SERVICE_READ_KEY` ONLY (never `SUPABASE_SERVICE_INGEST_KEY`).
 * Checks `GEMINI_API_KEY` presence strictly as a boolean for `/api/health`;
 * read APIs never invoke Gemini.
 */
export function getReadApiDepsFromEnv(
  env: Record<string, string | undefined> = process.env,
): ReadApiDeps {
  const supabaseUrl = env.SUPABASE_URL?.trim() ?? "";
  const readKey = env.SUPABASE_SERVICE_READ_KEY?.trim() ?? "";

  const isValidReadKey =
    readKey.length > 0 && !readKey.startsWith("sb_publishable_");

  const repository =
    supabaseUrl.startsWith("https://") && isValidReadKey
      ? new SupabaseReadRepository({
          supabaseUrl,
          serviceReadKey: readKey,
        })
      : null;

  const accountId = env.R2_ACCOUNT_ID?.trim() ?? "";
  const bucketName = env.R2_BUCKET_NAME?.trim() ?? "";
  const publicBaseUrl = env.R2_PUBLIC_BASE_URL?.trim() ?? "";
  const accessKeyId = env.R2_ACCESS_KEY_ID?.trim() ?? "";
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY?.trim() ?? "";

  const r2Config: R2SignerConfig | null =
    accountId || bucketName || publicBaseUrl || accessKeyId || secretAccessKey
      ? {
          accountId,
          bucketName,
          publicBaseUrl,
          accessKeyId,
          secretAccessKey,
          signedUrlTtlSeconds: 300,
        }
      : null;

  return {
    repository,
    r2Config,
    geminiConfigured: Boolean(env.GEMINI_API_KEY?.trim()),
    defaultSceneId: DEFAULT_SCENE_ID,
    defaultSceneDate: env.NEXT_PUBLIC_DEFAULT_SCENE_DATE?.trim() || DEFAULT_SCENE_DATE,
  };
}
