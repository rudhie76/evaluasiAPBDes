# Panduan Deployment — Sistem Evaluasi APBDes Kecamatan

Aplikasi ini dibangun murni menggunakan **Google Apps Script (Web App + HtmlService)** tanpa OAuth eksternal maupun server tambahan.

## 1. Struktur File Proyek

| File | Fungsi |
| :--- | :--- |
| `appsscript.json` | Manifest Apps Script (V8, zona waktu `Asia/Jakarta`, scope Drive & Sheets, konfigurasi Web App) |
| `Code.gs` | Backend: auto-provisioning Spreadsheet & folder Drive, CRUD database, chunked base64 PDF upload + validasi `%PDF-`, audit log, arsip PDF hasil evaluasi |
| `Index.html` | Kerangka antarmuka utama (Dashboard, Desa/Tim/Regulasi, Tahap 1, Tahap 2, Laporan, Audit Log, dan seluruh custom modal) |
| `Styles.html` | Styling responsif palet Royal Blue & Putih, mode gelap slate, dan aturan cetak A4 (`@media print`) |
| `App.html` | Logika frontend modular (tanpa `alert`/`confirm`/`prompt`), validator PDF client-side, uploader chunked base64, pratinjau PDF, ekspor Word/DOCX |

## 2. Langkah Deployment di Google Apps Script

1. Buka [https://script.google.com](https://script.google.com) dan buat **New project** (beri nama: `Sistem Evaluasi APBDes Kecamatan`).
2. Di **Project Settings** (ikon roda gigi), centang **"Show `appsscript.json` manifest file in editor"**.
3. Salin isi masing-masing file dari folder ini ke editor Apps Script:
   - `appsscript.json` (ganti seluruh isi manifest)
   - `Code.gs` (ganti seluruh isi `Code.gs`)
   - Tambahkan file HTML (**+ → HTML**) dengan nama persis (tanpa `.html` ganda):
     - `Index`
     - `Styles`
     - `App`
4. Klik **Save** (Ctrl+S).
5. Klik **Deploy → New deployment**:
   - **Select type**: `Web app`
   - **Description**: `Versi 1.0 — Sistem Evaluasi APBDes Kecamatan`
   - **Execute as**: `Me` (akun Google pengelola Kecamatan)
   - **Who has access**:
     - Pilih **Anyone within [domain]** jika memakai Google Workspace instansi, atau
     - **Anyone** jika tim evaluasi menggunakan akun Google beragam. *(Catatan: pada mode `ANYONE_ANONYMOUS`, kolom aktor Audit Log otomatis menggunakan fallback `"Tim Evaluasi Kecamatan"` bila email tidak dibagikan browser).*
6. Klik **Deploy** → **Authorize access** → pilih akun Google → izinkan akses Google Sheets & Google Drive → salin URL Web App yang dihasilkan.

## 3. Auto-Provisioning & Data Contoh Otomatis

Saat Web App pertama kali dibuka (atau ketika menekan tombol **Cek Sistem** di footer sidebar):
1. Sistem mengecek apakah ID database & folder sudah ada di `PropertiesService` (anti-duplikasi).
2. Jika belum ada, sistem otomatis membuat:
   - Folder induk Drive: **`EVALUASI_APBDes_KECAMATAN`**
   - Sub-folder regulasi: **`Regulasi_Tim_Evaluasi_PDF`**
   - Sub-folder sementara chunk upload: **`_TEMP_UPLOAD_CHUNKS`**
   - Spreadsheet database: **`DB_SISTEM_EVALUASI_APBDes_KECAMATAN`** berisi 6 sheet: `Desa`, `Evaluasi`, `Dokumen_Checklist`, `Penilaian_Item`, `Kesimpulan_Pengesahan`, `Audit_Log`
   - **3 desa Kecamatan Waru** (*Desa Sesulu*, *Desa Bangun Mulya*, *Desa Api-Api*) dengan identitas **Kecamatan Waru, Kabupaten Penajam Paser Utara** (`Jln. Propinsi KM. 25 RT. 04 Kelurahan Waru`), lengkap dengan struktur sub-folder PDF dan file contoh PDF valid agar seluruh fitur pratinjau langsung bisa diuji.
3. Setiap kali menambahkan desa/evaluasi baru, sistem otomatis membuat folder:
   `[Nama_Desa]_[Tahun_Anggaran]_[APBDes|Perubahan]` dengan 4 sub-folder:
   - `Dokumen_Utama_PDF`
   - `Dokumen_Penunjang_PDF`
   - `Alat_Verifikasi_PDF`
   - `Hasil_Evaluasi`

## 4. Ringkasan Keamanan & Validasi PDF

- **Validasi berlapis (frontend & backend)**:
  - Ekstensi wajib `.pdf`
  - MIME type wajib `application/pdf`
  - Header magic bytes wajib `%PDF-` (`0x25 0x50 0x44 0x46 0x2D`)
  - Batas ukuran maksimum **20 MB per file**
- **Chunked Base64 Upload**: File > 1,2 MB otomatis dipecah per **1 MB** dan digabung kembali di backend menggunakan `LockService` serta pembersihan folder sementara di blok `finally`.
- **Riwayat Revisi**: Mengganti PDF **tidak menghapus** file lama; versi sebelumnya tetap tercatat dan dapat dipratinjau melalui tombol **Riwayat**.
- **Penguncian Finalisasi**: Pilihan **"Untuk disetujui Camat"** otomatis diblokir di frontend & backend jika masih ada PDF wajib kosong tanpa alasan pengecualian resmi (min. 10 karakter) yang tercatat di `Audit_Log`.

## 5. Tips Operasional

- **Pratinjau iframe PDF**: Jika peramban memblokir cookie pihak ketiga Google Drive pada iframe, gunakan tombol **Buka di Drive** di pojok kanan atas modal pratinjau.
- **Berbagi dengan Tim Kecamatan**: Bagikan folder `EVALUASI_APBDes_KECAMATAN` (Viewer/Editor) ke akun Google anggota Tim Evaluasi agar seluruh tautan PDF di lembar cetak dapat langsung dibuka.
- **Pencadangan**: Karena seluruh data tersimpan di Google Sheets dan PDF di Google Drive, Anda dapat melakukan backup rutin langsung melalui Google Drive.

## 6. Hak Akses Aplikasi (Khusus Tim Evaluasi Kecamatan)

Aplikasi ini dirancang **khusus untuk internal Tim Evaluasi Kecamatan Waru** (Ketua: Camat, Sekretaris: Kasi PMD, Anggota: Unsur Kecamatan & UPT terkait) guna mengevaluasi **Rancangan Perdes APB Desa / Perubahan APB Desa (RAPBDes)**. Tidak ada portal login Operator Desa.

- **Kode Akses Awal Tim Evaluasi Kecamatan:** `admin2026` *(segera ganti di menu **Desa, Tim & Regulasi → Tim Evaluasi & Kop Surat**)*.
- **Cakupan Kerja:**
  - Mengelola data desa (*Desa Sesulu*, *Desa Bangun Mulya*, *Desa Api-Api*, tambah/hapus desa & sesi evaluasi).
  - Menyiapkan **7 PDF Regulasi Acuan (`PT1–PT7`)** yang otomatis terhubung ke butir `2.3.2` (`PT2`), `2.3.5` & `2.3.6` (`PT5`), dan `2.3.7` (`PT6`).
  - Memverifikasi dokumen masuk dari Desa (`U1–U2`, `PD1–PD8`), aturan 3 hari BPD, serta menilai **Ya/Tidak** pada 22 butir Lembar Kerja (`1.1–1.3`, `2.1.1–2.4.7`) dengan kewajiban PDF alat verifikasi.
  - Mencetak format resmi Perbup (persis foto), ekspor Word (`.doc`), arsip ke Drive `Hasil_Evaluasi`, dan memantau **Audit Log**.

### Alur Status Evaluasi
1. **`Draft`** — Proses pemeriksaan kelengkapan dokumen & penilaian Lembar Kerja oleh Tim Evaluasi Kecamatan.
2. **`Perlu Perbaikan`** — Hasil evaluasi ditetapkan *"Untuk Diperbaiki Desa"*.
3. **`Disetujui Camat`** — Evaluasi selesai & terkunci final (hanya dapat ditetapkan jika seluruh PDF wajib terverifikasi atau memiliki alasan pengecualian resmi + seluruh butir `Ya/Tidak` terisi).
