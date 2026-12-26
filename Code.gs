/**
 * ============================================================================
 * SISTEM EVALUASI APBDes KECAMATAN — Google Apps Script Backend (Code.gs)
 * Arsitektur: Web App + HtmlService (V8 Runtime, Zero External OAuth)
 * ============================================================================
 */

const CONFIG = {
  APP_TITLE: 'Sistem Evaluasi APBDes Kecamatan',
  ROOT_FOLDER_NAME: 'EVALUASI_APBDes_KECAMATAN',
  REGULASI_FOLDER_NAME: 'Regulasi_Tim_Evaluasi_PDF',
  TEMP_UPLOAD_FOLDER_NAME: '_TEMP_UPLOAD_CHUNKS',
  SPREADSHEET_NAME: 'DB_SISTEM_EVALUASI_APBDes_KECAMATAN',
  MAX_PDF_BYTES: 20 * 1024 * 1024, // 20 MB per file
  CHUNK_MAX_BYTES: 3 * 1024 * 1024, // batas aman per chunk decoded
  DEFAULT_BPD_DEADLINE_DAYS: 3,
  DEFAULT_EVAL_WORKING_DAYS: 20,
  PROP_KEYS: {
    SPREADSHEET_ID: 'EVAL_SPREADSHEET_ID',
    ROOT_FOLDER_ID: 'EVAL_ROOT_FOLDER_ID',
    REGULASI_FOLDER_ID: 'EVAL_REGULASI_FOLDER_ID',
    TEMP_FOLDER_ID: 'EVAL_TEMP_FOLDER_ID',
    TEAM_SETTINGS: 'EVAL_TEAM_SETTINGS',
    INITIALIZED_AT: 'EVAL_INITIALIZED_AT',
    KECAMATAN_PIN_HASH: 'EVAL_KECAMATAN_PIN_HASH',
    KECAMATAN_PIN_DEFAULT: 'EVAL_KECAMATAN_PIN_IS_DEFAULT'
  },
  DEFAULT_KECAMATAN_PIN: 'admin2026',
  DEFAULT_DESA_PIN: '123456',
  SESSION_TTL_SECONDS: 6 * 60 * 60, // 6 jam
  REPO_TIM_ID: 'REPO_TIM_KECAMATAN'
};

const SHEET_NAMES = {
  DESA: 'Desa',
  EVALUASI: 'Evaluasi',
  DOKUMEN_CHECKLIST: 'Dokumen_Checklist',
  PENILAIAN_ITEM: 'Penilaian_Item',
  KESIMPULAN: 'Kesimpulan_Pengesahan',
  AUDIT_LOG: 'Audit_Log'
};

/**
 * Kolom wajib sesuai spesifikasi database (+ kolom metadata tambahan di ujung
 * untuk ukuran file, alasan pengecualian resmi, dan riwayat revisi PDF).
 */
const SHEET_HEADERS = {
  Desa: [
    'id_desa', 'nama_desa', 'folder_id', 'folder_url', 'tahun_aktif', 'status',
    'kode_akses_hash', 'kode_akses_updated_at'
  ],
  Evaluasi: [
    'id_evaluasi', 'id_desa', 'nama_desa', 'jenis', 'tahun_anggaran',
    'tanggal_terima_dokumen', 'tanggal_sepakat_bpd', 'batas_waktu_hari',
    'status_kelengkapan', 'status_evaluasi', 'ketua_tim', 'sekretaris_tim',
    'anggota_tim', 'tanggal_evaluasi', 'catatan_umum', 'folder_eval_id',
    'folder_eval_url', 'tanggal_lengkap_dokumen',
    'submitted_at', 'submitted_by', 'revision_count', 'returned_at', 'catatan_revisi_desa'
  ],
  Dokumen_Checklist: [
    'id_eval_doc', 'id_evaluasi', 'kategori', 'kode_item', 'nama_dokumen',
    'nomor_dokumen', 'tanggal_dokumen', 'lampiran_lengkap', 'pdf_file_id',
    'pdf_file_url', 'pdf_nama_file', 'pdf_uploaded_at', 'catatan',
    'pdf_size_bytes', 'pengecualian_alasan', 'riwayat_revisi_json',
    'sumber_input', 'berlaku_untuk'
  ],
  Penilaian_Item: [
    'id_penilaian', 'id_evaluasi', 'bagian', 'kode', 'aspek',
    'alat_verifikasi_wajib', 'kesesuaian', 'pdf_file_id', 'pdf_file_url',
    'pdf_nama_file', 'pdf_uploaded_at', 'keterangan',
    'pdf_size_bytes', 'pengecualian_alasan', 'riwayat_revisi_json',
    'sumber_input', 'berlaku_untuk', 'keterangan_standar', 'ref_regulasi'
  ],
  Kesimpulan_Pengesahan: [
    'id_evaluasi', 'kesimpulan_admin_legalitas', 'kesimpulan_kebijakan_struktur',
    'narasi_tahap_1', 'hasil_evaluasi', 'tanggal_evaluasi',
    'nama_ketua_tim', 'jabatan_ketua_tim', 'tanda_tangan_ref'
  ],
  Audit_Log: [
    'id_log', 'waktu', 'aktor', 'aksi', 'id_evaluasi', 'detail'
  ]
};

const DEFAULT_TEAM_SETTINGS = {
  nama_kecamatan: 'Kecamatan Waru',
  nama_kabupaten: 'Kabupaten Penajam Paser Utara',
  alamat_kantor: 'Jln. Propinsi KM. 25 RT. 04 Kelurahan Waru',
  ketua_tim: 'Drs. H. Ahmad Fauzi, M.Si.',
  jabatan_ketua: 'Camat (Ketua Tim Evaluasi)',
  nip_ketua: '19720514 199803 1 006',
  sekretaris_tim: 'Siti Rahmawati, S.STP., M.M.',
  jabatan_sekretaris: 'Kasi Pemberdayaan Masyarakat Desa (Sekretaris)',
  anggota_tim: '1. Kasi Pemerintahan\n2. Kasi Kesejahteraan Sosial\n3. Kasi Trantib & Umum\n4. Unsur UPT Puskesmas / Pendidikan / Pertanian terkait\n5. Pendamping Desa Kecamatan',
  tahun_default: String(new Date().getFullYear())
};

/**
 * CHECKLIST RESMI SESUAI DOKUMEN PERBUP KABUPATEN PENAJAM PASER UTARA (Bagian E.1.b)
 * Pemisahan jelas: Dokumen Utama & Penunjang (a) diinput Desa;
 * Dokumen Penunjang (b) disiapkan Tim Evaluasi Kecamatan.
 */
const CHECKLIST_TEMPLATES = {
  Utama: [
    {
      kode: 'U1',
      nama: 'Rancangan Peraturan Desa tentang APB Desa yang telah disepakati bersama BPD',
      sumber_input: 'Desa',
      berlaku_untuk: 'APBDes'
    },
    {
      kode: 'U2',
      nama: 'Rancangan Peraturan Desa tentang Perubahan APB Desa yang telah disepakati bersama BPD',
      sumber_input: 'Desa',
      berlaku_untuk: 'Perubahan APBDes'
    }
  ],
  Penunjang_Desa: [
    {
      kode: 'PD1',
      nama: 'Keputusan Musyawarah BPD Pembahasan dan Penyepakatan Rancangan Peraturan Desa tentang APB Desa & Berita Acara Hasil Musyawarah',
      sumber_input: 'Desa',
      berlaku_untuk: 'APBDes'
    },
    {
      kode: 'PD2',
      nama: 'Keputusan Musyawarah BPD Pembahasan dan Penyepakatan Rancangan Peraturan Desa tentang Perubahan APB Desa',
      sumber_input: 'Desa',
      berlaku_untuk: 'Perubahan APBDes'
    },
    {
      kode: 'PD3',
      nama: 'Rencana Pembangunan Jangka Menengah Desa (RPJM Desa)',
      sumber_input: 'Desa',
      berlaku_untuk: 'ALL'
    },
    {
      kode: 'PD4',
      nama: 'RKP Desa tahun berkenaan (atau RKP Perubahan tahun berkenaan)',
      sumber_input: 'Desa',
      berlaku_untuk: 'ALL'
    },
    {
      kode: 'PD5',
      nama: 'Perdes tentang Penetapan Daftar Kewenangan berdasarkan hak asal-usul dan lokal berskala Desa',
      sumber_input: 'Desa',
      berlaku_untuk: 'ALL'
    },
    {
      kode: 'PD6',
      nama: 'Dokumen yang relevan (misal: Perdes Dana Cadangan, Perdes Pendirian BUMDes, Hasil Analisa Kelayakan Penyertaan Modal BUMDes, Perdes PADesa/Pungutan, dll.)',
      sumber_input: 'Desa',
      berlaku_untuk: 'ALL'
    },
    {
      kode: 'PD7',
      nama: 'Rancangan Peraturan Kepala Desa tentang Penjabaran APB Desa/Perubahan',
      sumber_input: 'Desa',
      berlaku_untuk: 'ALL'
    },
    {
      kode: 'PD8',
      nama: 'Rancangan DPA/DPPA & DPAL',
      sumber_input: 'Desa',
      berlaku_untuk: 'ALL'
    }
  ],
  Penunjang_Tim: [
    {
      kode: 'PT1',
      nama: 'Peraturan Bupati tentang Pengelolaan Keuangan Desa',
      sumber_input: 'Tim Evaluasi',
      berlaku_untuk: 'ALL'
    },
    {
      kode: 'PT2',
      nama: 'Peraturan Bupati tentang Daftar Kewenangan berdasarkan hak asal-usul dan lokal berskala Desa',
      sumber_input: 'Tim Evaluasi',
      berlaku_untuk: 'ALL'
    },
    {
      kode: 'PT3',
      nama: 'Peraturan Bupati tentang Pengadaan Barang/Jasa di Desa',
      sumber_input: 'Tim Evaluasi',
      berlaku_untuk: 'ALL'
    },
    {
      kode: 'PT4',
      nama: 'Peraturan Bupati tentang Dana Desa',
      sumber_input: 'Tim Evaluasi',
      berlaku_untuk: 'ALL'
    },
    {
      kode: 'PT5',
      nama: 'Peraturan Bupati tentang Alokasi Dana Desa (atau Perbup tentang Penetapan Siltap Kepala Desa dan Perangkat Desa)',
      sumber_input: 'Tim Evaluasi',
      berlaku_untuk: 'ALL'
    },
    {
      kode: 'PT6',
      nama: 'Peraturan Bupati tentang Satuan Harga Kabupaten yang didalamnya mengatur Standar Harga di Desa',
      sumber_input: 'Tim Evaluasi',
      berlaku_untuk: 'ALL'
    },
    {
      kode: 'PT7',
      nama: 'Peraturan Daerah tentang Anggaran Pendapatan Belanja Daerah',
      sumber_input: 'Tim Evaluasi',
      berlaku_untuk: 'ALL'
    }
  ]
};

/**
 * LEMBAR KERJA EVALUASI RESMI (Hal. 125–128 Perbup PPU) — 22 Butir Persis Dokumen:
 * Bagian 1: 1.1 – 1.3 (Aspek Administrasi dan Legalitas)
 * Bagian 2: 2.1.1 – 2.4.7 (Aspek Kebijakan dan Struktur APB Desa/Perubahan APB Desa)
 */
const PENILAIAN_TEMPLATES = [
  // 1. Aspek Administrasi dan Legalitas
  {
    bagian: '1_Administrasi_Legalitas',
    sub: '1. Aspek Administrasi dan Legalitas',
    kode: '1.1',
    aspek: 'Apakah semua dokumen evaluasi telah diterima dari Desa secara lengkap',
    alat_verifikasi_wajib: 'Rekap kelengkapan Dokumen Utama & Penunjang yang disampaikan Desa (PDF Tanda Terima / Pengantar)',
    keterangan_standar: 'Diperiksa dari kelengkapan checklist Dokumen Utama dan Dokumen Penunjang Desa.',
    sumber_input: 'Desa',
    berlaku_untuk: 'ALL',
    ref_regulasi: ''
  },
  {
    bagian: '1_Administrasi_Legalitas',
    sub: '1. Aspek Administrasi dan Legalitas',
    kode: '1.2',
    aspek: 'Apakah pengajuan Rancangan Perdes tentang APB Desa atau Rancangan Perdes tentang Perubahan APB Desa dilakukan tepat waktu',
    alat_verifikasi_wajib: 'Keputusan hasil Musyawarah BPD Pembahasan dan Penyepakatan Perdes tentang APB Desa/Perubahan APB Desa (lihat tanggal keputusan)',
    keterangan_standar: 'Berdasarkan aturan, 3 hari setelah disepakati bersama. Perdes tentang APB Desa/Perdes tentang Perubahan APB Desa harus diajukan kepada Bupati/Walikota atau camat untuk dievaluasi.',
    sumber_input: 'Desa',
    berlaku_untuk: 'ALL',
    ref_regulasi: ''
  },
  {
    bagian: '1_Administrasi_Legalitas',
    sub: '1. Aspek Administrasi dan Legalitas',
    kode: '1.3',
    aspek: 'Apakah BPD telah menyepakati Rancangan Perdes tentang APB Desa/Rancangan Perdes tentang Perubahan APB Desa',
    alat_verifikasi_wajib: 'Keputusan hasil Musyawarah BPD Pembahasan dan Penyepakatan Perdes tentang APB Desa/Perubahan APB Desa',
    keterangan_standar: 'Berdasarkan Permendagri mengenai BPD.',
    sumber_input: 'Desa',
    berlaku_untuk: 'ALL',
    ref_regulasi: ''
  },

  // 2. Aspek Kebijakan dan Struktur APB Desa/Perubahan APB Desa
  // 2.1 Umum
  {
    bagian: '2_Kebijakan_Struktur',
    sub: '2.1 Umum',
    kode: '2.1.1',
    aspek: 'Apakah Rancangan Perdes tentang APBDes/Perubahan APB Desa disusun berdasarkan RKPDesa/RKPDesa Perubahan tahun berkenaan',
    alat_verifikasi_wajib: 'RKP Desa atau RKP Perubahan tahun berkenaan',
    keterangan_standar: '',
    sumber_input: 'Desa',
    berlaku_untuk: 'ALL',
    ref_regulasi: ''
  },
  {
    bagian: '2_Kebijakan_Struktur',
    sub: '2.1 Umum',
    kode: '2.1.2',
    aspek: 'Apakah penempatan pos Pendapatan telah sesuai dengan peraturan Perundang-undangan',
    alat_verifikasi_wajib: 'Lampiran pos Pendapatan pada Rancangan Perdes APBDes/Perubahan (PDF)',
    keterangan_standar: '',
    sumber_input: 'Desa',
    berlaku_untuk: 'ALL',
    ref_regulasi: ''
  },

  // 2.2 Pendapatan
  {
    bagian: '2_Kebijakan_Struktur',
    sub: '2.2 Pendapatan',
    kode: '2.2.1',
    aspek: 'Apakah estimasi pendapatan rasional dan realistis',
    alat_verifikasi_wajib: 'Rincian estimasi Pendapatan pada Rancangan Perdes APBDes/Perubahan (PDF)',
    keterangan_standar: '',
    sumber_input: 'Desa',
    berlaku_untuk: 'ALL',
    ref_regulasi: ''
  },
  {
    bagian: '2_Kebijakan_Struktur',
    sub: '2.2 Pendapatan',
    kode: '2.2.2',
    aspek: 'Apakah estimasi pendapatan Desa yang bersumber dari Pendapatan Asli Desa rasional dan realistis, serta didapatkan secara legal dan telah diatur dalam Peraturan Desa',
    alat_verifikasi_wajib: 'Perdes terkait PADesa (misal) Perdes tentang Pungutan, dll',
    keterangan_standar: '',
    sumber_input: 'Desa',
    berlaku_untuk: 'ALL',
    ref_regulasi: ''
  },
  {
    bagian: '2_Kebijakan_Struktur',
    sub: '2.2 Pendapatan',
    kode: '2.2.3',
    aspek: 'Apakah estimasi pendapatan Desa yang bersumber dari Dana Transfer rasional dan realistis',
    alat_verifikasi_wajib: 'Bukti pagu / rincian Dana Transfer (DD, ADD, PBH, Bantuan Keuangan) dalam PDF',
    keterangan_standar: '',
    sumber_input: 'Desa',
    berlaku_untuk: 'ALL',
    ref_regulasi: ''
  },

  // 2.3 Belanja
  {
    bagian: '2_Kebijakan_Struktur',
    sub: '2.3 Belanja',
    kode: '2.3.1',
    aspek: 'Apakah penempatan pos Belanja telah sesuai dengan peraturan Perundang-undangan',
    alat_verifikasi_wajib: 'Lampiran pos Belanja pada Rancangan Perdes APBDes/Perubahan (PDF)',
    keterangan_standar: '',
    sumber_input: 'Desa',
    berlaku_untuk: 'ALL',
    ref_regulasi: ''
  },
  {
    bagian: '2_Kebijakan_Struktur',
    sub: '2.3 Belanja',
    kode: '2.3.2',
    aspek: 'Semua kegiatan Belanja Desa telah sesuai dengan Kewenangan Desa',
    alat_verifikasi_wajib: 'Perbup tentang Daftar Inventaris Kewenangan Desa',
    keterangan_standar: 'Otomatis merujuk PDF regulasi Tim Evaluasi (PT2).',
    sumber_input: 'Tim Evaluasi',
    berlaku_untuk: 'ALL',
    ref_regulasi: 'PT2'
  },
  {
    bagian: '2_Kebijakan_Struktur',
    sub: '2.3 Belanja',
    kode: '2.3.3',
    aspek: 'Apakah ada program/kegiatan yang dilakukan lebih dari 1 (satu) tahun anggaran (multiyears)',
    alat_verifikasi_wajib: 'Daftar / Dokumen Kegiatan Multiyears atau Surat Keterangan Nihil (PDF)',
    keterangan_standar: '',
    sumber_input: 'Desa',
    berlaku_untuk: 'ALL',
    ref_regulasi: ''
  },
  {
    bagian: '2_Kebijakan_Struktur',
    sub: '2.3 Belanja',
    kode: '2.3.4',
    aspek: 'Apakah Belanja Desa yang ditetapkan dalam APB Desa paling banyak 30% dipergunakan untuk: 1. siltap dan tunjangan Kades dan perangkat Desa; 2. operasional Pemerintahan Desa; 3. tunjangan dan operasional BPD; 4. insentif rukun tetangga',
    alat_verifikasi_wajib: 'Kertas kerja perhitungan batas maksimal 30% Belanja Desa (PDF)',
    keterangan_standar: 'Hitung proporsi total 4 komponen terhadap total Belanja APB Desa (maks. 30%).',
    sumber_input: 'Desa',
    berlaku_untuk: 'ALL',
    ref_regulasi: ''
  },
  {
    bagian: '2_Kebijakan_Struktur',
    sub: '2.3 Belanja',
    kode: '2.3.5',
    aspek: 'Siltap, tunjangan dan operasional untuk Kepala Desa dan Perangkat Desa sesuai yang ditetapkan dalam peraturan Bupati.',
    alat_verifikasi_wajib: 'Peraturan Bupati tentang ADD atau Perbup tentang Penetapan Siltap Kepala Desa dan Perangkat Desa',
    keterangan_standar: 'Otomatis merujuk PDF regulasi Tim Evaluasi (PT5).',
    sumber_input: 'Tim Evaluasi',
    berlaku_untuk: 'ALL',
    ref_regulasi: 'PT5'
  },
  {
    bagian: '2_Kebijakan_Struktur',
    sub: '2.3 Belanja',
    kode: '2.3.6',
    aspek: 'Besaran Tunjangan dan Operasional untuk Anggota BPD, serta insentif RT dianggarkan sesuai yang ditetapkan dalam peraturan Bupati.',
    alat_verifikasi_wajib: 'Peraturan Bupati tentang ADD atau Perbup tentang Penetapan Siltap Kepala Desa dan Perangkat Desa',
    keterangan_standar: 'Otomatis merujuk PDF regulasi Tim Evaluasi (PT5).',
    sumber_input: 'Tim Evaluasi',
    berlaku_untuk: 'ALL',
    ref_regulasi: 'PT5'
  },
  {
    bagian: '2_Kebijakan_Struktur',
    sub: '2.3 Belanja',
    kode: '2.3.7',
    aspek: 'Alokasi belanja dengan output yang akan dihasilkan logis karena telah memperhitungkan tingkat kemahalan dan geografis (Standar Harga)',
    alat_verifikasi_wajib: 'Standar Harga yang ditetapkan Kabupaten',
    keterangan_standar: 'Otomatis merujuk PDF regulasi Tim Evaluasi (PT6).',
    sumber_input: 'Tim Evaluasi',
    berlaku_untuk: 'ALL',
    ref_regulasi: 'PT6'
  },

  // 2.4 Pembiayaan
  {
    bagian: '2_Kebijakan_Struktur',
    sub: '2.4 Pembiayaan',
    kode: '2.4.1',
    aspek: 'Apakah penempatan pos Pembiayaan telah sesuai dengan peraturan Perundang-undangan',
    alat_verifikasi_wajib: 'Lampiran pos Pembiayaan pada Rancangan Perdes APBDes/Perubahan (PDF)',
    keterangan_standar: '',
    sumber_input: 'Desa',
    berlaku_untuk: 'ALL',
    ref_regulasi: ''
  },
  {
    bagian: '2_Kebijakan_Struktur',
    sub: '2.4 Pembiayaan',
    kode: '2.4.2',
    aspek: 'Apakah ada pos pengeluaran pembiayaan untuk pembentukan Dana Cadangan',
    alat_verifikasi_wajib: 'Rincian pos pengeluaran pembiayaan / keterangan ada atau nihil (PDF)',
    keterangan_standar: '',
    sumber_input: 'Desa',
    berlaku_untuk: 'ALL',
    ref_regulasi: ''
  },
  {
    bagian: '2_Kebijakan_Struktur',
    sub: '2.4 Pembiayaan',
    kode: '2.4.3',
    aspek: 'Apakah Pembentukan Dana Cadangan telah ditetapkan dengan Peraturan Desa',
    alat_verifikasi_wajib: 'Peraturan Desa tentang Dana Cadangan',
    keterangan_standar: 'Apabila tidak membentuk Dana Cadangan, beri alasan pengecualian resmi atau surat nihil.',
    sumber_input: 'Desa',
    berlaku_untuk: 'ALL',
    ref_regulasi: ''
  },
  {
    bagian: '2_Kebijakan_Struktur',
    sub: '2.4 Pembiayaan',
    kode: '2.4.4',
    aspek: 'Apakah ada pos pengeluaran pembiayaan untuk penyertaan modal pada BUMDes',
    alat_verifikasi_wajib: 'Rincian pos penyertaan modal BUMDes / keterangan ada atau nihil (PDF)',
    keterangan_standar: '',
    sumber_input: 'Desa',
    berlaku_untuk: 'ALL',
    ref_regulasi: ''
  },
  {
    bagian: '2_Kebijakan_Struktur',
    sub: '2.4 Pembiayaan',
    kode: '2.4.5',
    aspek: 'Apakah penyertaan modal pada BUMDes, telah sesuai dengan peraturan perundang-undangan dan ditetapkan melalui Peraturan Desa dan memenuhi nilai kelayakan usaha',
    alat_verifikasi_wajib: 'Peraturan Desa tentang Pembentukan BUMDes dan hasil analisa kelayakan usaha',
    keterangan_standar: 'Apabila tidak ada penyertaan modal BUMDes tahun ini, beri alasan pengecualian resmi atau surat nihil.',
    sumber_input: 'Desa',
    berlaku_untuk: 'ALL',
    ref_regulasi: ''
  },
  {
    bagian: '2_Kebijakan_Struktur',
    sub: '2.4 Pembiayaan',
    kode: '2.4.6',
    aspek: 'Pada evaluasi Perubahan APB Desa, pada pos penerimaan pembiayaan terdapat SiLPA tahun anggaran sebelumnya',
    alat_verifikasi_wajib: 'Lampiran pos penerimaan pembiayaan SiLPA & LRA/LPPDes tahun sebelumnya (PDF)',
    keterangan_standar: 'Khusus evaluasi Perubahan APB Desa.',
    sumber_input: 'Desa',
    berlaku_untuk: 'Perubahan APBDes',
    ref_regulasi: ''
  },
  {
    bagian: '2_Kebijakan_Struktur',
    sub: '2.4 Pembiayaan',
    kode: '2.4.7',
    aspek: 'Pada evaluasi Perubahan APB Desa, apakah SiLPA tahun sebelumnya telah digunakan seluruhnya.',
    alat_verifikasi_wajib: 'Kertas kerja penggunaan seluruh SiLPA pada Perubahan APB Desa (PDF)',
    keterangan_standar: 'Khusus evaluasi Perubahan APB Desa.',
    sumber_input: 'Desa',
    berlaku_untuk: 'Perubahan APBDes',
    ref_regulasi: ''
  }
];

/* ============================================================================
 * WEB APP ENTRY, JSON RPC API (GITHUB PAGES) & TEMPLATE INCLUDE
 * ============================================================================ */

function jsonResponse_(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Daftar resmi endpoint RPC yang diizinkan melalui HTTP POST dari GitHub Pages.
 * Fungsi internal (*_) TIDAK PERNAH diekspos.
 */
function getRpcHandler_(fnName) {
  const map = {
    getPublicLoginInfo: getPublicLoginInfo,
    loginPortal: loginPortal,
    resumeSession: resumeSession,
    logoutPortal: logoutPortal,
    initializeSystem: initializeSystem,
    getBootstrapData: getBootstrapData,
    saveTeamSettings: saveTeamSettings,
    resetDesaPin: resetDesaPin,
    changeKecamatanPin: changeKecamatanPin,
    createDesa: createDesa,
    updateDesa: updateDesa,
    deleteDesa: deleteDesa,
    createEvaluasi: createEvaluasi,
    deleteEvaluasi: deleteEvaluasi,
    submitEvaluasiByDesa: submitEvaluasiByDesa,
    returnEvaluasiToDesa: returnEvaluasiToDesa,
    getEvaluasiDetail: getEvaluasiDetail,
    updateEvaluasiMeta: updateEvaluasiMeta,
    saveChecklistItem: saveChecklistItem,
    savePenilaianItem: savePenilaianItem,
    savePenilaianBatch: savePenilaianBatch,
    saveExceptionReason: saveExceptionReason,
    syncRegulasiToEvaluasi: syncRegulasiToEvaluasi,
    saveKesimpulanPengesahan: saveKesimpulanPengesahan,
    initPdfUpload: initPdfUpload,
    uploadPdfChunk: uploadPdfChunk,
    abortPdfUpload: abortPdfUpload,
    finalizePdfUpload: finalizePdfUpload,
    uploadPdfSingleShot: uploadPdfSingleShot,
    archiveEvaluationResult: archiveEvaluationResult,
    getAuditLogs: getAuditLogs
  };
  return Object.prototype.hasOwnProperty.call(map, fnName) ? map[fnName] : null;
}

function doGet(e) {
  const mode = e && e.parameter && String(e.parameter.mode || e.parameter.action || '').toLowerCase();
  if (mode === 'health' || mode === 'ping') {
    return jsonResponse_({
      ok: true,
      app: CONFIG.APP_TITLE,
      timestamp: formatDateTimeNow_()
    });
  }
  const tmpl = HtmlService.createTemplateFromFile('Index');
  return tmpl.evaluate()
    .setTitle(CONFIG.APP_TITLE)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1.0')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

/**
 * Endpoint JSON API untuk frontend statis GitHub Pages.
 * Client mengirim POST dengan Content-Type: text/plain;charset=utf-8
 * agar browser tidak memicu CORS preflight OPTIONS.
 */
function doPost(e) {
  try {
    const rawBody = e && e.postData && e.postData.contents ? String(e.postData.contents) : '';
    if (!rawBody) {
      return jsonResponse_({ ok: false, error: 'Payload permintaan kosong.' });
    }
    const req = JSON.parse(rawBody);
    const fnName = String(req.fn || '').trim();
    const args = Array.isArray(req.args) ? req.args : [];
    const handler = getRpcHandler_(fnName);
    if (!handler) {
      return jsonResponse_({ ok: false, error: 'Endpoint API tidak diizinkan: ' + fnName });
    }
    const result = handler.apply(null, args);
    return jsonResponse_({ ok: true, result: result });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: err && err.message ? err.message : String(err)
    });
  }
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/* ============================================================================
 * AUTO-PROVISIONING (SPREADSHEET + GOOGLE DRIVE FOLDERS)
 * ============================================================================ */

function getActorName_(customActor) {
  if (customActor && String(customActor).trim()) {
    return String(customActor).trim();
  }
  try {
    const email = Session.getActiveUser().getEmail();
    if (email) return email;
  } catch (err) { /* ignore anonymous session */ }
  return 'Tim Evaluasi Kecamatan';
}

function getOrCreateFolderByName_(parentFolder, name) {
  const cleanName = String(name).trim();
  const iter = parentFolder
    ? parentFolder.getFoldersByName(cleanName)
    : DriveApp.getFoldersByName(cleanName);
  while (iter.hasNext()) {
    const f = iter.next();
    if (!f.isTrashed()) return f;
  }
  return parentFolder
    ? parentFolder.createFolder(cleanName)
    : DriveApp.createFolder(cleanName);
}

function getFolderSafe_(folderId) {
  if (!folderId) return null;
  try {
    const f = DriveApp.getFolderById(folderId);
    if (!f.isTrashed()) return f;
  } catch (e) { /* missing or no access */ }
  return null;
}

function getOrCreateRootFolder_() {
  const props = PropertiesService.getScriptProperties();
  let folder = getFolderSafe_(props.getProperty(CONFIG.PROP_KEYS.ROOT_FOLDER_ID));
  if (!folder) {
    folder = getOrCreateFolderByName_(null, CONFIG.ROOT_FOLDER_NAME);
    props.setProperty(CONFIG.PROP_KEYS.ROOT_FOLDER_ID, folder.getId());
  }
  return folder;
}

function getOrCreateRegulasiFolder_() {
  const props = PropertiesService.getScriptProperties();
  let folder = getFolderSafe_(props.getProperty(CONFIG.PROP_KEYS.REGULASI_FOLDER_ID));
  if (!folder) {
    const root = getOrCreateRootFolder_();
    folder = getOrCreateFolderByName_(root, CONFIG.REGULASI_FOLDER_NAME);
    props.setProperty(CONFIG.PROP_KEYS.REGULASI_FOLDER_ID, folder.getId());
  }
  return folder;
}

function getOrCreateTempFolder_() {
  const props = PropertiesService.getScriptProperties();
  let folder = getFolderSafe_(props.getProperty(CONFIG.PROP_KEYS.TEMP_FOLDER_ID));
  if (!folder) {
    const root = getOrCreateRootFolder_();
    folder = getOrCreateFolderByName_(root, CONFIG.TEMP_UPLOAD_FOLDER_NAME);
    props.setProperty(CONFIG.PROP_KEYS.TEMP_FOLDER_ID, folder.getId());
  }
  return folder;
}

function getOrCreateSpreadsheet_() {
  const props = PropertiesService.getScriptProperties();
  const savedId = props.getProperty(CONFIG.PROP_KEYS.SPREADSHEET_ID);
  if (savedId) {
    try {
      const f = DriveApp.getFileById(savedId);
      if (!f.isTrashed()) {
        return SpreadsheetApp.openById(savedId);
      }
    } catch (e) { /* fallback search */ }
  }

  // Cari di root Drive agar tidak duplikasi
  const files = DriveApp.getFilesByName(CONFIG.SPREADSHEET_NAME);
  while (files.hasNext()) {
    const f = files.next();
    if (!f.isTrashed()) {
      props.setProperty(CONFIG.PROP_KEYS.SPREADSHEET_ID, f.getId());
      return SpreadsheetApp.openById(f.getId());
    }
  }

  // Buat baru di dalam folder induk evaluasi
  const ss = SpreadsheetApp.create(CONFIG.SPREADSHEET_NAME);
  const ssFile = DriveApp.getFileById(ss.getId());
  try {
    const root = getOrCreateRootFolder_();
    ssFile.moveTo(root);
  } catch (e) { /* biarkan di root Drive bila moveTo gagal */ }

  props.setProperty(CONFIG.PROP_KEYS.SPREADSHEET_ID, ss.getId());
  return ss;
}

function ensureAllSheets_(ss) {
  const existingNames = ss.getSheets().map(s => s.getName());
  Object.keys(SHEET_HEADERS).forEach(sheetName => {
    let sheet = ss.getSheetByName(sheetName);
    const headers = SHEET_HEADERS[sheetName];
    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      formatHeaderRow_(sheet, headers.length);
    } else {
      // Pastikan kolom header lengkap tanpa menghapus data existing
      const lastCol = Math.max(sheet.getLastColumn(), 1);
      const currentHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
      if (currentHeaders.length === 1 && !currentHeaders[0]) {
        sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
        formatHeaderRow_(sheet, headers.length);
      } else {
        headers.forEach((h, idx) => {
          if (currentHeaders.indexOf(h) === -1) {
            const newCol = sheet.getLastColumn() + 1;
            sheet.getRange(1, newCol).setValue(h);
          }
        });
        formatHeaderRow_(sheet, Math.max(sheet.getLastColumn(), headers.length));
      }
    }
  });

  // Hapus default Sheet1 jika masih kosong & ada sheet aplikasi
  if (existingNames.indexOf('Sheet1') !== -1) {
    const defaultSheet = ss.getSheetByName('Sheet1');
    if (defaultSheet && ss.getSheets().length > 1 && defaultSheet.getLastRow() === 0) {
      try { ss.deleteSheet(defaultSheet); } catch (e) { /* ignore */ }
    }
  }
}

function formatHeaderRow_(sheet, colCount) {
  try {
    const rng = sheet.getRange(1, 1, 1, colCount);
    rng.setBackground('#1E3A8A')
      .setFontColor('#FFFFFF')
      .setFontWeight('bold')
      .setFontSize(10);
    sheet.setFrozenRows(1);
  } catch (e) { /* ignore formatting errors */ }
}

function sanitizeFolderSegment_(text) {
  return String(text || '')
    .trim()
    .replace(/[^a-zA-Z0-9\s\-_]/g, '')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 60) || 'Desa';
}

function sanitizeFileName_(name) {
  let clean = String(name || 'dokumen.pdf')
    .trim()
    .replace(/[^a-zA-Z0-9.\-_]/g, '_')
    .replace(/_+/g, '_');
  if (!clean.toLowerCase().endsWith('.pdf')) {
    clean += '.pdf';
  }
  return clean.slice(0, 110);
}

function createEvalFolderBundle_(namaDesa, tahunAnggaran, jenis) {
  const root = getOrCreateRootFolder_();
  const jenisShort = String(jenis || '').toLowerCase().indexOf('perubahan') !== -1
    ? 'Perubahan'
    : 'APBDes';
  const bundleName = `${sanitizeFolderSegment_(namaDesa)}_${sanitizeFolderSegment_(tahunAnggaran)}_${jenisShort}`;
  const mainFolder = getOrCreateFolderByName_(root, bundleName);
  const subUtama = getOrCreateFolderByName_(mainFolder, 'Dokumen_Utama_PDF');
  const subPenunjang = getOrCreateFolderByName_(mainFolder, 'Dokumen_Penunjang_PDF');
  const subVerifikasi = getOrCreateFolderByName_(mainFolder, 'Alat_Verifikasi_PDF');
  const subHasil = getOrCreateFolderByName_(mainFolder, 'Hasil_Evaluasi');

  return {
    folderName: bundleName,
    folder_id: mainFolder.getId(),
    folder_url: mainFolder.getUrl(),
    subfolders: {
      Utama: subUtama.getId(),
      Penunjang_Desa: subPenunjang.getId(),
      Penunjang_Tim: getOrCreateRegulasiFolder_().getId(),
      Alat_Verifikasi: subVerifikasi.getId(),
      Hasil_Evaluasi: subHasil.getId()
    }
  };
}

function getSubfolderForEval_(evalObj, key) {
  if (key === 'Penunjang_Tim') return getOrCreateRegulasiFolder_();
  let mainFolder = getFolderSafe_(evalObj.folder_eval_id);
  if (!mainFolder) {
    const bundle = createEvalFolderBundle_(evalObj.nama_desa, evalObj.tahun_anggaran, evalObj.jenis);
    mainFolder = DriveApp.getFolderById(bundle.folder_id);
    updateRowById_(SHEET_NAMES.EVALUASI, 'id_evaluasi', evalObj.id_evaluasi, {
      folder_eval_id: bundle.folder_id,
      folder_eval_url: bundle.folder_url
    });
  }
  const mapNames = {
    Utama: 'Dokumen_Utama_PDF',
    Penunjang_Desa: 'Dokumen_Penunjang_PDF',
    Alat_Verifikasi: 'Alat_Verifikasi_PDF',
    Hasil_Evaluasi: 'Hasil_Evaluasi'
  };
  return getOrCreateFolderByName_(mainFolder, mapNames[key] || 'Alat_Verifikasi_PDF');
}

function ensureSystemInitialized_(options) {
  const opts = options || {};
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const props = PropertiesService.getScriptProperties();
    const rootFolder = getOrCreateRootFolder_();
    const regulasiFolder = getOrCreateRegulasiFolder_();
    const ss = getOrCreateSpreadsheet_();
    ensureAllSheets_(ss);

    if (!props.getProperty(CONFIG.PROP_KEYS.TEAM_SETTINGS)) {
      props.setProperty(CONFIG.PROP_KEYS.TEAM_SETTINGS, JSON.stringify(DEFAULT_TEAM_SETTINGS));
    }

    // Pastikan hash PIN default Kecamatan tersedia
    if (!props.getProperty(CONFIG.PROP_KEYS.KECAMATAN_PIN_HASH)) {
      props.setProperty(CONFIG.PROP_KEYS.KECAMATAN_PIN_HASH, hashPin_(CONFIG.DEFAULT_KECAMATAN_PIN));
      props.setProperty(CONFIG.PROP_KEYS.KECAMATAN_PIN_DEFAULT, '1');
    }

    // Pastikan repositori global PDF regulasi Tim Evaluasi tersedia
    ensureGlobalRegulasiRows_(ss);

    // Seed data contoh jika tabel Desa masih kosong
    const desaRows = readAllRows_(SHEET_NAMES.DESA, ss);
    let seeded = false;
    if (desaRows.length === 0 && opts.skipSeed !== true) {
      seedSampleData_(ss);
      seeded = true;
    } else {
      // Migrasi kompatibel: beri PIN default bila desa lama belum punya hash
      desaRows.forEach(d => {
        if (!d.kode_akses_hash) {
          updateRowById_(SHEET_NAMES.DESA, 'id_desa', d.id_desa, {
            kode_akses_hash: hashPin_(CONFIG.DEFAULT_DESA_PIN),
            kode_akses_updated_at: formatDateTimeNow_()
          }, ss);
        }
      });
    }

    if (!props.getProperty(CONFIG.PROP_KEYS.INITIALIZED_AT)) {
      props.setProperty(CONFIG.PROP_KEYS.INITIALIZED_AT, new Date().toISOString());
    }

    return {
      ok: true,
      spreadsheet_id: ss.getId(),
      spreadsheet_url: ss.getUrl(),
      root_folder_id: rootFolder.getId(),
      root_folder_url: rootFolder.getUrl(),
      regulasi_folder_id: regulasiFolder.getId(),
      regulasi_folder_url: regulasiFolder.getUrl(),
      initialized_at: props.getProperty(CONFIG.PROP_KEYS.INITIALIZED_AT),
      seeded: seeded
    };
  } finally {
    lock.releaseLock();
  }
}

function initializeSystem(token) {
  const session = requireSession_(token, 'KECAMATAN');
  const res = ensureSystemInitialized_({ skipSeed: false });
  writeAuditLog_(session.actor, 'INISIALISASI_SISTEM', '', res.seeded
    ? 'Sistem diinisialisasi otomatis beserta data contoh 3 desa & struktur folder Drive.'
    : 'Pemeriksaan sistem berhasil — database & folder Drive siap tanpa duplikasi.');
  return {
    systemInfo: res,
    data: getBootstrapDataInternal_(session)
  };
}

/* ============================================================================
 * AUTENTIKASI DUAL-ROLE (DESA vs TIM EVALUASI KECAMATAN) — ZERO EXTERNAL OAUTH
 * ============================================================================ */

function hashPin_(pin) {
  const raw = 'APBDes_SALT_V1:' + String(pin || '').trim();
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw, Utilities.Charset.UTF_8);
  return digest.map(b => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');
}

function createSessionToken_(sessionObj) {
  const token = Utilities.getUuid().replace(/-/g, '') + '_' + Date.now();
  CacheService.getScriptCache().put('EVAL_SESS_' + token, JSON.stringify(sessionObj), CONFIG.SESSION_TTL_SECONDS);
  return token;
}

function getSessionByToken_(token) {
  if (!token || typeof token !== 'string') return null;
  const raw = CacheService.getScriptCache().get('EVAL_SESS_' + token.trim());
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

function requireSession_(token, requiredRole) {
  const session = getSessionByToken_(token);
  if (!session) {
    throw new Error('AUTH_REQUIRED: Sesi login tidak valid atau telah berakhir. Silakan masuk kembali.');
  }
  if (requiredRole && session.role !== requiredRole) {
    throw new Error('Akses ditolak! Fitur ini hanya tersedia untuk ' + (requiredRole === 'KECAMATAN' ? 'Tim Evaluasi Kecamatan.' : 'Operator Desa.'));
  }
  return session;
}

function isDesaEditableStatus_(status) {
  const s = String(status || '').trim();
  return s === '' || s === 'Draft' || s === 'Draft Desa' || s === 'Perlu Perbaikan';
}

function getPublicLoginInfo() {
  ensureSystemInitialized_({ skipSeed: false });
  const ss = getDb_();
  const props = PropertiesService.getScriptProperties();
  const team = getTeamSettings_();
  const desaRows = readAllRows_(SHEET_NAMES.DESA, ss)
    .filter(d => String(d.status || 'Aktif') !== 'Nonaktif')
    .map(d => ({
      id_desa: d.id_desa,
      nama_desa: d.nama_desa,
      tahun_aktif: d.tahun_aktif
    }))
    .sort((a, b) => String(a.nama_desa).localeCompare(String(b.nama_desa)));

  return {
    app_title: CONFIG.APP_TITLE,
    nama_kecamatan: team.nama_kecamatan,
    nama_kabupaten: team.nama_kabupaten,
    desa_list: desaRows,
    kecamatan_pin_is_default: props.getProperty(CONFIG.PROP_KEYS.KECAMATAN_PIN_DEFAULT) === '1'
  };
}

function loginPortal(payload) {
  ensureSystemInitialized_({ skipSeed: false });
  const role = String(payload && payload.role || '').toUpperCase();
  const pin = String(payload && payload.pin || '').trim();
  const operatorName = String(payload && payload.operator_name || '').trim();

  if (!pin) throw new Error('PIN / Kode Akses wajib diisi.');

  const ss = getDb_();
  const props = PropertiesService.getScriptProperties();

  if (role === 'KECAMATAN') {
    const savedHash = props.getProperty(CONFIG.PROP_KEYS.KECAMATAN_PIN_HASH) || hashPin_(CONFIG.DEFAULT_KECAMATAN_PIN);
    if (hashPin_(pin) !== savedHash) {
      throw new Error('Kode Akses Kecamatan salah. Silakan periksa kembali.');
    }
    const actorLabel = operatorName ? `${operatorName} (Tim Kecamatan)` : 'Tim Evaluasi Kecamatan';
    const session = {
      role: 'KECAMATAN',
      id_desa: '',
      nama_desa: '',
      actor: actorLabel,
      login_at: formatDateTimeNow_()
    };
    const token = createSessionToken_(session);
    writeAuditLog_(session.actor, 'LOGIN_KECAMATAN', '', `Login panel evaluator Kecamatan sebagai ${session.actor}.`, ss);
    return {
      ok: true,
      token: token,
      session: session,
      data: getBootstrapDataInternal_(session)
    };
  }

  if (role === 'DESA') {
    const idDesa = String(payload && payload.id_desa || '').trim();
    if (!idDesa) throw new Error('Silakan pilih nama desa Anda terlebih dahulu.');
    const desa = findRowById_(SHEET_NAMES.DESA, 'id_desa', idDesa, ss);
    if (!desa) throw new Error('Data desa tidak ditemukan.');

    const savedHash = desa.kode_akses_hash || hashPin_(CONFIG.DEFAULT_DESA_PIN);
    if (hashPin_(pin) !== savedHash) {
      throw new Error(`Kode Akses untuk ${desa.nama_desa} salah. Hubungi Tim Evaluasi Kecamatan jika lupa kode akses.`);
    }
    const actorLabel = operatorName ? `${operatorName} (${desa.nama_desa})` : `Operator ${desa.nama_desa}`;
    const session = {
      role: 'DESA',
      id_desa: desa.id_desa,
      nama_desa: desa.nama_desa,
      actor: actorLabel,
      login_at: formatDateTimeNow_()
    };
    const token = createSessionToken_(session);
    writeAuditLog_(session.actor, 'LOGIN_DESA', '', `Login portal pengajuan desa oleh ${session.actor}.`, ss);
    return {
      ok: true,
      token: token,
      session: session,
      data: getBootstrapDataInternal_(session)
    };
  }

  throw new Error('Peran login tidak valid. Pilih Operator Desa atau Tim Evaluasi Kecamatan.');
}

function resumeSession(token) {
  const session = getSessionByToken_(token);
  if (!session) return { ok: false };
  ensureSystemInitialized_({ skipSeed: false });
  return {
    ok: true,
    session: session,
    data: getBootstrapDataInternal_(session)
  };
}

function logoutPortal(token) {
  if (token) {
    const session = getSessionByToken_(token);
    if (session) {
      writeAuditLog_(session.actor, 'LOGOUT', '', `Logout dari peran ${session.role}.`);
    }
    CacheService.getScriptCache().remove('EVAL_SESS_' + String(token).trim());
  }
  return { ok: true };
}

function resetDesaPin(idDesa, newPin, token) {
  const session = requireSession_(token, 'KECAMATAN');
  const pin = String(newPin || '').trim();
  if (pin.length < 6) throw new Error('Kode akses desa minimal 6 karakter.');
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = getDb_();
    const desa = findRowById_(SHEET_NAMES.DESA, 'id_desa', idDesa, ss);
    if (!desa) throw new Error('Desa tidak ditemukan.');
    updateRowById_(SHEET_NAMES.DESA, 'id_desa', idDesa, {
      kode_akses_hash: hashPin_(pin),
      kode_akses_updated_at: formatDateTimeNow_()
    }, ss);
    writeAuditLog_(session.actor, 'RESET_PIN_DESA', '', `Mengatur ulang kode akses login untuk ${desa.nama_desa}.`, ss);
    return { ok: true, nama_desa: desa.nama_desa, data: getBootstrapDataInternal_(session) };
  } finally {
    lock.releaseLock();
  }
}

function changeKecamatanPin(oldPin, newPin, token) {
  const session = requireSession_(token, 'KECAMATAN');
  const props = PropertiesService.getScriptProperties();
  const savedHash = props.getProperty(CONFIG.PROP_KEYS.KECAMATAN_PIN_HASH) || hashPin_(CONFIG.DEFAULT_KECAMATAN_PIN);
  if (hashPin_(String(oldPin || '').trim()) !== savedHash) {
    throw new Error('Kode akses lama Kecamatan tidak cocok.');
  }
  const cleanNew = String(newPin || '').trim();
  if (cleanNew.length < 6) throw new Error('Kode akses baru minimal 6 karakter.');
  props.setProperty(CONFIG.PROP_KEYS.KECAMATAN_PIN_HASH, hashPin_(cleanNew));
  props.setProperty(CONFIG.PROP_KEYS.KECAMATAN_PIN_DEFAULT, '0');
  writeAuditLog_(session.actor, 'GANTI_PIN_KECAMATAN', '', 'Kode akses Tim Evaluasi Kecamatan berhasil diperbarui.');
  return { ok: true };
}

/* ============================================================================
 * GENERIC SHEET CRUD HELPERS (HEADER-MAPPED)
 * ============================================================================ */

function getDb_() {
  return getOrCreateSpreadsheet_();
}

function readAllRows_(sheetName, existingSs) {
  const ss = existingSs || getDb_();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return [];
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return [];
  const values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  const headers = values[0].map(String);
  const out = [];
  for (let i = 1; i < values.length; i++) {
    const rowObj = {};
    let hasValue = false;
    for (let c = 0; c < headers.length; c++) {
      let val = values[i][c];
      if (val instanceof Date) {
        val = formatDateValue_(val);
      }
      rowObj[headers[c]] = val === null || val === undefined ? '' : val;
      if (val !== '' && val !== null && val !== undefined) hasValue = true;
    }
    if (hasValue) out.push(rowObj);
  }
  return out;
}

function appendRowObj_(sheetName, obj, existingSs) {
  const ss = existingSs || getDb_();
  const sheet = ss.getSheetByName(sheetName);
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
  const row = headers.map(h => (obj[h] === undefined || obj[h] === null ? '' : obj[h]));
  sheet.appendRow(row);
}

function appendRowObjsBatch_(sheetName, objs, existingSs) {
  if (!objs || objs.length === 0) return;
  const ss = existingSs || getDb_();
  const sheet = ss.getSheetByName(sheetName);
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
  const rows = objs.map(obj => headers.map(h => (obj[h] === undefined || obj[h] === null ? '' : obj[h])));
  const startRow = sheet.getLastRow() + 1;
  sheet.getRange(startRow, 1, rows.length, headers.length).setValues(rows);
}

function updateRowById_(sheetName, idCol, idVal, patchObj, existingSs) {
  const ss = existingSs || getDb_();
  const sheet = ss.getSheetByName(sheetName);
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 2) return false;
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
  const idIdx = headers.indexOf(idCol);
  if (idIdx === -1) return false;
  const ids = sheet.getRange(2, idIdx + 1, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(idVal)) {
      const rowNum = i + 2;
      const currentRow = sheet.getRange(rowNum, 1, 1, lastCol).getValues()[0];
      Object.keys(patchObj).forEach(key => {
        const colIdx = headers.indexOf(key);
        if (colIdx !== -1 && patchObj[key] !== undefined) {
          currentRow[colIdx] = patchObj[key];
        }
      });
      sheet.getRange(rowNum, 1, 1, lastCol).setValues([currentRow]);
      return true;
    }
  }
  return false;
}

function findRowById_(sheetName, idCol, idVal, existingSs) {
  const rows = readAllRows_(sheetName, existingSs);
  return rows.find(r => String(r[idCol]) === String(idVal)) || null;
}

function generateId_(prefix) {
  const ts = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyyMMddHHmmss');
  const rand = Math.floor(Math.random() * 9000 + 1000);
  return `${prefix}_${ts}_${rand}`;
}

function formatDateValue_(dateObj) {
  return Utilities.formatDate(dateObj, 'Asia/Jakarta', 'yyyy-MM-dd');
}

function formatDateTimeNow_() {
  return Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd HH:mm:ss');
}

function writeAuditLog_(aktor, aksi, idEvaluasi, detail, existingSs) {
  try {
    appendRowObj_(SHEET_NAMES.AUDIT_LOG, {
      id_log: generateId_('LOG'),
      waktu: formatDateTimeNow_(),
      aktor: getActorName_(aktor),
      aksi: String(aksi || 'INFO'),
      id_evaluasi: String(idEvaluasi || ''),
      detail: String(detail || '')
    }, existingSs);
  } catch (e) {
    Logger.log('Audit log failed: ' + e.message);
  }
}

/* ============================================================================
 * PERHITUNGAN HARI & ATURAN 3 HARI BPD
 * ============================================================================ */

function parseIsoDate_(str) {
  if (!str) return null;
  const s = String(str).trim().slice(0, 10);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
}

function daysBetween_(startStr, endStr) {
  const d1 = parseIsoDate_(startStr);
  const d2 = parseIsoDate_(endStr);
  if (!d1 || !d2) return null;
  const ms = d2.getTime() - d1.getTime();
  return Math.round(ms / (24 * 60 * 60 * 1000));
}

function computeScheduleMetrics_(evalRow, isLengkap) {
  const selisihBpd = daysBetween_(evalRow.tanggal_sepakat_bpd, evalRow.tanggal_terima_dokumen);
  const terlambatBpd = selisihBpd !== null && selisihBpd > CONFIG.DEFAULT_BPD_DEADLINE_DAYS;
  const hariTerlambat = terlambatBpd ? selisihBpd - CONFIG.DEFAULT_BPD_DEADLINE_DAYS : 0;

  // Hitung batas evaluasi Kecamatan (20 hari kerja dihitung ulang sejak tanggal lengkap)
  let sisaHariEvaluasi = null;
  let tanggalBatasEvaluasi = '';
  const startEvalDateStr = isLengkap
    ? (evalRow.tanggal_lengkap_dokumen || evalRow.tanggal_terima_dokumen || formatDateValue_(new Date()))
    : '';

  if (startEvalDateStr) {
    const startDt = parseIsoDate_(startEvalDateStr);
    if (startDt) {
      let added = 0;
      const cursor = new Date(startDt.getTime());
      while (added < CONFIG.DEFAULT_EVAL_WORKING_DAYS) {
        cursor.setDate(cursor.getDate() + 1);
        const dow = cursor.getDay();
        if (dow !== 0 && dow !== 6) added++;
      }
      tanggalBatasEvaluasi = formatDateValue_(cursor);
      sisaHariEvaluasi = daysBetween_(formatDateValue_(new Date()), tanggalBatasEvaluasi);
    }
  }

  return {
    selisih_bpd_hari: selisihBpd,
    batas_bpd_hari: CONFIG.DEFAULT_BPD_DEADLINE_DAYS,
    terlambat_bpd: terlambatBpd,
    hari_terlambat_bpd: hariTerlambat,
    tanggal_mulai_hitung_eval: startEvalDateStr,
    tanggal_batas_evaluasi: tanggalBatasEvaluasi,
    sisa_hari_evaluasi: sisaHariEvaluasi
  };
}

/* ============================================================================
 * SAMPLE MINIMAL VALID PDF GENERATOR (UNTUK SEED DATA)
 * ============================================================================ */

function escapePdfText_(str) {
  return String(str || '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function buildSamplePdfBlob_(fileName, title, lines) {
  const safeTitle = escapePdfText_(title);
  const contentLines = [
    'BT',
    '/F1 16 Tf',
    '50 770 Td',
    `(${safeTitle}) Tj`,
    '/F1 10 Tf',
    '0 -22 Td',
    '(Dokumen Contoh - Sistem Evaluasi APBDes Kecamatan) Tj',
    '0 -18 Td',
    '(----------------------------------------------------------------------) Tj'
  ];
  (lines || []).forEach(line => {
    contentLines.push('0 -16 Td');
    contentLines.push(`(${escapePdfText_(line)}) Tj`);
  });
  contentLines.push('ET');
  const stream = contentLines.join('\n');

  const objs = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /MediaBox [0 0 595 842] /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objs.forEach(o => {
    offsets.push(pdf.length);
    pdf += o;
  });
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objs.length; i++) {
    pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;

  return Utilities.newBlob(pdf, 'application/pdf', sanitizeFileName_(fileName));
}

/* ============================================================================
 * REPOSITORI REGULASI TIM EVALUASI (GLOBAL) & SEED DATA
 * ============================================================================ */

function ensureGlobalRegulasiRows_(ss) {
  const docs = readAllRows_(SHEET_NAMES.DOKUMEN_CHECKLIST, ss);
  const existingCodes = docs
    .filter(d => d.id_evaluasi === CONFIG.REPO_TIM_ID)
    .map(d => d.kode_item);

  const toAdd = [];
  CHECKLIST_TEMPLATES.Penunjang_Tim.forEach(t => {
    if (existingCodes.indexOf(t.kode) === -1) {
      toAdd.push({
        id_eval_doc: `REG_${t.kode}`,
        id_evaluasi: CONFIG.REPO_TIM_ID,
        kategori: 'Penunjang_Tim',
        kode_item: t.kode,
        nama_dokumen: t.nama,
        nomor_dokumen: '',
        tanggal_dokumen: '',
        lampiran_lengkap: 'Belum',
        pdf_file_id: '',
        pdf_file_url: '',
        pdf_nama_file: '',
        pdf_uploaded_at: '',
        catatan: 'Repositori regulasi acuan Tim Evaluasi Kecamatan.',
        pdf_size_bytes: 0,
        pengecualian_alasan: '',
        riwayat_revisi_json: '[]',
        sumber_input: t.sumber_input || 'Tim Evaluasi',
        berlaku_untuk: t.berlaku_untuk || 'ALL'
      });
    }
  });
  if (toAdd.length > 0) {
    appendRowObjsBatch_(SHEET_NAMES.DOKUMEN_CHECKLIST, toAdd, ss);
  }
}

function getTeamSettings_() {
  const raw = PropertiesService.getScriptProperties().getProperty(CONFIG.PROP_KEYS.TEAM_SETTINGS);
  if (!raw) return Object.assign({}, DEFAULT_TEAM_SETTINGS);
  try {
    return Object.assign({}, DEFAULT_TEAM_SETTINGS, JSON.parse(raw));
  } catch (e) {
    return Object.assign({}, DEFAULT_TEAM_SETTINGS);
  }
}

function saveTeamSettings(payload, token) {
  const session = requireSession_(token, 'KECAMATAN');
  const current = getTeamSettings_();
  const updated = Object.assign({}, current, {
    nama_kecamatan: String(payload.nama_kecamatan || current.nama_kecamatan).trim(),
    nama_kabupaten: String(payload.nama_kabupaten || current.nama_kabupaten).trim(),
    alamat_kantor: String(payload.alamat_kantor || current.alamat_kantor).trim(),
    ketua_tim: String(payload.ketua_tim || current.ketua_tim).trim(),
    jabatan_ketua: String(payload.jabatan_ketua || current.jabatan_ketua).trim(),
    nip_ketua: String(payload.nip_ketua || current.nip_ketua).trim(),
    sekretaris_tim: String(payload.sekretaris_tim || current.sekretaris_tim).trim(),
    jabatan_sekretaris: String(payload.jabatan_sekretaris || current.jabatan_sekretaris).trim(),
    anggota_tim: String(payload.anggota_tim || current.anggota_tim).trim(),
    tahun_default: String(payload.tahun_default || current.tahun_default).trim()
  });
  PropertiesService.getScriptProperties().setProperty(
    CONFIG.PROP_KEYS.TEAM_SETTINGS,
    JSON.stringify(updated)
  );
  writeAuditLog_(session.actor, 'UPDATE_TIM_EVALUASI', '', `Pembaruan Tim Evaluasi: Ketua ${updated.ketua_tim}, Sekretaris ${updated.sekretaris_tim}.`);
  return { ok: true, teamSettings: updated };
}

function createChecklistRowsForEval_(idEvaluasi, ss, sampleRefs) {
  const docs = readAllRows_(SHEET_NAMES.DOKUMEN_CHECKLIST, ss);
  const globalReg = docs.filter(d => d.id_evaluasi === CONFIG.REPO_TIM_ID);
  const rows = [];
  const nowStr = formatDateTimeNow_();

  CHECKLIST_TEMPLATES.Utama.forEach(t => {
    const sample = sampleRefs && sampleRefs.Utama && sampleRefs.Utama[t.kode];
    rows.push({
      id_eval_doc: `${idEvaluasi}_${t.kode}`,
      id_evaluasi: idEvaluasi,
      kategori: 'Utama',
      kode_item: t.kode,
      nama_dokumen: t.nama,
      nomor_dokumen: sample ? sample.nomor : '',
      tanggal_dokumen: sample ? sample.tanggal : '',
      lampiran_lengkap: sample ? 'Ya' : 'Belum',
      pdf_file_id: sample ? sample.file_id : '',
      pdf_file_url: sample ? sample.file_url : '',
      pdf_nama_file: sample ? sample.file_name : '',
      pdf_uploaded_at: sample ? nowStr : '',
      catatan: sample ? sample.catatan || '' : '',
      pdf_size_bytes: sample ? sample.size : 0,
      pengecualian_alasan: '',
      riwayat_revisi_json: sample ? JSON.stringify([{
        versi: 1,
        file_id: sample.file_id,
        file_url: sample.file_url,
        file_name: sample.file_name,
        size_bytes: sample.size,
        uploaded_at: nowStr,
        aktor: 'Seed Sistem'
      }]) : '[]',
      sumber_input: t.sumber_input || 'Desa',
      berlaku_untuk: t.berlaku_untuk || 'ALL'
    });
  });

  CHECKLIST_TEMPLATES.Penunjang_Desa.forEach(t => {
    const sample = sampleRefs && sampleRefs.Penunjang_Desa && sampleRefs.Penunjang_Desa[t.kode];
    rows.push({
      id_eval_doc: `${idEvaluasi}_${t.kode}`,
      id_evaluasi: idEvaluasi,
      kategori: 'Penunjang_Desa',
      kode_item: t.kode,
      nama_dokumen: t.nama,
      nomor_dokumen: sample ? sample.nomor : '',
      tanggal_dokumen: sample ? sample.tanggal : '',
      lampiran_lengkap: sample ? 'Ya' : 'Belum',
      pdf_file_id: sample ? sample.file_id : '',
      pdf_file_url: sample ? sample.file_url : '',
      pdf_nama_file: sample ? sample.file_name : '',
      pdf_uploaded_at: sample ? nowStr : '',
      catatan: sample ? sample.catatan || '' : '',
      pdf_size_bytes: sample ? sample.size : 0,
      pengecualian_alasan: '',
      riwayat_revisi_json: sample ? JSON.stringify([{
        versi: 1,
        file_id: sample.file_id,
        file_url: sample.file_url,
        file_name: sample.file_name,
        size_bytes: sample.size,
        uploaded_at: nowStr,
        aktor: 'Seed Sistem'
      }]) : '[]',
      sumber_input: t.sumber_input || 'Desa',
      berlaku_untuk: t.berlaku_untuk || 'ALL'
    });
  });

  CHECKLIST_TEMPLATES.Penunjang_Tim.forEach(t => {
    const reg = globalReg.find(g => g.kode_item === t.kode);
    rows.push({
      id_eval_doc: `${idEvaluasi}_${t.kode}`,
      id_evaluasi: idEvaluasi,
      kategori: 'Penunjang_Tim',
      kode_item: t.kode,
      nama_dokumen: t.nama,
      nomor_dokumen: reg ? reg.nomor_dokumen : '',
      tanggal_dokumen: reg ? reg.tanggal_dokumen : '',
      lampiran_lengkap: reg && reg.pdf_file_id ? 'Ya' : 'Belum',
      pdf_file_id: reg ? reg.pdf_file_id : '',
      pdf_file_url: reg ? reg.pdf_file_url : '',
      pdf_nama_file: reg ? reg.pdf_nama_file : '',
      pdf_uploaded_at: reg ? reg.pdf_uploaded_at : '',
      catatan: reg ? (reg.catatan || 'Tersinkron dari Repositori Regulasi Tim') : '',
      pdf_size_bytes: reg ? (reg.pdf_size_bytes || 0) : 0,
      pengecualian_alasan: '',
      riwayat_revisi_json: reg && reg.riwayat_revisi_json ? reg.riwayat_revisi_json : '[]',
      sumber_input: t.sumber_input || 'Tim Evaluasi',
      berlaku_untuk: t.berlaku_untuk || 'ALL'
    });
  });

  appendRowObjsBatch_(SHEET_NAMES.DOKUMEN_CHECKLIST, rows, ss);
}

function createPenilaianRowsForEval_(idEvaluasi, ss, sampleEvalMap) {
  const nowStr = formatDateTimeNow_();
  const globalReg = readAllRows_(SHEET_NAMES.DOKUMEN_CHECKLIST, ss)
    .filter(d => d.id_evaluasi === CONFIG.REPO_TIM_ID);

  const rows = PENILAIAN_TEMPLATES.map(t => {
    const sample = sampleEvalMap && sampleEvalMap[t.kode];
    // Otomatis tarik PDF referensi dari Repositori Regulasi Tim bila butir memakai Perbup (2.3.2, 2.3.5, 2.3.6, 2.3.7)
    const regRef = t.ref_regulasi ? globalReg.find(g => g.kode_item === t.ref_regulasi && g.pdf_file_id) : null;
    const useFileId = sample && sample.file_id ? sample.file_id : (regRef ? regRef.pdf_file_id : '');
    const useFileUrl = sample && sample.file_url ? sample.file_url : (regRef ? regRef.pdf_file_url : '');
    const useFileName = sample && sample.file_name ? sample.file_name : (regRef ? regRef.pdf_nama_file : '');
    const useFileSize = sample && sample.size ? sample.size : (regRef ? (regRef.pdf_size_bytes || 0) : 0);
    const useUploadedAt = useFileId ? (sample && sample.file_id ? nowStr : (regRef ? regRef.pdf_uploaded_at : nowStr)) : '';

    return {
      id_penilaian: `${idEvaluasi}_${t.kode}`,
      id_evaluasi: idEvaluasi,
      bagian: t.bagian,
      kode: t.kode,
      aspek: t.aspek,
      alat_verifikasi_wajib: t.alat_verifikasi_wajib,
      kesesuaian: sample ? sample.kesesuaian : '',
      pdf_file_id: useFileId,
      pdf_file_url: useFileUrl,
      pdf_nama_file: useFileName,
      pdf_uploaded_at: useUploadedAt,
      keterangan: sample ? (sample.keterangan || '') : '',
      pdf_size_bytes: useFileSize,
      pengecualian_alasan: sample ? (sample.pengecualian_alasan || '') : '',
      riwayat_revisi_json: useFileId ? JSON.stringify([{
        versi: 1,
        file_id: useFileId,
        file_url: useFileUrl,
        file_name: useFileName,
        size_bytes: useFileSize,
        uploaded_at: useUploadedAt,
        aktor: sample && sample.file_id ? 'Seed Sistem' : 'Sinkron Regulasi Tim'
      }]) : '[]',
      sumber_input: t.sumber_input || 'Desa',
      berlaku_untuk: t.berlaku_untuk || 'ALL',
      keterangan_standar: t.keterangan_standar || '',
      ref_regulasi: t.ref_regulasi || ''
    };
  });
  appendRowObjsBatch_(SHEET_NAMES.PENILAIAN_ITEM, rows, ss);
}

function seedSampleData_(ss) {
  const team = getTeamSettings_();
  const tahun = String(new Date().getFullYear());
  const regFolder = getOrCreateRegulasiFolder_();

  // Buat 1 PDF contoh regulasi Tim Evaluasi
  const sampleRegBlob = buildSamplePdfBlob_(
    'Contoh_Regulasi_Perbup.pdf',
    'CONTOH DOKUMEN REGULASI KECAMATAN (PERBUP)',
    [
      'File contoh ini dibuat otomatis oleh Auto-Provisioning Sistem.',
      'Silakan ganti dengan file PDF Perbup / Perda resmi Kabupaten.',
      'Mendukung upload chunked hingga 20 MB dengan validasi %PDF-.'
    ]
  );
  const sampleRegFile = regFolder.createFile(sampleRegBlob);
  const nowStr = formatDateTimeNow_();

  // Isi 4 regulasi contoh dengan PDF valid agar UI langsung teruji
  ['PT1', 'PT2', 'PT4', 'PT5'].forEach((kode, idx) => {
    updateRowById_(SHEET_NAMES.DOKUMEN_CHECKLIST, 'id_eval_doc', `REG_${kode}`, {
      nomor_dokumen: `Perbup No. ${10 + idx} Tahun ${tahun}`,
      tanggal_dokumen: `${tahun}-01-${String(5 + idx).padStart(2, '0')}`,
      lampiran_lengkap: 'Ya',
      pdf_file_id: sampleRegFile.getId(),
      pdf_file_url: sampleRegFile.getUrl(),
      pdf_nama_file: sampleRegFile.getName(),
      pdf_uploaded_at: nowStr,
      pdf_size_bytes: sampleRegFile.getSize(),
      catatan: 'Dokumen contoh — dapat diganti dengan unggahan PDF resmi.'
    }, ss);
  });

  // Buat 3 Desa wilayah Kecamatan Waru dengan folder Drive nyata
  const villages = [
    {
      id_desa: 'DESA_SESULU',
      nama_desa: 'Desa Sesulu',
      jenis: 'APBDes',
      status_evaluasi: 'Draft Desa',
      status_kelengkapan: 'Belum Lengkap',
      tanggal_sepakat_bpd: `${tahun}-11-10`,
      tanggal_terima_dokumen: `${tahun}-11-16`, // 6 hari (Terlambat 3 hari dari aturan 3 hari!)
      tanggal_lengkap_dokumen: '',
      tanggal_evaluasi: `${tahun}-11-18`,
      catatan_umum: 'Pengajuan melewati batas 3 hari sejak kesepakatan BPD. Beberapa PDF dokumen penunjang dan alat verifikasi masih menunggu unggahan dari desa.',
      mode: 'partial'
    },
    {
      id_desa: 'DESA_BANGUN_MULYA',
      nama_desa: 'Desa Bangun Mulya',
      jenis: 'APBDes',
      status_evaluasi: 'Perlu Perbaikan',
      status_kelengkapan: 'Lengkap',
      tanggal_sepakat_bpd: `${tahun}-11-12`,
      tanggal_terima_dokumen: `${tahun}-11-14`, // 2 hari (Tepat waktu)
      tanggal_lengkap_dokumen: `${tahun}-11-14`,
      tanggal_evaluasi: `${tahun}-11-21`,
      catatan_umum: 'Seluruh dokumen utama & PDF alat verifikasi telah lengkap. Terdapat temuan pada proporsi batas 30% belanja (item 2.3.3) dan kelayakan usaha BUMDes (item 2.4.3).',
      mode: 'revision'
    },
    {
      id_desa: 'DESA_API_API',
      nama_desa: 'Desa Api-Api',
      jenis: 'Perubahan APBDes',
      status_evaluasi: 'Disetujui Camat',
      status_kelengkapan: 'Lengkap',
      tanggal_sepakat_bpd: `${tahun}-10-05`,
      tanggal_terima_dokumen: `${tahun}-10-06`, // 1 hari (Tepat waktu)
      tanggal_lengkap_dokumen: `${tahun}-10-06`,
      tanggal_evaluasi: `${tahun}-10-12`,
      catatan_umum: 'Rancangan Perubahan APBDes telah sesuai kebijakan kabupaten, perhitungan SiLPA valid, dan seluruh PDF verifikasi terlampir lengkap.',
      mode: 'approved'
    }
  ];

  villages.forEach(v => {
    const bundle = createEvalFolderBundle_(v.nama_desa, tahun, v.jenis);
    const idEval = `EVAL_${sanitizeFolderSegment_(v.nama_desa)}_${tahun}_${v.jenis === 'APBDes' ? 'MURNI' : 'PERUBAHAN'}`;

    appendRowObj_(SHEET_NAMES.DESA, {
      id_desa: v.id_desa,
      nama_desa: v.nama_desa,
      folder_id: bundle.folder_id,
      folder_url: bundle.folder_url,
      tahun_aktif: tahun,
      status: 'Aktif',
      kode_akses_hash: hashPin_(CONFIG.DEFAULT_DESA_PIN),
      kode_akses_updated_at: formatDateTimeNow_()
    }, ss);

    appendRowObj_(SHEET_NAMES.EVALUASI, {
      id_evaluasi: idEval,
      id_desa: v.id_desa,
      nama_desa: v.nama_desa,
      jenis: v.jenis,
      tahun_anggaran: tahun,
      tanggal_terima_dokumen: v.tanggal_terima_dokumen,
      tanggal_sepakat_bpd: v.tanggal_sepakat_bpd,
      batas_waktu_hari: CONFIG.DEFAULT_EVAL_WORKING_DAYS,
      status_kelengkapan: v.status_kelengkapan,
      status_evaluasi: v.status_evaluasi,
      ketua_tim: team.ketua_tim,
      sekretaris_tim: team.sekretaris_tim,
      anggota_tim: team.anggota_tim,
      tanggal_evaluasi: v.tanggal_evaluasi,
      catatan_umum: v.catatan_umum,
      folder_eval_id: bundle.folder_id,
      folder_eval_url: bundle.folder_url,
      tanggal_lengkap_dokumen: v.tanggal_lengkap_dokumen,
      submitted_at: v.mode === 'partial' ? '' : `${v.tanggal_terima_dokumen} 09:00:00`,
      submitted_by: v.mode === 'partial' ? '' : `Operator ${v.nama_desa}`,
      revision_count: v.mode === 'revision' ? 1 : 0,
      returned_at: v.mode === 'revision' ? `${v.tanggal_evaluasi} 14:30:00` : '',
      catatan_revisi_desa: ''
    }, ss);

    // Buat 1 PDF contoh di folder Alat_Verifikasi_PDF milik desa tersebut
    const verFolder = DriveApp.getFolderById(bundle.subfolders.Alat_Verifikasi);
    const samplePdf = verFolder.createFile(buildSamplePdfBlob_(
      `Alat_Verifikasi_Contoh_${sanitizeFolderSegment_(v.nama_desa)}.pdf`,
      `CONTOH ALAT VERIFIKASI - ${v.nama_desa}`,
      [
        `Jenis Evaluasi : ${v.jenis} Tahun Anggaran ${tahun}`,
        `Status Seed    : ${v.status_evaluasi}`,
        `Folder Desa    : ${bundle.folderName}`,
        'Ganti file ini dengan PDF resmi hasil scan / ekspor SISKEUDES.'
      ]
    ));
    const sampleMeta = {
      file_id: samplePdf.getId(),
      file_url: samplePdf.getUrl(),
      file_name: samplePdf.getName(),
      size: samplePdf.getSize()
    };

    // Checklist sample mapping (sesuai kode resmi Dokumen Utama & Penunjang Desa)
    const sampleChecklist = { Utama: {}, Penunjang_Desa: {} };
    if (v.mode === 'partial') {
      sampleChecklist.Utama.U1 = Object.assign({ nomor: `Rperdes 05/${tahun}`, tanggal: v.tanggal_sepakat_bpd, catatan: 'Draft Rancangan Perdes APBDes diterima.' }, sampleMeta);
      sampleChecklist.Penunjang_Desa.PD1 = Object.assign({ nomor: `Kep.BPD 03/${tahun}`, tanggal: v.tanggal_sepakat_bpd, catatan: 'Keputusan & Berita Acara Musyawarah BPD tersedia.' }, sampleMeta);
      sampleChecklist.Penunjang_Desa.PD4 = Object.assign({ nomor: `Perdes 04/${tahun}`, tanggal: `${tahun}-09-20`, catatan: 'RKP Desa sudah terlampir.' }, sampleMeta);
    } else {
      const isPerubahan = String(v.jenis).toLowerCase().indexOf('perubahan') !== -1;
      CHECKLIST_TEMPLATES.Utama.forEach((t, i) => {
        if (t.berlaku_untuk === 'ALL' || (isPerubahan ? t.berlaku_untuk === 'Perubahan APBDes' : t.berlaku_untuk === 'APBDes')) {
          sampleChecklist.Utama[t.kode] = Object.assign({
            nomor: `Rperdes 0${i + 1}/${tahun}`,
            tanggal: v.tanggal_sepakat_bpd,
            catatan: 'Dokumen PDF lengkap & terverifikasi.'
          }, sampleMeta);
        }
      });
      CHECKLIST_TEMPLATES.Penunjang_Desa.forEach((t, i) => {
        if (t.berlaku_untuk === 'ALL' || (isPerubahan ? t.berlaku_untuk === 'Perubahan APBDes' : t.berlaku_untuk === 'APBDes')) {
          sampleChecklist.Penunjang_Desa[t.kode] = Object.assign({
            nomor: `DOC/PD${i + 1}/${tahun}`,
            tanggal: `${tahun}-09-${String(10 + i).padStart(2, '0')}`,
            catatan: 'Terlampir lengkap.'
          }, sampleMeta);
        }
      });
    }
    createChecklistRowsForEval_(idEval, ss, sampleChecklist);

    // Penilaian sample mapping (sesuai 22 butir resmi Lembar Kerja Evaluasi)
    const sampleEvalMap = {};
    if (v.mode === 'partial') {
      ['1.1', '1.2', '1.3'].forEach(k => {
        sampleEvalMap[k] = Object.assign({
          kesesuaian: (k === '1.1' || k === '1.2') ? 'Tidak' : 'Ya',
          keterangan: k === '1.1'
            ? 'Dokumen penunjang PD3, PD5, PD6, PD7, PD8 belum diterima lengkap.'
            : k === '1.2'
              ? 'Melewati batas 3 hari sejak tanggal keputusan penyepakatan BPD.'
              : 'BPD telah menyepakati Rancangan Perdes (Permendagri tentang BPD).'
        }, sampleMeta);
      });
    } else if (v.mode === 'revision') {
      PENILAIAN_TEMPLATES.forEach(t => {
        if (t.berlaku_untuk === 'Perubahan APBDes') return;
        const isIssue = t.kode === '2.3.4' || t.kode === '2.4.5';
        sampleEvalMap[t.kode] = Object.assign({
          kesesuaian: isIssue ? 'Tidak' : 'Ya',
          keterangan: t.kode === '2.3.4'
            ? 'Proporsi siltap, operasional Pemdes, BPD & insentif RT mencapai 32,4% — harus disesuaikan maks. 30%.'
            : t.kode === '2.4.5'
              ? 'Dokumen hasil analisa kelayakan usaha penyertaan modal BUMDes belum memuat proyeksi arus kas.'
              : 'Telah sesuai ketentuan yang berlaku.'
        }, sampleMeta);
      });
    } else if (v.mode === 'approved') {
      PENILAIAN_TEMPLATES.forEach(t => {
        sampleEvalMap[t.kode] = Object.assign({
          kesesuaian: 'Ya',
          keterangan: 'Memenuhi ketentuan dan didukung bukti PDF lengkap.'
        }, sampleMeta);
      });
    }
    createPenilaianRowsForEval_(idEval, ss, sampleEvalMap);

    // Kesimpulan & Pengesahan
    appendRowObj_(SHEET_NAMES.KESIMPULAN, {
      id_evaluasi: idEval,
      kesimpulan_admin_legalitas: v.mode === 'partial'
        ? 'Administrasi pengajuan belum lengkap dan melewati batas 3 hari setelah disepakati bersama BPD.'
        : v.mode === 'revision'
          ? 'Seluruh dokumen administrasi dan legalitas lengkap serta disampaikan tepat waktu.'
          : 'Administrasi, legalitas, dan tenggat waktu penyampaian telah terpenuhi sepenuhnya.',
      kesimpulan_kebijakan_struktur: v.mode === 'partial'
        ? 'Penilaian aspek Kebijakan dan Struktur menunggu kelengkapan seluruh PDF dari Desa.'
        : v.mode === 'revision'
          ? 'Perlu perbaikan pada butir 2.3.4 (batas paling banyak 30%) dan 2.4.5 (analisa kelayakan usaha penyertaan modal BUMDes).'
          : 'Struktur pendapatan, belanja, dan pembiayaan Perubahan APBDes telah sesuai Perbup dan SiLPA digunakan seluruhnya.',
      narasi_tahap_1: buildDefaultNarasiTahap1_(v.nama_desa, v.jenis, tahun),
      hasil_evaluasi: v.mode === 'approved'
        ? 'Untuk disetujui Camat'
        : v.mode === 'revision'
          ? 'Untuk Diperbaiki Desa'
          : '',
      tanggal_evaluasi: v.tanggal_evaluasi,
      nama_ketua_tim: team.ketua_tim,
      jabatan_ketua_tim: team.jabatan_ketua,
      tanda_tangan_ref: v.mode === 'approved' ? `Disahkan secara elektronik • ${v.tanggal_evaluasi}` : ''
    }, ss);

    writeAuditLog_('Seed Sistem', 'SEED_EVALUASI', idEval,
      `Data contoh ${v.nama_desa} (${v.jenis} ${tahun}) dibuat otomatis beserta folder Google Drive.`, ss);
  });
}

function buildDefaultNarasiTahap1_(namaDesa, jenis, tahun) {
  return [
    `Langkah 1 — Pengumpulan dokumen evaluasi: Dokumen Rancangan Perdes ${jenis} ${namaDesa} TA ${tahun} diterima dari Pemerintah Desa melalui sistem.`,
    'Langkah 2 — Pencatatan nomor, tanggal dan kelengkapan lampiran semua dokumen.',
    'Langkah 3 — Penelitian dan penganalisisan nomor, tanggal dan kelengkapan lampiran semua dokumen.',
    'Langkah 4 — Pembandingan tanggal penyampaian semua dokumen dengan ketentuan yang berlaku tentang batas waktu penyampaian dokumen (3 hari setelah disepakati bersama BPD).',
    'Langkah 5 — Kesimpulan secara narasi tentang hasil langkah 1 s/d 4: (Jika kelengkapan belum terpenuhi, Tim Evaluasi meminta Pemerintah Desa melengkapinya dan waktu evaluasi dihitung kembali setelah dokumen diterima secara lengkap).'
  ].join('\n\n');
}

/* ============================================================================
 * HITUNG KELENGKAPAN PDF & VALIDATION GATE FINALISASI
 * ============================================================================ */

function getChecklistTemplate_(kode) {
  const all = CHECKLIST_TEMPLATES.Utama
    .concat(CHECKLIST_TEMPLATES.Penunjang_Desa)
    .concat(CHECKLIST_TEMPLATES.Penunjang_Tim);
  return all.find(t => t.kode === kode) || null;
}

function getPenilaianTemplate_(kode) {
  return PENILAIAN_TEMPLATES.find(t => t.kode === kode) || null;
}

function isItemApplicable_(berlakuUntuk, jenisEvaluasi) {
  const scope = String(berlakuUntuk || 'ALL').trim();
  if (!scope || scope === 'ALL') return true;
  const isPerubahan = String(jenisEvaluasi || '').toLowerCase().indexOf('perubahan') !== -1;
  if (scope === 'Perubahan APBDes') return isPerubahan;
  if (scope === 'APBDes') return !isPerubahan;
  return true;
}

function isItemVerified_(item) {
  const hasPdf = Boolean(item.pdf_file_id && String(item.pdf_file_id).trim());
  const hasException = Boolean(item.pengecualian_alasan && String(item.pengecualian_alasan).trim().length >= 10);
  return hasPdf || hasException;
}

function enrichChecklistRow_(row, jenisEvaluasi) {
  const tpl = getChecklistTemplate_(row.kode_item) || {};
  const berlaku = row.berlaku_untuk || tpl.berlaku_untuk || 'ALL';
  const sumber = row.sumber_input || tpl.sumber_input || (row.kategori === 'Penunjang_Tim' ? 'Tim Evaluasi' : 'Desa');
  return Object.assign({}, row, {
    sumber_input: sumber,
    berlaku_untuk: berlaku,
    is_applicable: isItemApplicable_(berlaku, jenisEvaluasi),
    riwayat_revisi: parseJsonSafe_(row.riwayat_revisi_json, [])
  });
}

function enrichPenilaianRow_(row, jenisEvaluasi) {
  const tpl = getPenilaianTemplate_(row.kode) || {};
  const berlaku = row.berlaku_untuk || tpl.berlaku_untuk || 'ALL';
  const sumber = row.sumber_input || tpl.sumber_input || 'Desa';
  return Object.assign({}, row, {
    sub: tpl.sub || (row.bagian === '1_Administrasi_Legalitas' ? '1. Aspek Administrasi dan Legalitas' : '2. Aspek Kebijakan dan Struktur'),
    sumber_input: sumber,
    berlaku_untuk: berlaku,
    keterangan_standar: row.keterangan_standar || tpl.keterangan_standar || '',
    ref_regulasi: row.ref_regulasi || tpl.ref_regulasi || '',
    is_applicable: isItemApplicable_(berlaku, jenisEvaluasi),
    riwayat_revisi: parseJsonSafe_(row.riwayat_revisi_json, [])
  });
}

function computeCompletenessStats_(checklistRows, penilaianRows, jenisEvaluasi) {
  const docUtamaAll = checklistRows.filter(d => d.kategori === 'Utama').map(d => enrichChecklistRow_(d, jenisEvaluasi));
  const docPenunjangAll = checklistRows.filter(d => d.kategori === 'Penunjang_Desa').map(d => enrichChecklistRow_(d, jenisEvaluasi));
  const docTim = checklistRows.filter(d => d.kategori === 'Penunjang_Tim').map(d => enrichChecklistRow_(d, jenisEvaluasi));
  const penAll = penilaianRows.map(p => enrichPenilaianRow_(p, jenisEvaluasi));

  const docUtama = docUtamaAll.filter(d => d.is_applicable);
  const docPenunjang = docPenunjangAll.filter(d => d.is_applicable);
  const penApplicable = penAll.filter(p => p.is_applicable);

  const mandatoryDocs = docUtama.concat(docPenunjang);
  const doneDocs = mandatoryDocs.filter(isItemVerified_).length;
  const donePenilaian = penApplicable.filter(isItemVerified_).length;
  const totalMandatory = mandatoryDocs.length + penApplicable.length;
  const totalDone = doneDocs + donePenilaian;

  const docTimDone = docTim.filter(d => Boolean(d.pdf_file_id)).length;
  const assessedCount = penApplicable.filter(p => p.kesesuaian === 'Ya' || p.kesesuaian === 'Tidak').length;
  const yesCount = penApplicable.filter(p => p.kesesuaian === 'Ya').length;
  const noCount = penApplicable.filter(p => p.kesesuaian === 'Tidak').length;

  const pct = totalMandatory > 0 ? Math.round((totalDone / totalMandatory) * 100) : 0;
  const missingItems = [];

  mandatoryDocs.forEach(d => {
    if (!isItemVerified_(d)) {
      missingItems.push({
        type: 'checklist',
        id: d.id_eval_doc,
        kode: d.kode_item,
        label: d.nama_dokumen,
        sumber_input: d.sumber_input,
        kategori: d.kategori === 'Utama' ? 'Dokumen Utama (Desa)' : 'Dokumen Penunjang (Desa)',
        reason: 'PDF belum diunggah'
      });
    }
  });
  penApplicable.forEach(p => {
    if (!isItemVerified_(p)) {
      missingItems.push({
        type: 'penilaian',
        id: p.id_penilaian,
        kode: p.kode,
        label: p.alat_verifikasi_wajib,
        sumber_input: p.sumber_input,
        kategori: p.sumber_input === 'Tim Evaluasi'
          ? 'Alat Verifikasi Tim Evaluasi'
          : (p.bagian === '1_Administrasi_Legalitas' ? 'Lembar Kerja Bag. 1' : 'Lembar Kerja Bag. 2'),
        reason: p.sumber_input === 'Tim Evaluasi'
          ? `PDF regulasi ${p.ref_regulasi || ''} belum disiapkan Tim Evaluasi`
          : 'PDF alat verifikasi belum diunggah'
      });
    }
  });

  const unassessedItems = penApplicable
    .filter(p => p.kesesuaian !== 'Ya' && p.kesesuaian !== 'Tidak')
    .map(p => ({ id: p.id_penilaian, kode: p.kode, aspek: p.aspek }));

  const isLengkap = missingItems.length === 0;
  return {
    persen_pdf: pct,
    total_wajib: totalMandatory,
    selesai_wajib: totalDone,
    doc_utama_total: docUtama.length,
    doc_utama_done: docUtama.filter(isItemVerified_).length,
    doc_penunjang_total: docPenunjang.length,
    doc_penunjang_done: docPenunjang.filter(isItemVerified_).length,
    doc_tim_total: docTim.length,
    doc_tim_done: docTimDone,
    penilaian_total: penApplicable.length,
    penilaian_pdf_done: donePenilaian,
    penilaian_assessed: assessedCount,
    penilaian_ya: yesCount,
    penilaian_tidak: noCount,
    status_kelengkapan: isLengkap ? 'Lengkap' : 'Belum Lengkap',
    missing_items: missingItems,
    missing_desa_count: missingItems.filter(m => m.sumber_input !== 'Tim Evaluasi').length,
    missing_tim_count: missingItems.filter(m => m.sumber_input === 'Tim Evaluasi').length,
    unassessed_items: unassessedItems,
    can_approve: isLengkap && unassessedItems.length === 0
  };
}

function recalcAndPersistEvalCompleteness_(idEvaluasi, ss) {
  const evalRow = findRowById_(SHEET_NAMES.EVALUASI, 'id_evaluasi', idEvaluasi, ss);
  if (!evalRow) return null;
  const allDocs = readAllRows_(SHEET_NAMES.DOKUMEN_CHECKLIST, ss).filter(d => d.id_evaluasi === idEvaluasi);
  const allPen = readAllRows_(SHEET_NAMES.PENILAIAN_ITEM, ss).filter(p => p.id_evaluasi === idEvaluasi);
  const stats = computeCompletenessStats_(allDocs, allPen, evalRow.jenis);

  const patch = {
    status_kelengkapan: stats.status_kelengkapan
  };
  if (stats.status_kelengkapan === 'Lengkap' && !evalRow.tanggal_lengkap_dokumen) {
    patch.tanggal_lengkap_dokumen = formatDateValue_(new Date());
  } else if (stats.status_kelengkapan !== 'Lengkap' && evalRow.tanggal_lengkap_dokumen) {
    // Jika PDF dihapus/diganti menjadi belum lengkap, reset tanggal lengkap agar dihitung ulang setelah lengkap kembali
    patch.tanggal_lengkap_dokumen = '';
  }
  updateRowById_(SHEET_NAMES.EVALUASI, 'id_evaluasi', idEvaluasi, patch, ss);
  return stats;
}

/* ============================================================================
 * BOOTSTRAP & DASHBOARD API
 * ============================================================================ */

function getBootstrapData(token) {
  const session = requireSession_(token);
  ensureSystemInitialized_({ skipSeed: false });
  return getBootstrapDataInternal_(session);
}

function sanitizeDesaRow_(d) {
  if (!d) return null;
  return {
    id_desa: d.id_desa,
    nama_desa: d.nama_desa,
    folder_id: d.folder_id,
    folder_url: d.folder_url,
    tahun_aktif: d.tahun_aktif,
    status: d.status,
    kode_akses_updated_at: d.kode_akses_updated_at || ''
  };
}

function getBootstrapDataInternal_(session) {
  const props = PropertiesService.getScriptProperties();
  const ss = getDb_();
  const rootFolder = getOrCreateRootFolder_();
  const regFolder = getOrCreateRegulasiFolder_();

  const isDesa = session && session.role === 'DESA';
  const rawDesaRows = readAllRows_(SHEET_NAMES.DESA, ss);
  const rawEvalRows = readAllRows_(SHEET_NAMES.EVALUASI, ss);
  const allDocs = readAllRows_(SHEET_NAMES.DOKUMEN_CHECKLIST, ss);
  const allPen = readAllRows_(SHEET_NAMES.PENILAIAN_ITEM, ss);
  const allKesimpulan = readAllRows_(SHEET_NAMES.KESIMPULAN, ss);
  const allLogs = readAllRows_(SHEET_NAMES.AUDIT_LOG, ss);

  // Scoping data ketat: Operator Desa hanya melihat data desanya sendiri!
  const desaRows = (isDesa ? rawDesaRows.filter(d => d.id_desa === session.id_desa) : rawDesaRows).map(sanitizeDesaRow_);
  const evalRows = isDesa ? rawEvalRows.filter(e => e.id_desa === session.id_desa) : rawEvalRows;
  const allowedEvalIds = {};
  evalRows.forEach(e => { allowedEvalIds[e.id_evaluasi] = true; });

  const enrichedEvals = evalRows.map(ev => {
    const docs = allDocs.filter(d => d.id_evaluasi === ev.id_evaluasi);
    const pens = allPen.filter(p => p.id_evaluasi === ev.id_evaluasi);
    const stats = computeCompletenessStats_(docs, pens, ev.jenis);
    const schedule = computeScheduleMetrics_(ev, stats.status_kelengkapan === 'Lengkap');
    const kesimpulan = allKesimpulan.find(k => k.id_evaluasi === ev.id_evaluasi) || null;
    return Object.assign({}, ev, {
      stats: stats,
      schedule: schedule,
      hasil_evaluasi: kesimpulan ? kesimpulan.hasil_evaluasi : ''
    });
  }).sort((a, b) => String(b.tanggal_terima_dokumen || '').localeCompare(String(a.tanggal_terima_dokumen || '')));

  const regulasiTim = allDocs
    .filter(d => d.id_evaluasi === CONFIG.REPO_TIM_ID)
    .map(d => Object.assign({}, d, { riwayat_revisi: parseJsonSafe_(d.riwayat_revisi_json, []) }));

  const filteredLogs = isDesa
    ? allLogs.filter(l => allowedEvalIds[l.id_evaluasi])
    : allLogs;

  const summary = {
    total_desa: desaRows.length,
    total_evaluasi: enrichedEvals.length,
    lengkap_count: enrichedEvals.filter(e => e.stats.status_kelengkapan === 'Lengkap').length,
    belum_lengkap_count: enrichedEvals.filter(e => e.stats.status_kelengkapan !== 'Lengkap').length,
    menunggu_evaluasi_count: enrichedEvals.filter(e => e.status_evaluasi === 'Menunggu Evaluasi' || e.status_evaluasi === 'Perbaikan Diajukan').length,
    disetujui_count: enrichedEvals.filter(e => e.status_evaluasi === 'Disetujui Camat').length,
    perlu_perbaikan_count: enrichedEvals.filter(e => e.status_evaluasi === 'Perlu Perbaikan').length,
    draft_count: enrichedEvals.filter(e => e.status_evaluasi === 'Draft' || e.status_evaluasi === 'Draft Desa').length,
    terlambat_bpd_count: enrichedEvals.filter(e => e.schedule.terlambat_bpd).length,
    rata_persen_pdf: enrichedEvals.length > 0
      ? Math.round(enrichedEvals.reduce((acc, e) => acc + e.stats.persen_pdf, 0) / enrichedEvals.length)
      : 0,
    regulasi_terunggah: regulasiTim.filter(r => Boolean(r.pdf_file_id)).length,
    regulasi_total: regulasiTim.length
  };

  return {
    system: {
      app_title: CONFIG.APP_TITLE,
      spreadsheet_id: isDesa ? '' : ss.getId(),
      spreadsheet_url: isDesa ? '' : ss.getUrl(),
      root_folder_id: isDesa ? '' : rootFolder.getId(),
      root_folder_url: isDesa ? '' : rootFolder.getUrl(),
      regulasi_folder_id: isDesa ? '' : regFolder.getId(),
      regulasi_folder_url: regFolder.getUrl(),
      max_pdf_bytes: CONFIG.MAX_PDF_BYTES,
      initialized_at: props.getProperty(CONFIG.PROP_KEYS.INITIALIZED_AT) || '',
      actor_default: session ? session.actor : getActorName_(),
      kecamatan_pin_is_default: isDesa ? false : (props.getProperty(CONFIG.PROP_KEYS.KECAMATAN_PIN_DEFAULT) === '1')
    },
    session: session || null,
    teamSettings: getTeamSettings_(),
    summary: summary,
    desa: desaRows,
    evaluasi: enrichedEvals,
    regulasiTim: regulasiTim,
    recentLogs: filteredLogs.slice(-40).reverse()
  };
}

function parseJsonSafe_(str, fallback) {
  try {
    return str ? JSON.parse(str) : fallback;
  } catch (e) {
    return fallback;
  }
}

/* ============================================================================
 * DESA & EVALUASI CRUD
 * ============================================================================ */

function createDesa(payload, token) {
  const session = requireSession_(token, 'KECAMATAN');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const namaDesa = String(payload.nama_desa || '').trim();
    const tahunAktif = String(payload.tahun_aktif || new Date().getFullYear()).trim();
    const jenisAwal = String(payload.jenis_awal || 'APBDes').trim();
    const buatEvaluasi = Boolean(payload.buat_evaluasi);
    const kodeAkses = String(payload.kode_akses || CONFIG.DEFAULT_DESA_PIN).trim();

    if (!namaDesa) throw new Error('Nama desa wajib diisi.');
    if (kodeAkses.length < 6) throw new Error('Kode akses login desa minimal 6 karakter.');
    const ss = getDb_();
    const existing = readAllRows_(SHEET_NAMES.DESA, ss);
    const dup = existing.find(d => String(d.nama_desa).toLowerCase() === namaDesa.toLowerCase());
    if (dup) throw new Error(`Desa "${namaDesa}" sudah terdaftar di sistem.`);

    const bundle = createEvalFolderBundle_(namaDesa, tahunAktif, jenisAwal);
    const idDesa = generateId_('DESA');

    const desaObj = {
      id_desa: idDesa,
      nama_desa: namaDesa,
      folder_id: bundle.folder_id,
      folder_url: bundle.folder_url,
      tahun_aktif: tahunAktif,
      status: String(payload.status || 'Aktif'),
      kode_akses_hash: hashPin_(kodeAkses),
      kode_akses_updated_at: formatDateTimeNow_()
    };
    appendRowObj_(SHEET_NAMES.DESA, desaObj, ss);
    writeAuditLog_(session.actor, 'TAMBAH_DESA', '', `Menambahkan ${namaDesa} & auto-create folder Drive ${bundle.folderName}.`, ss);

    let createdEval = null;
    if (buatEvaluasi) {
      createdEval = createEvaluasiInternal_({
        id_desa: idDesa,
        jenis: jenisAwal,
        tahun_anggaran: tahunAktif,
        tanggal_sepakat_bpd: payload.tanggal_sepakat_bpd || '',
        tanggal_terima_dokumen: payload.tanggal_terima_dokumen || formatDateValue_(new Date()),
        catatan_umum: payload.catatan_umum || '',
        status_evaluasi: 'Draft Desa'
      }, session.actor, ss, bundle);
    }

    return { ok: true, desa: sanitizeDesaRow_(desaObj), evaluasi: createdEval, data: getBootstrapDataInternal_(session) };
  } finally {
    lock.releaseLock();
  }
}

function updateDesa(payload, token) {
  const session = requireSession_(token, 'KECAMATAN');
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const idDesa = String(payload.id_desa || '').trim();
    if (!idDesa) throw new Error('ID Desa tidak valid.');
    const ss = getDb_();
    const ok = updateRowById_(SHEET_NAMES.DESA, 'id_desa', idDesa, {
      nama_desa: String(payload.nama_desa || '').trim(),
      tahun_aktif: String(payload.tahun_aktif || '').trim(),
      status: String(payload.status || 'Aktif')
    }, ss);
    if (!ok) throw new Error('Data desa tidak ditemukan.');
    writeAuditLog_(session.actor, 'UPDATE_DESA', '', `Pembaruan data desa ${payload.nama_desa} (${idDesa}).`, ss);
    return { ok: true, data: getBootstrapDataInternal_(session) };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Helper hapus massal baris sheet secara cepat (1x read + 1x write) tanpa
 * deleteRow() berulang yang lambat di Google Apps Script.
 */
function deleteRowsMatching_(sheetName, colName, valuesSet, existingSs) {
  const ss = existingSs || getDb_();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return 0;
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return 0;

  const allValues = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  const headers = allValues[0].map(String);
  const colIdx = headers.indexOf(colName);
  if (colIdx === -1) return 0;

  const kept = [];
  let deleted = 0;
  for (let i = 1; i < allValues.length; i++) {
    const val = String(allValues[i][colIdx] || '');
    if (valuesSet[val]) {
      deleted++;
    } else {
      kept.push(allValues[i]);
    }
  }

  if (deleted > 0) {
    sheet.getRange(2, 1, lastRow - 1, lastCol).clearContent();
    if (kept.length > 0) {
      sheet.getRange(2, 1, kept.length, lastCol).setValues(kept);
    }
  }
  return deleted;
}

function trashFolderSafe_(folderId) {
  if (!folderId) return false;
  const props = PropertiesService.getScriptProperties();
  const protectedIds = [
    props.getProperty(CONFIG.PROP_KEYS.ROOT_FOLDER_ID),
    props.getProperty(CONFIG.PROP_KEYS.REGULASI_FOLDER_ID),
    props.getProperty(CONFIG.PROP_KEYS.TEMP_FOLDER_ID)
  ];
  if (protectedIds.indexOf(String(folderId)) !== -1) return false;
  try {
    const f = DriveApp.getFolderById(folderId);
    if (!f.isTrashed()) {
      f.setTrashed(true);
      return true;
    }
  } catch (e) { /* folder sudah hilang atau tidak ada akses */ }
  return false;
}

/**
 * Hapus 1 sesi evaluasi beserta seluruh checklist, lembar kerja & kesimpulan
 * (KHUSUS Tim Evaluasi Kecamatan). Karena Desa membaca database yang sama,
 * data langsung hilang juga pada portal Operator Desa.
 */
function deleteEvaluasi(idEvaluasi, token) {
  const session = requireSession_(token, 'KECAMATAN');
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const idEval = String(idEvaluasi || '').trim();
    if (!idEval) throw new Error('ID Evaluasi tidak valid.');
    const ss = getDb_();
    const evalRow = findRowById_(SHEET_NAMES.EVALUASI, 'id_evaluasi', idEval, ss);
    if (!evalRow) throw new Error('Data evaluasi tidak ditemukan atau sudah dihapus.');

    const evalSet = {};
    evalSet[idEval] = true;

    const delEval = deleteRowsMatching_(SHEET_NAMES.EVALUASI, 'id_evaluasi', evalSet, ss);
    const delChk = deleteRowsMatching_(SHEET_NAMES.DOKUMEN_CHECKLIST, 'id_evaluasi', evalSet, ss);
    const delPen = deleteRowsMatching_(SHEET_NAMES.PENILAIAN_ITEM, 'id_evaluasi', evalSet, ss);
    const delKes = deleteRowsMatching_(SHEET_NAMES.KESIMPULAN, 'id_evaluasi', evalSet, ss);

    // Pindahkan folder Drive evaluasi ke Trash hanya bila tidak dipakai baris lain
    let folderTrashed = false;
    if (evalRow.folder_eval_id) {
      const otherEvals = readAllRows_(SHEET_NAMES.EVALUASI, ss);
      const otherDesas = readAllRows_(SHEET_NAMES.DESA, ss);
      const stillUsed = otherEvals.some(e => e.folder_eval_id === evalRow.folder_eval_id) ||
                        otherDesas.some(d => d.folder_id === evalRow.folder_eval_id);
      if (!stillUsed) {
        folderTrashed = trashFolderSafe_(evalRow.folder_eval_id);
      }
    }

    writeAuditLog_(
      session.actor,
      'HAPUS_EVALUASI',
      idEval,
      `Menghapus evaluasi ${evalRow.nama_desa} (${evalRow.jenis} TA ${evalRow.tahun_anggaran}). Cascade: ${delChk} checklist, ${delPen} penilaian, ${delKes} kesimpulan.${folderTrashed ? ' Folder Drive dipindahkan ke Sampah.' : ''}`,
      ss
    );

    return {
      ok: true,
      deleted_id: idEval,
      deleted_label: `${evalRow.nama_desa} (${evalRow.jenis} TA ${evalRow.tahun_anggaran})`,
      stats: { eval: delEval, checklist: delChk, penilaian: delPen, kesimpulan: delKes, folderTrashed: folderTrashed },
      data: getBootstrapDataInternal_(session)
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Hapus Master Desa beserta SELURUH sesi evaluasi, checklist, lembar kerja,
 * kesimpulan, dan folder Drive terkait (KHUSUS Tim Evaluasi Kecamatan).
 */
function deleteDesa(idDesa, token) {
  const session = requireSession_(token, 'KECAMATAN');
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const cleanId = String(idDesa || '').trim();
    if (!cleanId) throw new Error('ID Desa tidak valid.');
    const ss = getDb_();
    const desaRow = findRowById_(SHEET_NAMES.DESA, 'id_desa', cleanId, ss);
    if (!desaRow) throw new Error('Data desa tidak ditemukan atau sudah dihapus.');

    const evalRows = readAllRows_(SHEET_NAMES.EVALUASI, ss).filter(e => e.id_desa === cleanId);
    const evalSet = {};
    const folderIdsToTrash = {};
    if (desaRow.folder_id) folderIdsToTrash[desaRow.folder_id] = true;
    evalRows.forEach(e => {
      evalSet[e.id_evaluasi] = true;
      if (e.folder_eval_id) folderIdsToTrash[e.folder_eval_id] = true;
    });

    const desaSet = {};
    desaSet[cleanId] = true;

    const delDesa = deleteRowsMatching_(SHEET_NAMES.DESA, 'id_desa', desaSet, ss);
    const delEval = evalRows.length > 0 ? deleteRowsMatching_(SHEET_NAMES.EVALUASI, 'id_evaluasi', evalSet, ss) : 0;
    const delChk = evalRows.length > 0 ? deleteRowsMatching_(SHEET_NAMES.DOKUMEN_CHECKLIST, 'id_evaluasi', evalSet, ss) : 0;
    const delPen = evalRows.length > 0 ? deleteRowsMatching_(SHEET_NAMES.PENILAIAN_ITEM, 'id_evaluasi', evalSet, ss) : 0;
    const delKes = evalRows.length > 0 ? deleteRowsMatching_(SHEET_NAMES.KESIMPULAN, 'id_evaluasi', evalSet, ss) : 0;

    let trashedCount = 0;
    Object.keys(folderIdsToTrash).forEach(fid => {
      if (trashFolderSafe_(fid)) trashedCount++;
    });

    writeAuditLog_(
      session.actor,
      'HAPUS_DESA',
      '',
      `Menghapus desa ${desaRow.nama_desa} (${cleanId}) beserta ${delEval} evaluasi, ${delChk} checklist, ${delPen} penilaian, ${delKes} kesimpulan, dan ${trashedCount} folder Drive dipindahkan ke Sampah.`,
      ss
    );

    return {
      ok: true,
      deleted_id: cleanId,
      deleted_label: desaRow.nama_desa,
      stats: { desa: delDesa, evaluasi: delEval, checklist: delChk, penilaian: delPen, kesimpulan: delKes, foldersTrashed: trashedCount },
      data: getBootstrapDataInternal_(session)
    };
  } finally {
    lock.releaseLock();
  }
}

function createEvaluasiInternal_(payload, actor, ss, existingBundle) {
  const desa = findRowById_(SHEET_NAMES.DESA, 'id_desa', payload.id_desa, ss);
  if (!desa) throw new Error('Desa tidak ditemukan.');
  const jenis = String(payload.jenis || 'APBDes').trim();
  const tahun = String(payload.tahun_anggaran || desa.tahun_aktif || new Date().getFullYear()).trim();
  const team = getTeamSettings_();

  const bundle = existingBundle || createEvalFolderBundle_(desa.nama_desa, tahun, jenis);
  const idEval = generateId_('EVAL');
  const today = formatDateValue_(new Date());

  const evalObj = {
    id_evaluasi: idEval,
    id_desa: desa.id_desa,
    nama_desa: desa.nama_desa,
    jenis: jenis,
    tahun_anggaran: tahun,
    tanggal_terima_dokumen: payload.tanggal_terima_dokumen || today,
    tanggal_sepakat_bpd: payload.tanggal_sepakat_bpd || '',
    batas_waktu_hari: CONFIG.DEFAULT_EVAL_WORKING_DAYS,
    status_kelengkapan: 'Belum Lengkap',
    status_evaluasi: payload.status_evaluasi || 'Draft Desa',
    ketua_tim: payload.ketua_tim || team.ketua_tim,
    sekretaris_tim: payload.sekretaris_tim || team.sekretaris_tim,
    anggota_tim: payload.anggota_tim || team.anggota_tim,
    tanggal_evaluasi: payload.tanggal_evaluasi || today,
    catatan_umum: payload.catatan_umum || '',
    folder_eval_id: bundle.folder_id,
    folder_eval_url: bundle.folder_url,
    tanggal_lengkap_dokumen: '',
    submitted_at: '',
    submitted_by: '',
    revision_count: 0,
    returned_at: '',
    catatan_revisi_desa: ''
  };
  appendRowObj_(SHEET_NAMES.EVALUASI, evalObj, ss);
  createChecklistRowsForEval_(idEval, ss, null);
  createPenilaianRowsForEval_(idEval, ss, null);

  appendRowObj_(SHEET_NAMES.KESIMPULAN, {
    id_evaluasi: idEval,
    kesimpulan_admin_legalitas: '',
    kesimpulan_kebijakan_struktur: '',
    narasi_tahap_1: buildDefaultNarasiTahap1_(desa.nama_desa, jenis, tahun),
    hasil_evaluasi: '',
    tanggal_evaluasi: today,
    nama_ketua_tim: evalObj.ketua_tim,
    jabatan_ketua_tim: team.jabatan_ketua,
    tanda_tangan_ref: ''
  }, ss);

  writeAuditLog_(actor, 'BUAT_EVALUASI', idEval,
    `Membuat evaluasi ${jenis} TA ${tahun} untuk ${desa.nama_desa} (folder: ${bundle.folderName}).`, ss);
  return evalObj;
}

function createEvaluasi(payload, token) {
  const session = requireSession_(token);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const safePayload = Object.assign({}, payload);
    if (session.role === 'DESA') {
      safePayload.id_desa = session.id_desa; // Desa hanya boleh membuat usulan untuk desanya sendiri
      safePayload.status_evaluasi = 'Draft Desa';
    }
    const ss = getDb_();
    const evalObj = createEvaluasiInternal_(safePayload, session.actor, ss, null);
    return {
      ok: true,
      evaluasi: evalObj,
      data: getBootstrapDataInternal_(session)
    };
  } finally {
    lock.releaseLock();
  }
}

function submitEvaluasiByDesa(idEvaluasi, payload, token) {
  const session = requireSession_(token);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = getDb_();
    const evalRow = findRowById_(SHEET_NAMES.EVALUASI, 'id_evaluasi', idEvaluasi, ss);
    if (!evalRow) throw new Error('Data evaluasi tidak ditemukan.');
    if (session.role === 'DESA' && evalRow.id_desa !== session.id_desa) {
      throw new Error('Akses ditolak! Anda tidak berhak mengirim pengajuan desa lain.');
    }
    if (!isDesaEditableStatus_(evalRow.status_evaluasi)) {
      throw new Error(`Pengajuan tidak dapat dikirim ulang pada status "${evalRow.status_evaluasi}".`);
    }

    const tglBpd = String((payload && payload.tanggal_sepakat_bpd) || evalRow.tanggal_sepakat_bpd || '').trim();
    if (!tglBpd) {
      throw new Error('Tanggal Sepakat BPD wajib diisi sebelum mengirim pengajuan ke Kecamatan.');
    }
    const today = formatDateValue_(new Date());
    const tglKirim = String((payload && payload.tanggal_terima_dokumen) || evalRow.tanggal_terima_dokumen || today).trim();
    const catatanDesa = String((payload && payload.catatan_revisi_desa) || '').trim();

    const isResubmit = evalRow.status_evaluasi === 'Perlu Perbaikan';
    const nextStatus = isResubmit ? 'Perbaikan Diajukan' : 'Menunggu Evaluasi';
    const nextRevCount = Number(evalRow.revision_count || 0) + (isResubmit ? 1 : 0);

    const docs = readAllRows_(SHEET_NAMES.DOKUMEN_CHECKLIST, ss).filter(d => d.id_evaluasi === idEvaluasi);
    const pens = readAllRows_(SHEET_NAMES.PENILAIAN_ITEM, ss).filter(p => p.id_evaluasi === idEvaluasi);
    const stats = computeCompletenessStats_(docs, pens, evalRow.jenis);

    updateRowById_(SHEET_NAMES.EVALUASI, 'id_evaluasi', idEvaluasi, {
      status_evaluasi: nextStatus,
      status_kelengkapan: stats.status_kelengkapan,
      tanggal_sepakat_bpd: tglBpd,
      tanggal_terima_dokumen: tglKirim,
      submitted_at: formatDateTimeNow_(),
      submitted_by: session.actor,
      revision_count: nextRevCount,
      catatan_revisi_desa: catatanDesa
    }, ss);

    writeAuditLog_(
      session.actor,
      isResubmit ? 'KIRIM_PERBAIKAN_DESA' : 'KIRIM_PENGAJUAN_DESA',
      idEvaluasi,
      `${evalRow.nama_desa} mengirim ${isResubmit ? 'perbaikan (revisi #' + nextRevCount + ')' : 'pengajuan awal'} ke Kecamatan. Kelengkapan PDF: ${stats.persen_pdf}% (${stats.status_kelengkapan}).${catatanDesa ? ' Catatan: ' + catatanDesa : ''}`,
      ss
    );

    return {
      ok: true,
      detail: getEvaluasiDetailInternal_(idEvaluasi, session),
      data: getBootstrapDataInternal_(session)
    };
  } finally {
    lock.releaseLock();
  }
}

function returnEvaluasiToDesa(idEvaluasi, catatanPerbaikan, token) {
  const session = requireSession_(token, 'KECAMATAN');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = getDb_();
    const evalRow = findRowById_(SHEET_NAMES.EVALUASI, 'id_evaluasi', idEvaluasi, ss);
    if (!evalRow) throw new Error('Data evaluasi tidak ditemukan.');
    if (evalRow.status_evaluasi === 'Disetujui Camat') {
      throw new Error('Evaluasi yang sudah disetujui Camat tidak dapat dikembalikan.');
    }

    const catatan = String(catatanPerbaikan || '').trim();
    if (catatan.length < 5) {
      throw new Error('Tuliskan catatan perbaikan singkat (minimal 5 karakter) agar desa mengetahui hal yang harus diperbaiki.');
    }

    updateRowById_(SHEET_NAMES.EVALUASI, 'id_evaluasi', idEvaluasi, {
      status_evaluasi: 'Perlu Perbaikan',
      returned_at: formatDateTimeNow_(),
      catatan_umum: catatan
    }, ss);

    const existingKes = findRowById_(SHEET_NAMES.KESIMPULAN, 'id_evaluasi', idEvaluasi, ss);
    if (existingKes) {
      updateRowById_(SHEET_NAMES.KESIMPULAN, 'id_evaluasi', idEvaluasi, {
        hasil_evaluasi: 'Untuk Diperbaiki Desa'
      }, ss);
    }

    writeAuditLog_(session.actor, 'KEMBALIKAN_KE_DESA', idEvaluasi,
      `Evaluasi dikembalikan ke ${evalRow.nama_desa} untuk perbaikan. Catatan: ${catatan}`, ss);

    return {
      ok: true,
      detail: getEvaluasiDetailInternal_(idEvaluasi, session),
      data: getBootstrapDataInternal_(session)
    };
  } finally {
    lock.releaseLock();
  }
}

function getEvaluasiDetail(idEvaluasi, token) {
  const session = requireSession_(token);
  return getEvaluasiDetailInternal_(idEvaluasi, session);
}

function getEvaluasiDetailInternal_(idEvaluasi, session) {
  const ss = getDb_();
  const evalRow = findRowById_(SHEET_NAMES.EVALUASI, 'id_evaluasi', idEvaluasi, ss);
  if (!evalRow) throw new Error('Data evaluasi tidak ditemukan.');
  if (session && session.role === 'DESA' && evalRow.id_desa !== session.id_desa) {
    throw new Error('Akses ditolak! Anda hanya dapat membuka data evaluasi desa sendiri.');
  }

  const desa = sanitizeDesaRow_(findRowById_(SHEET_NAMES.DESA, 'id_desa', evalRow.id_desa, ss));
  const checklist = readAllRows_(SHEET_NAMES.DOKUMEN_CHECKLIST, ss)
    .filter(d => d.id_evaluasi === idEvaluasi)
    .map(d => enrichChecklistRow_(d, evalRow.jenis));

  const penilaian = readAllRows_(SHEET_NAMES.PENILAIAN_ITEM, ss)
    .filter(p => p.id_evaluasi === idEvaluasi)
    .map(p => enrichPenilaianRow_(p, evalRow.jenis));

  let kesimpulan = findRowById_(SHEET_NAMES.KESIMPULAN, 'id_evaluasi', idEvaluasi, ss);
  if (!kesimpulan) {
    const team = getTeamSettings_();
    kesimpulan = {
      id_evaluasi: idEvaluasi,
      kesimpulan_admin_legalitas: '',
      kesimpulan_kebijakan_struktur: '',
      narasi_tahap_1: buildDefaultNarasiTahap1_(evalRow.nama_desa, evalRow.jenis, evalRow.tahun_anggaran),
      hasil_evaluasi: '',
      tanggal_evaluasi: evalRow.tanggal_evaluasi || formatDateValue_(new Date()),
      nama_ketua_tim: evalRow.ketua_tim || team.ketua_tim,
      jabatan_ketua_tim: team.jabatan_ketua,
      tanda_tangan_ref: ''
    };
  }

  const stats = computeCompletenessStats_(checklist, penilaian, evalRow.jenis);
  const schedule = computeScheduleMetrics_(evalRow, stats.status_kelengkapan === 'Lengkap');
  const logs = readAllRows_(SHEET_NAMES.AUDIT_LOG, ss)
    .filter(l => l.id_evaluasi === idEvaluasi)
    .reverse()
    .slice(0, 60);

  return {
    evaluasi: Object.assign({}, evalRow, {
      stats: stats,
      schedule: schedule,
      desa_can_edit: isDesaEditableStatus_(evalRow.status_evaluasi)
    }),
    desa: desa,
    checklist: checklist,
    penilaian: penilaian,
    kesimpulan: kesimpulan,
    logs: logs,
    teamSettings: getTeamSettings_()
  };
}

function updateEvaluasiMeta(payload, token) {
  const session = requireSession_(token);
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const idEval = String(payload.id_evaluasi || '').trim();
    const ss = getDb_();
    const existing = findRowById_(SHEET_NAMES.EVALUASI, 'id_evaluasi', idEval, ss);
    if (!existing) throw new Error('Evaluasi tidak ditemukan.');

    const isDesa = session.role === 'DESA';
    if (isDesa) {
      if (existing.id_desa !== session.id_desa) {
        throw new Error('Akses ditolak! Anda tidak berhak mengubah evaluasi desa lain.');
      }
      if (!isDesaEditableStatus_(existing.status_evaluasi)) {
        throw new Error(`Dokumen terkunci pada status "${existing.status_evaluasi}". Tunggu hasil evaluasi Kecamatan atau pengembalian perbaikan.`);
      }
    }

    if (!isDesa && payload.status_evaluasi === 'Disetujui Camat') {
      const docs = readAllRows_(SHEET_NAMES.DOKUMEN_CHECKLIST, ss).filter(d => d.id_evaluasi === idEval);
      const pens = readAllRows_(SHEET_NAMES.PENILAIAN_ITEM, ss).filter(p => p.id_evaluasi === idEval);
      const stats = computeCompletenessStats_(docs, pens, existing.jenis);
      if (!stats.can_approve) {
        throw new Error(
          `Finalisasi dikunci! Masih terdapat ${stats.missing_items.length} PDF wajib belum terverifikasi dan ${stats.unassessed_items.length} butir penilaian belum diisi Ya/Tidak.`
        );
      }
    }

    const patch = {
      jenis: payload.jenis !== undefined ? String(payload.jenis) : existing.jenis,
      tahun_anggaran: payload.tahun_anggaran !== undefined ? String(payload.tahun_anggaran) : existing.tahun_anggaran,
      tanggal_terima_dokumen: payload.tanggal_terima_dokumen !== undefined ? String(payload.tanggal_terima_dokumen) : existing.tanggal_terima_dokumen,
      tanggal_sepakat_bpd: payload.tanggal_sepakat_bpd !== undefined ? String(payload.tanggal_sepakat_bpd) : existing.tanggal_sepakat_bpd,
      tanggal_evaluasi: (!isDesa && payload.tanggal_evaluasi !== undefined) ? String(payload.tanggal_evaluasi) : existing.tanggal_evaluasi,
      ketua_tim: (!isDesa && payload.ketua_tim !== undefined) ? String(payload.ketua_tim) : existing.ketua_tim,
      sekretaris_tim: (!isDesa && payload.sekretaris_tim !== undefined) ? String(payload.sekretaris_tim) : existing.sekretaris_tim,
      anggota_tim: (!isDesa && payload.anggota_tim !== undefined) ? String(payload.anggota_tim) : existing.anggota_tim,
      catatan_umum: payload.catatan_umum !== undefined ? String(payload.catatan_umum) : existing.catatan_umum,
      status_evaluasi: (!isDesa && payload.status_evaluasi !== undefined) ? String(payload.status_evaluasi) : existing.status_evaluasi
    };

    updateRowById_(SHEET_NAMES.EVALUASI, 'id_evaluasi', idEval, patch, ss);
    writeAuditLog_(session.actor, 'UPDATE_META_EVALUASI', idEval,
      `Update metadata evaluasi (Tgl BPD: ${patch.tanggal_sepakat_bpd || '-'}, Tgl Terima: ${patch.tanggal_terima_dokumen || '-'}, Status: ${patch.status_evaluasi}).`, ss);

    return { ok: true, detail: getEvaluasiDetailInternal_(idEval, session) };
  } finally {
    lock.releaseLock();
  }
}

function saveChecklistItem(payload, token) {
  const session = requireSession_(token);
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const idDoc = String(payload.id_eval_doc || '').trim();
    const ss = getDb_();
    const row = findRowById_(SHEET_NAMES.DOKUMEN_CHECKLIST, 'id_eval_doc', idDoc, ss);
    if (!row) throw new Error('Item checklist tidak ditemukan.');

    if (session.role === 'DESA') {
      if (row.id_evaluasi === CONFIG.REPO_TIM_ID || row.kategori === 'Penunjang_Tim') {
        throw new Error('Akses ditolak! Repositori regulasi hanya dikelola oleh Tim Evaluasi Kecamatan.');
      }
      const ev = findRowById_(SHEET_NAMES.EVALUASI, 'id_evaluasi', row.id_evaluasi, ss);
      if (!ev || ev.id_desa !== session.id_desa) {
        throw new Error('Akses ditolak! Dokumen bukan milik desa Anda.');
      }
      if (!isDesaEditableStatus_(ev.status_evaluasi)) {
        throw new Error(`Dokumen terkunci pada status "${ev.status_evaluasi}".`);
      }
    }

    updateRowById_(SHEET_NAMES.DOKUMEN_CHECKLIST, 'id_eval_doc', idDoc, {
      nomor_dokumen: String(payload.nomor_dokumen || '').trim(),
      tanggal_dokumen: String(payload.tanggal_dokumen || '').trim(),
      lampiran_lengkap: String(payload.lampiran_lengkap || (row.pdf_file_id ? 'Ya' : 'Belum')),
      catatan: String(payload.catatan || '').trim()
    }, ss);

    if (row.id_evaluasi !== CONFIG.REPO_TIM_ID) {
      recalcAndPersistEvalCompleteness_(row.id_evaluasi, ss);
    }
    writeAuditLog_(session.actor, 'UPDATE_CHECKLIST', row.id_evaluasi === CONFIG.REPO_TIM_ID ? '' : row.id_evaluasi,
      `Update dokumen ${row.kode_item} (${row.nama_dokumen}). Nomor: ${payload.nomor_dokumen || '-'}.`, ss);

    return {
      ok: true,
      detail: row.id_evaluasi !== CONFIG.REPO_TIM_ID ? getEvaluasiDetailInternal_(row.id_evaluasi, session) : null,
      regulasiTim: row.id_evaluasi === CONFIG.REPO_TIM_ID ? getBootstrapDataInternal_(session).regulasiTim : null
    };
  } finally {
    lock.releaseLock();
  }
}

function savePenilaianItem(payload, token) {
  const session = requireSession_(token);
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const idPen = String(payload.id_penilaian || '').trim();
    const ss = getDb_();
    const row = findRowById_(SHEET_NAMES.PENILAIAN_ITEM, 'id_penilaian', idPen, ss);
    if (!row) throw new Error('Butir penilaian tidak ditemukan.');

    const ev = findRowById_(SHEET_NAMES.EVALUASI, 'id_evaluasi', row.id_evaluasi, ss);
    const isDesa = session.role === 'DESA';
    if (isDesa) {
      if (!ev || ev.id_desa !== session.id_desa) {
        throw new Error('Akses ditolak! Butir ini bukan milik desa Anda.');
      }
      if (!isDesaEditableStatus_(ev.status_evaluasi)) {
        throw new Error(`Dokumen terkunci pada status "${ev.status_evaluasi}".`);
      }
    }

    const patch = {
      keterangan: String(payload.keterangan || '').trim()
    };
    if (!isDesa) {
      const kes = String(payload.kesesuaian || '').trim();
      if (kes && kes !== 'Ya' && kes !== 'Tidak') {
        throw new Error('Nilai kesesuaian hanya boleh "Ya", "Tidak", atau kosong.');
      }
      patch.kesesuaian = kes;
    }

    updateRowById_(SHEET_NAMES.PENILAIAN_ITEM, 'id_penilaian', idPen, patch, ss);
    recalcAndPersistEvalCompleteness_(row.id_evaluasi, ss);
    writeAuditLog_(session.actor, isDesa ? 'UPDATE_KETERANGAN_DESA' : 'UPDATE_PENILAIAN', row.id_evaluasi,
      isDesa
        ? `Desa memperbarui keterangan bukti verifikasi ${row.kode}.`
        : `Update penilaian ${row.kode}: ${patch.kesesuaian || 'Belum dipilih'}.`, ss);

    return { ok: true, detail: getEvaluasiDetailInternal_(row.id_evaluasi, session) };
  } finally {
    lock.releaseLock();
  }
}

function savePenilaianBatch(idEvaluasi, items, token) {
  const session = requireSession_(token);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = getDb_();
    const ev = findRowById_(SHEET_NAMES.EVALUASI, 'id_evaluasi', idEvaluasi, ss);
    if (!ev) throw new Error('Data evaluasi tidak ditemukan.');
    const isDesa = session.role === 'DESA';
    if (isDesa) {
      if (ev.id_desa !== session.id_desa) {
        throw new Error('Akses ditolak! Evaluasi ini bukan milik desa Anda.');
      }
      if (!isDesaEditableStatus_(ev.status_evaluasi)) {
        throw new Error(`Lembar kerja terkunci untuk desa pada status "${ev.status_evaluasi}".`);
      }
    }

    const sheet = ss.getSheetByName(SHEET_NAMES.PENILAIAN_ITEM);
    const lastRow = sheet.getLastRow();
    const lastCol = sheet.getLastColumn();
    if (lastRow < 2) throw new Error('Data penilaian kosong.');

    const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
    const idIdx = headers.indexOf('id_penilaian');
    const evalIdx = headers.indexOf('id_evaluasi');
    const kesIdx = headers.indexOf('kesesuaian');
    const ketIdx = headers.indexOf('keterangan');
    const data = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();

    const map = {};
    (items || []).forEach(it => { map[String(it.id_penilaian)] = it; });

    let changed = 0;
    for (let i = 0; i < data.length; i++) {
      if (String(data[i][evalIdx]) !== String(idEvaluasi)) continue;
      const id = String(data[i][idIdx]);
      if (map[id]) {
        // PENTING: Hanya Kecamatan yang boleh mengubah nilai kesesuaian Ya/Tidak!
        if (!isDesa) {
          const kes = String(map[id].kesesuaian || '').trim();
          if (kes === '' || kes === 'Ya' || kes === 'Tidak') {
            data[i][kesIdx] = kes;
          }
        }
        if (map[id].keterangan !== undefined) {
          data[i][ketIdx] = String(map[id].keterangan || '').trim();
        }
        changed++;
      }
    }
    if (changed > 0) {
      sheet.getRange(2, 1, data.length, lastCol).setValues(data);
    }
    recalcAndPersistEvalCompleteness_(idEvaluasi, ss);
    writeAuditLog_(session.actor, isDesa ? 'SIMPAN_KETERANGAN_DESA' : 'SIMPAN_BATCH_PENILAIAN', idEvaluasi,
      isDesa
        ? `Desa menyimpan ${changed} catatan/keterangan bukti verifikasi.`
        : `Tim Kecamatan menyimpan ${changed} butir penilaian Lembar Kerja.`, ss);

    return { ok: true, detail: getEvaluasiDetailInternal_(idEvaluasi, session) };
  } finally {
    lock.releaseLock();
  }
}

function saveExceptionReason(payload, token) {
  const session = requireSession_(token, 'KECAMATAN');
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const type = String(payload.target_type || '').trim(); // 'checklist' | 'penilaian'
    const targetId = String(payload.target_id || '').trim();
    const alasan = String(payload.alasan || '').trim();

    if (alasan.length > 0 && alasan.length < 10) {
      throw new Error('Alasan pengecualian resmi minimal 10 karakter agar dapat diaudit.');
    }

    const ss = getDb_();
    let idEvaluasi = '';
    let itemCode = '';
    if (type === 'checklist') {
      const row = findRowById_(SHEET_NAMES.DOKUMEN_CHECKLIST, 'id_eval_doc', targetId, ss);
      if (!row) throw new Error('Item checklist tidak ditemukan.');
      idEvaluasi = row.id_evaluasi;
      itemCode = row.kode_item;
      updateRowById_(SHEET_NAMES.DOKUMEN_CHECKLIST, 'id_eval_doc', targetId, {
        pengecualian_alasan: alasan
      }, ss);
    } else if (type === 'penilaian') {
      const row = findRowById_(SHEET_NAMES.PENILAIAN_ITEM, 'id_penilaian', targetId, ss);
      if (!row) throw new Error('Butir penilaian tidak ditemukan.');
      idEvaluasi = row.id_evaluasi;
      itemCode = row.kode;
      updateRowById_(SHEET_NAMES.PENILAIAN_ITEM, 'id_penilaian', targetId, {
        pengecualian_alasan: alasan
      }, ss);
    } else {
      throw new Error('Tipe target pengecualian tidak valid.');
    }

    if (idEvaluasi && idEvaluasi !== CONFIG.REPO_TIM_ID) {
      recalcAndPersistEvalCompleteness_(idEvaluasi, ss);
    }
    writeAuditLog_(session.actor, 'PENGECUALIAN_PDF_RESMI', idEvaluasi,
      alasan
        ? `Pengecualian resmi item ${itemCode}: "${alasan}"`
        : `Pengecualian resmi item ${itemCode} dicabut.`, ss);

    return { ok: true, detail: getEvaluasiDetailInternal_(idEvaluasi, session) };
  } finally {
    lock.releaseLock();
  }
}

function syncRegulasiToEvaluasi(idEvaluasi, token) {
  const session = requireSession_(token);
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = getDb_();
    const ev = findRowById_(SHEET_NAMES.EVALUASI, 'id_evaluasi', idEvaluasi, ss);
    if (!ev) throw new Error('Evaluasi tidak ditemukan.');
    if (session.role === 'DESA' && ev.id_desa !== session.id_desa) {
      throw new Error('Akses ditolak!');
    }
    const docs = readAllRows_(SHEET_NAMES.DOKUMEN_CHECKLIST, ss);
    const repo = docs.filter(d => d.id_evaluasi === CONFIG.REPO_TIM_ID);
    const evalDocs = docs.filter(d => d.id_evaluasi === idEvaluasi && d.kategori === 'Penunjang_Tim');

    let synced = 0;
    evalDocs.forEach(ed => {
      const src = repo.find(r => r.kode_item === ed.kode_item);
      if (src && src.pdf_file_id) {
        updateRowById_(SHEET_NAMES.DOKUMEN_CHECKLIST, 'id_eval_doc', ed.id_eval_doc, {
          nomor_dokumen: src.nomor_dokumen,
          tanggal_dokumen: src.tanggal_dokumen,
          lampiran_lengkap: 'Ya',
          pdf_file_id: src.pdf_file_id,
          pdf_file_url: src.pdf_file_url,
          pdf_nama_file: src.pdf_nama_file,
          pdf_uploaded_at: src.pdf_uploaded_at,
          pdf_size_bytes: src.pdf_size_bytes || 0,
          catatan: src.catatan || 'Disinkronkan dari Repositori Regulasi Tim.'
        }, ss);
        synced++;
      }
    });
    // Sinkronkan juga ke butir Lembar Kerja yang merujuk regulasi Tim Evaluasi (2.3.2 -> PT2, 2.3.5/2.3.6 -> PT5, 2.3.7 -> PT6)
    const evalPens = readAllRows_(SHEET_NAMES.PENILAIAN_ITEM, ss).filter(p => p.id_evaluasi === idEvaluasi);
    let syncedPen = 0;
    evalPens.forEach(ep => {
      const tpl = getPenilaianTemplate_(ep.kode);
      const refCode = ep.ref_regulasi || (tpl && tpl.ref_regulasi) || '';
      if (refCode) {
        const src = repo.find(r => r.kode_item === refCode);
        if (src && src.pdf_file_id) {
          updateRowById_(SHEET_NAMES.PENILAIAN_ITEM, 'id_penilaian', ep.id_penilaian, {
            pdf_file_id: src.pdf_file_id,
            pdf_file_url: src.pdf_file_url,
            pdf_nama_file: src.pdf_nama_file,
            pdf_uploaded_at: src.pdf_uploaded_at,
            pdf_size_bytes: src.pdf_size_bytes || 0
          }, ss);
          syncedPen++;
        }
      }
    });
    recalcAndPersistEvalCompleteness_(idEvaluasi, ss);
    writeAuditLog_(session.actor, 'SINKRON_REGULASI_TIM', idEvaluasi,
      `Menyinkronkan ${synced} PDF regulasi Tim Evaluasi & ${syncedPen} rujukan alat verifikasi (2.3.2/2.3.5/2.3.6/2.3.7).`, ss);
    return { ok: true, synced: synced + syncedPen, detail: getEvaluasiDetailInternal_(idEvaluasi, session) };
  } finally {
    lock.releaseLock();
  }
}

function saveKesimpulanPengesahan(payload, token) {
  const session = requireSession_(token, 'KECAMATAN');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const idEval = String(payload.id_evaluasi || '').trim();
    const ss = getDb_();
    const evalRow = findRowById_(SHEET_NAMES.EVALUASI, 'id_evaluasi', idEval, ss);
    if (!evalRow) throw new Error('Data evaluasi tidak ditemukan.');

    const docs = readAllRows_(SHEET_NAMES.DOKUMEN_CHECKLIST, ss).filter(d => d.id_evaluasi === idEval);
    const pens = readAllRows_(SHEET_NAMES.PENILAIAN_ITEM, ss).filter(p => p.id_evaluasi === idEval);
    const stats = computeCompletenessStats_(docs, pens, evalRow.jenis);

    const hasil = String(payload.hasil_evaluasi || '').trim();

    // KUNCI FINALISASI: Blokir "Untuk disetujui Camat" bila ada PDF wajib kosong tanpa pengecualian resmi
    if (hasil === 'Untuk disetujui Camat') {
      if (stats.missing_items.length > 0) {
        return {
          ok: false,
          blocked: true,
          message: `Finalisasi "Untuk disetujui Camat" DIBLOKIR! Masih ada ${stats.missing_items.length} dokumen/butir wajib tanpa PDF terverifikasi (atau alasan pengecualian resmi).`,
          missing_items: stats.missing_items,
          unassessed_items: stats.unassessed_items
        };
      }
      if (stats.unassessed_items.length > 0) {
        return {
          ok: false,
          blocked: true,
          message: `Finalisasi "Untuk disetujui Camat" DIBLOKIR! Masih ada ${stats.unassessed_items.length} butir penilaian Lembar Kerja yang belum dipilih Ya/Tidak.`,
          missing_items: [],
          unassessed_items: stats.unassessed_items
        };
      }
    }

    const kesObj = {
      id_evaluasi: idEval,
      kesimpulan_admin_legalitas: String(payload.kesimpulan_admin_legalitas || '').trim(),
      kesimpulan_kebijakan_struktur: String(payload.kesimpulan_kebijakan_struktur || '').trim(),
      narasi_tahap_1: String(payload.narasi_tahap_1 || '').trim(),
      hasil_evaluasi: hasil,
      tanggal_evaluasi: String(payload.tanggal_evaluasi || formatDateValue_(new Date())).trim(),
      nama_ketua_tim: String(payload.nama_ketua_tim || evalRow.ketua_tim || '').trim(),
      jabatan_ketua_tim: String(payload.jabatan_ketua_tim || getTeamSettings_().jabatan_ketua).trim(),
      tanda_tangan_ref: String(payload.tanda_tangan_ref || '').trim()
    };

    const existingKes = findRowById_(SHEET_NAMES.KESIMPULAN, 'id_evaluasi', idEval, ss);
    if (existingKes) {
      updateRowById_(SHEET_NAMES.KESIMPULAN, 'id_evaluasi', idEval, kesObj, ss);
    } else {
      appendRowObj_(SHEET_NAMES.KESIMPULAN, kesObj, ss);
    }

    let nextStatus = evalRow.status_evaluasi;
    const evalPatch = {
      tanggal_evaluasi: kesObj.tanggal_evaluasi,
      status_kelengkapan: stats.status_kelengkapan
    };
    if (hasil === 'Untuk disetujui Camat') nextStatus = 'Disetujui Camat';
    else if (hasil === 'Untuk Diperbaiki Desa') {
      nextStatus = 'Perlu Perbaikan';
      evalPatch.returned_at = formatDateTimeNow_();
    }
    evalPatch.status_evaluasi = nextStatus;

    updateRowById_(SHEET_NAMES.EVALUASI, 'id_evaluasi', idEval, evalPatch, ss);

    writeAuditLog_(session.actor, 'SIMPAN_KESIMPULAN', idEval,
      `Hasil Evaluasi: "${hasil || 'Draft'}" | Status Evaluasi: ${nextStatus}.`, ss);

    return { ok: true, detail: getEvaluasiDetailInternal_(idEval, session), bootstrap: getBootstrapDataInternal_(session) };
  } finally {
    lock.releaseLock();
  }
}

/* ============================================================================
 * CHUNKED PDF UPLOAD ENGINE (STRICT VALIDATION: .pdf + MIME + MAGIC BYTES)
 * ============================================================================ */

function checkPdfMagicBytesFromBase64_(base64Str) {
  const clean = String(base64Str || '').replace(/\s+/g, '');
  if (clean.length < 8) return false;
  // Ambil 12 karakter base64 pertama (9 bytes) agar aman untuk cek "%PDF-"
  const head = clean.slice(0, 12);
  let bytes;
  try {
    bytes = Utilities.base64Decode(head);
  } catch (e) {
    return false;
  }
  if (!bytes || bytes.length < 5) return false;
  // Magic bytes "%PDF-" = [37, 80, 68, 70, 45]
  return bytes[0] === 37 && bytes[1] === 80 && bytes[2] === 68 && bytes[3] === 70 && bytes[4] === 45;
}

function validatePdfMetadata_(meta) {
  const origName = String(meta.original_name || '').trim();
  const mime = String(meta.mime_type || '').trim().toLowerCase();
  const sizeBytes = Number(meta.file_size || 0);

  if (!origName.toLowerCase().endsWith('.pdf')) {
    throw new Error('File ditolak! Hanya ekstensi file .pdf yang diperbolehkan.');
  }
  if (mime && mime !== 'application/pdf') {
    throw new Error(`File ditolak! MIME type "${mime}" tidak valid. Wajib application/pdf.`);
  }
  if (!isFinite(sizeBytes) || sizeBytes <= 0) {
    throw new Error('File PDF kosong atau ukuran tidak valid.');
  }
  if (sizeBytes > CONFIG.MAX_PDF_BYTES) {
    const maxMb = (CONFIG.MAX_PDF_BYTES / (1024 * 1024)).toFixed(0);
    const curMb = (sizeBytes / (1024 * 1024)).toFixed(2);
    throw new Error(`Ukuran file ${curMb} MB melebihi batas maksimum ${maxMb} MB per file.`);
  }
}

function assertPdfUploadPermission_(meta, session) {
  const ss = getDb_();
  const targetType = String(meta.target_type || '').trim();
  const targetId = String(meta.target_id || '').trim();

  if (targetType === 'checklist') {
    const row = findRowById_(SHEET_NAMES.DOKUMEN_CHECKLIST, 'id_eval_doc', targetId, ss);
    if (!row) throw new Error('Item checklist tujuan tidak ditemukan.');
    if (session.role === 'DESA') {
      if (row.id_evaluasi === CONFIG.REPO_TIM_ID || row.kategori === 'Penunjang_Tim') {
        throw new Error('Akses ditolak! Operator Desa tidak dapat mengunggah ke Repositori Regulasi Tim.');
      }
      const ev = findRowById_(SHEET_NAMES.EVALUASI, 'id_evaluasi', row.id_evaluasi, ss);
      if (!ev || ev.id_desa !== session.id_desa) {
        throw new Error('Akses ditolak! Anda hanya dapat mengunggah PDF untuk desa sendiri.');
      }
      if (!isDesaEditableStatus_(ev.status_evaluasi)) {
        throw new Error(`Unggahan dikunci pada status "${ev.status_evaluasi}". Tunggu hasil evaluasi atau pengembalian perbaikan.`);
      }
    }
    return;
  }

  if (targetType === 'penilaian') {
    const row = findRowById_(SHEET_NAMES.PENILAIAN_ITEM, 'id_penilaian', targetId, ss);
    if (!row) throw new Error('Butir penilaian tujuan tidak ditemukan.');
    if (session.role === 'DESA') {
      const tpl = getPenilaianTemplate_(row.kode);
      const sumber = row.sumber_input || (tpl && tpl.sumber_input) || 'Desa';
      if (sumber === 'Tim Evaluasi') {
        throw new Error(`Alat verifikasi butir ${row.kode} merupakan regulasi Kabupaten yang disiapkan Tim Evaluasi Kecamatan.`);
      }
      const ev = findRowById_(SHEET_NAMES.EVALUASI, 'id_evaluasi', row.id_evaluasi, ss);
      if (!ev || ev.id_desa !== session.id_desa) {
        throw new Error('Akses ditolak! Anda hanya dapat mengunggah PDF untuk desa sendiri.');
      }
      if (!isDesaEditableStatus_(ev.status_evaluasi)) {
        throw new Error(`Unggahan dikunci pada status "${ev.status_evaluasi}".`);
      }
    }
    return;
  }

  throw new Error('Target unggahan PDF tidak valid.');
}

function initPdfUpload(meta, token) {
  const session = requireSession_(token);
  validatePdfMetadata_(meta);
  assertPdfUploadPermission_(meta, session);

  const uploadId = generateId_('UP');
  const tempRoot = getOrCreateTempFolder_();
  const sessionFolder = tempRoot.createFolder(uploadId);

  const info = {
    upload_id: uploadId,
    folder_id: sessionFolder.getId(),
    target_type: String(meta.target_type || ''), // 'checklist' | 'penilaian'
    target_id: String(meta.target_id || ''),
    original_name: String(meta.original_name || ''),
    desired_name: sanitizeFileName_(meta.desired_name || meta.original_name),
    mime_type: String(meta.mime_type || 'application/pdf'),
    file_size: Number(meta.file_size || 0),
    total_chunks: Number(meta.total_chunks || 1),
    actor: session.actor,
    role: session.role,
    id_desa: session.id_desa,
    created_at: Date.now()
  };

  sessionFolder.createFile('meta.json', JSON.stringify(info), MimeType.PLAIN_TEXT);
  return { ok: true, upload_id: uploadId };
}

function uploadPdfChunk(uploadId, chunkIndex, base64Chunk, token) {
  requireSession_(token);
  if (!uploadId) throw new Error('Upload ID tidak valid.');
  const idx = Number(chunkIndex);
  const cleanB64 = String(base64Chunk || '').trim();
  if (!cleanB64) throw new Error(`Chunk ke-${idx + 1} kosong.`);

  const tempRoot = getOrCreateTempFolder_();
  const folders = tempRoot.getFoldersByName(uploadId);
  if (!folders.hasNext()) throw new Error('Sesi unggahan tidak ditemukan atau sudah kedaluwarsa.');
  const sessionFolder = folders.next();

  // Validasi magic bytes pada chunk pertama di backend
  if (idx === 0) {
    if (!checkPdfMagicBytesFromBase64_(cleanB64)) {
      try { sessionFolder.setTrashed(true); } catch (e) { /* ignore */ }
      throw new Error('File ditolak oleh server! Header magic bytes bukan %PDF- yang valid.');
    }
  }

  const partName = `part_${String(idx).padStart(5, '0')}.b64`;
  sessionFolder.createFile(partName, cleanB64, MimeType.PLAIN_TEXT);
  return { ok: true, chunk_index: idx };
}

function abortPdfUpload(uploadId, token) {
  requireSession_(token);
  if (!uploadId) return { ok: true };
  try {
    const tempRoot = getOrCreateTempFolder_();
    const folders = tempRoot.getFoldersByName(uploadId);
    while (folders.hasNext()) {
      folders.next().setTrashed(true);
    }
  } catch (e) { /* ignore */ }
  return { ok: true };
}

function finalizePdfUpload(uploadId, token) {
  const session = requireSession_(token);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  let sessionFolder = null;
  try {
    const tempRoot = getOrCreateTempFolder_();
    const folders = tempRoot.getFoldersByName(uploadId);
    if (!folders.hasNext()) throw new Error('Sesi unggahan tidak ditemukan.');
    sessionFolder = folders.next();

    const metaFiles = sessionFolder.getFilesByName('meta.json');
    if (!metaFiles.hasNext()) throw new Error('Metadata unggahan tidak ditemukan.');
    const meta = JSON.parse(metaFiles.next().getBlob().getDataAsString());
    assertPdfUploadPermission_(meta, session);

    // Kumpulkan semua part_XXXXX.b64 berurutan
    const partFiles = [];
    const filesIter = sessionFolder.getFiles();
    while (filesIter.hasNext()) {
      const f = filesIter.next();
      if (f.getName().indexOf('part_') === 0) {
        partFiles.push(f);
      }
    }
    partFiles.sort((a, b) => a.getName().localeCompare(b.getName()));
    if (partFiles.length === 0) {
      throw new Error('Tidak ada potongan file (chunk) yang diterima.');
    }
    if (partFiles.length !== meta.total_chunks) {
      throw new Error(`Jumlah chunk tidak lengkap (${partFiles.length}/${meta.total_chunks}). Silakan unggah ulang.`);
    }

    // Dekode per chunk lalu gabungkan dengan alokasi efisien
    const decodedChunks = [];
    let totalBytes = 0;
    for (let i = 0; i < partFiles.length; i++) {
      const b64 = partFiles[i].getBlob().getDataAsString();
      const bytes = Utilities.base64Decode(b64);
      if (i === 0) {
        if (bytes.length < 5 || bytes[0] !== 37 || bytes[1] !== 80 || bytes[2] !== 68 || bytes[3] !== 70 || bytes[4] !== 45) {
          throw new Error('File ditolak! Magic bytes file bukan %PDF-.');
        }
      }
      totalBytes += bytes.length;
      if (totalBytes > CONFIG.MAX_PDF_BYTES) {
        throw new Error('Ukuran aktual file melebihi batas maksimum 20 MB.');
      }
      decodedChunks.push(bytes);
    }

    const merged = new Array(totalBytes);
    let offset = 0;
    for (let i = 0; i < decodedChunks.length; i++) {
      const chunk = decodedChunks[i];
      for (let j = 0; j < chunk.length; j++) {
        merged[offset++] = chunk[j];
      }
    }

    return attachPdfBytesToTarget_(meta, merged, totalBytes, session);
  } finally {
    if (sessionFolder) {
      try { sessionFolder.setTrashed(true); } catch (e) { /* ignore */ }
    }
    lock.releaseLock();
  }
}

/**
 * Jalur cepat 1x request untuk file PDF kecil (<= 1.2 MB).
 */
function uploadPdfSingleShot(meta, base64Data, token) {
  const session = requireSession_(token);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    validatePdfMetadata_(meta);
    assertPdfUploadPermission_(meta, session);
    if (!checkPdfMagicBytesFromBase64_(base64Data)) {
      throw new Error('File ditolak! Header magic bytes bukan %PDF- yang valid.');
    }
    const bytes = Utilities.base64Decode(String(base64Data).trim());
    if (bytes.length > CONFIG.MAX_PDF_BYTES) {
      throw new Error('Ukuran aktual file melebihi batas maksimum 20 MB.');
    }
    return attachPdfBytesToTarget_(Object.assign({}, meta, {
      desired_name: sanitizeFileName_(meta.desired_name || meta.original_name),
      actor: session.actor
    }), bytes, bytes.length, session);
  } finally {
    lock.releaseLock();
  }
}

function attachPdfBytesToTarget_(meta, byteArray, totalBytes, session) {
  const ss = getDb_();
  const targetType = String(meta.target_type || '').trim();
  const targetId = String(meta.target_id || '').trim();
  const nowStr = formatDateTimeNow_();

  let targetRow = null;
  let sheetName = '';
  let idCol = '';
  let destFolder = null;
  let idEvaluasi = '';
  let itemCode = '';

  if (targetType === 'checklist') {
    sheetName = SHEET_NAMES.DOKUMEN_CHECKLIST;
    idCol = 'id_eval_doc';
    targetRow = findRowById_(sheetName, idCol, targetId, ss);
    if (!targetRow) throw new Error('Item checklist tujuan tidak ditemukan.');
    idEvaluasi = targetRow.id_evaluasi;
    itemCode = targetRow.kode_item;

    if (idEvaluasi === CONFIG.REPO_TIM_ID || targetRow.kategori === 'Penunjang_Tim') {
      destFolder = getOrCreateRegulasiFolder_();
    } else {
      const evalObj = findRowById_(SHEET_NAMES.EVALUASI, 'id_evaluasi', idEvaluasi, ss);
      if (!evalObj) throw new Error('Evaluasi tujuan tidak ditemukan.');
      destFolder = getSubfolderForEval_(evalObj, targetRow.kategori === 'Utama' ? 'Utama' : 'Penunjang_Desa');
    }
  } else if (targetType === 'penilaian') {
    sheetName = SHEET_NAMES.PENILAIAN_ITEM;
    idCol = 'id_penilaian';
    targetRow = findRowById_(sheetName, idCol, targetId, ss);
    if (!targetRow) throw new Error('Butir penilaian tujuan tidak ditemukan.');
    idEvaluasi = targetRow.id_evaluasi;
    itemCode = targetRow.kode;

    const evalObj = findRowById_(SHEET_NAMES.EVALUASI, 'id_evaluasi', idEvaluasi, ss);
    if (!evalObj) throw new Error('Evaluasi tujuan tidak ditemukan.');
    destFolder = getSubfolderForEval_(evalObj, 'Alat_Verifikasi');
  } else {
    throw new Error('Target unggahan PDF tidak valid.');
  }

  // Simpan file lama dalam riwayat revisi (tanpa menghapus agar histori tetap bisa dibuka!)
  const history = parseJsonSafe_(targetRow.riwayat_revisi_json, []);
  const nextVer = history.length + 1;
  let finalName = sanitizeFileName_(meta.desired_name || `${itemCode}_Dokumen.pdf`);
  if (nextVer > 1) {
    finalName = finalName.replace(/\.pdf$/i, `_rev${nextVer}.pdf`);
  }

  const blob = Utilities.newBlob(byteArray, 'application/pdf', finalName);
  const driveFile = destFolder.createFile(blob);

  const newEntry = {
    versi: nextVer,
    file_id: driveFile.getId(),
    file_url: driveFile.getUrl(),
    file_name: driveFile.getName(),
    size_bytes: totalBytes,
    uploaded_at: nowStr,
    aktor: getActorName_(meta.actor)
  };
  history.push(newEntry);

  const patch = {
    pdf_file_id: newEntry.file_id,
    pdf_file_url: newEntry.file_url,
    pdf_nama_file: newEntry.file_name,
    pdf_uploaded_at: nowStr,
    pdf_size_bytes: totalBytes,
    riwayat_revisi_json: JSON.stringify(history)
  };
  if (targetType === 'checklist') {
    patch.lampiran_lengkap = 'Ya';
  }
  updateRowById_(sheetName, idCol, targetId, patch, ss);

  let detail = null;
  let regulasiTim = null;
  if (idEvaluasi === CONFIG.REPO_TIM_ID) {
    regulasiTim = getBootstrapDataInternal_(session).regulasiTim;
    writeAuditLog_(session ? session.actor : meta.actor, nextVer > 1 ? 'REVISI_PDF_REGULASI' : 'UPLOAD_PDF_REGULASI', '',
      `Unggah regulasi ${itemCode}: ${newEntry.file_name} (${formatBytesServer_(totalBytes)}, v${nextVer}).`, ss);
  } else {
    recalcAndPersistEvalCompleteness_(idEvaluasi, ss);
    detail = getEvaluasiDetailInternal_(idEvaluasi, session);
    writeAuditLog_(session ? session.actor : meta.actor, nextVer > 1 ? 'REVISI_PDF_VERIFIKASI' : 'UPLOAD_PDF_VERIFIKASI', idEvaluasi,
      `Unggah PDF item ${itemCode}: ${newEntry.file_name} (${formatBytesServer_(totalBytes)}, v${nextVer}).`, ss);
  }

  return {
    ok: true,
    file: newEntry,
    detail: detail,
    regulasiTim: regulasiTim
  };
}

function formatBytesServer_(bytes) {
  const b = Number(bytes || 0);
  if (b < 1024) return b + ' B';
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
  return (b / (1024 * 1024)).toFixed(2) + ' MB';
}

/* ============================================================================
 * ARSIP HASIL EVALUASI KE GOOGLE DRIVE (HTML + PDF)
 * ============================================================================ */

function archiveEvaluationResult(idEvaluasi, htmlSnapshot, labelSuffix, token) {
  const session = requireSession_(token, 'KECAMATAN');
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const ss = getDb_();
    const evalObj = findRowById_(SHEET_NAMES.EVALUASI, 'id_evaluasi', idEvaluasi, ss);
    if (!evalObj) throw new Error('Evaluasi tidak ditemukan.');

    const folder = getSubfolderForEval_(evalObj, 'Hasil_Evaluasi');
    const ts = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyyMMdd_HHmm');
    const baseName = `Hasil_Evaluasi_${sanitizeFolderSegment_(evalObj.nama_desa)}_${evalObj.tahun_anggaran}_${sanitizeFolderSegment_(labelSuffix || evalObj.jenis)}_${ts}`;

    const fullHtml = String(htmlSnapshot || '').trim();
    if (!fullHtml) throw new Error('Konten dokumen arsip kosong.');

    // Simpan HTML snapshot
    const htmlBlob = Utilities.newBlob(fullHtml, 'text/html', `${baseName}.html`);
    const htmlFile = folder.createFile(htmlBlob);

    // Konversi otomatis menjadi PDF arsip di Drive
    let pdfFile = null;
    try {
      const pdfBlob = htmlBlob.getAs('application/pdf').setName(`${baseName}.pdf`);
      pdfFile = folder.createFile(pdfBlob);
    } catch (e) {
      Logger.log('Konversi PDF arsip gagal: ' + e.message);
    }

    writeAuditLog_(session.actor, 'ARSIP_HASIL_EVALUASI', idEvaluasi,
      `Mengarsipkan hasil evaluasi ke folder Hasil_Evaluasi: ${pdfFile ? pdfFile.getName() : htmlFile.getName()}.`, ss);

    return {
      ok: true,
      folder_url: folder.getUrl(),
      html_file: { id: htmlFile.getId(), name: htmlFile.getName(), url: htmlFile.getUrl() },
      pdf_file: pdfFile ? { id: pdfFile.getId(), name: pdfFile.getName(), url: pdfFile.getUrl() } : null
    };
  } finally {
    lock.releaseLock();
  }
}

/* ============================================================================
 * AUDIT LOG API
 * ============================================================================ */

function getAuditLogs(limit, idEvaluasi, token) {
  const session = requireSession_(token);
  const ss = getDb_();
  let rows = readAllRows_(SHEET_NAMES.AUDIT_LOG, ss);
  if (session.role === 'DESA') {
    const allowedIds = {};
    readAllRows_(SHEET_NAMES.EVALUASI, ss)
      .filter(e => e.id_desa === session.id_desa)
      .forEach(e => { allowedIds[e.id_evaluasi] = true; });
    rows = rows.filter(r => allowedIds[r.id_evaluasi]);
  }
  const filtered = idEvaluasi
    ? rows.filter(r => r.id_evaluasi === idEvaluasi)
    : rows;
  const max = Math.min(Math.max(Number(limit || 100), 10), 500);
  return filtered.slice(-max).reverse();
}
