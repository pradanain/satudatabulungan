import "server-only";

import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { getRolePermissions, hasPermission, normalizeInternalRole } from "@/lib/utils/internal-auth";
import { dirname } from "node:path";
import opdDirectory from "@/lib/data/opd-directory.json";
import { matchesHomepageTopicFilter } from "@/lib/data/homepage-topics";
import { buildRealLocalDatasets } from "@/lib/data/real-local-datasets";
import type {
  Dataset,
  DatasetFilterOptions,
  DatasetFilters,
  DatasetSort,
  PortalStats,
} from "@/lib/types/dataset";
import type {
  DatasetDraftInput,
  DatasetUpdateInput,
  InternalAuditLog,
  InternalDataset,
  InternalNotification,
  InternalOrganization,
  InternalPortalStore,
  InternalRole,
  InternalSession,
  InternalTopicReference,
  InternalUser,
  InternalWorkflowEvent,
  PortalSettings,
  DatasetNote,
  DatasetNoteType,
  DatasetNoteCategory,
  InternalPublication,
} from "@/lib/types/internal";
import { canTransition, normalizeDatasetStatus, type WorkflowItem } from "@/lib/types/workflow";
import { sanitizeStoredText } from "@/lib/utils/input-sanitizer";
import { resolveLocalStorePath } from "@/lib/utils/local-store-path";
import { syncInternalDatasetToCkan } from "@/lib/services/ckan-dataset-sync";

const STORE_VERSION = 6;
const defaultSort: DatasetSort = "terbaru";
const PASSWORD_HASH_PREFIX = "scrypt";

type SeedAccountSpec = {
  username: string;
  name: string;
  role: InternalRole;
  mustChangePassword: boolean;
  email?: string;
  orgId?: string;
  shortName?: string;
  category?: string;
};

const SEED_ACCOUNT_SPECS: SeedAccountSpec[] = [
  // Administrator Portal
  {
    username: "admin",
    name: "Administrator Portal",
    role: "admin",
    mustChangePassword: false,
    email: "admin@bulungankab.go.id",
    orgId: "opd-dkip",
    shortName: "Administrator Portal",
    category: "Pengelola Sistem",
  },
  // DAFTAR USERNAME PERANGKAT DAERAH (1 - 39)
  { username: "disdikbud", name: "Dinas Pendidikan dan Kebudayaan", role: "produsen", mustChangePassword: true, orgId: "opd-dikbud", shortName: "Disdikbud", category: "Layanan Dasar" },
  { username: "dinkes", name: "Dinas Kesehatan", role: "produsen", mustChangePassword: true, orgId: "opd-dinkes", shortName: "Dinkes", category: "Layanan Dasar" },
  { username: "dpupr", name: "Dinas Pekerjaan Umum dan Penataan Ruang", role: "produsen", mustChangePassword: true, orgId: "opd-dpupr", shortName: "DPUPR", category: "Infrastruktur" },
  { username: "dprkpp", name: "Dinas Perumahan Rakyat, Kawasan Permukiman dan Pertanahan", role: "produsen", mustChangePassword: true, orgId: "opd-pupr", shortName: "DPRKPP", category: "Infrastruktur" },
  { username: "satpolpppmk", name: "Satuan Polisi Pamong Praja dan Pemadam Kebakaran", role: "produsen", mustChangePassword: true, orgId: "opd-satpolpppmk", shortName: "Satpol PP & PMK", category: "Ketertiban Umum" },
  { username: "bpbd", name: "Badan Penanggulangan Bencana Daerah", role: "produsen", mustChangePassword: true, orgId: "opd-bpbd", shortName: "BPBD", category: "Ketertiban Umum" },
  { username: "dinsos", name: "Dinas Sosial", role: "produsen", mustChangePassword: true, orgId: "opd-dinsos", shortName: "Dinsos", category: "Layanan Dasar" },
  { username: "dp3ap2kb", name: "Dinas Pemberdayaan Perempuan dan Perlindungan Anak serta Pengendalian Penduduk dan Keluarga Berencana", role: "produsen", mustChangePassword: true, orgId: "opd-dp3ap2kb", shortName: "DP3AP2KB", category: "Layanan Dasar" },
  { username: "ketpang", name: "Dinas Ketahanan Pangan", role: "produsen", mustChangePassword: true, orgId: "opd-ketpang", shortName: "Dinas Ketahanan Pangan", category: "Perekonomian" },
  { username: "dlh", name: "Dinas Lingkungan Hidup", role: "produsen", mustChangePassword: true, orgId: "opd-dlh", shortName: "DLH", category: "Infrastruktur" },
  { username: "disdukcapil", name: "Dinas Kependudukan dan Pencatatan Sipil", role: "produsen", mustChangePassword: true, orgId: "opd-disdukcapil", shortName: "Disdukcapil", category: "Layanan Dasar" },
  { username: "dpmd", name: "Dinas Pemberdayaan Masyarakat dan Desa", role: "produsen", mustChangePassword: true, orgId: "opd-dpmd", shortName: "DPMD", category: "Pemerintahan" },
  { username: "dishub", name: "Dinas Perhubungan", role: "produsen", mustChangePassword: true, orgId: "opd-dishub", shortName: "Dishub", category: "Infrastruktur" },
  { username: "dkip", name: "Dinas Komunikasi, Informatika dan Persandian", role: "walidata", mustChangePassword: true, orgId: "opd-dkip", shortName: "DKIP", category: "Layanan Teknis" },
  { username: "dkukmpp", name: "Dinas Koperasi Usaha Kecil dan Menengah, Perindustrian dan Perdagangan", role: "produsen", mustChangePassword: true, orgId: "opd-koperasi", shortName: "DKUKMPP", category: "Perekonomian" },
  { username: "dpmptsp", name: "Dinas Penanaman Modal dan Pelayanan Terpadu Satu Pintu", role: "produsen", mustChangePassword: true, orgId: "opd-dpmptsp", shortName: "DPMPTSP", category: "Perekonomian" },
  { username: "dkop", name: "Dinas Kepemudaan, Olahraga dan Pariwisata", role: "produsen", mustChangePassword: true, orgId: "opd-dkop", shortName: "DKOP", category: "Perekonomian" },
  { username: "dpk", name: "Dinas Perpustakaan dan Kearsipan", role: "produsen", mustChangePassword: true, orgId: "opd-dpk", shortName: "DPK", category: "Layanan Teknis" },
  { username: "diskan", name: "Dinas Perikanan", role: "produsen", mustChangePassword: true, orgId: "opd-diskan", shortName: "Dinas Perikanan", category: "Perekonomian" },
  { username: "distan", name: "Dinas Pertanian", role: "produsen", mustChangePassword: true, orgId: "opd-pertanian", shortName: "Dinas Pertanian", category: "Perekonomian" },
  { username: "disnakertrans", name: "Dinas Transmigrasi dan Tenaga Kerja", role: "produsen", mustChangePassword: true, orgId: "opd-disnakertrans", shortName: "Disnakertrans", category: "Perekonomian" },
  { username: "setda", name: "Sekretariat Daerah", role: "produsen", mustChangePassword: true, orgId: "opd-setda", shortName: "Setda", category: "Pemerintahan" },
  { username: "setwan", name: "Sekretariat DPRD", role: "produsen", mustChangePassword: true, orgId: "opd-setwan", shortName: "Setwan", category: "Pemerintahan" },
  { username: "bappedalitbang", name: "Badan Perencanaan Pembangunan Daerah, Penelitian dan Pengembangan", role: "sekretariat", mustChangePassword: true, orgId: "opd-bappedalitbang", shortName: "Bappeda Litbang", category: "Perencanaan" },
  { username: "bkad", name: "Badan Keuangan dan Aset Daerah", role: "produsen", mustChangePassword: true, orgId: "opd-bkad", shortName: "BKAD", category: "Keuangan" },
  { username: "bapenda", name: "Badan Pendapatan Daerah", role: "produsen", mustChangePassword: true, orgId: "opd-bapenda", shortName: "Bapenda", category: "Keuangan" },
  { username: "bkpsdm", name: "Badan Kepegawaian dan Pengembangan Sumber Daya Manusia", role: "produsen", mustChangePassword: true, orgId: "opd-bkpsdm", shortName: "BKPSDM", category: "Pemerintahan" },
  { username: "inspektorat", name: "Inspektorat", role: "produsen", mustChangePassword: true, orgId: "opd-inspektorat", shortName: "Inspektorat", category: "Pengawasan" },
  { username: "bakesbangpol", name: "Badan Kesatuan Bangsa dan Politik", role: "produsen", mustChangePassword: true, orgId: "opd-bakesbangpol", shortName: "Bakesbangpol", category: "Pemerintahan" },
  { username: "kectanjungpalas", name: "Kecamatan Tanjung Palas", role: "produsen", mustChangePassword: true, orgId: "opd-kectanjungpalas", shortName: "Kec. Tanjung Palas", category: "Kecamatan" },
  { username: "kectanjungpalasbarat", name: "Kecamatan Tanjung Palas Barat", role: "produsen", mustChangePassword: true, orgId: "opd-kectanjungpalasbarat", shortName: "Kec. Tanjung Palas Barat", category: "Kecamatan" },
  { username: "kectanjungpalasutara", name: "Kecamatan Tanjung Palas Utara", role: "produsen", mustChangePassword: true, orgId: "opd-kectanjungpalasutara", shortName: "Kec. Tanjung Palas Utara", category: "Kecamatan" },
  { username: "kectanjungpalastimur", name: "Kecamatan Tanjung Palas Timur", role: "produsen", mustChangePassword: true, orgId: "opd-kectanjungpalastimur", shortName: "Kec. Tanjung Palas Timur", category: "Kecamatan" },
  { username: "kectanjungselor", name: "Kecamatan Tanjung Selor", role: "produsen", mustChangePassword: true, orgId: "opd-kectanjungselor", shortName: "Kec. Tanjung Selor", category: "Kecamatan" },
  { username: "kectanjungpalastengah", name: "Kecamatan Tanjung Palas Tengah", role: "produsen", mustChangePassword: true, orgId: "opd-kectanjungpalastengah", shortName: "Kec. Tanjung Palas Tengah", category: "Kecamatan" },
  { username: "kecpeso", name: "Kecamatan Peso", role: "produsen", mustChangePassword: true, orgId: "opd-kecpeso", shortName: "Kec. Peso", category: "Kecamatan" },
  { username: "kecpesohilir", name: "Kecamatan Peso Hilir", role: "produsen", mustChangePassword: true, orgId: "opd-kecpesohilir", shortName: "Kec. Peso Hilir", category: "Kecamatan" },
  { username: "kecsekatak", name: "Kecamatan Sekatak", role: "produsen", mustChangePassword: true, orgId: "opd-kecsekatak", shortName: "Kec. Sekatak", category: "Kecamatan" },
  { username: "kecbunyu", name: "Kecamatan Bunyu", role: "produsen", mustChangePassword: true, orgId: "opd-kecbunyu", shortName: "Kec. Bunyu", category: "Kecamatan" },
  // USULAN AKUN TAMBAHAN (1 - 7)
  { username: "bps6502", name: "Badan Pusat Statistik Kabupaten Bulungan", role: "pembina", mustChangePassword: true, email: "bps6502@bps.go.id", orgId: "opd-bps", shortName: "BPS Bulungan", category: "Statistik" },
  { username: "bappedalitbangkaltara", name: "Badan Perencanaan Pembangunan Daerah, Penelitian dan Pengembangan Provinsi Kalimantan Utara", role: "viewer", mustChangePassword: true, email: "bappedalitbangkaltara@kaltaraprov.go.id", orgId: "opd-bappedalitbangkaltara", shortName: "Bappeda Litbang Prov. Kaltara", category: "Instansi Provinsi" },
  { username: "bagorganisasi", name: "Bagian Organisasi Sekretariat Daerah", role: "produsen", mustChangePassword: true, orgId: "opd-bagorganisasi", shortName: "Bag. Organisasi Setda", category: "Pemerintahan" },
  { username: "bagpemerintahan", name: "Bagian Pemerintahan Sekretariat Daerah", role: "produsen", mustChangePassword: true, orgId: "opd-bagpemerintahan", shortName: "Bag. Pemerintahan Setda", category: "Pemerintahan" },
  { username: "bagumum", name: "Bagian Umum Sekretariat Daerah", role: "produsen", mustChangePassword: true, orgId: "opd-bagumum", shortName: "Bag. Umum Setda", category: "Pemerintahan" },
  { username: "bidpsik", name: "Bidang Perekonomian, SDA, Infrastruktur, dan Kewilayahan Bappeda Litbang", role: "produsen", mustChangePassword: true, orgId: "opd-bidpsik", shortName: "Bid. PSIK Bappeda Litbang", category: "Perencanaan" },
  { username: "rsud", name: "RSUD", role: "produsen", mustChangePassword: true, orgId: "opd-rsud", shortName: "RSUD", category: "Layanan Dasar" },
];

function resolveSeedAccountCredential(spec: SeedAccountSpec): { password: string; mustChangePassword: boolean } {
  const configuredBootstrap = process.env.INTERNAL_BOOTSTRAP_PASSWORD?.trim();
  const useUsernamePasswords = process.env.INTERNAL_SEED_USE_USERNAME_PASSWORDS?.trim().toLowerCase() === "true";
  const adminMustChange = process.env.INTERNAL_ADMIN_MUST_CHANGE_PASSWORD?.trim().toLowerCase() === "true";

  if (process.env.NODE_ENV === "production") {
    if (!configuredBootstrap) {
      throw new Error("INTERNAL_BOOTSTRAP_PASSWORD wajib dikonfigurasi di production.");
    }

    if (spec.username === "admin") {
      return {
        password: configuredBootstrap,
        mustChangePassword: adminMustChange,
      };
    }

    if (useUsernamePasswords) {
      return {
        password: spec.username,
        mustChangePassword: true,
      };
    }

    return {
      password: randomBytes(24).toString("base64url"),
      mustChangePassword: true,
    };
  }

  if (spec.username === "admin") {
    return {
      password: configuredBootstrap || "bulungan-dev-admin",
      mustChangePassword: false,
    };
  }

  return {
    password: configuredBootstrap || spec.username,
    mustChangePassword: spec.mustChangePassword,
  };
}

function getLocalPath(filename: string): string {
  return resolveLocalStorePath(filename, "internal-portal-store");
}

function getStorePath(): string {
  return getLocalPath("internal-portal-store.json");
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 90);
}

function pickUserIdByRole(users: InternalUser[], role: InternalRole): string {
  return users.find((user) => user.role === role)?.id ?? users[0]?.id ?? "system";
}

function formatSizeLabel(format: Dataset["formats"][number]): string {
  if (format === "API" || format === "JSON") {
    return "JSON";
  }

  if (format === "PDF") {
    return "640 KB";
  }

  if (format === "XLSX") {
    return "1.4 MB";
  }

  return "1.2 MB";
}

function hashInternalPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 32).toString("hex");
  return `${PASSWORD_HASH_PREFIX}$${salt}$${hash}`;
}

function isHashedInternalPassword(value: string): boolean {
  return value.startsWith(`${PASSWORD_HASH_PREFIX}$`);
}

function verifyInternalPassword(storedPassword: string, candidatePassword: string): boolean {
  if (!isHashedInternalPassword(storedPassword)) {
    return storedPassword === candidatePassword;
  }

  const [, salt, expectedHash] = storedPassword.split("$");
  if (!salt || !expectedHash) {
    return false;
  }

  const expected = Buffer.from(expectedHash, "hex");
  const actual = scryptSync(candidatePassword, salt, expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function toInternalWorkflowEvent(
  slug: string,
  actor: string,
  actorName: string,
  actorRole: InternalRole,
  fromStatus: string,
  toStatus: Dataset["status"],
  at: string,
  reviewNote?: string,
): InternalWorkflowEvent {
  return {
    id: `${slug}-${at}-${toStatus}`.toLowerCase(),
    slug,
    actor,
    actorName,
    actorRole,
    at,
    fromStatus,
    toStatus,
    persistedTo: "mock-api",
    reviewNote,
  };
}


function buildOrganizations(): InternalOrganization[] {
  type OpdDirectoryEntry = {
    name?: string;
    email?: string;
    phone?: string;
    whatsapp?: string;
  };

  function hasOpdName(entry: OpdDirectoryEntry): entry is OpdDirectoryEntry & { name: string } {
    return typeof entry.name === "string" && entry.name.trim().length > 0;
  }

  const entries = opdDirectory as OpdDirectoryEntry[];
  
  const mapped = entries
    .filter(hasOpdName)
    .map((entry) => {
      const name = entry.name.trim();
      let slug = slugify(name);
      
      // Map legacy IDs to match existing accounts & guard checks
      let id = `opd-${slug}`;
      let shortName = name;
      let category = "Layanan Teknis";
      
      if (name.includes("Kependudukan")) {
        slug = "disdukcapil";
        id = "opd-disdukcapil";
        shortName = "Disdukcapil";
        category = "Layanan Dasar";
      } else if (name.includes("Kesehatan")) {
        slug = "dinkes";
        id = "opd-dinkes";
        shortName = "Dinas Kesehatan";
        category = "Layanan Dasar";
      } else if (name.includes("Ketahanan Pangan")) {
        slug = "ketpang";
        id = "opd-ketpang";
        shortName = "Dinas Ketahanan Pangan";
        category = "Layanan Dasar";
      } else if (name.includes("Pendidikan")) {
        id = "opd-dikbud";
        shortName = "Dinas Pendidikan";
        category = "Layanan Dasar";
      } else if (name.includes("Koperasi") || name.includes("UMKM")) {
        id = "opd-koperasi";
        shortName = "Dinas Koperasi & UKM";
        category = "Perekonomian";
      } else if (name.includes("Lingkungan Hidup")) {
        id = "opd-dlh";
        shortName = "DLH";
        category = "Infrastruktur";
      } else if (name.includes("Sosial")) {
        id = "opd-dinsos";
        shortName = "Dinas Sosial";
        category = "Layanan Dasar";
      } else if (name.includes("Pertanian")) {
        id = "opd-pertanian";
        shortName = "Dinas Pertanian";
        category = "Perekonomian";
      } else if (name.includes("Perencanaan") || name.includes("Bappeda")) {
        id = "opd-bappedalitbang";
        shortName = "Bappeda Litbang";
        category = "Perencanaan";
      } else if (name.includes("Komunikasi") || name.includes("DKIP")) {
        id = "opd-dkip";
        shortName = "DKIP";
        category = "Layanan Teknis";
      } else if (name.includes("Perumahan Rakyat") || name.includes("Kawasan Permukiman")) {
        id = "opd-pupr";
        shortName = "Dinas PUPR";
        category = "Infrastruktur";
      }
      
      return {
        id,
        slug,
        name,
        shortName,
        category,
        leadName: "Kepala Instansi",
        leadTitle: "Kepala",
        email: entry.email?.trim() || `${slug}@bulungankab.go.id`,
        phone: entry.phone?.trim() || entry.whatsapp?.trim() || "-",
        datasetTarget: 10,
        status: "Aktif" as const,
        lastUpdated: new Date().toISOString(),
      };
    });

  // Ensure all organizations from SEED_ACCOUNT_SPECS exist
  const existingIds = new Set(mapped.map((org) => org.id));
  for (const spec of SEED_ACCOUNT_SPECS) {
    const orgId = spec.orgId ?? `opd-${spec.username}`;
    if (!existingIds.has(orgId)) {
      mapped.push({
        id: orgId,
        slug: spec.username,
        name: spec.name,
        shortName: spec.shortName ?? spec.name,
        category: spec.category ?? "Layanan Teknis",
        leadName: "Kepala Instansi",
        leadTitle: "Kepala",
        email: spec.email ?? `${spec.username}@bulungankab.go.id`,
        phone: "-",
        datasetTarget: 10,
        status: "Aktif",
        lastUpdated: new Date().toISOString(),
      });
      existingIds.add(orgId);
    }
  }

  const seenIds = new Set<string>();
  return mapped.filter((org) => {
    if (seenIds.has(org.id)) return false;
    seenIds.add(org.id);
    return true;
  });
}

function getRoleTitle(role: InternalRole, orgName: string): string {
  switch (role) {
    case "admin":
      return "Administrator Portal";
    case "sekretariat":
      return "Koordinator Sekretariat Satu Data";
    case "walidata":
      return "Koordinator Walidata";
    case "pembina":
      return "Pembina Data";
    case "viewer":
      return `Viewer (${orgName})`;
    default:
      return `Produsen Data ${orgName}`;
  }
}

function buildUsers(): InternalUser[] {
  return SEED_ACCOUNT_SPECS.map((spec, index) => {
    const orgId = spec.orgId ?? `opd-${spec.username}`;
    const shortName = spec.shortName ?? spec.name;
    const cred = resolveSeedAccountCredential(spec);
    return {
      id: `user-${spec.username}`,
      username: spec.username,
      password: hashInternalPassword(cred.password),
      name: spec.name,
      email: spec.email ?? `${spec.username}@bulungankab.go.id`,
      phone: "-",
      role: spec.role,
      title: getRoleTitle(spec.role, shortName),
      organizationId: orgId,
      avatar: index % 2 === 0 ? ("male" as const) : ("female" as const),
      permissions: getRolePermissions(spec.role),
      status: "Aktif" as const,
      mustChangePassword: cred.mustChangePassword,
      sessionVersion: 1,
    };
  });
}

function buildTopics(organizations: InternalOrganization[]): InternalTopicReference[] {
  const stewardBySlug = new Map(organizations.map((item) => [item.slug, item.id]));
  return [
    {
      id: "topic-kependudukan",
      slug: "kependudukan",
      name: "Kependudukan",
      code: "TOP-001",
      stewardOrganizationId: stewardBySlug.get("disdukcapil") ?? "opd-disdukcapil",
      description: "Topik data kependudukan, sosial, dan kepesertaan layanan publik.",
      recommendedFormat: "CSV",
      defaultFrequency: "Tahunan",
      status: "Aktif",
    },
    {
      id: "topic-kesehatan",
      slug: "kesehatan",
      name: "Kesehatan",
      code: "TOP-002",
      stewardOrganizationId: stewardBySlug.get("dinas-kesehatan") ?? "opd-dinkes",
      description: "Referensi data fasilitas kesehatan, tenaga medis, dan capaian layanan.",
      recommendedFormat: "XLSX",
      defaultFrequency: "Bulanan",
      status: "Aktif",
    },
    {
      id: "topic-pendidikan",
      slug: "pendidikan",
      name: "Pendidikan",
      code: "TOP-003",
      stewardOrganizationId: stewardBySlug.get("dinas-pendidikan") ?? "opd-dikbud",
      description: "Master data pendidikan dan indikator pembelajaran.",
      recommendedFormat: "CSV",
      defaultFrequency: "Semesteran",
      status: "Aktif",
    },
    {
      id: "topic-ekonomi",
      slug: "ekonomi",
      name: "Ekonomi",
      code: "TOP-004",
      stewardOrganizationId: stewardBySlug.get("dinas-koperasi-ukm") ?? "opd-koperasi",
      description: "Data ekonomi daerah, UMKM, perdagangan, dan ketahanan pangan.",
      recommendedFormat: "CSV",
      defaultFrequency: "Triwulanan",
      status: "Aktif",
    },
    {
      id: "topic-infrastruktur",
      slug: "infrastruktur",
      name: "Infrastruktur",
      code: "TOP-005",
      stewardOrganizationId: stewardBySlug.get("dinas-pupr") ?? "opd-pupr",
      description: "Referensi infrastruktur, jalan, jembatan, dan aset layanan dasar.",
      recommendedFormat: "XLSX",
      defaultFrequency: "Tahunan",
      status: "Review",
    },
  ];
}

function buildSettings(): PortalSettings {
  return {
    portalName: "Satu Data Bulungan",
    publicEmail: "satudata@bulungankab.go.id",
    publicPhone: "(0552) 22001",
    heroHeadline: "Portal Data Terpadu Kabupaten Bulungan",
    heroSubheadline: "Menyatukan dataset sektoral, metadata, dan publikasi lintas OPD dalam satu alur kerja yang terpantau.",
    footerNote: "Kelola data lebih cepat, konsisten, dan siap dipublikasikan.",
    highlightDatasetSlugs: [
      "data-kependudukan-menurut-kecamatan-kabupaten-bulungan",
      "series-jumlah-koperasi-aktif-kecamatan-bulungan-2022-2025",
      "laju-inflasi-bulanan-menurut-kelompok-pengeluaran-tanjung-selor-2025",
    ],
    notificationBanner: "Perbarui metadata minimum sebelum mengajukan dataset ke walidata.",
    defaultWalidataUserId: "user-dkip",
  };
}

function buildSeedStore(): InternalPortalStore {
  const organizations = buildOrganizations();
  const users = buildUsers();
  const datasets: InternalDataset[] = buildRealLocalDatasets();
  const topics = buildTopics(organizations);

  const notifications: InternalNotification[] = [
    {
      id: "notif-1",
      title: "Dataset baru menunggu review",
      message: "Cakupan Imunisasi Balita 2026 baru saja diajukan dan menunggu verifikasi walidata.",
      type: "review",
      createdAt: "2026-04-22T08:35:00.000Z",
      link: "/internal/workflow",
      targetRoles: ["sekretariat", "walidata"],
      readByUserIds: [],
    },
    {
      id: "notif-2",
      title: "Revisi diminta",
      message: "Rekap Partisipasi Sekolah Menengah 2026 perlu melengkapi metodologi indikator.",
      type: "warning",
      createdAt: "2026-04-21T14:05:00.000Z",
      link: "/internal/datasets/rekap-partisipasi-sekolah-menengah-2026",
      targetRoles: ["produsen"],
      userId: "user-operator-dikbud",
      readByUserIds: [],
    },
    {
      id: "notif-3",
      title: "Publikasi siap dijadwalkan",
      message: "Indikator Kemantapan Jalan 2026 telah approved dan dapat dipublikasikan.",
      type: "success",
      createdAt: "2026-04-22T09:50:00.000Z",
      link: "/internal/workflow",
      targetRoles: ["sekretariat", "walidata"],
      readByUserIds: [],
    },
    {
      id: "notif-4",
      title: "Pengingat metadata",
      message: "Pastikan seluruh resource memiliki deskripsi yang jelas sebelum submit review.",
      type: "info",
      createdAt: "2026-04-22T06:30:00.000Z",
      link: "/internal/help",
      targetRoles: ["produsen"],
      readByUserIds: [],
    },
  ];

  const auditLogs: InternalAuditLog[] = [];

  return {
    version: STORE_VERSION,
    lastUpdated: new Date().toISOString(),
    datasets,
    users,
    organizations,
    topics,
    notifications,
    auditLogs,
    settings: buildSettings(),
    publications: [],
  };
}

async function readJsonFile<T>(path: string, fallback: T): Promise<T> {
  try {
    const raw = await readFile(path, "utf8");
    const parsed = JSON.parse(raw) as T;
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

let storeWriteChain: Promise<void> = Promise.resolve();

async function withStoreWriteLock<T>(operation: () => Promise<T>): Promise<T> {
  const previous = storeWriteChain;
  let releaseLock: () => void = () => {};
  storeWriteChain = new Promise<void>((resolve) => {
    releaseLock = resolve;
  });

  await previous;
  try {
    return await operation();
  } finally {
    releaseLock();
  }
}

async function writeJsonFile(path: string, payload: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tempPath = `${path}.${process.pid}.${randomUUID()}.tmp`;
  const serialized = `${JSON.stringify(payload, null, 2)}\n`;

  try {
    await writeFile(tempPath, serialized, "utf8");
    await rename(tempPath, path);
  } catch (error) {
    await unlink(tempPath).catch(() => {});
    throw error;
  }
}

function buildSession(user: InternalUser, organizations: InternalOrganization[]): InternalSession {
  const organization = organizations.find((item) => item.id === user.organizationId);

  return {
    userId: user.id,
    username: user.username,
    name: user.name,
    email: user.email,
    title: user.title,
    role: user.role,
    organizationId: user.organizationId,
    organizationName: organization?.shortName ?? organization?.name ?? "Walidata",
    mustChangePassword: Boolean(user.mustChangePassword),
    sessionVersion: user.sessionVersion ?? 1,
    authSource: "local",
  };
}

async function bootstrapFromLegacyFiles(store: InternalPortalStore): Promise<InternalPortalStore> {
  return store;
}

let storeInitPromise: Promise<InternalPortalStore> | null = null;

function mergeOrganizationsForMigration(
  existingOrgs: InternalOrganization[] | undefined,
  seedOrgs: InternalOrganization[],
): InternalOrganization[] {
  if (!Array.isArray(existingOrgs) || existingOrgs.length === 0) {
    return seedOrgs;
  }

  const existingIds = new Set(existingOrgs.map((org) => org.id));
  const missingSeedOrgs = seedOrgs.filter((org) => !existingIds.has(org.id));
  return [...existingOrgs, ...missingSeedOrgs];
}

function mergeUsersForMigration(
  existingUsers: InternalUser[] | undefined,
  seedUsers: InternalUser[],
): InternalUser[] {
  if (!Array.isArray(existingUsers) || existingUsers.length === 0) {
    return seedUsers;
  }

  const existingUsernames = new Set(existingUsers.map((user) => user.username.toLowerCase()));
  const missingSeedUsers = seedUsers.filter((user) => !existingUsernames.has(user.username.toLowerCase()));
  return [...existingUsers, ...missingSeedUsers];
}

export async function loadInternalPortalStore(): Promise<InternalPortalStore> {
  const storePath = getStorePath();
  const existing = await readJsonFile<InternalPortalStore | null>(storePath, null);

  let loaded: InternalPortalStore;
  if (existing?.version === STORE_VERSION) {
    loaded = existing;
  } else {
    if (!storeInitPromise) {
      storeInitPromise = withStoreWriteLock(async () => {
        const latestExisting = await readJsonFile<InternalPortalStore | null>(storePath, null);
        if (latestExisting?.version === STORE_VERSION) {
          return latestExisting;
        }

        const seed = await bootstrapFromLegacyFiles(buildSeedStore());
        const migrated: InternalPortalStore = latestExisting
          ? {
              ...seed,
              users: mergeUsersForMigration(latestExisting.users, seed.users),
              organizations: mergeOrganizationsForMigration(latestExisting.organizations, seed.organizations),
              topics:
                Array.isArray(latestExisting.topics) && latestExisting.topics.length > 0
                  ? latestExisting.topics
                  : seed.topics,
              settings: {
                ...seed.settings,
                ...(latestExisting.settings ?? {}),
              },
              publications: latestExisting.publications ?? [],
              auditLogs: latestExisting.auditLogs ?? [],
              notifications: latestExisting.notifications ?? seed.notifications,
              datasets:
                latestExisting.datasets && latestExisting.datasets.length > 0
                  ? latestExisting.datasets
                  : seed.datasets,
              version: STORE_VERSION,
            }
          : seed;

        await writeJsonFile(storePath, migrated);
        return migrated;
      }).finally(() => {
        storeInitPromise = null;
      });
    }

    loaded = await storeInitPromise;
  }

  // Normalize legacy roles (admin→sekretariat, operator/operator_opd→produsen)
  let dirty = false;
  if (loaded) {
    if (Array.isArray(loaded.users)) {
      for (const user of loaded.users) {
        const normalized = normalizeInternalRole(user.role as string);
        if (normalized !== user.role) {
          user.role = normalized;
          dirty = true;
        }
        // Normalize legacy permissions to action-based
        if (Array.isArray(user.permissions) && user.permissions.length > 0) {
          const hasLegacy = user.permissions.some((p: string) =>
            !p.includes("."),
          );
          if (hasLegacy) {
            user.permissions = getRolePermissions(user.role);
            dirty = true;
          }
        }
      }
    }
    if (Array.isArray(loaded.datasets)) {
      for (const dataset of loaded.datasets) {
        // Normalize legacy dataset status
        const normalizedStatus = normalizeDatasetStatus(dataset.status as string);
        if (normalizedStatus !== dataset.status) {
          dataset.status = normalizedStatus;
          dirty = true;
        }
        if (Array.isArray(dataset.workflowHistory)) {
          for (const event of dataset.workflowHistory) {
            const normalized = normalizeInternalRole(event.actorRole as string);
            if (normalized !== event.actorRole) {
              event.actorRole = normalized;
              dirty = true;
            }
            // Normalize legacy status in workflow events
            const normalizedTo = normalizeDatasetStatus(event.toStatus as string);
            if (normalizedTo !== event.toStatus) {
              event.toStatus = normalizedTo;
              dirty = true;
            }
          }
        }
      }
    }
    if (Array.isArray(loaded.auditLogs)) {
      for (const log of loaded.auditLogs) {
        const normalized = normalizeInternalRole(log.actorRole as string);
        if (normalized !== log.actorRole) {
          log.actorRole = normalized;
          dirty = true;
        }
      }
    }
    if (Array.isArray(loaded.notifications)) {
      for (const notif of loaded.notifications) {
        if (Array.isArray(notif.targetRoles)) {
          const normalizedRoles = notif.targetRoles.map((r) =>
            normalizeInternalRole(r as string),
          );
          if (
            normalizedRoles.length !== notif.targetRoles.length ||
            normalizedRoles.some((role, index) => role !== notif.targetRoles[index])
          ) {
            notif.targetRoles = normalizedRoles;
            dirty = true;
          }
        }

        if (!Array.isArray(notif.readByUserIds)) {
          notif.readByUserIds = [];
          dirty = true;
        }

        if (!notif.organizationId) {
          const ownerByUser =
            notif.userId ? loaded.users.find((user) => user.id === notif.userId)?.organizationId : undefined;
          if (ownerByUser) {
            notif.organizationId = ownerByUser;
            dirty = true;
          } else {
            const maybeSlug = extractDatasetSlugFromNotificationLink(notif.link);
            if (maybeSlug) {
              const datasetOrgId = loaded.datasets.find((dataset) => dataset.slug === maybeSlug)?.organizationId;
              if (datasetOrgId) {
                notif.organizationId = datasetOrgId;
                dirty = true;
              }
            }
          }
        }
      }
    }
    if (!Array.isArray(loaded.datasets)) {
      loaded.datasets = [];
      dirty = true;
    }
    const existingDatasetSlugs = new Set(loaded.datasets.map((item) => item.slug));
    for (const seedDataset of buildRealLocalDatasets()) {
      if (!existingDatasetSlugs.has(seedDataset.slug)) {
        loaded.datasets.push(seedDataset);
        existingDatasetSlugs.add(seedDataset.slug);
        dirty = true;
      }
    }
    if (dirty) {
      await withStoreWriteLock(() => writeJsonFile(storePath, loaded));
    }
  }

  return loaded;
}

async function saveInternalPortalStore(store: InternalPortalStore): Promise<void> {
  await writeJsonFile(getStorePath(), {
    ...store,
    version: STORE_VERSION,
    lastUpdated: new Date().toISOString(),
  });
}

export async function withInternalPortalStore<T>(
  mutator: (store: InternalPortalStore) => Promise<{ store: InternalPortalStore; result: T }> | { store: InternalPortalStore; result: T },
): Promise<T> {
  return withStoreWriteLock(async () => {
    const store = await loadInternalPortalStore();
    const output = await mutator(store);
    await saveInternalPortalStore(output.store);
    return output.result;
  });
}

export async function authenticateInternalUser(
  username: string,
  password: string,
): Promise<InternalSession | null> {
  const normalizedIdentifier = username.trim().toLowerCase();
  const store = await loadInternalPortalStore();
  const matched = store.users.find(
    (item) =>
      (item.username.toLowerCase() === normalizedIdentifier ||
        item.email.toLowerCase() === normalizedIdentifier) &&
      verifyInternalPassword(item.password, password) &&
      item.status === "Aktif",
  );

  if (!matched) {
    return null;
  }

  return withInternalPortalStore(async (latestStore) => {
    const userIndex = latestStore.users.findIndex((item) => item.id === matched.id);
    if (userIndex < 0) {
      return { store: latestStore, result: null };
    }

    const latestUser = latestStore.users[userIndex];
    if (latestUser.status !== "Aktif") {
      return { store: latestStore, result: null };
    }

    const updatedUser: InternalUser = {
      ...latestUser,
      lastLoginAt: new Date().toISOString(),
      password: isHashedInternalPassword(latestUser.password)
        ? latestUser.password
        : hashInternalPassword(password),
    };

    const nextUsers = [...latestStore.users];
    nextUsers[userIndex] = updatedUser;

    return {
      store: {
        ...latestStore,
        users: nextUsers,
      },
      result: buildSession(updatedUser, latestStore.organizations),
    };
  });
}

export async function verifyActiveInternalSession(session: InternalSession): Promise<InternalSession | null> {
  if (session.authSource === "ckan") {
    return session;
  }

  const store = await loadInternalPortalStore();
  const user = store.users.find((item) => item.id === session.userId);
  if (!user || user.status !== "Aktif") {
    return null;
  }

  const expectedVersion = user.sessionVersion ?? 1;
  const sessionVersion = session.sessionVersion ?? 1;
  if (expectedVersion !== sessionVersion) {
    return null;
  }

  return buildSession(user, store.organizations);
}

export async function markInternalNotificationsRead(
  session: InternalSession,
  input: { action: "markAllAsRead" | "markAsRead"; notificationId?: string },
): Promise<{ found: boolean }> {
  return withInternalPortalStore<{ found: boolean }>(async (store) => {
    if (input.action === "markAllAsRead") {
      const nextNotifications = store.notifications.map((notif) => {
        if (canSessionAccessNotification(notif, session) && !notif.readByUserIds.includes(session.userId)) {
          return {
            ...notif,
            readByUserIds: [...notif.readByUserIds, session.userId],
          };
        }
        return notif;
      });

      return {
        store: {
          ...store,
          notifications: nextNotifications,
        },
        result: { found: true },
      };
    }

    const notificationId = input.notificationId?.trim();
    if (!notificationId) {
      return { store, result: { found: false } };
    }

    const target = store.notifications.find((notif) => notif.id === notificationId);
    if (!target || !canSessionAccessNotification(target, session)) {
      return { store, result: { found: false } };
    }

    const nextNotifications = store.notifications.map((notif) => {
      if (notif.id === notificationId && !notif.readByUserIds.includes(session.userId)) {
        return {
          ...notif,
          readByUserIds: [...notif.readByUserIds, session.userId],
        };
      }
      return notif;
    });

    return {
      store: {
        ...store,
        notifications: nextNotifications,
      },
      result: { found: true },
    };
  });
}

export async function pushPublicDataRequestNotification(input: {
  ticketId: string;
  requesterName: string;
  requesterInstitution: string;
  targetLabel: string;
}): Promise<void> {
  await withInternalPortalStore(async (store) => {
    const nextStore = pushNotification(
      store,
      `Permintaan data baru (${input.ticketId})`,
      `${input.requesterName} (${input.requesterInstitution}) mengajukan permintaan data ke ${input.targetLabel}.`,
      "/internal/monitoring?tab=permintaan",
      ["admin", "sekretariat", "walidata"],
    );

    return { store: nextStore, result: undefined };
  });
}

export async function incrementDatasetMetric(
  target: { slug?: string; resourceUrl?: string },
  metric: "view" | "download",
): Promise<void> {
  const slug = target.slug?.trim();
  const resourceUrl = target.resourceUrl?.trim();
  if (!slug && !resourceUrl) {
    return;
  }

  await withInternalPortalStore(async (store) => {
    const index = store.datasets.findIndex((dataset) => {
      if (slug && dataset.slug === slug) {
        return true;
      }
      if (resourceUrl && dataset.resources.some((resource) => resource.url.endsWith(resourceUrl))) {
        return true;
      }
      return false;
    });

    if (index < 0) {
      return { store, result: undefined };
    }

    const current = store.datasets[index];
    const nextViewCount = metric === "view" ? current.viewCount + 1 : current.viewCount;
    const nextDownloadCount = metric === "download" ? current.downloadCount + 1 : current.downloadCount;
    const nextPopularityScore = current.popularityScore + (metric === "download" ? 3 : 1);

    const nextDatasets = [...store.datasets];
    nextDatasets[index] = {
      ...current,
      viewCount: nextViewCount,
      downloadCount: nextDownloadCount,
      popularityScore: nextPopularityScore,
    };

    return {
      store: {
        ...store,
        datasets: nextDatasets,
      },
      result: undefined,
    };
  });
}

export async function getInternalUserBySession(session: InternalSession): Promise<InternalUser | null> {
  const store = await loadInternalPortalStore();
  return store.users.find((user) => user.id === session.userId) ?? null;
}

export async function getInternalStoreForSession(session: InternalSession): Promise<{
  store: InternalPortalStore;
  user: InternalUser;
}> {
  const store = await loadInternalPortalStore();
  const user = store.users.find((item) => item.id === session.userId);
  if (!user) {
    throw new Error("Sesi internal tidak lagi valid.");
  }

  return { store, user };
}

export function isSameOrgId(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const normA = a.toLowerCase();
  const normB = b.toLowerCase();

  if (normA === normB) return true;

  const keywords = [
    ["dukcapil", "disdukcapil", "kependudukan"],
    ["kesehatan", "dinkes"],
    ["pendidikan", "dikbud", "disdik"],
    ["koperasi"],
    ["pupr", "pekerjaan-umum"],
    ["dlh", "lingkungan-hidup"],
    ["sosial", "dinsos"],
    ["pertanian"],
    ["bappeda", "litbang", "bappedalitbang"],
    ["dkip", "kominfo", "walidata"],
  ];

  for (const group of keywords) {
    const matchA = group.some((kw) => normA.includes(kw));
    const matchB = group.some((kw) => normB.includes(kw));
    if (matchA && matchB) {
      return true;
    }
  }

  return false;
}

export function getScopedDatasets(store: InternalPortalStore, session: InternalSession): InternalDataset[] {
  if (hasPermission(session, "dataset.view_all")) {
    return store.datasets.filter(
      (dataset) => 
        dataset.status !== "Draft" || 
        isSameOrgId(dataset.organizationId, session.organizationId) || 
        dataset.ownerUserId === session.userId
    );
  }

  return store.datasets.filter(
    (dataset) => isSameOrgId(dataset.organizationId, session.organizationId) || dataset.ownerUserId === session.userId,
  );
}

export function getScopedPublications(store: InternalPortalStore, session: InternalSession): InternalPublication[] {
  if (hasPermission(session, "content.view_all")) {
    return store.publications ? [...store.publications] : [];
  }

  return (store.publications || []).filter(
    (pub) => isSameOrgId(pub.organizationId, session.organizationId) || pub.createdByUserId === session.userId,
  );
}

export function getScopedPublicationsByType(
  store: InternalPortalStore,
  session: InternalSession,
  type: string,
): InternalPublication[] {
  return getScopedPublications(store, session).filter((pub) => pub.type === type);
}

export function getScopedNotifications(
  store: InternalPortalStore,
  session: InternalSession,
): InternalNotification[] {
  return store.notifications.filter((notification) =>
    canSessionAccessNotification(notification, session),
  );
}

export function getScopedAuditLogs(store: InternalPortalStore, session: InternalSession): InternalAuditLog[] {
  if (hasPermission(session, "audit.view_all")) {
    return [...store.auditLogs];
  }

  return store.auditLogs.filter((item) => isSameOrgId(item.organizationId, session.organizationId));
}

export function buildWorkflowItems(
  datasets: InternalDataset[],
): WorkflowItem[] {
  return datasets
    .map((dataset) => ({
      id: dataset.id,
      slug: dataset.slug,
      title: dataset.title,
      organization: dataset.organization,
      status: dataset.status,
      lastUpdated: dataset.lastUpdated,
      resourceCount: dataset.resources.length,
      reviewNote: dataset.reviewSummary,
      auditTrail: dataset.workflowHistory.map((event) => ({
        slug: event.slug,
        actor: event.actorName,
        at: event.at,
        fromStatus: event.fromStatus,
        toStatus: event.toStatus,
        persistedTo: event.persistedTo,
        reviewNote: event.reviewNote,
      })),
    }))
    .sort((a, b) => new Date(b.lastUpdated).getTime() - new Date(a.lastUpdated).getTime());
}

function filterDatasets(datasets: Dataset[], filters: DatasetFilters = {}): Dataset[] {
  const q = (filters.q ?? "").trim().toLowerCase();

  return datasets.filter((dataset) => {
    const searchArea = `${dataset.title} ${dataset.summary} ${dataset.organization} ${dataset.topic} ${dataset.metadata.tags.join(" ")}`.toLowerCase();
    const searchPass = q.length === 0 || searchArea.includes(q);
    const topicPass = !filters.topic || matchesHomepageTopicFilter(dataset, filters.topic);
    const organizationPass = !filters.organization || dataset.organization === filters.organization;
    const formatPass = !filters.format || dataset.formats.includes(filters.format as Dataset["formats"][number]);
    const frequencyPass = !filters.frequency || dataset.frequency === filters.frequency;
    const statusPass = !filters.status || dataset.status === filters.status;
    const yearPass =
      !filters.year ||
      dataset.lastUpdated.startsWith(filters.year) ||
      dataset.metadata.period.includes(filters.year);
    const tagPass =
      !filters.tag ||
      dataset.metadata.tags.some((tag) => tag.toLowerCase() === filters.tag?.toLowerCase());

    return (
      searchPass &&
      topicPass &&
      organizationPass &&
      formatPass &&
      frequencyPass &&
      statusPass &&
      yearPass &&
      tagPass
    );
  });
}

function sortDatasets(datasets: Dataset[], sort: DatasetSort = defaultSort): Dataset[] {
  if (sort === "az") {
    return [...datasets].sort((a, b) => a.title.localeCompare(b.title, "id-ID"));
  }

  if (sort === "populer") {
    return [...datasets].sort((a, b) => b.popularityScore - a.popularityScore);
  }

  return [...datasets].sort(
    (a, b) => new Date(b.lastUpdated).getTime() - new Date(a.lastUpdated).getTime(),
  );
}

function extractDatasetSlugFromNotificationLink(link: string): string | null {
  const internalMatch = link.match(/^\/internal\/datasets\/([^/?#]+)/i);
  if (internalMatch?.[1]) {
    return decodeURIComponent(internalMatch[1]);
  }

  const publicMatch = link.match(/^\/dataset\/([^/?#]+)/i);
  if (publicMatch?.[1]) {
    return decodeURIComponent(publicMatch[1]);
  }

  return null;
}

export function canSessionAccessNotification(
  notification: InternalNotification,
  session: InternalSession,
): boolean {
  // Admin and Walidata can observe all notifications across organizations.
  if (session.role === "admin" || session.role === "walidata") {
    return true;
  }

  if (!notification.targetRoles.includes(session.role)) {
    return false;
  }

  if (notification.userId && notification.userId !== session.userId) {
    return false;
  }

  if (session.role === "produsen" && notification.organizationId) {
    return isSameOrgId(notification.organizationId, session.organizationId);
  }

  return true;
}

function buildFilterOptions(datasets: Dataset[]): DatasetFilterOptions {
  const countOccurrences = (values: string[]) => {
    const map = new Map<string, number>();
    values.forEach((v) => {
      if (!v) return;
      map.set(v, (map.get(v) || 0) + 1);
    });
    return [...map.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value, "id-ID"));
  };

  const years = countOccurrences(
    datasets.flatMap((item) => {
      const fromUpdated = item.lastUpdated.slice(0, 4);
      const fromPeriod = item.metadata.period.match(/\d{4}/g) ?? [];
      return [fromUpdated, ...fromPeriod];
    }),
  ).filter((item) => /^\d{4}$/.test(item.value));

  return {
    topics: countOccurrences(datasets.map((item) => item.topic)),
    organizations: countOccurrences(datasets.map((item) => item.organization)),
    formats: countOccurrences(datasets.flatMap((item) => item.formats)),
    frequencies: countOccurrences(datasets.map((item) => item.frequency)),
    statuses: [...new Set(datasets.map((item) => item.status))],
    years: years.length > 0 ? years : [],
    tags: countOccurrences(datasets.flatMap((item) => item.metadata.tags)),
  };
}

export async function listPublicDatasets(filters: DatasetFilters = {}): Promise<Dataset[]> {
  const store = await loadInternalPortalStore();
  const datasets = store.datasets.filter((dataset) => dataset.status === "Published");
  return sortDatasets(filterDatasets(datasets, filters), filters.sort ?? defaultSort);
}

export async function getPublicDatasetBySlug(slug: string): Promise<Dataset | null> {
  const store = await loadInternalPortalStore();
  return store.datasets.find((dataset) => dataset.slug === slug && dataset.status === "Published") ?? null;
}

export async function getPublicFilterOptions(): Promise<DatasetFilterOptions> {
  const store = await loadInternalPortalStore();
  return buildFilterOptions(store.datasets.filter((dataset) => dataset.status === "Published"));
}

export async function getPublicPortalStats(): Promise<PortalStats> {
  const store = await loadInternalPortalStore();
  const datasets = store.datasets.filter((dataset) => dataset.status === "Published");
  const resourceCount = datasets.reduce((acc, item) => acc + item.resources.length, 0);
  const completeMetadata = datasets.filter((item) => item.metadata.tags.length > 0).length;

  return {
    datasetCount: datasets.length,
    organizationCount: new Set(datasets.map((item) => item.organization)).size,
    resourceCount,
    metadataCompletionRate: datasets.length ? Math.round((completeMetadata / datasets.length) * 100) : 0,
  };
}

export async function getInternalDatasetBySlug(
  slug: string,
  session: InternalSession,
): Promise<InternalDataset | null> {
  const { store } = await getInternalStoreForSession(session);
  const dataset = store.datasets.find((item) => item.slug === slug) ?? null;

  if (!dataset) {
    return null;
  }

  if (hasPermission(session, "dataset.view_all")) {
    return dataset;
  }

  return isSameOrgId(dataset.organizationId, session.organizationId) ? dataset : null;
}

function ensureDatasetWriteAccess(dataset: InternalDataset, session: InternalSession): void {
  // Walidata can write any dataset via dataset.edit_metadata
  if (hasPermission(session, "dataset.edit_metadata") && hasPermission(session, "dataset.view_all")) {
    return;
  }

  // Produsen can write own org's datasets
  if (hasPermission(session, "dataset.edit_draft_own_opd") && isSameOrgId(dataset.organizationId, session.organizationId)) {
    return;
  }

  throw new Error("Anda tidak memiliki akses untuk mengubah dataset ini.");
}

function ensureTransitionAccess(
  session: InternalSession,
  fromStatus: Dataset["status"],
  toStatus: Dataset["status"],
): void {
  if (!canTransition(fromStatus, toStatus)) {
    throw new Error(`Transisi ${fromStatus} -> ${toStatus} tidak diperbolehkan.`);
  }

  // Map transitions to permission checks
  if (toStatus === "Submitted" && hasPermission(session, "dataset.submit")) {
    return;
  }
  if (toStatus === "Under Review" && hasPermission(session, "dataset.review")) {
    return;
  }
  if (toStatus === "Need Revision" && hasPermission(session, "dataset.request_revision")) {
    return;
  }
  if (toStatus === "Approved" && hasPermission(session, "dataset.approve")) {
    return;
  }
  if (toStatus === "Published" && hasPermission(session, "dataset.publish")) {
    return;
  }
  if (toStatus === "Archived" && hasPermission(session, "dataset.archive")) {
    return;
  }

  throw new Error("Peran Anda tidak memiliki izin untuk transisi workflow ini.");
}

function buildDatasetResource(
  slug: string,
  name: string,
  format: Dataset["formats"][number],
  url: string,
  updatedAt: string,
): InternalDataset["resources"] {
  return [
    {
      id: `${slug}-resource-main`,
      name,
      description: "Resource utama dataset",
      format,
      url,
      sizeLabel: formatSizeLabel(format),
      lastUpdated: updatedAt,
    },
    {
      id: `${slug}-resource-api`,
      name: `package_show?id=${slug}`,
      description: "Metadata API internal",
      format: "API",
      url: `/api/3/action/package_show?id=${slug}`,
      sizeLabel: "JSON",
      lastUpdated: updatedAt,
    },
  ];
}

function appendAudit(
  store: InternalPortalStore,
  dataset: InternalDataset,
  session: InternalSession,
  action: string,
  summary: string,
  severity: InternalAuditLog["severity"],
): InternalPortalStore {
  return {
    ...store,
    auditLogs: [
      {
        id: `${dataset.slug}-${Date.now()}-${action}`.toLowerCase(),
        module: "dataset",
        action,
        summary,
        createdAt: new Date().toISOString(),
        actorUserId: session.userId,
        actorName: session.name,
        actorRole: session.role,
        severity,
        datasetSlug: dataset.slug,
        organizationId: dataset.organizationId,
      },
      ...store.auditLogs,
    ],
  };
}

function pushNotification(
  store: InternalPortalStore,
  title: string,
  message: string,
  link: string,
  targetRoles: InternalRole[],
  userId?: string,
  organizationId?: string,
): InternalPortalStore {
  return {
    ...store,
    notifications: [
      {
        id: `notif-${Date.now()}-${slugify(title)}`,
        title,
        message,
        type: targetRoles.includes("walidata") ? "review" : "info",
        createdAt: new Date().toISOString(),
        link,
        targetRoles,
        userId,
        organizationId,
        readByUserIds: [],
      },
      ...store.notifications,
    ],
  };
}

export async function createInternalDatasetDraft(
  input: DatasetDraftInput,
  session: InternalSession,
): Promise<{ slug: string; persistedTo: "mock-api"; createdAt: string }> {
  return withInternalPortalStore(async (store) => {
    const requestedOrganization =
      store.organizations.find(
        (item) =>
          item.slug === input.ownerOrgSlug ||
          item.shortName === input.organization ||
          item.name === input.organization ||
          item.id === input.organization ||
          isSameOrgId(item.slug, input.ownerOrgSlug) ||
          isSameOrgId(item.shortName, input.organization) ||
          isSameOrgId(item.name, input.organization) ||
          isSameOrgId(item.id, input.organization),
      ) ?? null;
    const sessionOrganization =
      store.organizations.find(
        (item) =>
          item.id === session.organizationId ||
          isSameOrgId(item.id, session.organizationId) ||
          isSameOrgId(item.slug, session.organizationId) ||
          isSameOrgId(item.shortName, session.organizationId) ||
          isSameOrgId(item.name, session.organizationId),
      ) ?? store.organizations[0];

    if (
      !hasPermission(session, "dataset.view_all") &&
      requestedOrganization &&
      !isSameOrgId(requestedOrganization.id, session.organizationId)
    ) {
      throw new Error("Anda hanya boleh membuat draft untuk organisasi sendiri.");
    }

    const organization =
      !hasPermission(session, "dataset.view_all")
        ? sessionOrganization
        : requestedOrganization ?? sessionOrganization;

    if (store.datasets.some((item) => item.slug === input.slug)) {
      throw new Error(`Draft dengan slug '${input.slug}' sudah ada.`);
    }

    const topic = store.topics.find((item) => item.name === input.topic || item.slug === slugify(input.topic));
    const now = new Date().toISOString();
    const walidataUserId =
      store.users.find((item) => item.id === store.settings.defaultWalidataUserId)?.id ??
      pickUserIdByRole(store.users, "walidata");

    const workflowHistory = [
      toInternalWorkflowEvent(
        input.slug,
        session.username,
        session.name,
        session.role,
        "None",
        "Draft",
        now,
        "Draft dibuat dari halaman internal.",
      ),
    ];

    const safeTitle = sanitizeStoredText(input.title);
    const safeSummary = sanitizeStoredText(input.summary);
    const safeDescription = sanitizeStoredText(input.description?.trim() || "") || safeSummary;
    const safeTopic = sanitizeStoredText(input.topic);
    const safeOrganizationName = sanitizeStoredText(input.organization);
    const safeCoverage = sanitizeStoredText(input.coverage?.trim() || "") || "Kabupaten Bulungan";
    const safePeriod = sanitizeStoredText(input.period);
    const safeResourceName = sanitizeStoredText(input.resourceName);
    const manualTags = (input.tags ?? [])
      .map((item) => sanitizeStoredText(item))
      .filter((item): item is string => Boolean(item && item.trim().length > 0))
      .map((item) => slugify(item))
      .filter(Boolean);
    const tags = [...new Set([
      ...manualTags,
      slugify(safeTopic),
      slugify(safeOrganizationName),
      "draft-internal",
    ])];
    const dataset: InternalDataset = {
      id: `INT-${slugify(input.slug)}`.toUpperCase(),
      slug: input.slug,
      title: safeTitle,
      summary: safeSummary,
      description: safeDescription,
      topic: topic?.name ?? safeTopic,
      organization: organization.shortName,
      organizationId: organization.id,
      ownerUserId: session.userId,
      walidataUserId,
      createdAt: now,
      updatedByUserId: session.userId,
      formats: [input.resourceFormat, "API"],
      frequency: input.frequency,
      status: "Draft",
      lastUpdated: now,
      metadata: {
        identifier: `INT-${input.slug}`.toUpperCase(),
        opd: organization.shortName,
        walidata: store.users.find((item) => item.id === walidataUserId)?.name ?? "Walidata",
        coverage: safeCoverage,
        period: safePeriod,
        license: "Data Terbuka Pemerintah",
        status: "Draft",
        frequency: input.frequency,
        lastUpdated: now,
        tags,
        unit: input.unit ? sanitizeStoredText(input.unit) : undefined,
      },
      resources: input.resources ?? buildDatasetResource(input.slug, safeResourceName, input.resourceFormat, input.resourceUrl, now),
      preview: input.preview ?? {
        points: [
          { label: "Jan", value: 12 },
          { label: "Feb", value: 16 },
          { label: "Mar", value: 21 },
          { label: "Apr", value: 18 },
        ],
        rows: [
          { area: "Tanjung Selor", male: 110, female: 106, total: 216 },
          { area: "Tanjung Palas", male: 91, female: 95, total: 186 },
        ],
        insights: [
          { label: "Status", value: "Draft", description: "Preview awal untuk validasi internal." },
          { label: "Topik", value: topic?.code ?? "TOP-NEW", description: "Topik referensi internal diterapkan." },
          { label: "Sumber", value: organization.shortName, description: "Dataset dimiliki oleh OPD pembuat draft." },
        ],
      },
      relatedSlugs: store.datasets
        .filter((item) => item.topic === (topic?.name ?? safeTopic))
        .slice(0, 2)
        .map((item) => item.slug),
      popularityScore: 12,
      viewCount: 0,
      downloadCount: 0,
      metadataScore: 72,
      qualityScore: 70,
      completionScore: 74,
      submissionCount: 0,
      revisionCount: 0,
      reviewSummary: "Draft baru dibuat dan belum diajukan ke walidata.",
      workflowHistory,
      featuredOnHome: false,
    };

    let nextStore: InternalPortalStore = {
      ...store,
      datasets: [dataset, ...store.datasets],
    };
    nextStore = appendAudit(
      nextStore,
      dataset,
      session,
      "create_draft",
      `Draft dataset ${dataset.title} dibuat oleh ${session.name}.`,
      "info",
    );
    nextStore = pushNotification(
      nextStore,
      "Draft baru dibuat",
      `${dataset.title} dibuat dan siap dilengkapi sebelum submit review.`,
      `/internal/datasets/${dataset.slug}`,
      ["sekretariat", "walidata", "produsen"],
      session.userId,
      dataset.organizationId,
    );

    return {
      store: nextStore,
      result: {
        slug: dataset.slug,
        persistedTo: "mock-api",
        createdAt: now,
      },
    };
  });
}

export async function updateInternalDataset(
  slug: string,
  input: DatasetUpdateInput,
  session: InternalSession,
): Promise<{ slug: string; updatedAt: string }> {
  const outcome = await withInternalPortalStore(async (store) => {
    const index = store.datasets.findIndex((item) => item.slug === slug);
    if (index < 0) {
      throw new Error("Dataset tidak ditemukan.");
    }

    const current = store.datasets[index];
    ensureDatasetWriteAccess(current, session);

    const organization = store.organizations.find((item) => item.id === input.organizationId) ?? store.organizations[0];
    const updatedAt = new Date().toISOString();
    const safeTitle = sanitizeStoredText(input.title);
    const safeSummary = sanitizeStoredText(input.summary);
    const safeDescription = sanitizeStoredText(input.description);
    const safeTopic = sanitizeStoredText(input.topic);
    const safeWalidata = sanitizeStoredText(input.walidata);
    const safeCoverage = sanitizeStoredText(input.coverage);
    const safePeriod = sanitizeStoredText(input.period);
    const safeResourceName = sanitizeStoredText(input.resourceName);
    const safeTags = input.tags.map((item) => sanitizeStoredText(item)).filter(Boolean);

    const updated: InternalDataset = {
      ...current,
      title: safeTitle,
      summary: safeSummary,
      description: safeDescription,
      topic: safeTopic,
      organization: organization.shortName,
      organizationId: organization.id,
      frequency: input.frequency,
      lastUpdated: updatedAt,
      updatedByUserId: session.userId,
      formats: [input.resourceFormat, "API"],
      resources: input.resources ?? buildDatasetResource(
        current.slug,
        safeResourceName,
        input.resourceFormat,
        input.resourceUrl,
        updatedAt,
      ),
      preview: input.preview ?? current.preview,
      metadata: {
        ...current.metadata,
        opd: organization.shortName,
        walidata: safeWalidata,
        coverage: safeCoverage,
        period: safePeriod,
        frequency: input.frequency,
        lastUpdated: updatedAt,
        tags: safeTags,
        unit: input.unit !== undefined ? (sanitizeStoredText(input.unit) || undefined) : current.metadata.unit,
      },
      reviewSummary: sanitizeStoredText(input.reviewSummary?.trim() || "") || current.reviewSummary,
      completionScore: Math.max(75, Math.min(100, current.completionScore + 2)),
      metadataScore: Math.max(78, Math.min(100, current.metadataScore + 2)),
    };

    let nextStore: InternalPortalStore = {
      ...store,
      datasets: [...store.datasets],
    };
    nextStore.datasets[index] = updated;
    nextStore = appendAudit(
      nextStore,
      updated,
      session,
      "update_dataset",
      `Dataset ${updated.title} diperbarui dari form internal.`,
      "info",
    );

    return {
      store: nextStore,
      result: {
        updated,
        response: {
          slug: updated.slug,
          updatedAt,
        },
      },
    };
  });

  if (outcome.updated.status === "Published") {
    await syncInternalDatasetToCkan(outcome.updated);
  }

  return outcome.response;
}

export async function deleteInternalDataset(
  slug: string,
  session: InternalSession,
): Promise<void> {
  void session;
  await withInternalPortalStore(async (store) => {
    const index = store.datasets.findIndex((item) => item.slug === slug);
    if (index < 0) {
      throw new Error("Dataset tidak ditemukan.");
    }

    const dataset = store.datasets[index];

    // Call CKAN API to delete the package by slug (fallback id)
    const ckanBaseUrl = (process.env.CKAN_BASE_URL ?? "").trim().replace(/\/+$/, "");
    const apiKey = (process.env.CKAN_API_KEY ?? "").trim();
    const deleteTarget = dataset.slug || dataset.id;
    if (ckanBaseUrl && apiKey && deleteTarget) {
      try {
        await fetch(`${ckanBaseUrl}/api/3/action/package_delete`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: apiKey,
          },
          body: JSON.stringify({ id: deleteTarget }),
        });
      } catch {
        // CKAN delete failure is non-fatal — still remove from local store
      }
    }

    // Remove from local store
    const nextDatasets = [...store.datasets];
    nextDatasets.splice(index, 1);

    const nextStore: InternalPortalStore = {
      ...store,
      datasets: nextDatasets,
    };

    return { store: nextStore, result: undefined };
  });
}

export async function transitionInternalDataset(
  slug: string,
  fromStatus: Dataset["status"],
  toStatus: Dataset["status"],
  session: InternalSession,
  reviewNote?: string,
): Promise<{ persistedTo: "mock-api" | "ckan"; updatedAt: string }> {
  const outcome = await withInternalPortalStore(async (store) => {
    const index = store.datasets.findIndex((item) => item.slug === slug);
    if (index < 0) {
      throw new Error("Dataset workflow tidak ditemukan.");
    }

    const dataset = store.datasets[index];
    if (!hasPermission(session, "dataset.view_all") && !isSameOrgId(dataset.organizationId, session.organizationId)) {
      throw new Error("Anda hanya boleh melakukan transisi pada dataset organisasi sendiri.");
    }

    ensureTransitionAccess(session, fromStatus, toStatus);

    const updatedAt = new Date().toISOString();
    const safeReviewNote = sanitizeStoredText(reviewNote?.trim() || "") || undefined;
    const event = toInternalWorkflowEvent(
      dataset.slug,
      session.username,
      session.name,
      session.role,
      fromStatus,
      toStatus,
      updatedAt,
      safeReviewNote,
    );

    const updated: InternalDataset = {
      ...dataset,
      status: toStatus,
      lastUpdated: updatedAt,
      metadata: {
        ...dataset.metadata,
        status: toStatus,
        lastUpdated: updatedAt,
      },
      submissionCount: toStatus === "Submitted" ? dataset.submissionCount + 1 : dataset.submissionCount,
      revisionCount: toStatus === "Need Revision" ? dataset.revisionCount + 1 : dataset.revisionCount,
      reviewSummary:
        safeReviewNote ||
        (toStatus === "Published"
          ? "Dataset dipublikasikan dan langsung tersedia di portal publik."
          : toStatus === "Need Revision"
            ? "Perlu revisi metadata dan resource sebelum diajukan kembali."
            : `Status dataset berubah ke ${toStatus}.`),
      publishedAt: toStatus === "Published" ? updatedAt : dataset.publishedAt,
      archivedAt: toStatus === "Archived" ? updatedAt : dataset.archivedAt,
      workflowHistory: [...dataset.workflowHistory, event],
    };

    let nextStore: InternalPortalStore = {
      ...store,
      datasets: [...store.datasets],
    };
    nextStore.datasets[index] = updated;
    nextStore = appendAudit(
      nextStore,
      updated,
      session,
      `transition_${fromStatus.toLowerCase()}_${toStatus.toLowerCase()}`,
      `${updated.title} dipindahkan dari ${fromStatus} ke ${toStatus}.`,
      toStatus === "Need Revision" ? "warning" : "info",
    );

    if (toStatus === "Submitted") {
      nextStore = pushNotification(
        nextStore,
        "Dataset diajukan untuk review",
        `${updated.title} diajukan oleh ${session.name} dan masuk antrian walidata.`,
        "/internal/workflow",
        ["sekretariat", "walidata"],
      );
    }

    if (toStatus === "Need Revision") {
      nextStore = pushNotification(
        nextStore,
        "Dataset perlu revisi",
        `${updated.title} perlu revisi. Catatan: ${safeReviewNote || "Lengkapi metadata."}`,
        `/internal/datasets/${updated.slug}`,
        ["produsen"],
        updated.ownerUserId,
        updated.organizationId,
      );
    }

    if (toStatus === "Published") {
      nextStore = pushNotification(
        nextStore,
        "Dataset dipublikasikan",
        `${updated.title} telah dipublikasikan dan kini tampil di portal publik.`,
        `/dataset/${updated.slug}`,
        ["sekretariat", "walidata", "produsen"],
        undefined,
        updated.organizationId,
      );
    }

    return {
      store: nextStore,
      result: {
        updated,
        updatedAt,
      },
    };
  });

  let persistedTo: "mock-api" | "ckan" = "mock-api";
  if (toStatus === "Published" || fromStatus === "Published" || toStatus === "Archived") {
    const syncRes = await syncInternalDatasetToCkan(outcome.updated);
    if (syncRes.synced) {
      persistedTo = "ckan";
    }
  }

  return {
    persistedTo,
    updatedAt: outcome.updatedAt,
  };
}

export async function updateInternalPassword(
  session: InternalSession,
  currentPassword: string,
  nextPassword: string,
  options?: { skipCurrentPasswordCheck?: boolean },
): Promise<{ sessionVersion: number }> {
  const skipCurrentCheck = Boolean(options?.skipCurrentPasswordCheck);

  if (!skipCurrentCheck && currentPassword === nextPassword) {
    throw new Error("Kata sandi baru tidak boleh sama dengan kata sandi saat ini.");
  }

  return withInternalPortalStore(async (store) => {
    const user = store.users.find((item) => item.id === session.userId);
    if (!user) {
      throw new Error("User internal tidak ditemukan.");
    }

    if (skipCurrentCheck) {
      if (!user.mustChangePassword && !session.mustChangePassword) {
        throw new Error("Password saat ini wajib diisi.");
      }
      if (verifyInternalPassword(user.password, nextPassword)) {
        throw new Error("Kata sandi baru tidak boleh sama dengan kata sandi saat ini.");
      }
    } else if (!verifyInternalPassword(user.password, currentPassword)) {
      throw new Error("Password saat ini tidak sesuai.");
    }

    const nextSessionVersion = (user.sessionVersion ?? 1) + 1;
    user.password = hashInternalPassword(nextPassword);
    user.mustChangePassword = false;
    user.sessionVersion = nextSessionVersion;

    return {
      store,
      result: { sessionVersion: nextSessionVersion },
    };
  });
}

export async function updatePortalSettings(
  session: InternalSession,
  input: Partial<PortalSettings>,
): Promise<PortalSettings> {
  if (!hasPermission(session, "portal.manage_settings")) {
    throw new Error("Hanya Walidata yang dapat mengubah pengaturan portal.");
  }

  return withInternalPortalStore(async (store) => {
    const settings = {
      ...store.settings,
      ...input,
    };

    return {
      store: {
        ...store,
        settings,
      },
      result: settings,
    };
  });
}

export async function addDatasetNote(
  slug: string,
  type: DatasetNoteType,
  category: DatasetNoteCategory,
  message: string,
  session: InternalSession,
): Promise<DatasetNote> {
  const safeMessage = sanitizeStoredText(message.trim());
  if (!safeMessage) {
    throw new Error("Pesan catatan tidak boleh kosong.");
  }

  // Guard backend/service permissions
  if (type === "pembina_recommendation") {
    if (!hasPermission(session, "dataset.add_review_note") && !hasPermission(session, "standard_data.recommend")) {
      throw new Error("Anda tidak memiliki hak untuk menambahkan rekomendasi Pembina.");
    }
  } else if (type === "sekretariat_monitoring") {
    if (!hasPermission(session, "monitoring.create_evaluation_note") && !hasPermission(session, "monitoring.create_issue_note")) {
      throw new Error("Anda tidak memiliki hak untuk menambahkan catatan monitoring Sekretariat.");
    }
  } else if (type === "walidata_review") {
    if (!hasPermission(session, "dataset.add_review_note")) {
      throw new Error("Anda tidak memiliki hak untuk menambahkan catatan pemeriksaan Walidata.");
    }
  } else if (type === "produsen_follow_up") {
    // Produsen must have access to edit own OPD
    if (!hasPermission(session, "dataset.edit_draft_own_opd")) {
      throw new Error("Anda tidak memiliki hak untuk memberikan respons tindak lanjut.");
    }
  } else {
    throw new Error("Tipe catatan tidak valid.");
  }

  return withInternalPortalStore(async (store) => {
    const index = store.datasets.findIndex((item) => item.slug === slug);
    if (index < 0) {
      throw new Error("Dataset tidak ditemukan.");
    }

    const dataset = store.datasets[index];

    // Ownership check for Produsen: only response for own OPD dataset
    if (type === "produsen_follow_up" || session.role === "produsen") {
      if (!isSameOrgId(dataset.organizationId, session.organizationId)) {
        throw new Error("Anda hanya boleh memberikan catatan respons pada dataset organisasi sendiri.");
      }
    }

    const noteId = `note-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const newNote: DatasetNote = {
      id: noteId,
      datasetId: dataset.id,
      type,
      category,
      message: safeMessage,
      createdByUserId: session.userId,
      createdByUserName: session.name,
      createdByRole: session.role,
      createdByOrganizationId: session.organizationId,
      createdAt: new Date().toISOString(),
      isResolved: false,
    };

    // Log the audit event with the correct label based on user request
    let actionLabel = "";
    if (type === "pembina_recommendation") {
      actionLabel = "Pembina memberi rekomendasi";
    } else if (type === "sekretariat_monitoring") {
      actionLabel = "Sekretariat menambahkan catatan monitoring";
    } else if (type === "walidata_review") {
      actionLabel = "Walidata memberi catatan pemeriksaan";
    } else if (type === "produsen_follow_up") {
      actionLabel = "Produsen memberi tanggapan/klarifikasi";
    }

    const event = toInternalWorkflowEvent(
      dataset.slug,
      session.username,
      session.name,
      session.role,
      actionLabel,
      dataset.status,
      newNote.createdAt,
      newNote.message
    );

    const updatedNotes = [...(dataset.notes || []), newNote];
    const updatedDataset: InternalDataset = {
      ...dataset,
      notes: updatedNotes,
      lastUpdated: new Date().toISOString(),
      workflowHistory: [...dataset.workflowHistory, event],
    };

    let nextStore = {
      ...store,
      datasets: [...store.datasets],
    };
    nextStore.datasets[index] = updatedDataset;

    nextStore = appendAudit(
      nextStore,
      updatedDataset,
      session,
      `add_note_${type}`,
      `${actionLabel}: "${safeMessage.slice(0, 50)}${safeMessage.length > 50 ? "..." : ""}"`,
      "info"
    );

    // Push notification to relevant actors
    if (type === "pembina_recommendation") {
      nextStore = pushNotification(
        nextStore,
        "Rekomendasi Pembina Baru",
        `${session.name} menambahkan rekomendasi standar data pada ${dataset.title}.`,
        `/internal/datasets/${dataset.slug}`,
        ["walidata", "sekretariat"]
      );
    } else if (type === "sekretariat_monitoring") {
      nextStore = pushNotification(
        nextStore,
        "Catatan Monitoring Baru",
        `${session.name} menambahkan catatan evaluasi/isu pada ${dataset.title}.`,
        `/internal/datasets/${dataset.slug}`,
        ["walidata", "produsen"],
        undefined,
        dataset.organizationId,
      );
    } else if (type === "walidata_review") {
      nextStore = pushNotification(
        nextStore,
        "Catatan Pemeriksaan Walidata",
        `${session.name} menambahkan catatan review pada ${dataset.title}.`,
        `/internal/datasets/${dataset.slug}`,
        ["produsen"],
        undefined,
        dataset.organizationId,
      );
    }

    return {
      store: nextStore,
      result: newNote,
    };
  });
}

export async function resolveDatasetNote(
  slug: string,
  noteId: string,
  session: InternalSession,
): Promise<DatasetNote> {
  return withInternalPortalStore(async (store) => {
    const index = store.datasets.findIndex((item) => item.slug === slug);
    if (index < 0) {
      throw new Error("Dataset tidak ditemukan.");
    }

    const dataset = store.datasets[index];

    // View/Edit boundary check for resolve
    if (!hasPermission(session, "dataset.view_all") && !isSameOrgId(dataset.organizationId, session.organizationId)) {
      throw new Error("Anda tidak memiliki akses ke dataset ini.");
    }

    const notes = dataset.notes || [];
    const noteIndex = notes.findIndex((item) => item.id === noteId);
    if (noteIndex < 0) {
      throw new Error("Catatan tidak ditemukan.");
    }

    const note = notes[noteIndex];

    // Check resolve permissions
    if (note.type === "pembina_recommendation") {
      if (session.role !== "pembina" && session.role !== "walidata") {
        throw new Error("Hanya Pembina atau Walidata yang dapat menyelesaikan rekomendasi ini.");
      }
    } else if (note.type === "sekretariat_monitoring") {
      if (session.role !== "sekretariat" && session.role !== "walidata") {
        throw new Error("Hanya Sekretariat atau Walidata yang dapat menyelesaikan catatan monitoring ini.");
      }
    } else if (note.type === "walidata_review") {
      if (session.role !== "walidata" && session.role !== "produsen") {
        throw new Error("Hanya Walidata atau Produsen yang dapat menyelesaikan catatan ini.");
      }
    }

    const resolvedNote: DatasetNote = {
      ...note,
      isResolved: true,
      resolvedAt: new Date().toISOString(),
      resolvedByUserId: session.userId,
    };

    const actionLabel = "Catatan ditandai selesai";
    const event = toInternalWorkflowEvent(
      dataset.slug,
      session.username,
      session.name,
      session.role,
      actionLabel,
      dataset.status,
      resolvedNote.resolvedAt!,
      `Catatan oleh ${note.createdByUserName} (${note.createdByRole}): "${note.message}"`
    );

    const updatedNotes = [...notes];
    updatedNotes[noteIndex] = resolvedNote;

    const updatedDataset: InternalDataset = {
      ...dataset,
      notes: updatedNotes,
      lastUpdated: new Date().toISOString(),
      workflowHistory: [...dataset.workflowHistory, event],
    };

    let nextStore = {
      ...store,
      datasets: [...store.datasets],
    };
    nextStore.datasets[index] = updatedDataset;

    nextStore = appendAudit(
      nextStore,
      updatedDataset,
      session,
      `resolve_note_${note.type}`,
      `Catatan diselesaikan: "${note.message.slice(0, 50)}..."`,
      "info"
    );

    return {
      store: nextStore,
      result: resolvedNote,
    };
  });
}

export async function createInternalPublication(
  input: Omit<InternalPublication, "id" | "slug" | "createdByUserId" | "updatedByUserId" | "createdAt" | "updatedAt" | "organizationName"> & { slug?: string },
  session: InternalSession
): Promise<InternalPublication> {
  return withInternalPortalStore(async (store) => {
    const normalizedInputOrg = input.organizationId.trim().toLowerCase();
    const org =
      store.organizations.find((o) => o.id === input.organizationId) ??
      store.organizations.find(
        (o) =>
          o.slug.toLowerCase() === normalizedInputOrg ||
          o.name.toLowerCase() === normalizedInputOrg ||
          o.shortName.toLowerCase() === normalizedInputOrg ||
          isSameOrgId(o.id, input.organizationId) ||
          isSameOrgId(o.slug, input.organizationId) ||
          isSameOrgId(o.name, input.organizationId),
      );
    if (!org) {
      throw new Error("Organisasi tidak ditemukan.");
    }

    const slug = input.slug || slugify(input.title);

    // Check slug uniqueness
    if (store.publications?.some((p) => p.slug === slug)) {
      throw new Error("Slug/Judul publikasi sudah digunakan.");
    }

    const newPublication: InternalPublication = {
      ...input,
      id: `pub-${Date.now()}`,
      slug,
      organizationId: org.id,
      organizationName: org.shortName,
      visibility: "public",
      createdByUserId: session.userId,
      updatedByUserId: session.userId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    if (newPublication.status === "Published") {
      // Gunakan tanggal yang diberikan user (dari form), bukan tanggal sekarang
      newPublication.publishedAt = newPublication.publishedAt || new Date().toISOString();
    }

    const nextStore = {
      ...store,
      publications: [...(store.publications || []), newPublication],
    };

    return {
      store: nextStore,
      result: newPublication,
    };
  });
}

export async function updateInternalPublication(
  slug: string,
  input: Partial<Omit<InternalPublication, "id" | "slug" | "createdByUserId" | "createdAt" | "organizationName">>,
  session: InternalSession
): Promise<InternalPublication> {
  return withInternalPortalStore(async (store) => {
    const index = (store.publications || []).findIndex((p) => p.slug === slug);
    if (index < 0) {
      throw new Error("Publikasi tidak ditemukan.");
    }

    const original = store.publications[index];

    // Auth check: Produsen can only edit own OPD
    if (!hasPermission(session, "content.manage_all")) {
      if (original.organizationId !== session.organizationId) {
        throw new Error("Anda hanya bisa memperbarui publikasi milik OPD sendiri.");
      }
    }

    const updated: InternalPublication = {
      ...original,
      ...input,
      updatedByUserId: session.userId,
      updatedAt: new Date().toISOString(),
    } as InternalPublication;

    if (input.status === "Published" && original.status !== "Published") {
      // Gunakan tanggal dari input jika tersedia, jika tidak gunakan sekarang
      updated.publishedAt = input.publishedAt || new Date().toISOString();
    }

    const nextPubs = [...store.publications];
    nextPubs[index] = updated;

    const nextStore = {
      ...store,
      publications: nextPubs,
    };

    return {
      store: nextStore,
      result: updated,
    };
  });
}

// ---------------------------------------------------------------------------
// Internal User Management (Admin / Walidata)
// ---------------------------------------------------------------------------

export interface PublicInternalUser {
  id: string;
  username: string;
  name: string;
  email: string;
  phone: string;
  role: InternalRole;
  title: string;
  organizationId: string;
  organizationName: string;
  status: "Aktif" | "Nonaktif";
  mustChangePassword: boolean;
  permissions: string[];
  lastLoginAt?: string;
}

export interface CreateInternalUserInput {
  username: string;
  password: string;
  name: string;
  email?: string;
  phone?: string;
  role: InternalRole;
  title?: string;
  organizationId?: string;
  status?: "Aktif" | "Nonaktif";
  mustChangePassword?: boolean;
}

export interface UpdateInternalUserInput {
  username?: string;
  password?: string;
  name?: string;
  email?: string;
  phone?: string;
  role?: InternalRole;
  title?: string;
  organizationId?: string;
  status?: "Aktif" | "Nonaktif";
  mustChangePassword?: boolean;
}

function toPublicInternalUser(
  user: InternalUser,
  organizations: InternalOrganization[],
): PublicInternalUser {
  const org = organizations.find((o) => o.id === user.organizationId);
  return {
    id: user.id,
    username: user.username,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    title: user.title,
    organizationId: user.organizationId,
    organizationName: org?.name ?? org?.shortName ?? "-",
    status: user.status,
    mustChangePassword: Boolean(user.mustChangePassword),
    permissions: getRolePermissions(user.role),
    lastLoginAt: user.lastLoginAt,
  };
}

export async function listInternalUsers(): Promise<{
  users: PublicInternalUser[];
  organizations: InternalOrganization[];
}> {
  const store = await loadInternalPortalStore();
  return {
    users: store.users.map((user) => toPublicInternalUser(user, store.organizations)),
    organizations: store.organizations,
  };
}

export async function createInternalUser(
  session: InternalSession,
  input: CreateInternalUserInput,
): Promise<PublicInternalUser> {
  if (!hasPermission(session, "portal.manage_users")) {
    throw new Error("Anda tidak memiliki izin untuk menambah akun.");
  }

  const username = sanitizeStoredText(input.username.trim().toLowerCase()).replace(/\s+/g, "");
  const name = sanitizeStoredText(input.name.trim());
  const password = input.password.trim();

  if (!username || username.length < 3) {
    throw new Error("Username minimal 3 karakter dan tanpa spasi.");
  }
  if (!name) {
    throw new Error("Nama instansi / akun wajib diisi.");
  }
  if (!password || password.length < 4) {
    throw new Error("Password minimal 4 karakter.");
  }

  const role = normalizeInternalRole(input.role);

  return withInternalPortalStore(async (store) => {
    const duplicate = store.users.some((u) => u.username.toLowerCase() === username);
    if (duplicate) {
      throw new Error(`Username "${username}" sudah digunakan.`);
    }

    const organizationId = input.organizationId?.trim() || "opd-dkip";
    const org = store.organizations.find((o) => o.id === organizationId);
    const shortName = org?.shortName ?? name;

    const newUser: InternalUser = {
      id: `user-${slugify(username) || randomUUID().slice(0, 8)}-${randomUUID().slice(0, 4)}`,
      username,
      password: hashInternalPassword(password),
      name,
      email: sanitizeStoredText(input.email?.trim() || `${username}@bulungankab.go.id`),
      phone: sanitizeStoredText(input.phone?.trim() || "-"),
      role,
      title: sanitizeStoredText(input.title?.trim() || getRoleTitle(role, shortName)),
      organizationId,
      avatar: "male",
      permissions: getRolePermissions(role),
      status: input.status === "Nonaktif" ? "Nonaktif" : "Aktif",
      mustChangePassword: input.mustChangePassword !== undefined ? Boolean(input.mustChangePassword) : true,
      sessionVersion: 1,
    };

    const auditEntry: InternalAuditLog = {
      id: `audit-${randomUUID().slice(0, 8)}`,
      module: "users",
      action: "create_user",
      summary: `Menambahkan akun "${newUser.username}" (${newUser.name}) dengan role ${newUser.role}.`,
      createdAt: new Date().toISOString(),
      actorUserId: session.userId,
      actorName: session.name,
      actorRole: session.role,
      severity: "info",
      organizationId: newUser.organizationId,
    };

    return {
      store: {
        ...store,
        users: [...store.users, newUser],
        auditLogs: [auditEntry, ...store.auditLogs].slice(0, 500),
      },
      result: toPublicInternalUser(newUser, store.organizations),
    };
  });
}

export async function updateInternalUser(
  session: InternalSession,
  userId: string,
  input: UpdateInternalUserInput,
): Promise<PublicInternalUser> {
  if (!hasPermission(session, "portal.manage_users")) {
    throw new Error("Anda tidak memiliki izin untuk mengubah akun.");
  }

  return withInternalPortalStore(async (store) => {
    const index = store.users.findIndex((u) => u.id === userId);
    if (index < 0) {
      throw new Error("Akun tidak ditemukan.");
    }

    const existing = store.users[index];
    const nextUsername =
      input.username !== undefined
        ? sanitizeStoredText(input.username.trim().toLowerCase()).replace(/\s+/g, "")
        : existing.username;

    if (!nextUsername || nextUsername.length < 3) {
      throw new Error("Username minimal 3 karakter dan tanpa spasi.");
    }

    if (
      nextUsername !== existing.username.toLowerCase() &&
      store.users.some((u) => u.id !== userId && u.username.toLowerCase() === nextUsername)
    ) {
      throw new Error(`Username "${nextUsername}" sudah digunakan.`);
    }

    const nextName = input.name !== undefined ? sanitizeStoredText(input.name.trim()) : existing.name;
    if (!nextName) {
      throw new Error("Nama instansi / akun wajib diisi.");
    }

    const nextRole = input.role !== undefined ? normalizeInternalRole(input.role) : existing.role;
    const nextStatus =
      input.status !== undefined
        ? input.status === "Nonaktif"
          ? "Nonaktif"
          : "Aktif"
        : existing.status;

    if (userId === session.userId && nextStatus === "Nonaktif") {
      throw new Error("Anda tidak dapat menonaktifkan akun Anda sendiri.");
    }

    let nextPasswordHash = existing.password;
    let passwordChanged = false;
    if (input.password !== undefined && input.password.trim().length > 0) {
      const rawPassword = input.password.trim();
      if (rawPassword.length < 4) {
        throw new Error("Password minimal 4 karakter.");
      }
      nextPasswordHash = hashInternalPassword(rawPassword);
      passwordChanged = true;
    }

    const nextOrganizationId =
      input.organizationId !== undefined && input.organizationId.trim()
        ? input.organizationId.trim()
        : existing.organizationId;

    const shouldInvalidateSessions =
      passwordChanged ||
      nextRole !== existing.role ||
      nextOrganizationId !== existing.organizationId ||
      nextStatus !== existing.status;

    const updatedUser: InternalUser = {
      ...existing,
      username: nextUsername,
      password: nextPasswordHash,
      name: nextName,
      email: input.email !== undefined ? sanitizeStoredText(input.email.trim()) : existing.email,
      phone: input.phone !== undefined ? sanitizeStoredText(input.phone.trim() || "-") : existing.phone,
      role: nextRole,
      title: input.title !== undefined ? sanitizeStoredText(input.title.trim()) : existing.title,
      organizationId: nextOrganizationId,
      permissions: getRolePermissions(nextRole),
      status: nextStatus,
      sessionVersion: shouldInvalidateSessions ? (existing.sessionVersion ?? 1) + 1 : (existing.sessionVersion ?? 1),
      mustChangePassword:
        input.mustChangePassword !== undefined
          ? Boolean(input.mustChangePassword)
          : existing.mustChangePassword,
    };

    const nextUsers = [...store.users];
    nextUsers[index] = updatedUser;

    const auditEntry: InternalAuditLog = {
      id: `audit-${randomUUID().slice(0, 8)}`,
      module: "users",
      action: "update_user",
      summary: `Memperbarui akun "${updatedUser.username}" (${updatedUser.name}, role: ${updatedUser.role}${passwordChanged ? ", password diperbarui" : ""}).`,
      createdAt: new Date().toISOString(),
      actorUserId: session.userId,
      actorName: session.name,
      actorRole: session.role,
      severity: passwordChanged ? "warning" : "info",
      organizationId: updatedUser.organizationId,
    };

    return {
      store: {
        ...store,
        users: nextUsers,
        auditLogs: [auditEntry, ...store.auditLogs].slice(0, 500),
      },
      result: toPublicInternalUser(updatedUser, store.organizations),
    };
  });
}

export async function deleteInternalUser(
  session: InternalSession,
  userId: string,
): Promise<{ deletedId: string; deletedUsername: string }> {
  if (!hasPermission(session, "portal.manage_users")) {
    throw new Error("Anda tidak memiliki izin untuk menghapus akun.");
  }

  if (session.userId === userId) {
    throw new Error("Anda tidak dapat menghapus akun yang sedang digunakan untuk login.");
  }

  return withInternalPortalStore(async (store) => {
    const target = store.users.find((u) => u.id === userId);
    if (!target) {
      throw new Error("Akun tidak ditemukan.");
    }

    const nextUsers = store.users.filter((u) => u.id !== userId);

    const auditEntry: InternalAuditLog = {
      id: `audit-${randomUUID().slice(0, 8)}`,
      module: "users",
      action: "delete_user",
      summary: `Menghapus akun "${target.username}" (${target.name}).`,
      createdAt: new Date().toISOString(),
      actorUserId: session.userId,
      actorName: session.name,
      actorRole: session.role,
      severity: "warning",
      organizationId: target.organizationId,
    };

    return {
      store: {
        ...store,
        users: nextUsers,
        auditLogs: [auditEntry, ...store.auditLogs].slice(0, 500),
      },
      result: {
        deletedId: target.id,
        deletedUsername: target.username,
      },
    };
  });
}
