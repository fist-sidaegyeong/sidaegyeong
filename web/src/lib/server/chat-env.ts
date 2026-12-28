import { getReadApiDepsFromEnv } from "./read-env.ts";
import { SupabaseChatRepository } from "./chat-store.ts";
import type { ChatServiceDeps } from "./chat-types.ts";
import {
  DEFAULT_GEMINI_CHAT_MODEL,
  DEFAULT_GEMINI_EMBEDDING_MODEL,
  GeminiRestClient,
} from "./gemini-client.ts";

/**
 * Builds server-only chat API dependencies from environment variables.
 * Uses `SUPABASE_SERVICE_READ_KEY` ONLY (never `SUPABASE_SERVICE_INGEST_KEY`)
 * and server-only `GEMINI_API_KEY`.
 */
export function getChatServiceDepsFromEnv(
  env: Record<string, string | undefined> = process.env,
): ChatServiceDeps {
  const readDeps = getReadApiDepsFromEnv(env);
  const supabaseUrl = env.SUPABASE_URL?.trim() ?? "";
  const readKey = env.SUPABASE_SERVICE_READ_KEY?.trim() ?? "";
  const isValidReadKey =
    readKey.length > 0 && !readKey.startsWith("sb_publishable_");

  const repository =
    supabaseUrl.startsWith("https://") && isValidReadKey
      ? new SupabaseChatRepository({
          supabaseUrl,
          serviceReadKey: readKey,
        })
      : null;

  const geminiApiKey = env.GEMINI_API_KEY?.trim() ?? "";
  const geminiClient =
    geminiApiKey.length > 0
      ? new GeminiRestClient({
          apiKey: geminiApiKey,
          chatModel: env.GEMINI_CHAT_MODEL?.trim() || DEFAULT_GEMINI_CHAT_MODEL,
          embeddingModel:
            env.GEMINI_EMBEDDING_MODEL?.trim() || DEFAULT_GEMINI_EMBEDDING_MODEL,
        })
      : null;

  return {
    repository,
    readDeps: {
      ...readDeps,
      repository: repository ?? readDeps.repository,
    },
    geminiClient,
  };
}
