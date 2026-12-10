import { NextResponse } from "next/server";
import { getPublicDatasetBySlug } from "@/lib/services/dataset-service";
import { incrementDatasetMetric } from "@/lib/services/internal-store";
import { BoundedRateLimiter, extractClientIp } from "@/lib/utils/rate-limit";

export const dynamic = "force-dynamic";

const datasetViewLimiter = new BoundedRateLimiter({
  windowMs: 30 * 60 * 1000,
  maxRequests: 1,
  maxEntries: 5000,
});

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await context.params;
    const cleanSlug = slug.trim();
    if (!cleanSlug || !/^[a-zA-Z0-9._-]+$/.test(cleanSlug)) {
      return NextResponse.json({ success: false, error: "Slug dataset tidak valid." }, { status: 400 });
    }

    const dataset = await getPublicDatasetBySlug(cleanSlug, { includePreview: false });
    if (!dataset) {
      return NextResponse.json({ success: false, error: "Dataset tidak ditemukan." }, { status: 404 });
    }

    const key = `${extractClientIp(request)}:${cleanSlug}`;
    const limit = datasetViewLimiter.check(key);
    if (!limit.limited) {
      await incrementDatasetMetric({ slug: cleanSlug }, "view");
    }

    return NextResponse.json({ success: true, counted: !limit.limited });
  } catch {
    return NextResponse.json({ success: false }, { status: 500 });
  }
}
