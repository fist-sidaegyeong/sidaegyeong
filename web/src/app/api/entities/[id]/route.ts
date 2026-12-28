import { NextResponse } from "next/server";
import { getReadApiDepsFromEnv } from "@/lib/server/read-env";
import { handleGetEntityCard } from "@/lib/server/read-service";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await context.params;
  const { searchParams } = new URL(request.url);
  const result = await handleGetEntityCard(getReadApiDepsFromEnv(), id, {
    placement_id: searchParams.get("placement_id"),
    place_id: searchParams.get("place_id"),
    scene_date: searchParams.get("scene_date"),
  });
  return NextResponse.json(result.body, {
    status: result.status,
    headers: result.headers,
  });
}
