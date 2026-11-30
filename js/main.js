/**
 * main.js
 * Pengendali DOM, event listener, download Blob, dan integrasi antarmuka GLB-StegaGuard.
 */

import { GLBMultiAttrParser, generateSampleSphereGlb } from './glbParser.js';
import {
  embedMessageInGlb,
  extractMessageFromGlb,
  isSlotInvariantBoundary,
  isSlotDry
} from './syndromeWetPaper.js';
import { SideBySideViewers } from './viewer3d.js';

// DOM Elements
const originalCanvas = document.getElementById('originalCanvas');
const stegoCanvas = document.getElementById('stegoCanvas');
const glbUpload = document.getElementById('glbUpload');
const sampleBtn = document.getElementById('sampleBtn');
const messageInput = document.getElementById('messageInput');
const embedBtn = document.getElementById('embedBtn');
const extractBtn = document.getElementById('extractBtn');
const statusSection = document.getElementById('statusSection');
const downloadBtn = document.getElementById('downloadBtn');

// Atribut target checkboxes
const attrNorm = document.querySelector('input[value="NORMAL"]');
const attrTangent = document.querySelector('input[value="TANGENT"]');
const attrTexCoord = document.querySelector('input[value="TEXCOORD_0"]');

// Metrics elements
const totalVerticesEl = document.getElementById('totalVertices');
const drySlotsEl = document.getElementById('drySlots');
const wetSlotsEl = document.getElementById('wetSlots');
const bitsFlippedEl = document.getElementById('bitsFlipped');
const embeddingRateEl = document.getElementById('embeddingRate');
const embeddingEfficiencyEl = document.getElementById('embeddingEfficiency');

// Viewer state
let originalGlbBytes = null;
let stegoGlbBytes = null;

// Initialize Three.js viewers
let viewers = null;

// Initialize Three.js
function initThree() {
  viewers = new SideBySideViewers(originalCanvas, stegoCanvas);
  viewers.startAnimate();

  // Baca nilai checkbox awal dan terapkan langsung ke viewers
  const wireframeCheckbox = document.getElementById('wireframeBtn');
  const syncCameraCheckbox = document.getElementById('syncCameraBtn');

  viewers.setWireframe(wireframeCheckbox.checked);
  viewers.setSyncCamera(syncCameraCheckbox.checked);

  // Auto-resize on window resize
  window.addEventListener('resize', () => {
    if (viewers) viewers.resize();
  });
}

// Event: Upload .glb
glbUpload.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async (e) => {
    try {
      originalGlbBytes = e.target.result;

      // Validate GLB
      const parser = new GLBMultiAttrParser(originalGlbBytes);

      // Load model to original viewer
      await viewers.viewerA.loadFromGlbBytes(originalGlbBytes);

      // Update metrics
      const slots = parser.extractInterleavedChannels();
      const activeSlots = slots.filter(s => !isSlotInvariantBoundary(s));
      const dryFlags = activeSlots.map(s => isSlotDry(s, new Uint8Array(originalGlbBytes)));
      const dryCount = dryFlags.filter(d => d).length;

      totalVerticesEl.textContent = parser.getVertexCount();
      drySlotsEl.textContent = dryCount;
      wetSlotsEl.textContent = slots.length - dryCount;
      bitsFlippedEl.textContent = '0';

      statusSection.style.display = 'block';
      extractBtn.disabled = false;
    } catch (err) {
      showError(err.message || "Gagal membaca berkas .glb");
    }
  };
  reader.readAsArrayBuffer(file);
});

// Event: Load Sample Model
sampleBtn.addEventListener('click', async () => {
  try {
    embedBtn.disabled = true;
    sampleBtn.disabled = true;

    originalGlbBytes = generateSampleSphereGlb(16, 24);

    const parser = new GLBMultiAttrParser(originalGlbBytes);
    await viewers.viewerA.loadFromGlbBytes(originalGlbBytes);

    const slots = parser.extractInterleavedChannels();
    const activeSlots = slots.filter(s => !isSlotInvariantBoundary(s));
    const dryFlags = activeSlots.map(s => isSlotDry(s, new Uint8Array(originalGlbBytes)));
    const dryCount = dryFlags.filter(d => d).length;

    totalVerticesEl.textContent = parser.getVertexCount();
    drySlotsEl.textContent = dryCount;
    wetSlotsEl.textContent = slots.length - dryCount;
    bitsFlippedEl.textContent = '0';

    statusSection.style.display = 'block';
    extractBtn.disabled = false;

    embedBtn.disabled = false;
    sampleBtn.disabled = false;
  } catch (err) {
    embedBtn.disabled = false;
    sampleBtn.disabled = false;
    showError(err.message || "Gagal memuat model sampel");
  }
});

// Drag & drop
const dropZone = document.querySelector('.upload-section');
dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.style.borderColor = '#38bdf8';
});
dropZone.addEventListener('dragleave', () => {
  dropZone.style.borderColor = 'var(--border)';
});
dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropZone.style.borderColor = 'var(--border)';
  if (e.dataTransfer.files.length) {
    const dt = new DataTransfer();
    dt.items.add(e.dataTransfer.files[0]);
    glbUpload.files = dt.files;
    glbUpload.dispatchEvent(new Event('change'));
  }
});

// Toggle wireframe
document.getElementById('wireframeBtn').addEventListener('change', (e) => {
  if (viewers) viewers.setWireframe(e.target.checked);
});

// Toggle sync camera
document.getElementById('syncCameraBtn').addEventListener('change', (e) => {
  if (viewers) viewers.setSyncCamera(e.target.checked);
});

// Event: Sisipkan Pesan
embedBtn.addEventListener('click', async () => {
  const message = messageInput.value.trim();
  if (!message) {
    showError("Masukkan pesan teks terlebih dahulu");
    return;
  }

  if (!originalGlbBytes) {
    showError("Terlebih dahulu unggah berkas .glb atau muat model sampel");
    return;
  }

  // Determine selected attributes
  const selectedAttrs = [];
  if (attrNorm.checked) selectedAttrs.push('NORMAL');
  if (attrTangent.checked) selectedAttrs.push('TANGENT');
  if (attrTexCoord.checked) selectedAttrs.push('TEXCOORD_0');

  if (selectedAttrs.length === 0) {
    showError("Pilih minimal satu atribut target (NORMAL, TANGENT, atau TEXCOORD_0)");
    return;
  }

  try {
    embedBtn.disabled = true;
    embedBtn.innerHTML = `
      <span class="iconify" data-icon="lucide:loader" data-width="20" data-height="20" style="animation: spin 1s linear infinite;"></span>
      Menyisipkan...
    `;

    const result = embedMessageInGlb(originalGlbBytes, message, selectedAttrs);
    stegoGlbBytes = result.stegoGlb;

    // Load model stego to viewer
    await viewers.viewerB.loadFromGlbBytes(stegoGlbBytes);

    // Update metrics
    const report = result.report;
    totalVerticesEl.textContent = report.totalVertices;
    drySlotsEl.textContent = report.drySlots;
    wetSlotsEl.textContent = report.wetSlots;
    bitsFlippedEl.textContent = report.bitsFlipped;
    embeddingRateEl.textContent = report.embeddingRate;
    embeddingEfficiencyEl.textContent = report.embeddingEfficiency;

    statusSection.style.display = 'block';

    embedBtn.disabled = false;
    embedBtn.innerHTML = `
      <span class="iconify" data-icon="lucide:code" data-width="20" data-height="20"></span>
      Sisipkan Pesan
    `;
    showDownloadLink();
  } catch (err) {
    embedBtn.disabled = false;
    embedBtn.innerHTML = `
      <span class="iconify" data-icon="lucide:code" data-width="20" data-height="20"></span>
      Sisipkan Pesan
    `;
    showError(err.message || "Gagal menyisipkan pesan");
  }
});

// Event: Ekstraksi Buta
extractBtn.addEventListener('click', async () => {
  // Cek apakah ada file GLB apa pun (baik original maupun stego)
  if (!originalGlbBytes && !stegoGlbBytes) {
    showError("Belum ada berkas .glb. Silakan unggah berkas .glb terlebih dahulu.");
    return;
  }

  try {
    extractBtn.disabled = true;
    extractBtn.innerHTML = `
      <span class="iconify" data-icon="lucide:loader" data-width="20" data-height="20" style="animation: spin 1s linear infinite;"></span>
      Mengekstrak...
    `;

    // Ekstrak dari stegoGlbBytes jika ada, atau dari originalGlbBytes
    // (misalnya user unggah file stego hasil download melalui input file)
    let message;
    if (stegoGlbBytes) {
      message = extractMessageFromGlb(stegoGlbBytes);
    } else if (originalGlbBytes) {
      message = extractMessageFromGlb(originalGlbBytes);
    }

    messageInput.value = message;
    extractBtn.disabled = false;
    extractBtn.innerHTML = `
      <span class="iconify" data-icon="lucide:search" data-width="20" data-height="20"></span>
      Ekstraksi Buta
    `;
    alert(`Pesan berhasil diekstrak:\n${message}`);
  } catch (err) {
    extractBtn.disabled = false;
    extractBtn.innerHTML = `
      <span class="iconify" data-icon="lucide:search" data-width="20" data-height="20"></span>
      Ekstraksi Buta
    `;
    showError(err.message || "Gagal mengekstrak pesan");
  }
});

// Download link
function showDownloadLink() {
  const existingBtn = document.getElementById('downloadBtn');
  if (existingBtn) existingBtn.remove();

  const btn = document.createElement('button');
  btn.id = 'downloadBtn';
  btn.className = 'btn-embed';
  btn.innerHTML = `
    <span class="iconify" data-icon="lucide:download" data-width="20" data-height="20"></span>
    Download Stego Model
  `;
  btn.onclick = () => {
    if (!stegoGlbBytes) return;
    const blob = new Blob([stegoGlbBytes], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'stego_model.glb';
    a.click();
    URL.revokeObjectURL(url);
  };

  const actionButtons = document.querySelector('.action-buttons');
  actionButtons.insertBefore(btn, actionButtons.firstChild);
}

// Error handling
function showError(msg) {
  alert(`Error: ${msg}`);
}

// Initialize when page loads
document.addEventListener('DOMContentLoaded', initThree);