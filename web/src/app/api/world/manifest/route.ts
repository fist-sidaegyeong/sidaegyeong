import { NextResponse } from "next/server";
import { getReadApiDepsFromEnv } from "@/lib/server/read-env";
import { handleGetWorldManifest } from "@/lib/server/read-service";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  const result = await handleGetWorldManifest(getReadApiDepsFromEnv(), {
    scene_id: searchParams.get("scene_id"),
    scene_date: searchParams.get("scene_date"),
    place_id: searchParams.get("place_id"),
  });
  return NextResponse.json(result.body, {
    status: result.status,
    headers: result.headers,
  });
}
