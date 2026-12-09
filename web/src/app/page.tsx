import Link from "next/link";
import Image from "next/image";
import type { Metadata } from "next";
import {
  ArrowRight,
  Building2,
  CalendarDays,
  Database,
  Image as ImageIcon,
  LayoutGrid,
  Newspaper,
  Users,
} from "lucide-react";
import { HeroSection } from "@/components/portal/hero-section";
import { IntegrationBanner } from "@/components/portal/integration-banner";
import { PortalPageShell } from "@/components/portal/portal-page-shell";
import { PortalStatsCards } from "@/components/portal/portal-stats";
import { SearchBar } from "@/components/portal/search-bar";
import { TopicCarousel } from "@/components/portal/topic-carousel";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { homepageTopics, matchesHomepageTopic } from "@/lib/data/homepage-topics";
import { getPublicDatasets } from "@/lib/services/dataset-service";
import { listPublicDatasets } from "@/lib/services/internal-store";
import { getCombinedInfografisPublications } from "@/lib/services/publication-aggregator-service";
import { loadKabarDataItems } from "@/lib/services/news-service";
import type { Dataset } from "@/lib/types/dataset";
import { AsyncTimeoutError, withTimeout } from "@/lib/utils/async-timeout";
import { formatCompactNumber, formatIndonesianDate } from "@/lib/utils/formatters";
import { buildPageMetadata } from "@/lib/utils/metadata";
import { InfografisCarousel } from "@/components/portal/infografis-carousel";
import { buildDatasetQuery } from "@/lib/utils/query";

export const metadata: Metadata = buildPageMetadata({
  title: "Beranda | Satu Data Bulungan",
  description:
    "Akses portal resmi Satu Data Bulungan untuk menemukan dataset prioritas, statistik data, dan layanan API publik.",
  path: "/",
  keywords: ["Satu Data Bulungan", "dataset Bulungan", "data terbuka Bulungan", "portal data Bulungan"],
});

export const dynamic = "force-dynamic";
const HOMEPAGE_SOURCE_TIMEOUT_MS = 6_500;

function logHomepageSourceFallback(source: string, error: unknown) {
  if (error instanceof AsyncTimeoutError) {
    console.warn(`[homepage] ${source} source timed out, rendering empty fallback.`);
    return;
  }

  console.warn(`[homepage] ${source} source unavailable, rendering empty fallback.`, error);
}

function countDatasetsForHomepageTopic(
  datasets: Dataset[],
  definition: (typeof homepageTopics)[number],
) {
  return datasets.filter((dataset) => matchesHomepageTopic(dataset, definition)).length;
}

function buildHomepageTopicHref(definition: (typeof homepageTopics)[number]) {
  if (definition.filterTopic) {
    return `/dataset${buildDatasetQuery({ topic: definition.filterTopic, sort: "terbaru" })}`;
  }

  return `/dataset${buildDatasetQuery({ q: definition.searchTerm ?? definition.label, sort: "terbaru" })}`;
}

export default async function Home() {
  const [datasets, allKabarDataItems, infografisPayload] = await Promise.all([
    withTimeout(
      getPublicDatasets({ sort: "terbaru" }),
      HOMEPAGE_SOURCE_TIMEOUT_MS,
      "Timeout mengambil dataset homepage.",
    ).catch(async (error) => {
      logHomepageSourceFallback("Dataset", error);
      return listPublicDatasets({ sort: "terbaru" }).catch(() => []);
    }),
    withTimeout(
      loadKabarDataItems(),
      HOMEPAGE_SOURCE_TIMEOUT_MS,
      "Timeout mengambil berita homepage.",
    ).catch((error) => {
      logHomepageSourceFallback("Berita", error);
      return [];
    }),
    withTimeout(
      getCombinedInfografisPublications(),
      HOMEPAGE_SOURCE_TIMEOUT_MS,
      "Timeout mengambil infografis homepage.",
    ).catch((error) => {
      logHomepageSourceFallback("Infografis", error);
      return [];
    }),
  ]);

  const totalTopicCount = homepageTopics.length;
  const totalVisitorCount = datasets.reduce((total, dataset) => total + dataset.viewCount, 0);

  const latestInfografis = infografisPayload.slice(0, 12);
  const totalInfografis = infografisPayload.length;
  const kabarDataItems = allKabarDataItems.slice(0, 3);
  const totalBerita = allKabarDataItems.length;

  const topicItems = homepageTopics.map((item) => ({
    label: item.label,
    datasetCount: countDatasetsForHomepageTopic(datasets, item),
    href: buildHomepageTopicHref(item),
    iconKey: item.iconKey,
    accentColor: item.accentColor,
  }));

  const portalStatItems = [
    {
      label: "Total Dataset",
      value: formatCompactNumber(datasets.length),
      icon: Database,
      accentColor: "#bf3a3a",
      surfaceClassName: "bg-gradient-to-br from-[#fff8f6] via-white to-[#fff4f1]",
    },
    {
      label: "Total Topik",
      value: formatCompactNumber(totalTopicCount),
      icon: LayoutGrid,
      accentColor: "#3a6ebe",
      surfaceClassName: "bg-gradient-to-br from-[#f5f8ff] via-white to-[#eff4ff]",
    },
    {
      label: "Total Berita",
      value: formatCompactNumber(totalBerita),
      icon: Newspaper,
      accentColor: "#d5852d",
      surfaceClassName: "bg-gradient-to-br from-[#fff9f2] via-white to-[#fff4ea]",
    },
    {
      label: "Total Infografis",
      value: formatCompactNumber(totalInfografis),
      icon: ImageIcon,
      accentColor: "#31946a",
      surfaceClassName: "bg-gradient-to-br from-[#f3fbf7] via-white to-[#edf8f2]",
    },
    {
      label: "Total Pengunjung",
      value: formatCompactNumber(totalVisitorCount),
      icon: Users,
      accentColor: "#7555ad",
      surfaceClassName: "bg-gradient-to-br from-[#f8f5ff] via-white to-[#f3eeff]",
    },
  ];

  const beritaIndexHref = "/publikasi-berita";

  return (
    <PortalPageShell activeMenu="beranda">
      <HeroSection
        eyebrow="PORTAL SATU DATA"
        title="SATU DATA BULUNGAN"
        description="Portal resmi Pemerintah Kabupaten Bulungan untuk menyediakan data sektoral yang akurat, mutakhir, terpadu, dan dapat dipertanggungjawabkan sebagai dasar perencanaan, evaluasi, dan layanan publik."
        slogan="Merudung Pebatun de Benuanta"
        highlights={["Akurat", "Mutakhir", "Terpadu", "Akuntabel"]}
        actionHref="/dataset"
        actionLabel="Jelajahi Dataset"
        secondaryHref="/publikasi"
        secondaryLabel="Lihat Publikasi"
      />

      <SearchBar
        action="/dataset"
        placeholder="Cari dataset, indikator, organisasi, atau kata kunci..."
        className="-mt-1"
      />

      <PortalStatsCards items={portalStatItems} />

      <section aria-hidden="true" className="-mt-1">
        <div className="h-px bg-linear-to-r from-transparent via-[#ead79a] to-transparent" />
      </section>

      <TopicCarousel
        title="Topik Satu Data"
        description="Jelajahi dataset berdasarkan topik untuk memudahkan pencarian, pengelompokan, dan pemanfaatan data sesuai sektor."
        items={topicItems}
      />

      <section className="py-2 sm:py-3" aria-label="Berita Satu Data">
        <div className="grid gap-5 xl:grid-cols-[clamp(280px,27vw,420px)_minmax(0,1fr)] xl:items-stretch">
          <div className="flex h-full flex-col justify-center gap-4 p-3 text-left sm:p-4">
            <div className="w-full">
              <h2 className="m-0 font-(family-name:--font-heading) text-3xl font-semibold leading-tight tracking-tight text-(--color-text) sm:text-4xl">
                Berita Satu Data
              </h2>
              <div className="mt-3 h-1.5 w-19 rounded-full bg-(--color-primary)" />
              <p className="mb-0 mt-4 text-base leading-relaxed text-(--color-muted)">
                Informasi terbaru seputar pemutakhiran dataset, tata kelola data, kegiatan statistik sektoral, dan
                pemanfaatan data untuk pengambilan keputusan.
              </p>
            </div>

            <Button asChild size="lg" className="hidden w-fit gap-2 rounded-2xl px-6 xl:inline-flex">
              <Link href={beritaIndexHref} prefetch>
                Lihat Semua Berita
                <ArrowRight className="size-4" />
              </Link>
            </Button>
          </div>

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {kabarDataItems.length > 0 ? (
              kabarDataItems.map((item) => {
                return (
                  <Card
                    key={`${item.href}-${item.date}`}
                    className="flex h-full flex-col overflow-hidden rounded-3xl border-(--color-border) bg-white p-0 shadow-[0_10px_22px_rgba(33,41,52,0.07)] transition hover:-translate-y-0.5 hover:border-[#bcc7d8] hover:shadow-[0_14px_28px_rgba(25,35,52,0.1)]"
                  >
                    <div className="h-1.5 w-full bg-[#8fc8bb]" />
                    <Link href={item.href} target="_blank" rel="noreferrer" className="block">
                      <div className="relative h-48">
                        <Image
                          src={item.imageSrc}
                          alt={item.title}
                          fill
                          className="object-cover"
                          sizes="(max-width: 767px) 100vw, (max-width: 1279px) 50vw, 33vw"
                        />
                      </div>
                    </Link>

                    <div className="flex h-full flex-col p-5 sm:p-6">
                      <h3 className="m-0 line-clamp-3 font-(family-name:--font-heading) text-2xl font-semibold leading-tight tracking-tight text-(--color-text)">
                        <Link
                          href={item.href}
                          target="_blank"
                          rel="noreferrer"
                          className="transition hover:text-[#ab171e]"
                        >
                          {item.title}
                        </Link>
                      </h3>
                      <p className="mb-0 mt-3 line-clamp-2 text-base leading-relaxed text-(--color-muted)">
                        {item.description}
                      </p>
                      <div className="mt-4 flex items-end justify-between gap-4">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-sm text-(--color-muted)">
                            <CalendarDays className="size-4" />
                            {formatIndonesianDate(item.date)}
                          </div>
                          <p className="mb-0 mt-2 inline-flex max-w-full items-center gap-1.5 line-clamp-1 text-sm text-(--color-muted)">
                            <Building2 className="size-4 shrink-0" />
                            {item.organization}
                          </p>
                        </div>
                      </div>
                    </div>
                  </Card>
                );
              })
            ) : (
              <Card className="rounded-3xl border-dashed border-(--color-border) bg-white/70 p-6 md:col-span-2 xl:col-span-3">
                <h3 className="m-0 font-(family-name:--font-heading) text-2xl font-semibold text-(--color-text)">
                  Berita terbaru belum tersedia
                </h3>
                <p className="mb-0 mt-2 text-sm leading-relaxed text-(--color-muted) sm:text-base">
                  Konten berita akan ditampilkan kembali setelah sumber publikasi tersedia.
                </p>
              </Card>
            )}
          </div>

          <div className="flex justify-center xl:hidden">
            <Button asChild size="lg" className="w-fit gap-2 rounded-2xl px-5">
              <Link href={beritaIndexHref} prefetch>
                Lihat Semua Berita
                <ArrowRight className="size-4" />
              </Link>
            </Button>
          </div>
        </div>
      </section>

      <section className="py-2 sm:py-3" aria-label="Infografis Satu Data">
        <div className="mb-5 text-center md:mb-6">
          <h2 className="m-0 font-(family-name:--font-heading) text-3xl font-semibold leading-tight tracking-tight text-(--color-text) sm:text-4xl">
            Infografis Satu Data
          </h2>
          <div className="mx-auto mt-3 h-1.5 w-19 rounded-full bg-(--color-primary)" />
          <p className="mb-0 mt-4 w-full max-w-none text-base leading-relaxed text-(--color-muted)">
            Visualisasi data dan informasi ringkas untuk membantu masyarakat memahami capaian, perkembangan, dan isu
            strategis daerah.
          </p>
        </div>

        <div className="w-full">
          {latestInfografis.length > 0 ? (
            <InfografisCarousel items={latestInfografis} />
          ) : (
            <div className="rounded-2xl border border-dashed border-(--color-border) bg-[#f8fbff] p-5">
              <h3 className="m-0 font-(family-name:--font-heading) text-2xl font-semibold text-(--color-text)">
                Belum ada infografis terbaru
              </h3>
              <p className="mb-0 mt-2 text-sm text-(--color-muted)">
                Daftar Infografis yang tersedia di Portal Satu Data Kabupaten Bulungan.
              </p>
            </div>
          )}
        </div>

        <div className="mt-6 flex justify-center">
          <Button asChild size="lg" className="w-fit gap-2 rounded-full px-6">
            <Link href="/publikasi/infografis" prefetch>
              Lihat Semua Infografis
              <ArrowRight className="size-4" />
            </Link>
          </Button>
        </div>
      </section>

      <IntegrationBanner />
    </PortalPageShell>
  );
}
