#!/usr/bin/env node

import { execFileSync, spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const webDir = resolve(rootDir, "web");
const ckanBaseUrl = process.env.CKAN_BASE_URL ?? "http://localhost:5000";
const internalAuthUser = process.env.SMOKE_INTERNAL_USERNAME ?? "dkip";
const internalAuthPassword = process.env.INTERNAL_BOOTSTRAP_PASSWORD ?? "bulunganbisa";
const testPort = Number(process.env.SMOKE_WORKFLOW_API_PORT ?? 3325);
const testSlug = process.env.SMOKE_WORKFLOW_API_SLUG ?? `smoke-workflow-api-${Date.now()}`;

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function killProcessTree(child) {
  if (!child?.pid) return;
  try {
    if (process.platform === "win32") {
      execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
      });
      return;
    }
    child.kill("SIGTERM");
  } catch {
    // ignore
  }
}

function spawnNpm(args, cwd, env) {
  if (process.platform === "win32") {
    return spawn("cmd.exe", ["/d", "/s", "/c", `npm ${args.join(" ")}`], {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
  }

  return spawn("npm", args, {
    cwd,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function fetchWithTimeout(url, timeoutMs = 15000, extraHeaders = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      headers: {
        Accept: "application/json,text/html",
        ...extraHeaders,
      },
      signal: controller.signal,
      redirect: "manual",
    });
  } finally {
    clearTimeout(timer);
  }
}

async function waitServerReady(baseUrl, timeoutMs, logs) {
  const start = Date.now();
  const readinessPath = process.env.SMOKE_READY_PATH ?? "/api/internal/workflow/transition";
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetchWithTimeout(`${baseUrl}${readinessPath}`, 10000);
      if (response.status < 500) {
        return;
      }
    } catch {
      // retry
    }

    await sleep(700);
  }

  throw new Error(`Server tidak ready.\n${logs.slice(-20).join("\n")}`);
}

async function run() {
  const logs = [];
  const env = {
    ...process.env,
    DATA_SOURCE_MODE: "ckan",
    CKAN_BASE_URL: ckanBaseUrl,
    INTERNAL_BOOTSTRAP_PASSWORD: internalAuthPassword,
    LOCAL_STORE_DIR: process.env.LOCAL_STORE_DIR ?? resolve(rootDir, ".local", "smoke-workflow-api"),
  };

  const child = spawnNpm(
    ["run", "dev", "--", "--hostname", "127.0.0.1", "--port", String(testPort)],
    webDir,
    env,
  );
  child.stdout.on("data", (chunk) => logs.push(chunk.toString("utf8").trim()));
  child.stderr.on("data", (chunk) => logs.push(chunk.toString("utf8").trim()));

  try {
    const baseUrl = `http://127.0.0.1:${testPort}`;
    await waitServerReady(baseUrl, 35000, logs);

    const loginRes = await fetch(`${baseUrl}/api/internal/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: internalAuthUser, password: internalAuthPassword }),
    });
    if (!loginRes.ok) {
      throw new Error(`Login failed: ${loginRes.status}`);
    }
    const loginJson = await loginRes.json();
    const setCookie = loginRes.headers.get("set-cookie");
    let authCookie = setCookie ? setCookie.split(";")[0] : "";

    if (loginJson?.result?.mustChangePassword) {
      const nextPassword = `${internalAuthPassword}-rotated`;
      const rotateRes = await fetch(`${baseUrl}/api/internal/profile/password`, {
        method: "POST",
        headers: {
          Cookie: authCookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          currentPassword: internalAuthPassword,
          nextPassword,
          confirmPassword: nextPassword,
        }),
      });
      if (!rotateRes.ok) {
        throw new Error(`Password rotation failed: ${rotateRes.status}`);
      }
      const rotateCookie = rotateRes.headers.get("set-cookie");
      if (rotateCookie) {
        authCookie = rotateCookie.split(";")[0];
      }
    }

    const unauthorized = await fetchWithTimeout(`${baseUrl}/api/internal/workflow/transition`, 10000, {
      "Content-Type": "application/json",
    });
    if (unauthorized.status !== 401) {
      throw new Error(`Expected 401 without auth, got ${unauthorized.status}`);
    }

    const auditUnauthorized = await fetchWithTimeout(
      `${baseUrl}/internal/workflow/${encodeURIComponent(testSlug)}/audit`,
      10000,
    );
    if (auditUnauthorized.status !== 401 && auditUnauthorized.status !== 307) {
      throw new Error(
        `Expected 401 or 307 for audit page without auth, got ${auditUnauthorized.status}`,
      );
    }

    const auditExportUnauthorized = await fetchWithTimeout(
      `${baseUrl}/api/internal/workflow/${encodeURIComponent(testSlug)}/audit/export?format=json`,
      10000,
    );
    if (auditExportUnauthorized.status !== 401) {
      throw new Error(
        `Expected 401 for audit export without auth, got ${auditExportUnauthorized.status}`,
      );
    }

    const draftPost = await fetch(`${baseUrl}/api/internal/workflow/draft`, {
      method: "POST",
      headers: {
        Cookie: authCookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        title: "Smoke Test Workflow API",
        slug: testSlug,
        summary: "Draft sementara untuk validasi workflow API.",
        description: "Data ini hanya dibuat selama Quality Gate berjalan.",
        organization: "DKIP",
        topic: "Teknologi Informasi",
        frequency: "Tahunan",
        period: "2026",
        walidata: "Walidata DKIP",
        coverage: "Kabupaten Bulungan",
        unit: "record",
        resourceName: "Smoke Test Resource",
        resourceFormat: "CSV",
        resourceUrl: "https://example.com/smoke-workflow-api.csv",
        tags: ["smoke-test", "workflow"],
      }),
    });
    const draftJson = await draftPost.json();
    if (!draftPost.ok || !draftJson?.success) {
      throw new Error(`Pembuatan draft gagal: ${draftJson?.error ?? draftPost.statusText}`);
    }

    const fromStatus = "Draft";
    const nextStatus = "Submitted";

    const payload = JSON.stringify({
      slug: testSlug,
      fromStatus,
      toStatus: nextStatus,
    });

    const transitionPost = await fetch(`${baseUrl}/api/internal/workflow/transition`, {
      method: "POST",
      headers: {
        Cookie: authCookie,
        "Content-Type": "application/json",
      },
      body: payload,
    });

    const transitionJson = await transitionPost.json();
    if (!transitionPost.ok || !transitionJson?.success) {
      throw new Error(
        `Transition API gagal: ${transitionJson?.error ?? transitionPost.statusText}`,
      );
    }

    const auditAuthorized = await fetchWithTimeout(
      `${baseUrl}/internal/workflow/${encodeURIComponent(
        testSlug,
      )}/audit?actor=${encodeURIComponent(internalAuthUser)}&status=${encodeURIComponent(
        nextStatus,
      )}`,
      15000,
      {
        Cookie: authCookie,
      },
    );
    if (auditAuthorized.status !== 200) {
      throw new Error(`Audit page dengan auth gagal: ${auditAuthorized.status}`);
    }

    const auditExportJson = await fetchWithTimeout(
      `${baseUrl}/api/internal/workflow/${encodeURIComponent(
        testSlug,
      )}/audit/export?format=json&actor=${encodeURIComponent(internalAuthUser)}&status=${encodeURIComponent(
        nextStatus,
      )}`,
      15000,
      {
        Cookie: authCookie,
      },
    );
    if (auditExportJson.status !== 200) {
      throw new Error(`Audit export json dengan auth gagal: ${auditExportJson.status}`);
    }

    const exportJsonPayload = await auditExportJson.json();
    if (!exportJsonPayload?.success || !Array.isArray(exportJsonPayload?.entries)) {
      throw new Error("Payload audit export json tidak valid.");
    }

    const auditExportCsv = await fetchWithTimeout(
      `${baseUrl}/api/internal/workflow/${encodeURIComponent(
        testSlug,
      )}/audit/export?format=csv&actor=${encodeURIComponent(internalAuthUser)}`,
      15000,
      {
        Cookie: authCookie,
      },
    );
    if (auditExportCsv.status !== 200) {
      throw new Error(`Audit export csv dengan auth gagal: ${auditExportCsv.status}`);
    }

    const exportCsvBody = await auditExportCsv.text();
    if (!exportCsvBody.includes("slug,actor,at,fromStatus,toStatus,persistedTo,reviewNote")) {
      throw new Error("Header CSV audit export tidak sesuai.");
    }
    if (!exportCsvBody.includes(testSlug)) {
      throw new Error("CSV audit export tidak memuat slug target.");
    }

    console.log("Workflow API smoke: PASS");
    console.log(`slug=${testSlug}; from=${fromStatus}; to=${nextStatus}`);
  } finally {
    killProcessTree(child);
  }
}

run().catch((error) => {
  console.error("Workflow API smoke: FAILED");
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
