# Panduan Menjalankan via GitHub Pages

Aplikasi **Sistem Evaluasi APBDes Kecamatan Waru** sudah disiapkan agar tampilannya berjalan di **GitHub Pages** (`https://<username>.github.io/<repo>/`) sementara database **Google Sheets** dan penyimpanan **PDF Google Drive** tetap di **Google Apps Script** (100% gratis, tanpa server tambahan).

```text
[ Browser Desa / Kecamatan ]
        │
        ▼
[ GitHub Pages (folder /docs) ]  ── index.html, styles.css, app.js, config.js
        │  POST text/plain (bebas CORS preflight)
        ▼
[ Google Apps Script Web App ]   ── Code.gs (doPost JSON RPC API)
        │
        ├── Google Sheets (DB_SISTEM_EVALUASI_APBDes_KECAMATAN)
        └── Google Drive  (EVALUASI_APBDes_KECAMATAN)
```

---

## Langkah 1 — Deploy Backend Google Apps Script (Sekali Saja)
1. Buka [https://script.google.com](https://script.google.com) → buat/buka proyek `Sistem Evaluasi APBDes Kecamatan`.
2. Pastikan **`appsscript.json`** dan **`Code.gs`** sudah menggunakan versi terbaru dari folder ini (`Code.gs` sudah dilengkapi `doPost(e)` dan endpoint `?mode=health`).
3. Simpan (**Ctrl + S**).
4. Klik **Deploy → New deployment** *(atau Manage deployments → Edit → New version jika sudah pernah deploy)*:
   - **Select type**: `Web app`
   - **Execute as**: **Me**
   - **Who has access**: **Anyone** *(wajib `Anyone` agar GitHub Pages bisa memanggil API tanpa redirect login Google)*
5. Klik **Deploy** → **Authorize access** → salin URL Web App yang berakhiran **`/exec`**.
   - Tes cepat: buka `URL_ANDA/exec?mode=health` di browser. Harus muncul `{"ok":true,"app":"Sistem Evaluasi APBDes Kecamatan",...}`.

---

## Langkah 2 — Masukkan URL Backend ke `docs/config.js`
Buka [docs/config.js](file:///d:/My%20APlikasi/Evaluasi/docs/config.js) dan tempel URL `/exec` Anda:

```js
window.APP_CONFIG = {
  GAS_WEB_APP_URL: 'https://script.google.com/macros/s/AKfycbXXXXXXXXXXXX/exec'
};
```

> **Alternatif cepat tanpa edit file:** Anda juga bisa langsung mengisi URL `/exec` lewat tombol **Pengaturan URL Server** di halaman login (tersimpan di browser), atau membagikan tautan dengan format:
> `https://<username>.github.io/<repo>/?api=https://script.google.com/macros/s/AKfycbXXXX/exec`

---

## Langkah 3 — Upload ke GitHub & Aktifkan GitHub Pages
1. Buat repository baru di [https://github.com/new](https://github.com/new) (misalnya: `evaluasi-apbdes-waru`, boleh **Public**).
2. Upload seluruh isi folder proyek (pastikan folder **`docs/`** ikut terupload: `index.html`, `styles.css`, `app.js`, `config.js`, `.nojekyll`), atau lewat Git:
   ```powershell
   git init
   git add .
   git commit -m "Deploy Sistem Evaluasi APBDes Kecamatan Waru"
   git branch -M main
   git remote add origin https://github.com/<username>/evaluasi-apbdes-waru.git
   git push -u origin main
   ```
3. Di halaman repository GitHub, buka **Settings → Pages**:
   - **Source**: `Deploy from a branch`
   - **Branch**: `main`
   - **Folder**: **`/docs`**
   - Klik **Save**.
4. Tunggu ±1–2 menit, lalu buka URL GitHub Pages Anda:
   `https://<username>.github.io/evaluasi-apbdes-waru/`

---

## Langkah 4 — Login Pertama (Khusus Tim Evaluasi Kecamatan)
- Aplikasi ini **khusus untuk Tim Evaluasi Kecamatan Waru** mengevaluasi RAPBDes (*Desa Sesulu*, *Desa Bangun Mulya*, *Desa Api-Api*).
- Kode akses awal: **`admin2026`** *(segera ganti di menu **Desa, Tim & Regulasi → Tim Evaluasi & Kop Surat**)*.

## Catatan Pemecahan Masalah
- **Muncul error "Respons server bukan JSON valid"**: Pastikan di Apps Script Anda sudah memakai **`Code.gs` terbaru** dan membuat **New version** saat deploy dengan akses **Anyone**.
- **Update tampilan GitHub Pages**: Edit file di folder `docs/` lalu push ke branch `main` — GitHub Pages otomatis memperbarui situs dalam ±1 menit.
- **Jangan menaruh `Index.html` dan `index.html` di satu folder** di Windows (karena Windows tidak membedakan huruf besar/kecil). Itulah mengapa file GitHub Pages diletakkan rapi di dalam folder **`docs/`**.
