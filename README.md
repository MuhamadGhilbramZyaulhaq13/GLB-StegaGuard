# GLB-StegaGuard

**Steganografi 3D untuk Berkas .glb di Browser** — Menyembunyikan pesan rahasia (lisensi DRM, metadata, watermark) di dalam atribut geometri model 3D (NORMAL, TANGENT, TEXCOORD_0) menggunakan *Syndrome Coding* (Hamming [7,4]) dengan seleksi *Wet-Paper* yang aman bagi normalisasi vektor.

![GLB-StegaGuard Preview](https://img.shields.io/badge/Status-Active-brightgreen) ![License](https://img.shields.io/badge/License-MIT-blue) ![Node](https://img.shields.io/badge/Node-%3E%3D18-green) ![Three.js](https://img.shields.io/badge/Three.js-r160-orange)

---

## 📖 Tentang Proyek

**GLB-StegaGuard** adalah aplikasi web *client-side* untuk steganografi pada format **glTF Binary (.glb)**. Aplikasi ini menyisipkan pesan teks UTF-8 (hingga 500 karakter) ke dalam bit *least-significant* (LSB) mantissa IEEE-754 float32 pada atribut **NORMAL**, **TANGENT**, dan **TEXCOORD_0** — **tanpa mengubah atribut POSITION** sehingga geometri visual model tetap utuh.

Teknik yang digunakan:
- **Matrix Embedding (Syndrome Coding)** berbasis **Hamming [7, 4]** — mengodekan 3 bit payload ke 7 komponen float (laju teoretis 3/7 ≈ 0.43 bit/komponen)
- **Wet-Paper / Stego-Code Family (SCF)** — mengunci komponen *invarian* (0.0, TANGENT.w = ±1.0) dan komponen yang *tidak aman dinormalisasi* (akan mengubah panjang vektor NORMAL/TANGENT melebihi toleransi 1e-5)
- **Blind Extraction** — ekstraksi tidak memerlukan file asli (cover), hanya file stego

> **Catatan**: Aplikasi ini 100% berjalan di browser (ES Modules + Three.js via importmap). Tidak ada backend, server, atau kunci enkripsi — siapa pun dengan file `.glb` hasil stego bisa mengekstrak pesannya.

---

## ✨ Fitur Utama

| Fitur | Deskripsi |
|-------|-----------|
| **Sisipkan Pesan** | Encode pesan UTF-8 (max 500 char) ke GLB via Hamming [7,4] + Wet-Paper |
| **Ekstraksi Buta** | Decode pesan dari file GLB stego tanpa file asli |
| **Multi-Atribut** | Target: `NORMAL` (prioritas), `TANGENT`, `TEXCOORD_0` — bisa dikombinasikan |
| **Pratinjau 3D Side-by-Side** | Viewer Three.js interaktif (Original vs Stego) dengan OrbitControls |
| **Wireframe Toggle** | Visualisasi struktur mesh untuk inspeksi perubahan |
| **Sinkron Kamera** | Bandingkan model asli & stego dengan sudut pandang identik |
| **Metrik Real-time** | Verteks, Dry/Wet slots, Bit di-flip, Laju penyisipan, Efisiensi embedding |
| **Model Sampel** | Generator UV Sphere built-in (425 verteks, lengkap NORMAL/TANGENT/TEXCOORD_0) |
| **Drag & Drop** | Unggah file `.glb` dengan drag-and-drop atau klik |
| **Download Stego** | Unduh file `.glb` yang sudah berisi pesan tersembunyi |

---

## 🏗️ Arsitektur & Struktur Kode

```
glb-stegaguard-web/
├── index.html           # Entry point, layout UI, importmap Three.js
├── css/
│   └── style.css        # Styling responsif, tema light, panel kiri/kanan
├── js/
│   ├── main.js          # Pengendali DOM, event listener, integrasi viewer & engine
│   ├── glbParser.js     # Parser/Writer GLB (JSON + BIN chunk), ekstrak channel float32
│   ├── syndromeWetPaper.js  # Core engine: Hamming[7,4], Wet-Paper, embed/extract
│   ├── viewer3d.js      # Three.js Viewer3D + SideBySideViewers (GLTFLoader, OrbitControls)
│   └── sampleGenerator.js   # Re-export generateSampleSphereGlb dari glbParser
├── sample/              # 20+ model .glb sampel (furnitur, elektronik, dll)
├── icons/               # SVG ikon (tidak dipakai, pakai Iconify)
├── tests/
│   └── runTests.mjs     # Unit test Node.js (parser, roundtrip, capacity, error)
└── README.md            # Dokumentasi ini
```

### Alur Data (Data Flow)

```
┌─────────────┐     ┌──────────────────┐     ┌─────────────────────┐
│  Input GLB  │────▶│ GLBMultiAttrParser│────▶│ extractInterleaved  │
│  (ArrayBuffer)│    │  (parse JSON/BIN) │     │  Channels (slots)   │
└─────────────┘     └──────────────────┘     └──────────┬──────────┘
                                                         │
                              ┌──────────────────────────┘
                              ▼
                    ┌─────────────────────┐
                    │  Filter Invarian    │  ← isSlotInvariantBoundary()
                    │  (0.0, TANGENT.w=±1)│
                    └──────────┬──────────┘
                               │
                               ▼
                    ┌─────────────────────┐
                    │  Wet-Paper Filter   │  ← isSlotDry() cek normalisasi
                    │  (Dry = aman flip)  │
                    └──────────┬──────────┘
                               │
                               ▼
                    ┌─────────────────────┐
                    │ Syndrome Coding     │  ← Hamming [7,4] H-matrix 3×7
                    │  Embed / Extract    │  ← solveWetPaperFlips()
                    └──────────┬──────────┘
                               │
              ┌────────────────┴────────────────┐
              ▼                                 ▼
    ┌─────────────────────┐            ┌─────────────────────┐
    │ embedMessageInGlb() │            │ extractMessageFromGlb()│
    │ → stegoGlb + report │            │ → plaintext message │
    └─────────────────────┘            └─────────────────────┘
```

---

## 🔬 Detail Teknis: Syndrome Coding + Wet-Paper

### Hamming [7,4] Matrix Embedding

Matriks paritas standar **H (3×7)**:

```
H = [ 0 0 0 1 1 1 1 ]
    [ 0 1 1 0 0 1 1 ]
    [ 1 0 1 0 1 0 1 ]
```

- **Cover vector** `x` (7 bit LSB dari 7 komponen float)
- **Sindrom** `s = H × x (mod 2)` — 3 bit
- **Pesan** `m` (3 bit payload per blok)
- **Target** `m' = s ⊕ m`
- **Cari flip minimal** pada posisi **Dry** sehingga `H × (x ⊕ e) = m'`

Prioritas pencarian flip:
1. **1-bit flip** (satu kolom Dry yang cocok)
2. **2-bit flip** (pasangan kolom Dry)
3. **3-bit flip** (kombinasi tiga kolom Dry)

> **Efisiensi teoretis**: 3 bit payload / rata-rata ~1.5 bit flip = **2.0 bit per flip** (dibanding 1 bit/flip pada LSB replacement naif).

### Wet-Paper Constraints (Keamanan Normalisasi)

Sebuah slot dikunci (**Wet**) jika:
1. **Invarian batas**: nilai eksak `0.0` (termasuk `-0.0`) — flip akan jadi denormal/NaN
2. **TANGENT.w = ±1.0** — komponen `w` tangent harus tetap ±1 untuk handedness
3. **Normalisasi vektor**: flip LSB pada komponen `x,y,z` dari NORMAL/TANGENT **tidak boleh** mengubah panjang vektor > **1e-5**

> Hanya slot **Dry** (lolos semua filter) yang boleh di-flip. Ini menjamin model stego tetap valid secara geometri (normal tetap unit length, tangent handedness terjaga).

### Format Payload (Framing)

```
┌──────────────┬──────────────┬─────────────────────┐
│ MAGIC (4 B)  │ LENGTH (4 B) │ PAYLOAD (variable)  │
│ "STG1"       │ uint32 LE    │ UTF-8 bytes         │
│ 0x53 54 47 31│              │                     │
└──────────────┴──────────────┴─────────────────────┘
   32 bit          32 bit           N × 8 bit
```

- Total bit = `(8 + payloadBytes) × 8`
- Padding bit `0` hingga kelipatan 3 (ukuran blok Hamming)
- Blok Hamming = `ceil(totalBits / 3)`
- Setiap blok butuh **7 slot Dry** → kapasitas maks ≈ `⌊drySlots / 7⌋ × 3 / 8 - 8` byte

---

## 🚀 Cara Menjalankan

### Prasyarat
- Browser modern (Chrome 89+, Firefox 87+, Edge 89+, Safari 15+) dengan **ES Modules** & **WebGL2**
- Server HTTP lokal (tidak bisa dibuka langsung `file://` karena CORS pada ES Modules)

### Opsi 1: VS Code Live Server (Paling Mudah)
1. Buka folder `glb-stegaguard-web` di VS Code
2. Install ekstensi **Live Server**
3. Klik kanan `index.html` → **Open with Live Server**

### Opsi 2: Python HTTP Server
```bash
cd glb-stegaguard-web
python -m http.server 8080
# Buka http://localhost:8080
```

### Opsi 3: Node.js `serve`
```bash
cd glb-stegaguard-web
npx serve .
```

### Opsi 4: PHP Built-in Server
```bash
cd glb-stegaguard-web
php -S localhost:8080
```

> **Catatan**: Three.js dimuat via **importmap** dari CDN `unpkg.com` — perlu koneksi internet saat pertama kali load.

---

## 📖 Panduan Penggunaan

### 1. Memuat Model
- **Unggah sendiri**: Klik area *Drag & drop* atau taruh file `.glb` ke area upload
- **Model sampel**: Klik tombol **Muat Model Sampel** (menghasilkan UV Sphere 425 verteks)

### 2. Memasukkan Pesan
- Ketik pesan di textarea (maks 500 karakter UTF-8)
- Contoh: `DRM License: USER-12345 | Exp: 2025-12-31 | Rights: view,print`

### 3. Memilih Atribut Target
- Centang atribut yang diinginkan (minimal 1):
  - **NORMAL** (prioritas tertinggi, paling banyak slot)
  - **TANGENT** (termasuk komponen w)
  - **TEXCOORD_0** (UV coordinates)

### 4. Menyisipkan Pesan
- Klik **Sisipkan Pesan**
- Tunggu proses selesai → panel kanan menampilkan model **Stego**
- Metrik terupdate: Verteks, Dry/Wet, Bit di-flip, Laju, Efisiensi

### 5. Mengunduh Hasil
- Klik **Download Stego Model** → file `stego_model.glb` tersimpan

### 6. Ekstraksi Buta (Blind Extraction)
- Unggah file `.glb` stego (atau gunakan yang baru dibuat)
- Klik **Ekstraksi Buta**
- Pesan muncul di textarea + dialog alert

### 7. Inspeksi Visual
- **Wireframe**: Toggle untuk lihat struktur mesh
- **Sinkron Kamera**: Bandingkan Original vs Stego dengan sudut identik
- OrbitControls: Drag = rotate, Scroll = zoom, Shift+Drag = pan

---

## 🧪 Menjalankan Unit Test

```bash
cd glb-stegaguard-web
node tests/runTests.mjs
```

**Cakupan test:**
- ✅ H_MATRIX correctness
- ✅ Sample generator (UV Sphere 425 verteks)
- ✅ GLB Parser roundtrip (parse → toGlbBytes → parse)
- ✅ Wet-Paper boundary detection (0.0, TANGENT.w=±1.0)
- ✅ Syndrome Coding roundtrip (embed → extract = original message)
- ✅ Capacity error (pesan terlalu panjang)
- ✅ Extraction error (file bersih tanpa stego)
- ✅ Attribute flip tracking (NORMAL/TANGENT/TEXCOORD_0)
- ✅ Payload framing format (MAGIC + LENGTH + PAYLOAD)

---

## 📦 Model Sampel (Folder `sample/`)

20+ model `.glb` siap pakai untuk pengujian (furnitur, elektronik, decor):

| File | Deskripsi |
|------|-----------|
| `acoustic_guitar.glb` | Gitar akustik |
| `ac_unit.glb` | Unit AC |
| `bath_shower_partition.glb` | Partisi shower kamar mandi |
| `bath_sink_vanity.glb` | Wastafel kamar mandi |
| `bath_toilet.glb` | Toilet |
| `bed_mezzanine.glb` | Tempat tidur mezzanine |
| `bed_single.glb` | Single bed |
| `ergo_chair.glb` | Kursi ergonomis |
| `floor_mattress_set.glb` | Set kasur lantai |
| `floor_study_desk.glb` | Meja belajar lantai |
| `gaming_pc.glb` | PC Gaming |
| `laptop_unit.glb` | Laptop |
| `mini_fridge.glb` | Kulkas mini |
| `monstera_plant.glb` | Tanaman Monstera |
| `nightstand_lamp.glb` | Lampu meja tidur |
| `study_desk.glb` | Meja belajar |
| `study_lamp_unit.glb` | Unit lampu belajar |
| `vertical_cabinet_4door.glb` | Lemari 4 pintu vertikal |
| `wardrobe.glb` | Lemari pakaian |
| `woven_rug.glb` | Permadani anyaman |

> Semua model memiliki atribut POSITION + NORMAL (minimal). Beberapa memiliki TANGENT & TEXCOORD_0.

---

## 🔧 API Referensi (Untuk Pengembang)

### `GLBMultiAttrParser` (js/glbParser.js)

```javascript
import { GLBMultiAttrParser, generateSampleSphereGlb } from './glbParser.js';

// Parse dari ArrayBuffer
const parser = new GLBMultiAttrParser(glbArrayBuffer);

// Info
parser.getVertexCount()                    // → number
parser.getAvailableAttributes()            // → {NORMAL, TANGENT, TEXCOORD_0}
parser.extractInterleavedChannels(attrs?)  // → FloatChannelSlot[]

// Modifikasi & Output
parser.writeUint32Updates({byteOffset: newUint32})  // Update LSB di BIN chunk
const stegoArrayBuffer = parser.toGlbBytes()        // → ArrayBuffer (siap download)

// Generator Sampel
const sampleGlb = generateSampleSphereGlb(latSegments=16, lonSegments=24)
```

### `syndromeWetPaper.js` — Core Engine

```javascript
import {
  embedMessageInGlb,
  extractMessageFromGlb,
  isSlotInvariantBoundary,
  isSlotDry,
  H_MATRIX,
  StegoCapacityError,
  StegoExtractionError,
  EmbeddingReport
} from './syndromeWetPaper.js';

// Sisipkan pesan
const { stegoGlb, report } = embedMessageInGlb(
  glbArrayBuffer,
  "Secret message",
  ["NORMAL", "TANGENT", "TEXCOORD_0"]  // atribut target
);

// report: EmbeddingReport
// {
//   totalVertices, totalSlots, drySlots, wetSlots,
//   slotsUsed, payloadBytes, payloadBits, blocksUsed,
//   bitsFlipped, embeddingRate, embeddingEfficiency,
//   attrFlips: {NORMAL, TANGENT, TEXCOORD_0}
// }

// Ekstrak pesan (blind)
const message = extractMessageFromGlb(stegoGlbArrayBuffer, ["NORMAL", "TANGENT", "TEXCOORD_0"]);

// Utilitas
isSlotInvariantBoundary(slot)        // boolean
isSlotDry(slot, binChunkUint8Array)  // boolean (normTolerance=1e-5)
```

### `Viewer3D` & `SideBySideViewers` (js/viewer3d.js)

```javascript
import { Viewer3D, SideBySideViewers } from './viewer3d.js';

// Single viewer
const viewer = new Viewer3D(containerDiv, { backgroundColor: 0x0f172a, wireframe: false });
await viewer.loadFromGlbBytes(glbArrayBuffer);
viewer.setWireframe(true);
viewer.resize();
viewer.dispose();

// Side-by-side
const viewers = new SideBySideViewers(canvasDivA, canvasDivB);
viewers.startAnimate();
viewers.setWireframe(true);
viewers.setSyncCamera(true);
viewers.resize();
viewers.stopAnimate();
```

---

## ⚠️ Keterbatasan & Peringatan

| Aspek | Detail |
|-------|--------|
| **Bukan Enkripsi** | Pesan tersembunyi tapi **bisa dibaca siapa saja** yang punya file stego (blind extraction). Untuk kerahasiaan, enkripsi pesan dulu (AES-GCM, age, dll) sebelum sisipkan. |
| **Kapasitas Terbatas** | Tergantung jumlah slot Dry. Model kompleks (ribuan verteks, multi-mesh) = kapasitas lebih besar. Model sederhana (sphere 425 vert) ≈ 100-200 byte. |
| **Hanya Float32** | Hanya bekerja pada atribut dengan `componentType=5126` (FLOAT). Tidak support `BYTE`, `SHORT`, `UINT`, dll. |
| **POSITION Tidak Disentuh** | Geometri visual terjaga, tapi artinya kapasitas lebih kecil dibanding menyentuh POSITION. |
| **Normalisasi Strict** | Toleransi 1e-5 cukup ketat; model dengan normal yang sudah dekat batas bisa punya slot Dry sangat sedikit. |
| **Tidak Ada Error Correction** | Jika file stego dikompresi lossy/diresample, bit LSB bisa rusak → ekstraksi gagal. |
| **Browser Only** | Engine parser/writer dirancang untuk browser (Uint8Array, DataView, TextEncoder). Untuk Node.js butuh polyfill atau adaptasi. |

---

## 🛣️ Roadmap / Ide Pengembangan

- [ ] **Enkripsi Terintegrasi**: Opsi enkripsi AES-GCM pada pesan sebelum embed (Web Crypto API)
- [ ] **Batch Processing**: Sisipkan/ekstrak multiple file sekaligus
- [ ] **CLI Version**: Port ke Node.js untuk otomatisasi pipeline CI/CD
- [ ] **Advanced Metrics**: PSNR/SSIM geometri, histogram perubahan LSB, visual diff heatmap
- [ ] **Format Support**: `.gltf` (JSON + .bin terpisah), Draco compression awareness
- [ ] **Robustness Testing**: Uji tahanan terhadap kompresi mesh, quantisasi, simplifikasi
- [ ] **Dark Mode**: Toggle tema gelap/terang
- [ ] **PWA**: Service worker untuk offline usage

---

## 📄 Lisensi

**MIT License** — Bebas digunakan, dimodifikasi, dan didistribusikan untuk keperluan komersial maupun non-komersial.

```
Copyright (c) 2024 GLB-StegaGuard Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## 🙏 Acknowledgments

- **Three.js** — WebGL library untuk rendering 3D
- **GLTFLoader / OrbitControls** — Three.js addons untuk load .glb & kontrol kamera
- **Iconify** — Ikon UI (Lucide set)
- **Syndrome Coding / Wet-Paper Codes** — Literatur steganografi klasik (Fridrich, Goljan, etc.)
- **glTF 2.0 Specification** — Khronos Group

---

## 📞 Kontak & Kontribusi

- **Issues**: Laporkan bug / request fitur via GitHub Issues
- **PR Welcome**: Fork → branch → commit → PR (jalankan `node tests/runTests.mjs` sebelum PR)
- **Diskusi**: Gunakan GitHub Discussions untuk pertanyaan umum

---

**Dibangun dengan ❤️ untuk keamanan aset 3D & perlindungan hak cipta digital.**