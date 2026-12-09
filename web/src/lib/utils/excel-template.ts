/**
 * Generator template Excel standar Satu Data Bulungan (.xlsx)
 * Berjalan di sisi browser menggunakan dynamic import("exceljs/dist/exceljs.min.js").
 */
export async function downloadStandardExcelTemplate(): Promise<void> {
  const ExcelJSModule = await import("exceljs/dist/exceljs.min.js");
  const ExcelJS = ExcelJSModule.default ?? ExcelJSModule;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Portal Satu Data Kabupaten Bulungan";
  workbook.created = new Date();

  // Sheet 1: Data (Tidy Table)
  const dataSheet = workbook.addWorksheet("Data", {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  dataSheet.columns = [
    { header: "Kecamatan", key: "kecamatan", width: 24 },
    { header: "Tahun", key: "tahun", width: 12 },
    { header: "Laki-laki", key: "laki_laki", width: 16 },
    { header: "Perempuan", key: "perempuan", width: 16 },
    { header: "Jumlah", key: "jumlah", width: 16 },
  ];

  // Style header row
  const headerRow = dataSheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF1E3A5F" },
  };
  headerRow.alignment = { vertical: "middle", horizontal: "center" };
  headerRow.height = 24;

  // Sample rows
  const sampleRows = [
    { kecamatan: "Tanjung Selor", tahun: 2025, laki_laki: 29450, perempuan: 27810, jumlah: 57260 },
    { kecamatan: "Tanjung Palas", tahun: 2025, laki_laki: 9820, perempuan: 9140, jumlah: 18960 },
    { kecamatan: "Tanjung Palas Timur", tahun: 2025, laki_laki: 10540, perempuan: 9320, jumlah: 19860 },
    { kecamatan: "Bunyu", tahun: 2025, laki_laki: 6120, perempuan: 5480, jumlah: 11600 },
  ];

  sampleRows.forEach((row) => {
    dataSheet.addRow(row);
  });

  // Number formatting for numeric columns
  for (let r = 2; r <= sampleRows.length + 1; r++) {
    const row = dataSheet.getRow(r);
    row.getCell(2).alignment = { horizontal: "center" };
    row.getCell(3).numFmt = "#,##0";
    row.getCell(4).numFmt = "#,##0";
    row.getCell(5).numFmt = "#,##0";
  }

  // Sheet 2: Panduan Pengisian untuk OPD
  const guideSheet = workbook.addWorksheet("Panduan");
  guideSheet.columns = [
    { header: "Aturan", key: "aturan", width: 28 },
    { header: "Penjelasan", key: "penjelasan", width: 72 },
  ];

  const guideHeader = guideSheet.getRow(1);
  guideHeader.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
  guideHeader.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF861E1A" },
  };
  guideHeader.height = 24;

  const rules = [
    {
      aturan: "1. Satu Baris Judul Kolom",
      penjelasan: "Letakkan nama kolom di baris 1 tanpa kop surat/judul laporan di atasnya. Jika terpaksa memiliki kop atau header bertingkat, atur baris header melalui pratinjau unggah di portal.",
    },
    {
      aturan: "2. Hindari Merge Cell",
      penjelasan: "Usahakan setiap sel terisi lengkap (jangan menggabungkan baris/kolom). Jika ada merge cell, portal akan otomatis menormalisasinya saat diunggah.",
    },
    {
      aturan: "3. Angka Murni Tanpa Satuan",
      penjelasan: "Tulis angka murni (contoh: 12500 atau 12.5), jangan digabung dengan satuan teks seperti '12.500 jiwa' atau 'Rp 500.000'. Satuan cukup diisi di kolom metadata Satuan Data.",
    },
    {
      aturan: "4. Konsistensi Nama Wilayah",
      penjelasan: "Gunakan nama kecamatan/wilayah resmi Kabupaten Bulungan secara konsisten agar visualisasi peta dan grafik berjalan akurat.",
    },
    {
      aturan: "5. Tanpa Baris Kosong di Tengah",
      penjelasan: "Hindari baris pemisah kosong atau catatan kaki di bawah tabel utama. Catatan tambahan dapat ditulis di kolom Deskripsi Dataset.",
    },
  ];

  rules.forEach((rule) => {
    const row = guideSheet.addRow(rule);
    row.getCell(1).font = { bold: true };
    row.getCell(2).alignment = { wrapText: true };
  });

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "template-dataset-satu-data-bulungan.xlsx";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
