import { NextResponse } from "next/server";
import { getChatServiceDepsFromEnv } from "../../../lib/server/chat-env.ts";
import { handlePostChat } from "../../../lib/server/chat-service.ts";
import { NO_STORE_HEADERS } from "../../../lib/server/read-service.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      {
        error: "INVALID_REQUEST",
        detail: "Request body must be valid JSON.",
      },
      { status: 400, headers: { ...NO_STORE_HEADERS } },
    );
  }

  const result = await handlePostChat(getChatServiceDepsFromEnv(), body);
  return NextResponse.json(result.body, {
    status: result.status,
    headers: result.headers,
  });
}
