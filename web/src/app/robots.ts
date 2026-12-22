import type { MetadataRoute } from "next";
import { getMetadataBase } from "@/lib/utils/metadata";

export default function robots(): MetadataRoute.Robots {
  const origin = getMetadataBase().origin;

  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/internal/", "/api/internal/"],
      },
    ],
    sitemap: `${origin}/sitemap.xml`,
  };
}
