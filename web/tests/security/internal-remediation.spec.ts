import { expect, request as playwrightRequest, test, type APIRequestContext } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { readFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import type { InternalPortalStore } from "@/lib/types/internal";
import { getProjectRoot, resolveLocalStorePath } from "@/lib/utils/local-store-path";

const SESSION_COOKIE = "satudata_internal_session";
const BASE_URL = `http://127.0.0.1:${process.env.PLAYWRIGHT_PORT ?? 3000}`;
const STORE_DIR =
  process.env.LOCAL_STORE_DIR?.trim() ||
  resolve(process.cwd(), "..", ".local", "playwright-test");
const ROOT_STORE_PATH = resolve(STORE_DIR, "internal-portal-store.json");
const DATA_REQUESTS_PATH = resolve(STORE_DIR, "public-data-requests.jsonl");
const BOOTSTRAP_PASSWORD = process.env.INTERNAL_BOOTSTRAP_PASSWORD ?? "bulunganbisa";

type AccountFixture = {
  username: string;
  bootstrapPassword: string;
  activePassword: string;
};

const TEST_CREDENTIALS: Record<"admin" | "walidata" | "disdukcapil" | "dinkes", AccountFixture> = {
  admin: {
    username: "admin",
    bootstrapPassword: BOOTSTRAP_PASSWORD,
    activePassword: BOOTSTRAP_PASSWORD,
  },
  walidata: {
    username: "dkip",
    bootstrapPassword: BOOTSTRAP_PASSWORD,
    activePassword: "WalidataStrongPass1!",
  },
  disdukcapil: {
    username: "disdukcapil",
    bootstrapPassword: BOOTSTRAP_PASSWORD,
    activePassword: "DisdukcapilPass1!",
  },
  dinkes: {
    username: "dinkes",
    bootstrapPassword: BOOTSTRAP_PASSWORD,
    activePassword: "DinkesStrongPass1!",
  },
};

function extractCookie(headerValue: string, cookieName: string): string | null {
  const [firstPart] = headerValue.split(";");
  const [name, value] = firstPart.split("=");
  if (name?.trim() !== cookieName || !value) {
    return null;
  }

  return value;
}

function mutateToken(token: string): string {
  const index = token.length - 1;
  const lastChar = token[index];
  const replacement = lastChar === "a" ? "b" : "a";
  return `${token.slice(0, index)}${replacement}`;
}

async function loginAndGetCookie(
  request: APIRequestContext,
  username: string,
  password: string,
  extraHeaders?: Record<string, string>,
) {
  const response = await request.post("/api/internal/auth/login", {
    headers: extraHeaders,
    data: { username, password },
  });

  const body = await response.json();
  const setCookie = response
    .headersArray()
    .find((header: { name: string }) => header.name.toLowerCase() === "set-cookie")?.value;

  const sessionCookie = setCookie ? extractCookie(setCookie, SESSION_COOKIE) : null;
  return { response, body, sessionCookie, setCookie };
}

async function loginAndEnsureActiveCookie(
  request: APIRequestContext,
  account: AccountFixture,
) {
  let usedPassword = account.activePassword;
  let attempt = await loginAndGetCookie(request, account.username, usedPassword);

  if (attempt.response.status() === 401 && account.activePassword !== account.bootstrapPassword) {
    usedPassword = account.bootstrapPassword;
    attempt = await loginAndGetCookie(request, account.username, usedPassword);
  }

  if (attempt.response.ok() && attempt.body?.result?.mustChangePassword && attempt.sessionCookie) {
    const rotate = await request.post("/api/internal/profile/password", {
      headers: {
        cookie: `${SESSION_COOKIE}=${attempt.sessionCookie}`,
      },
      data: {
        currentPassword: usedPassword,
        nextPassword: account.activePassword,
        confirmPassword: account.activePassword,
      },
    });
    expect(rotate.status()).toBe(200);

    const rotateSetCookie = rotate
      .headersArray()
      .find((header: { name: string }) => header.name.toLowerCase() === "set-cookie")?.value;
    const rotatedCookie = rotateSetCookie ? extractCookie(rotateSetCookie, SESSION_COOKIE) : null;
    expect(rotatedCookie).toBeTruthy();

    return {
      ...attempt,
      sessionCookie: rotatedCookie,
      setCookie: rotateSetCookie,
    };
  }

  return attempt;
}

async function readRootStore(): Promise<InternalPortalStore> {
  const raw = await readFile(ROOT_STORE_PATH, "utf8");
  return JSON.parse(raw) as InternalPortalStore;
}

function buildDraftPayload(slug: string) {
  return {
    title: `Draft Audit ${slug}`,
    slug,
    summary: `Ringkasan ${slug}`,
    description: `Deskripsi ${slug}`,
    organization: "Disdukcapil",
    ownerOrgSlug: "disdukcapil",
    topic: "Kependudukan",
    frequency: "Bulanan",
    period: "2026",
    walidata: "Walidata Bulungan",
    coverage: "Kabupaten Bulungan",
    unit: "record",
    resourceName: `Resource ${slug}`,
    resourceFormat: "CSV",
    resourceUrl: "https://example.com/data.csv",
    tags: ["audit", "keamanan"],
  };
}

test.describe("Security and Remediation Regression", () => {
  test.beforeAll(async () => {
    await rm(ROOT_STORE_PATH, { force: true });
    await rm(DATA_REQUESTS_PATH, { force: true });
  });

  test("login fallback local tetap jalan saat CKAN tidak tersedia", async ({ request }) => {
    const valid = await loginAndEnsureActiveCookie(request, TEST_CREDENTIALS.walidata);
    expect(valid.response.status()).toBe(200);
    expect(valid.body.success).toBeTruthy();
    expect(valid.sessionCookie).toBeTruthy();

    const invalid = await loginAndGetCookie(
      request,
      TEST_CREDENTIALS.walidata.username,
      "salah-total",
    );
    expect(invalid.response.status()).toBe(401);
    expect(invalid.body.success).toBeFalsy();
    expect(`${invalid.body.error ?? ""}`.toLowerCase()).not.toContain("fetch failed");
  });

  test("session signed: valid diterima, token tamper/forged ditolak, logout clear cookie", async ({ request }) => {
    const login = await loginAndEnsureActiveCookie(request, TEST_CREDENTIALS.walidata);
    expect(login.response.status()).toBe(200);
    expect(login.sessionCookie).toBeTruthy();

    const validPatch = await request.patch("/api/internal/settings", {
      headers: {
        cookie: `${SESSION_COOKIE}=${login.sessionCookie}`,
      },
      data: {
        portalName: "Satu Data Bulungan",
      },
    });
    expect(validPatch.status()).toBe(200);

    const tampered = await request.patch("/api/internal/settings", {
      headers: {
        cookie: `${SESSION_COOKIE}=${mutateToken(login.sessionCookie!)}`,
      },
      data: {
        portalName: "Percobaan Tampered",
      },
    });
    expect(tampered.status()).toBe(401);

    const forgedPlainSession = {
      userId: "forged-admin",
      username: "attacker",
      name: "Attacker",
      email: "attacker@example.com",
      title: "Attacker",
      role: "admin",
      organizationId: "opd-walidata",
      organizationName: "Walidata",
    };
    const forgedCookie = Buffer.from(JSON.stringify(forgedPlainSession), "utf8").toString("base64");

    const forgedResponse = await request.patch("/api/internal/settings", {
      headers: {
        cookie: `${SESSION_COOKIE}=${forgedCookie}`,
      },
      data: {
        portalName: "Percobaan Forged",
      },
    });
    expect(forgedResponse.status()).toBe(401);

    const logout = await request.post("/api/internal/auth/logout", {
      headers: {
        cookie: `${SESSION_COOKIE}=${login.sessionCookie}`,
      },
    });
    expect(logout.status()).toBe(200);
    const logoutSetCookie = logout
      .headersArray()
      .find((header: { name: string }) => header.name.toLowerCase() === "set-cookie")?.value;
    expect(logoutSetCookie).toContain(`${SESSION_COOKIE}=`);
    expect(logoutSetCookie?.toLowerCase()).toContain("expires=thu, 01 jan 1970");
  });

  test("API internal tanpa sesi => 401 JSON, role tidak berhak => 403 JSON", async ({ request }) => {
    const noSession = await request.patch("/api/internal/settings", {
      data: { portalName: "No Session" },
    });
    expect(noSession.status()).toBe(401);
    expect(noSession.headers()["content-type"]).toContain("application/json");

    const operatorLogin = await loginAndEnsureActiveCookie(request, TEST_CREDENTIALS.disdukcapil);
    expect(operatorLogin.response.status()).toBe(200);

    const forbidden = await request.patch("/api/internal/settings", {
      headers: {
        cookie: `${SESSION_COOKIE}=${operatorLogin.sessionCookie}`,
      },
      data: { portalName: "Operator Tidak Boleh" },
    });
    expect(forbidden.status()).toBe(403);
  });

  test("operator tidak bisa draft lintas OPD, URL non-http ditolak, dan payload XSS tidak tersimpan mentah", async ({ request }) => {
    const operatorLogin = await loginAndEnsureActiveCookie(request, TEST_CREDENTIALS.disdukcapil);
    expect(operatorLogin.response.status()).toBe(200);

    const crossOrgPayload = {
      ...buildDraftPayload(`cross-org-${Date.now()}`),
      organization: "Dinas Kesehatan",
      ownerOrgSlug: "dinas-kesehatan",
    };

    const crossOrg = await request.post("/api/internal/workflow/draft", {
      headers: {
        cookie: `${SESSION_COOKIE}=${operatorLogin.sessionCookie}`,
      },
      data: crossOrgPayload,
    });
    expect(crossOrg.status()).toBe(403);

    const invalidUrl = await request.post("/api/internal/workflow/draft", {
      headers: {
        cookie: `${SESSION_COOKIE}=${operatorLogin.sessionCookie}`,
      },
      data: {
        ...buildDraftPayload(`invalid-url-${Date.now()}`),
        resourceUrl: "javascript:alert(1)",
      },
    });
    expect(invalidUrl.status()).toBe(400);

    const xssSlug = `xss-${Date.now()}`;
    const xssDraft = await request.post("/api/internal/workflow/draft", {
      headers: {
        cookie: `${SESSION_COOKIE}=${operatorLogin.sessionCookie}`,
      },
      data: {
        ...buildDraftPayload(xssSlug),
        title: "<script>alert(1)</script> Judul Aman",
        summary: "<img src=x onerror=alert(1)> Ringkasan Aman",
        description: "<b>Deskripsi Aman</b>",
      },
    });
    expect(xssDraft.status()).toBe(200);

    const store = await readRootStore();
    const saved = store.datasets.find((item) => item.slug === xssSlug);
    expect(saved).toBeTruthy();
    expect(saved?.title).not.toContain("<script>");
    expect(saved?.summary).not.toContain("<img");
    expect(saved?.description).not.toContain("<b>");
  });

  test("operator hanya bisa transisi dataset organisasinya sendiri", async ({ request }) => {
    const dinkesLogin = await loginAndEnsureActiveCookie(request, TEST_CREDENTIALS.dinkes);
    expect(dinkesLogin.response.status()).toBe(200);

    const slug = `transition-${Date.now()}`;
    const draftCreate = await request.post("/api/internal/workflow/draft", {
      headers: {
        cookie: `${SESSION_COOKIE}=${dinkesLogin.sessionCookie}`,
      },
      data: {
        ...buildDraftPayload(slug),
        organization: "Dinas Kesehatan",
        ownerOrgSlug: "dinas-kesehatan",
      },
    });
    expect(draftCreate.status()).toBe(200);

    const toSubmitted = await request.post("/api/internal/workflow/transition", {
      headers: {
        cookie: `${SESSION_COOKIE}=${dinkesLogin.sessionCookie}`,
      },
      data: {
        slug,
        fromStatus: "Draft",
        toStatus: "Submitted",
      },
    });
    expect(toSubmitted.status()).toBe(200);

    const walidataLogin = await loginAndEnsureActiveCookie(request, TEST_CREDENTIALS.walidata);
    expect(walidataLogin.response.status()).toBe(200);

    const toUnderReview = await request.post("/api/internal/workflow/transition", {
      headers: {
        cookie: `${SESSION_COOKIE}=${walidataLogin.sessionCookie}`,
      },
      data: {
        slug,
        fromStatus: "Submitted",
        toStatus: "Under Review",
      },
    });
    expect(toUnderReview.status()).toBe(200);

    const toNeedRevision = await request.post("/api/internal/workflow/transition", {
      headers: {
        cookie: `${SESSION_COOKIE}=${walidataLogin.sessionCookie}`,
      },
      data: {
        slug,
        fromStatus: "Under Review",
        toStatus: "Need Revision",
        reviewNote: "<script>alert(1)</script> revisi metadata",
      },
    });
    expect(toNeedRevision.status()).toBe(200);

    const disdukcapilLogin = await loginAndEnsureActiveCookie(request, TEST_CREDENTIALS.disdukcapil);
    expect(disdukcapilLogin.response.status()).toBe(200);

    const crossOrgTransition = await request.post("/api/internal/workflow/transition", {
      headers: {
        cookie: `${SESSION_COOKIE}=${disdukcapilLogin.sessionCookie}`,
      },
      data: {
        slug,
        fromStatus: "Need Revision",
        toStatus: "Submitted",
      },
    });
    expect(crossOrgTransition.status()).toBe(403);

    const ownOrgTransition = await request.post("/api/internal/workflow/transition", {
      headers: {
        cookie: `${SESSION_COOKIE}=${dinkesLogin.sessionCookie}`,
      },
      data: {
        slug,
        fromStatus: "Need Revision",
        toStatus: "Submitted",
      },
    });
    expect(ownOrgTransition.status()).toBe(200);

    const operatorApprove = await request.post("/api/internal/workflow/transition", {
      headers: {
        cookie: `${SESSION_COOKIE}=${dinkesLogin.sessionCookie}`,
      },
      data: {
        slug,
        fromStatus: "Submitted",
        toStatus: "Under Review",
      },
    });
    expect(operatorApprove.status()).toBe(403);
  });

  test("katalog publik hanya menampilkan status Published", async ({ request }) => {
    const operatorLogin = await loginAndEnsureActiveCookie(request, TEST_CREDENTIALS.disdukcapil);
    expect(operatorLogin.response.status()).toBe(200);

    const slug = `public-filter-${Date.now()}`;
    const draftCreate = await request.post("/api/internal/workflow/draft", {
      headers: {
        cookie: `${SESSION_COOKIE}=${operatorLogin.sessionCookie}`,
      },
      data: buildDraftPayload(slug),
    });
    expect(draftCreate.status()).toBe(200);

    const catalog = await request.get("/dataset");
    expect(catalog.status()).toBe(200);
    const catalogHtml = await catalog.text();
    expect(catalogHtml).not.toContain('value="Submitted"');
    expect(catalogHtml).not.toContain('value="Need Revision"');
    expect(catalogHtml).not.toContain(slug);

    const detail = await request.get(`/dataset/${slug}`);
    expect(detail.status()).toBe(404);
  });

  test("path store lokal menggunakan root repo saat LOCAL_STORE_DIR tidak diset dan menghormati override", async () => {
    const cwd = process.cwd();
    const repoRoot = resolve(cwd, "..");
    const prevOverride = process.env.LOCAL_STORE_DIR;

    try {
      delete process.env.LOCAL_STORE_DIR;
      expect(getProjectRoot(cwd)).toBe(repoRoot);
      expect(getProjectRoot(repoRoot)).toBe(repoRoot);
      expect(resolveLocalStorePath("internal-portal-store.json", "test-default")).toBe(
        resolve(repoRoot, ".local", "internal-portal-store.json"),
      );

      process.env.LOCAL_STORE_DIR = STORE_DIR;
      expect(resolveLocalStorePath("internal-portal-store.json", "test-override")).toBe(ROOT_STORE_PATH);
    } finally {
      if (prevOverride === undefined) {
        delete process.env.LOCAL_STORE_DIR;
      } else {
        process.env.LOCAL_STORE_DIR = prevOverride;
      }
    }
  });

  test("mustChangePassword enforcement & rotasi password langsung mencabut cookie lama", async ({ request }) => {
    const adminLogin = await loginAndEnsureActiveCookie(request, TEST_CREDENTIALS.admin);
    expect(adminLogin.response.status()).toBe(200);

    const username = `op_rot_${Date.now()}`;
    const createRes = await request.post("/api/internal/users", {
      headers: { cookie: `${SESSION_COOKIE}=${adminLogin.sessionCookie}` },
      data: {
        username,
        password: "InitialPassword1!",
        name: "Operator Rotasi",
        role: "produsen",
        organizationId: "opd-disdukcapil",
        mustChangePassword: true,
      },
    });
    expect(createRes.status()).toBe(201);

    const initialLogin = await loginAndGetCookie(request, username, "InitialPassword1!");
    expect(initialLogin.response.status()).toBe(200);
    expect(initialLogin.body.result.mustChangePassword).toBeTruthy();

    const blockedApi = await request.get("/api/internal/notifications", {
      headers: { cookie: `${SESSION_COOKIE}=${initialLogin.sessionCookie}` },
    });
    expect(blockedApi.status()).toBe(403);
    const blockedBody = await blockedApi.json();
    expect(blockedBody.errorCode).toBe("PASSWORD_CHANGE_REQUIRED");

    const rotateRes = await request.post("/api/internal/profile/password", {
      headers: { cookie: `${SESSION_COOKIE}=${initialLogin.sessionCookie}` },
      data: {
        currentPassword: "InitialPassword1!",
        nextPassword: "RotatedStrongPass2!",
        confirmPassword: "RotatedStrongPass2!",
      },
    });
    expect(rotateRes.status()).toBe(200);
    const rotateSetCookie = rotateRes
      .headersArray()
      .find((header: { name: string }) => header.name.toLowerCase() === "set-cookie")?.value;
    const rotatedCookie = rotateSetCookie ? extractCookie(rotateSetCookie, SESSION_COOKIE) : null;
    expect(rotatedCookie).toBeTruthy();

    const newCookieWorks = await request.get("/api/internal/notifications", {
      headers: { cookie: `${SESSION_COOKIE}=${rotatedCookie}` },
    });
    expect(newCookieWorks.status()).toBe(200);

    // Cookie lama dengan mustChangePassword:true langsung ditolak (401) meski memanggil endpoint profile/password
    const oldCookieRevoked = await request.post("/api/internal/profile/password", {
      headers: { cookie: `${SESSION_COOKIE}=${initialLogin.sessionCookie}` },
      data: {
        currentPassword: "RotatedStrongPass2!",
        nextPassword: "RotatedStrongPass3!",
        confirmPassword: "RotatedStrongPass3!",
      },
    });
    expect(oldCookieRevoked.status()).toBe(401);

    // Uji juga rotasi ulang dengan cookie active -> cookie sebelumnya (rotatedCookie) juga tertolak 401 di endpoint normal
    const secondRotate = await request.post("/api/internal/profile/password", {
      headers: { cookie: `${SESSION_COOKIE}=${rotatedCookie}` },
      data: {
        currentPassword: "RotatedStrongPass2!",
        nextPassword: "RotatedStrongPass3!",
        confirmPassword: "RotatedStrongPass3!",
      },
    });
    expect(secondRotate.status()).toBe(200);

    const prevActiveRevoked = await request.get("/api/internal/notifications", {
      headers: { cookie: `${SESSION_COOKIE}=${rotatedCookie}` },
    });
    expect(prevActiveRevoked.status()).toBe(401);
  });

  test("penonaktifan user langsung mencabut sesi aktif", async ({ request }) => {
    const adminLogin = await loginAndEnsureActiveCookie(request, TEST_CREDENTIALS.admin);
    expect(adminLogin.response.status()).toBe(200);

    const username = `op_deact_${Date.now()}`;
    const createRes = await request.post("/api/internal/users", {
      headers: { cookie: `${SESSION_COOKIE}=${adminLogin.sessionCookie}` },
      data: {
        username,
        password: "UserPass123!",
        name: "Operator Nonaktif",
        role: "produsen",
        organizationId: "opd-dinkes",
        mustChangePassword: false,
      },
    });
    expect(createRes.status()).toBe(201);
    const createdJson = await createRes.json();
    const userId = createdJson.result.id as string;

    const userLogin = await loginAndGetCookie(request, username, "UserPass123!");
    expect(userLogin.response.status()).toBe(200);

    const beforeDeactivate = await request.get("/api/internal/notifications", {
      headers: { cookie: `${SESSION_COOKIE}=${userLogin.sessionCookie}` },
    });
    expect(beforeDeactivate.status()).toBe(200);

    const deactivate = await request.patch(`/api/internal/users/${userId}`, {
      headers: { cookie: `${SESSION_COOKIE}=${adminLogin.sessionCookie}` },
      data: { status: "Nonaktif" },
    });
    expect(deactivate.status()).toBe(200);

    const afterDeactivate = await request.get("/api/internal/notifications", {
      headers: { cookie: `${SESSION_COOKIE}=${userLogin.sessionCookie}` },
    });
    expect(afterDeactivate.status()).toBe(401);
  });

  test("X-Forwarded-Proto: https menyetel atribut Secure pada cookie sesi", async ({ request }) => {
    const httpsLogin = await loginAndGetCookie(
      request,
      TEST_CREDENTIALS.admin.username,
      TEST_CREDENTIALS.admin.activePassword,
      { "x-forwarded-proto": "https" },
    );
    expect(httpsLogin.response.status()).toBe(200);
    expect(httpsLogin.setCookie?.toLowerCase()).toContain("; secure");
  });

  test("permintaan mutasi lintas-Origin (CSRF) ditolak 403", async ({ request }) => {
    const adminLogin = await loginAndEnsureActiveCookie(request, TEST_CREDENTIALS.admin);
    expect(adminLogin.response.status()).toBe(200);

    const csrfAttempt = await request.patch("/api/internal/settings", {
      headers: {
        cookie: `${SESSION_COOKIE}=${adminLogin.sessionCookie}`,
        origin: "https://attacker.example.com",
      },
      data: { portalName: "Hijacked Portal" },
    });
    expect(csrfAttempt.status()).toBe(403);
  });

  test("publikasi RBAC lowercase status & validasi resources[] URL berbahaya ditolak", async ({ request }) => {
    const operatorLogin = await loginAndEnsureActiveCookie(request, TEST_CREDENTIALS.disdukcapil);
    expect(operatorLogin.response.status()).toBe(200);

    const lowercasePublishAttempt = await request.post("/api/internal/publications", {
      headers: { cookie: `${SESSION_COOKIE}=${operatorLogin.sessionCookie}` },
      data: {
        title: "Publikasi Terlarang",
        type: "news",
        organizationId: "opd-disdukcapil",
        description: "Percobaan bypass lowercase status",
        status: "published",
      },
    });
    expect(lowercasePublishAttempt.status()).toBe(403);

    const badFileUrlAttempt = await request.post("/api/internal/publications", {
      headers: { cookie: `${SESSION_COOKIE}=${operatorLogin.sessionCookie}` },
      data: {
        title: "Publikasi File Berbahaya",
        type: "digital_publication",
        organizationId: "opd-disdukcapil",
        description: "Percobaan javascript URL",
        status: "Draft",
        fileUrl: "javascript:alert(1)",
      },
    });
    expect(badFileUrlAttempt.status()).toBe(400);

    const badResourcesDraft = await request.post("/api/internal/workflow/draft", {
      headers: { cookie: `${SESSION_COOKIE}=${operatorLogin.sessionCookie}` },
      data: {
        ...buildDraftPayload(`bad-resources-${Date.now()}`),
        resources: [
          {
            id: "r1",
            name: "Bad",
            description: "Bad",
            format: "CSV",
            url: "javascript:alert(1)",
            sizeLabel: "1 KB",
          },
        ],
      },
    });
    expect(badResourcesDraft.status()).toBe(400);
  });

  test("upload lokal & unduhan publik hanya tersedia setelah dataset Published dengan ekstensi utuh", async ({ request }) => {
    const operatorLogin = await loginAndEnsureActiveCookie(request, TEST_CREDENTIALS.disdukcapil);
    expect(operatorLogin.response.status()).toBe(200);

    const csvBody = "Kecamatan,Jumlah\nTanjung Selor,123\n";
    const uploadRes = await request.post("/api/internal/uploads/file", {
      headers: { cookie: `${SESSION_COOKIE}=${operatorLogin.sessionCookie}` },
      multipart: {
        contentType: "dataset",
        file: {
          name: "data-uji.csv",
          mimeType: "text/csv",
          buffer: Buffer.from(csvBody, "utf8"),
        },
      },
    });
    expect(uploadRes.status()).toBe(200);
    const uploadJson = await uploadRes.json();
    expect(uploadJson.success).toBeTruthy();
    const uploadUrl = uploadJson.url as string;
    expect(uploadUrl.startsWith("/uploads/")).toBeTruthy();

    const slug = `local-dl-${Date.now()}`;
    const draftRes = await request.post("/api/internal/workflow/draft", {
      headers: { cookie: `${SESSION_COOKIE}=${operatorLogin.sessionCookie}` },
      data: {
        ...buildDraftPayload(slug),
        resourceName: "Data_Uji",
        resourceUrl: `http://127.0.0.1${uploadUrl}`,
        resources: [
          {
            id: `${slug}-main`,
            name: "Data_Uji",
            description: "File CSV Uji",
            format: "CSV",
            url: uploadUrl,
            sizeLabel: "1 KB",
          },
        ],
      },
    });
    expect(draftRes.status()).toBe(200);

    const anonContext = await playwrightRequest.newContext({ baseURL: BASE_URL });
    try {
      const blockedWhileDraft = await anonContext.get(
        `/api/resources/download?url=${encodeURIComponent(uploadUrl)}&name=Data_Uji`,
      );
      expect(blockedWhileDraft.status()).toBe(404);

      const walidataLogin = await loginAndEnsureActiveCookie(request, TEST_CREDENTIALS.walidata);
      expect(walidataLogin.response.status()).toBe(200);

      const steps = [
        { cookie: operatorLogin.sessionCookie!, fromStatus: "Draft", toStatus: "Submitted" },
        { cookie: walidataLogin.sessionCookie!, fromStatus: "Submitted", toStatus: "Under Review" },
        { cookie: walidataLogin.sessionCookie!, fromStatus: "Under Review", toStatus: "Approved" },
        { cookie: walidataLogin.sessionCookie!, fromStatus: "Approved", toStatus: "Published" },
      ];
      for (const step of steps) {
        const tr = await request.post("/api/internal/workflow/transition", {
          headers: { cookie: `${SESSION_COOKIE}=${step.cookie}` },
          data: { slug, fromStatus: step.fromStatus, toStatus: step.toStatus },
        });
        expect(tr.status()).toBe(200);
      }

      const downloadPublished = await anonContext.get(
        `/api/resources/download?url=${encodeURIComponent(uploadUrl)}&name=Data_Uji`,
      );
      expect(downloadPublished.status()).toBe(200);
      expect(downloadPublished.headers()["content-disposition"]).toContain("Data_Uji.csv");
      expect(await downloadPublished.text()).toBe(csvBody);
    } finally {
      await anonContext.dispose();
    }
  });

  test("CSV formula injection dinetralkan pada audit export", async ({ request }) => {
    const operatorLogin = await loginAndEnsureActiveCookie(request, TEST_CREDENTIALS.disdukcapil);
    const walidataLogin = await loginAndEnsureActiveCookie(request, TEST_CREDENTIALS.walidata);
    const slug = `csv-formula-${Date.now()}`;

    await request.post("/api/internal/workflow/draft", {
      headers: { cookie: `${SESSION_COOKIE}=${operatorLogin.sessionCookie}` },
      data: buildDraftPayload(slug),
    });
    await request.post("/api/internal/workflow/transition", {
      headers: { cookie: `${SESSION_COOKIE}=${operatorLogin.sessionCookie}` },
      data: { slug, fromStatus: "Draft", toStatus: "Submitted", reviewNote: "=1+1" },
    });

    const exportRes = await request.get(
      `/api/internal/workflow/${encodeURIComponent(slug)}/audit/export?format=csv`,
      {
        headers: { cookie: `${SESSION_COOKIE}=${walidataLogin.sessionCookie}` },
      },
    );
    expect(exportRes.status()).toBe(200);
    const csvText = await exportRes.text();
    expect(csvText).toContain("'=1+1");
  });

  test("public data request tersambung end-to-end ke API internal walidata", async ({ request }) => {
    const submitRes = await request.post("/api/data-requests", {
      data: {
        requesterName: "Budi Santoso",
        requesterEmail: "budi@example.com",
        requesterInstitution: "Universitas Kaltara",
        requesterPhone: "081234567890",
        age: "28",
        gender: "Laki-laki",
        education: "S1",
        job: "Peneliti",
        targetWalidataId: "dkip",
        requestPurpose: "Penelitian Akademik",
        requestedDataDescription: "Membutuhkan data jumlah penduduk per kecamatan Bulungan tahun 2025.",
        usagePurpose: "Untuk penyusunan kajian demografi daerah Kabupaten Bulungan.",
        periodStart: "2024",
        periodYear: "2025",
        preferredFormat: "CSV",
      },
    });
    expect(submitRes.status()).toBe(201);
    const submitJson = await submitRes.json();
    expect(submitJson.success).toBeTruthy();
    const ticketId = submitJson.ticketId as string;
    expect(ticketId.startsWith("REQ-")).toBeTruthy();

    const operatorLogin = await loginAndEnsureActiveCookie(request, TEST_CREDENTIALS.disdukcapil);
    const forbiddenGet = await request.get("/api/internal/data-requests", {
      headers: { cookie: `${SESSION_COOKIE}=${operatorLogin.sessionCookie}` },
    });
    expect(forbiddenGet.status()).toBe(403);

    const walidataLogin = await loginAndEnsureActiveCookie(request, TEST_CREDENTIALS.walidata);
    const listRes = await request.get("/api/internal/data-requests", {
      headers: { cookie: `${SESSION_COOKIE}=${walidataLogin.sessionCookie}` },
    });
    expect(listRes.status()).toBe(200);
    const listJson = await listRes.json();
    const found = (listJson.result as Array<{ ticketId: string; status: string }>).find(
      (item) => item.ticketId === ticketId,
    );
    expect(found).toBeTruthy();
    expect(found?.status).toBe("Baru");

    const patchRes = await request.patch("/api/internal/data-requests", {
      headers: { cookie: `${SESSION_COOKIE}=${walidataLogin.sessionCookie}` },
      data: { ticketId, status: "Diproses", adminNote: "Sedang disiapkan oleh walidata." },
    });
    expect(patchRes.status()).toBe(200);
    const patchJson = await patchRes.json();
    expect(patchJson.result.status).toBe("Diproses");
  });

  test("fallback lokal aktif saat CKAN OFF & sinkronisasi penuh idempoten saat CKAN ON", async ({ request }) => {
    test.setTimeout(60_000);

    // 1. RBAC checks on /api/internal/integrations/sync-ckan
    const anonCtx = await playwrightRequest.newContext({ baseURL: BASE_URL });
    try {
      const anonGet = await anonCtx.get("/api/internal/integrations/sync-ckan");
      expect(anonGet.status()).toBe(401);
    } finally {
      await anonCtx.dispose();
    }

    const operatorLogin = await loginAndEnsureActiveCookie(request, TEST_CREDENTIALS.disdukcapil);
    const forbiddenSync = await request.get("/api/internal/integrations/sync-ckan", {
      headers: { cookie: `${SESSION_COOKIE}=${operatorLogin.sessionCookie}` },
    });
    expect(forbiddenSync.status()).toBe(403);

    // 2. While CKAN (127.0.0.1:59999) is OFF: status reports reachable=false & full local inventory
    const walidataLogin = await loginAndEnsureActiveCookie(request, TEST_CREDENTIALS.walidata);
    const summaryOffRes = await request.get("/api/internal/integrations/sync-ckan", {
      headers: { cookie: `${SESSION_COOKIE}=${walidataLogin.sessionCookie}` },
    });
    expect(summaryOffRes.status()).toBe(200);
    const summaryOff = await summaryOffRes.json();
    expect(summaryOff.result.connection.reachable).toBe(false);
    expect(summaryOff.result.localInventory.organizations).toBeGreaterThanOrEqual(81);
    expect(summaryOff.result.localInventory.datasets).toBeGreaterThanOrEqual(4);
    expect(summaryOff.result.localInventory.news).toBeGreaterThanOrEqual(17);
    expect(summaryOff.result.localInventory.infografis).toBeGreaterThanOrEqual(64);
    expect(summaryOff.result.localInventory.books).toBeGreaterThanOrEqual(23);

    // Public & internal pages still display local data cleanly when CKAN is OFF
    const [beritaPage, bukuPage, infoPage, datasetPage] = await Promise.all([
      request.get("/internal/berita", {
        headers: { cookie: `${SESSION_COOKIE}=${walidataLogin.sessionCookie}` },
      }),
      request.get("/internal/buku-digital", {
        headers: { cookie: `${SESSION_COOKIE}=${walidataLogin.sessionCookie}` },
      }),
      request.get("/internal/infografis", {
        headers: { cookie: `${SESSION_COOKIE}=${walidataLogin.sessionCookie}` },
      }),
      request.get("/dataset"),
    ]);
    expect(beritaPage.status()).toBe(200);
    expect(await beritaPage.text()).toContain("EPSS");
    expect(bukuPage.status()).toBe(200);
    expect(await bukuPage.text()).toContain("Data Pembangunan Kab. Bulungan 2025");
    expect(infoPage.status()).toBe(200);
    expect(await infoPage.text()).toContain("DESTINASI WISATA KABUPATEN BULUNGAN");
    expect(datasetPage.status()).toBe(200);
    expect(await datasetPage.text()).toContain("Koperasi Aktif");

    // 3. Turn ON mock CKAN server on 127.0.0.1:59999 and verify full sync + idempotency
    type MockOrg = { id: string; name: string; title: string; description?: string };
    type MockResource = { id: string; name: string; format: string; url: string };
    type MockPkg = {
      id: string;
      name: string;
      title: string;
      notes?: string;
      owner_org: string;
      private: boolean;
      tags?: Array<{ name: string }>;
      extras?: Array<{ key: string; value: string }>;
      resources: MockResource[];
    };

    const orgs = new Map<string, MockOrg>();
    const pkgs = new Map<string, MockPkg>();
    let uploadedResourceCount = 0;

    const ckanServer: Server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1:59999");
      const action = url.pathname.replace("/api/3/action/", "");
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const rawBody = Buffer.concat(chunks);
        const contentType = req.headers["content-type"] ?? "";
        const sendJson = (status: number, payload: unknown) => {
          res.writeHead(status, { "Content-Type": "application/json" });
          res.end(JSON.stringify(payload));
        };

        if (action === "status_show") {
          return sendJson(200, {
            success: true,
            result: { ckan_version: "2.10.4", site_title: "Mock CKAN Bulungan" },
          });
        }

        if (action === "resource_create" && contentType.includes("multipart/form-data")) {
          const textSample = rawBody.toString("latin1");
          const pkgMatch = textSample.match(/name="package_id"\r\n\r\n([^\r\n]+)/);
          const nameMatch = textSample.match(/name="name"\r\n\r\n([^\r\n]+)/);
          const fmtMatch = textSample.match(/name="format"\r\n\r\n([^\r\n]+)/);
          const pkgId = pkgMatch?.[1] ?? "";
          const target = [...pkgs.values()].find((p) => p.id === pkgId || p.name === pkgId);
          const resource: MockResource = {
            id: `res-${++uploadedResourceCount}`,
            name: nameMatch?.[1] ?? "uploaded-file",
            format: fmtMatch?.[1] ?? "BIN",
            url: `http://127.0.0.1:59999/dataset/${pkgId}/resource/res-${uploadedResourceCount}`,
          };
          if (target) {
            target.resources.push(resource);
          }
          return sendJson(200, { success: true, result: resource });
        }

        let body: Record<string, unknown> = {};
        if (rawBody.length > 0 && contentType.includes("application/json")) {
          try {
            body = JSON.parse(rawBody.toString("utf8")) as Record<string, unknown>;
          } catch {
            body = {};
          }
        }

        if (action === "organization_list") {
          const allFields = Boolean(body.all_fields) || url.searchParams.get("all_fields") === "true";
          const list = [...orgs.values()];
          return sendJson(200, {
            success: true,
            result: allFields ? list : list.map((o) => o.name),
          });
        }

        if (action === "organization_create") {
          const name = String(body.name ?? "");
          const created: MockOrg = {
            id: `org-${orgs.size + 1}-${name.slice(0, 20)}`,
            name,
            title: String(body.title ?? name),
            description: String(body.description ?? ""),
          };
          orgs.set(name, created);
          return sendJson(200, { success: true, result: created });
        }

        if (action === "package_search") {
          const start = Number(body.start ?? 0);
          const rows = Number(body.rows ?? 100);
          const all = [...pkgs.values()];
          return sendJson(200, {
            success: true,
            result: {
              count: all.length,
              results: all.slice(start, start + rows),
            },
          });
        }

        if (action === "package_show") {
          const idOrName = String(body.id ?? url.searchParams.get("id") ?? "");
          const found =
            pkgs.get(idOrName) ?? [...pkgs.values()].find((p) => p.id === idOrName);
          if (!found) {
            return sendJson(404, { success: false, error: { __type: "Not Found Error" } });
          }
          return sendJson(200, { success: true, result: found });
        }

        if (action === "package_create") {
          const name = String(body.name ?? "");
          const created: MockPkg = {
            id: `pkg-${pkgs.size + 1}`,
            name,
            title: String(body.title ?? name),
            notes: String(body.notes ?? ""),
            owner_org: String(body.owner_org ?? ""),
            private: Boolean(body.private),
            tags: (body.tags as Array<{ name: string }>) ?? [],
            extras: (body.extras as Array<{ key: string; value: string }>) ?? [],
            resources: [],
          };
          pkgs.set(name, created);
          return sendJson(200, { success: true, result: created });
        }

        if (action === "package_update") {
          const idOrName = String(body.id ?? body.name ?? "");
          const existing =
            pkgs.get(String(body.name ?? "")) ??
            [...pkgs.values()].find((p) => p.id === idOrName);
          if (!existing) {
            return sendJson(404, { success: false, error: { __type: "Not Found Error" } });
          }
          const updated: MockPkg = {
            ...existing,
            title: String(body.title ?? existing.title),
            notes: String(body.notes ?? existing.notes ?? ""),
            owner_org: String(body.owner_org ?? existing.owner_org),
            private: Boolean(body.private),
            extras: (body.extras as Array<{ key: string; value: string }>) ?? existing.extras,
            resources: (body.resources as MockResource[]) ?? existing.resources,
          };
          pkgs.set(existing.name, updated);
          return sendJson(200, { success: true, result: updated });
        }

        if (action === "resource_create") {
          const pkgId = String(body.package_id ?? "");
          const target = [...pkgs.values()].find((p) => p.id === pkgId || p.name === pkgId);
          const resource: MockResource = {
            id: `res-${++uploadedResourceCount}`,
            name: String(body.name ?? "doc"),
            format: String(body.format ?? "PDF"),
            url: String(body.url ?? ""),
          };
          if (target) {
            target.resources.push(resource);
          }
          return sendJson(200, { success: true, result: resource });
        }

        return sendJson(404, { success: false });
      });
    });

    await new Promise<void>((resolveListen) => {
      ckanServer.listen(59999, "127.0.0.1", () => resolveListen());
    });

    try {
      const firstSyncRes = await request.post("/api/internal/integrations/sync-ckan", {
        headers: { cookie: `${SESSION_COOKIE}=${walidataLogin.sessionCookie}` },
      });
      expect(firstSyncRes.status()).toBe(200);
      const firstSync = await firstSyncRes.json();
      expect(firstSync.success).toBe(true);
      expect(firstSync.result.connection.reachable).toBe(true);
      expect(firstSync.result.categories.news.created).toBeGreaterThanOrEqual(17);
      expect(firstSync.result.categories.infografis.created).toBeGreaterThanOrEqual(64);
      expect(firstSync.result.categories.books.created).toBeGreaterThanOrEqual(23);
      expect(firstSync.result.categories.datasets.created).toBeGreaterThanOrEqual(4);
      expect(uploadedResourceCount).toBeGreaterThanOrEqual(4 + 23);

      // Second sync must be 100% idempotent (0 duplicate packages created)
      const pkgCountAfterFirst = pkgs.size;
      const secondSyncRes = await request.post("/api/internal/integrations/sync-ckan", {
        headers: { cookie: `${SESSION_COOKIE}=${walidataLogin.sessionCookie}` },
      });
      expect(secondSyncRes.status()).toBe(200);
      const secondSync = await secondSyncRes.json();
      expect(secondSync.success).toBe(true);
      expect(secondSync.result.categories.news.created).toBe(0);
      expect(secondSync.result.categories.infografis.created).toBe(0);
      expect(secondSync.result.categories.books.created).toBe(0);
      expect(pkgs.size).toBe(pkgCountAfterFirst);
    } finally {
      await new Promise<void>((resolveClose) => ckanServer.close(() => resolveClose()));
    }
  });
});
