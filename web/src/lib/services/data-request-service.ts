import "server-only";

import { randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { resolveLocalStorePath } from "@/lib/utils/local-store-path";

export type PublicDataRequestStatus = "Baru" | "Diproses" | "Selesai" | "Ditolak";

export interface PublicDataRequestRecord {
  ticketId: string;
  createdAt: string;
  requesterName: string;
  requesterEmail: string;
  requesterInstitution: string;
  requesterPhone: string;
  age: string;
  gender: string;
  education: string;
  job: string;
  targetWalidataId: string;
  targetWalidataLabel: string;
  targetWalidataEmail: string;
  requestPurpose: string;
  requestedDataDescription: string;
  usagePurpose: string;
  periodStart: string;
  periodYear: string;
  preferredFormat: string;
  additionalNotes: string;
  sourceIp: string | null;
  userAgent: string | null;
  status: PublicDataRequestStatus;
  updatedAt?: string;
  handledBy?: string;
  adminNote?: string;
}

let dataRequestWriteChain: Promise<void> = Promise.resolve();

async function withDataRequestWriteLock<T>(operation: () => Promise<T>): Promise<T> {
  const previous = dataRequestWriteChain;
  let releaseLock: () => void = () => {};
  dataRequestWriteChain = new Promise<void>((resolve) => {
    releaseLock = resolve;
  });

  await previous;
  try {
    return await operation();
  } finally {
    releaseLock();
  }
}

function getStorePath(): string {
  return resolveLocalStorePath("public-data-requests.jsonl", "public-data-requests");
}

function normalizeStatus(value: unknown): PublicDataRequestStatus {
  if (value === "Diproses" || value === "Selesai" || value === "Ditolak") {
    return value;
  }
  return "Baru";
}

async function readAllRecordsUnlocked(): Promise<PublicDataRequestRecord[]> {
  const storePath = getStorePath();
  let raw: string;
  try {
    raw = await readFile(storePath, "utf8");
  } catch {
    return [];
  }

  const records: PublicDataRequestRecord[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as Partial<PublicDataRequestRecord>;
      if (!parsed.ticketId) continue;
      records.push({
        ...(parsed as PublicDataRequestRecord),
        status: normalizeStatus(parsed.status),
      });
    } catch {
      // Skip corrupted JSONL line
    }
  }

  return records;
}

async function writeAllRecordsUnlocked(records: PublicDataRequestRecord[]): Promise<void> {
  const storePath = getStorePath();
  await mkdir(dirname(storePath), { recursive: true });
  const tempPath = `${storePath}.${process.pid}.${randomUUID()}.tmp`;
  const content = records.map((item) => JSON.stringify(item)).join("\n") + (records.length ? "\n" : "");

  try {
    await writeFile(tempPath, content, "utf8");
    await rename(tempPath, storePath);
  } catch (error) {
    await unlink(tempPath).catch(() => {});
    throw error;
  }
}

export async function appendPublicDataRequest(
  record: Omit<PublicDataRequestRecord, "status"> & { status?: PublicDataRequestStatus },
): Promise<PublicDataRequestRecord> {
  const entry: PublicDataRequestRecord = {
    ...record,
    status: normalizeStatus(record.status),
  };

  return withDataRequestWriteLock(async () => {
    const storePath = getStorePath();
    await mkdir(dirname(storePath), { recursive: true });
    await appendFile(storePath, `${JSON.stringify(entry)}\n`, "utf8");
    return entry;
  });
}

export async function listPublicDataRequests(): Promise<PublicDataRequestRecord[]> {
  const records = await readAllRecordsUnlocked();
  return [...records].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function updatePublicDataRequestStatus(
  ticketId: string,
  update: { status: PublicDataRequestStatus; adminNote?: string },
  actorName: string,
): Promise<PublicDataRequestRecord | null> {
  return withDataRequestWriteLock(async () => {
    const records = await readAllRecordsUnlocked();
    const index = records.findIndex((item) => item.ticketId === ticketId);
    if (index < 0) {
      return null;
    }

    const updated: PublicDataRequestRecord = {
      ...records[index],
      status: update.status,
      adminNote: update.adminNote !== undefined ? update.adminNote : records[index].adminNote,
      handledBy: actorName,
      updatedAt: new Date().toISOString(),
    };

    const nextRecords = [...records];
    nextRecords[index] = updated;
    await writeAllRecordsUnlocked(nextRecords);
    return updated;
  });
}
