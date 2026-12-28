import { NextResponse } from "next/server";
import { getReadApiDepsFromEnv } from "@/lib/server/read-env";
import { handleGetHealth } from "@/lib/server/read-service";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const result = await handleGetHealth(getReadApiDepsFromEnv());
  return NextResponse.json(result.body, {
    status: result.status,
    headers: result.headers,
  });
}
