import type { MetadataRoute } from "next";
import { getPublicDatasets } from "@/lib/services/dataset-service";
import { withTimeout } from "@/lib/utils/async-timeout";
import { getMetadataBase } from "@/lib/utils/metadata";

export const dynamic = "force-dynamic";

const STATIC_PUBLIC_ROUTES = [
  "/",
  "/dataset",
  "/publikasi",
  "/publikasi-berita",
  "/publikasi-buku-digital",
  "/publikasi/infografis",
  "/publikasi-regulasi",
  "/publikasi-petunjuk-teknis",
  "/topik",
  "/organisasi",
  "/layanan-data",
  "/tentang/profil-sdi",
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = getMetadataBase().origin;
  const now = new Date();

  const staticEntries: MetadataRoute.Sitemap = STATIC_PUBLIC_ROUTES.map((route) => ({
    url: `${origin}${route}`,
    lastModified: now,
    changeFrequency: route === "/" || route === "/dataset" ? "daily" : "weekly",
    priority: route === "/" ? 1 : 0.8,
  }));

  const datasets = await withTimeout(
    getPublicDatasets({ sort: "terbaru" }),
    4_000,
    "Timeout memuat sitemap dataset.",
  ).catch(() => []);

  const datasetEntries: MetadataRoute.Sitemap = datasets.map((dataset) => ({
    url: `${origin}/dataset/${dataset.slug}`,
    lastModified: dataset.lastUpdated ? new Date(dataset.lastUpdated) : now,
    changeFrequency: "weekly",
    priority: 0.7,
  }));

  return [...staticEntries, ...datasetEntries];
}
