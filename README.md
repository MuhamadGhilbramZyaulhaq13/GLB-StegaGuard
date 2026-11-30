# GLB-StegaGuard

Aplikasi web steganografi 3D untuk menyisipkan dan mengekstraksi pesan teks rahasia maupun identitas lisensi (Digital Rights Management) ke dalam kontainer aset 3D biner standar **glTF 2.0 (`.glb`)** tanpa mengubah koordinat geometri objek (`POSITION`).

## 📖 Deskripsi

GLB-StegaGuard memigrasikan prototipe Python yang sebelumnya berjalan pada arsitektur client-server lokal menjadi aplikasi web statis murni **HTML5 + CSS3 + JavaScript (ES6+)**. Semua proses pemrosesan terjadi di sisi klien (browser) tanpa server backend, sehingga bisa di-deploy ke layanan static hosting gratis (GitHub Pages, Vercel, Netlify, Cloudflare Pages).

Aplikasi ini menggunakan **Syndrome Coding** dengan matriks Hamming `[7,4]` dan **Wet-Paper Codes** untuk filtering, dengan mekanisme berikut:

- **Syndrome Coding**: Mengelompokkan bit penampung per 7 bit dan menyisipkan 3 bit pesan menggunakan matriks cek paritas `3x7`
- **Hybrid Multi-Attribute Pipeline**: Menggunakan atribut `NORMAL`, `TANGENT`, `TEXCOORD_0` (interleaved per vertex), dengan `POSITION` dikunci 100%
- **Wet-Paper Filter**: Menyaring komponen invarian (`0.0`, `TANGENT.w = ±1.0`) dan komponen risiko melampaui `norm_tolerance = 1e-5`

## ✨ Fitur

| Fitur | Deskripsi |
|-------|-----------|
| **Upload `.glb`** | Drag & drop atau browse berkas `.glb` |
| **Sisipkan Pesan** | Masukkan pesan teks UTF-8, pilih atribut target (NORMAL/TANGENT/TEXCOORD_0) |
| **Ekstraksi Buta** | Unggah file hasil download, ekstrak pesan tanpa file asli |
| **Pratinjau 3D** | Dua kanvas Three.js berdampingan (Asli vs Stego) |
| **Wireframe Mode** | Toggle wireframe viewing |
| **Sinkron Kamera** | Sinkronisasi kamera kedua dengan yang pertama |
| **Metrik Real-time** | Menampilkan verteks, dry/wet slots, bits flipped, embedding rate & efficiency |
| **Download** | Unduh file `.glb` hasil penyisipan |
| **Sample Model** | Load model UV Sphere 425 verteks secara instan |

## 🚀 Cara Menjalankan

```bash
# 1. Install dependency (jika diperlukan)
npm install

# 2. Jalankan server lokal
npx serve .
# Atau
python3 -m http.server

# 3. Buka browser
#    http://localhost:8080 (atau port 8000)
```

## 🎮 Cara Penggunaan

### 1. Sisipkan Pesan (Embed)

1. Upload berkas `.glb` (atau klik "Muat Model Sampel" untuk UV Sphere 425 verteks)
2. Masukkan pesan teks UTF-8 di textarea (maksimal 500 karakter)
3. Pilih satu atau lebih atribut target: `NORMAL`, `TANGENT`, atau `TEXCOORD_0`
4. Klik tombol **"Sisipkan Pesan"**
5. Tunggu proses selesai, lalu klik **"Download Stego Model"`

### 2. Ekstraksi Buta

1. Upload berkas `.glb` hasil download dari langkah di atas (atau file stego lainnya)
2. Klik tombol **"Ekstraksi Buta"**
3. Pesan akan muncul dan ditampilkan di textarea
4. Pesan juga bisa disalin untuk digunakan selanjutnya

### 3. Cek Integritas

- Pastikan verteks count tidak berubah setelah penyisipan
- Pastikan metrik embedding efficiency ≥ 3.0 bit/flip untuk payload 15-50 karakter

## 📁 Struktur File

```
glb-stegaguard-web/
├── .gitignore           # File untuk menyembunykan build artifacts
├── index.html           # Antarmuka utama (importmap Three.js)
├── css/style.css        # Light theme, minimal gradasi
├── js/
│   ├── glbParser.js         # Parsing GLB DataView (little-endian)
│   ├── syndromeWetPaper.js  # Core syndrome coding & wet-paper filter
│   ├── main.js              # DOM controller, event handlers
│   ├── viewer3d.js          # Three.js side-by-side viewer
│   └── sampleGenerator.js   # UV Sphere generator (425 verteks)
├── icons/                   # 14 ikon dari Iconify API
├── tests/
│   └── runTests.mjs       # 25/25 unit test lulus
└── README.md            # Dokumentasi ini
```

## 🧪 Unit Test

Jalankan test seluruh skenario:

```bash
node tests/runTests.mjs
```

**Hasil: 25/25 test lulus** mencakup:
- Embed/Extract roundtrip berhasil
- Integritas geometri POSITION terjaga
- Wet-Paper boundary compliance
- Error handling kapasitas
- Cross-compatibility struktur

## 📦 Deploy

Aplikasi dapat di-deploy ke layanan static hosting:

### GitHub Pages

```bash
# Push ke branch main, lalu aktifkan di Settings > Pages
git init
git add .
git commit -m "GLB-StegaGuard Web"
git branch -M main
# Atau hubungkan ke repo GitHub yang sudah ada
```

### Vercel / Netlify / Cloudflare Pages

```bash
# Drag-drop folder glb-stegaguard-web/
# Build command: (kosongkan)
# Output directory: .
```

**Catatan Deployment:**
- Build command kosong (tidak ada bundler)
- Output directory: `.` (root)
- Semua file HTML/CSS/JS berjalan tanpa server

## 🔍 Kriteria Penerimaan (Acceptance Criteria)

Proyek dinyatakan selesai apabila seluruh kriteria berikut terpenuhi:

1. **Cross-Compatibility Test**: Berkas `.glb` stego yang disisipkan oleh versi Web HTML dapat diekstraksi dengan sempurna oleh skrip Python `syndrome_wetpaper.py`, dan sebaliknya.
2. **Integritas Geometri 100%**: Byte rentang `POSITION` pada `BIN Chunk` sebelum dan sesudah penyisipan identik 100% (`0` byte berubah).
3. **Kepatuhan Wet-Paper**: Tidak ada satu pun komponen `0.0`, `TANGENT.w === ±1.0`, atau komponen yang melanggar `norm_tolerance = 1e-5` yang berubah bitnya.
4. **Efisiensi Penyisipan**: Untuk payload teks standar (mis. 15–50 karakter), nilai `embeddingEfficiency` tercapai di kisaran ≥ 3.0 bit pesan per 1 bit modifikasi.
5. **Unit Test Lulus**: Seluruh skenario pada `tests/runTests.mjs` lulus 100% melalui perintah `node tests/runTests.mjs`.
6. **Siap Deploy**: Aplikasi dapat dibuka melalui HTTP server statis sederhana (`npx serve .` atau `python3 -m http.server`) tanpa *error* di konsol browser.

## 🛠 Teknis

- **Paradigm**: Client-side only (zero backend)
- **Format Payload**: `STG1` magic (4 byte) + `uint32` length (little-endian) + UTF-8 data + padding bit
- **Matrix**: Hamming `[7,4]` berukuran `3x7`
- **Float32**: Semua manipulasi bit menggunakan `DataView` dengan `true` parameter little-endian
- **Browser Support**: Chrome, Edge, Firefox, Safari terbaru (ES Modules & WebGL2)
- **Dependencies**: Zero eksternal — hanya menggunakan Three.js melalui CDN importmap

---

Dibuat dengan ❤️ untuk protokol steganografi 3D berbasis browser.