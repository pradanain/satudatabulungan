import "server-only";

import {
  ensureLocalDataSyncedToCkan,
  syncAllLocalDataToCkan,
} from "@/lib/services/ckan-local-sync-service";

/**
 * Kompatibilitas mundur: delegasikan seluruh migrasi berita & konten lokal
 * ke layanan sinkronisasi terpadu ckan-local-sync-service.
 */
export async function migrateLegacyNewsToCkan(): Promise<{
  migrated: number;
  skipped: number;
  errors: number;
}> {
  const report = await syncAllLocalDataToCkan();
  return {
    migrated: report.categories.news.created + report.categories.news.updated,
    skipped: report.categories.news.skipped,
    errors: report.categories.news.errors,
  };
}

export function ensureLegacyNewsMigration(): void {
  ensureLocalDataSyncedToCkan();
}
