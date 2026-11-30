/**
 * syndromeWetPaper.js
 * Core engine steganografi GLB-StegaGuard berbasis Syndrome Coding (Matrix Embedding
 * Hamming [7, 4]) dan seleksi Wet-Paper / Stego-Code Family (SCF) pada bit LSB
 * mantissa IEEE-754 float32 lintas atribut NORMAL, TANGENT, dan TEXCOORD_0.
 */

import { GLBMultiAttrParser, FloatChannelSlot, TARGET_ATTRIBUTES } from './glbParser.js';

/**
 * Matriks cek paritas standar Hamming [7, 4] berukuran 3 x 7
 * Kolom j (0..6) merepresentasikan biner 3-bit dari indeks kolom j+1
 */
export const H_MATRIX = [
  [0, 0, 0, 1, 1, 1, 1],
  [0, 1, 1, 0, 0, 1, 1],
  [1, 0, 1, 0, 1, 0, 1],
];

export const PAYLOAD_MAGIC = new Uint8Array([0x53, 0x54, 0x47, 0x31]); // "STG1"

export class EmbeddingReport {
  constructor() {
    this.totalVertices = 0;
    this.totalSlots = 0;
    this.drySlots = 0;
    this.wetSlots = 0;
    this.slotsUsed = 0;
    this.payloadBytes = 0;
    this.payloadBits = 0;
    this.blocksUsed = 0;
    this.bitsFlipped = 0;
    this.embeddingRate = 0;
    this.embeddingEfficiency = 0;
    this.attrFlips = { NORMAL: 0, TANGENT: 0, TEXCOORD_0: 0 };
  }
}

export class StegoCapacityError extends Error {
  constructor(message) {
    super(message);
    this.name = "StegoCapacityError";
  }
}

export class StegoExtractionError extends Error {
  constructor(message) {
    super(message);
    this.name = "StegoExtractionError";
  }
}

/**
 * Konversi bytes ke array bit (MSB first)
 */
function bytesToBits(data) {
  const bits = [];
  for (let i = 0; i < data.length; i++) {
    const byte = data[i];
    for (let shift = 7; shift >= 0; shift--) {
      bits.push((byte >> shift) & 1);
    }
  }
  return bits;
}

/**
 * Konversi array bit ke bytes
 */
function bitsToBytes(bits) {
  const out = new Uint8Array(Math.floor(bits.length / 8));
  for (let i = 0; i < out.length; i++) {
    let val = 0;
    for (let b = 0; b < 8; b++) {
      val = (val << 1) | bits[i * 8 + b];
    }
    out[i] = val;
  }
  return out;
}

/**
 * Perkalian matriks H * x (mod 2)
 * H: 3x7 matrix, x: 7-element array
 * Returns: 3-element array
 */
function multiplyHx(x) {
  const result = [0, 0, 0];
  for (let r = 0; r < 3; r++) {
    let sum = 0;
    for (let c = 0; c < 7; c++) {
      sum += H_MATRIX[r][c] * x[c];
    }
    result[r] = sum % 2;
  }
  return result;
}

/**
 * Cek apakah slot bersifat invarian (boundary):
 * - Nilai eksak 0.0 (termasuk -0.0)
 * - TANGENT.w bernilai ±1.0
 */
export function isSlotInvariantBoundary(slot) {
  const val = slot.floatValue;
  if (!isFinite(val) || val === 0.0) {
    return true;
  }
  if (slot.attrName === "TANGENT" && slot.componentIdx === 3 && Math.abs(val) === 1.0) {
    return true;
  }
  return false;
}

/**
 * Filter Wet-Paper (Normalization-Safe & Boundary-Safe):
 * Menentukan apakah suatu komponen float32 aman dimodifikasi (Dry) atau
 * harus dikunci (Wet) agar tidak mengganggu normalisasi atau nilai batas eksak.
 */
export function isSlotDry(slot, binChunk, normTolerance = 1e-5) {
  if (isSlotInvariantBoundary(slot)) {
    return false;
  }

  // Flip LSB (bit 0 dari mantissa)
  const flippedUint32 = (slot.uint32Bits ^ 1) >>> 0;

  // Konversi kembali ke float32 untuk cek stabilitas norm
  const tmpView = new DataView(new ArrayBuffer(4));
  tmpView.setUint32(0, flippedUint32, true);
  const flippedVal = tmpView.getFloat32(0, true);

  if (!isFinite(flippedVal)) {
    return false;
  }

  // Periksa stabilitas panjang vektor untuk NORMAL dan TANGENT (komponen x, y, z)
  if ((slot.attrName === "NORMAL" || slot.attrName === "TANGENT") && slot.componentIdx < 3) {
    const vecOffsets = slot.vectorPeerOffsets.slice(0, 3);
    let origSq = 0;
    let newSq = 0;

    for (const off of vecOffsets) {
      const view = new DataView(binChunk.buffer, binChunk.byteOffset + off, 4);
      const compF = view.getFloat32(0, true);
      if (!isFinite(compF)) {
        return false;
      }
      origSq += compF * compF;
      newSq += (off === slot.byteOffset) ? flippedVal * flippedVal : compF * compF;
    }

    const origNorm = Math.sqrt(origSq);
    const newNorm = Math.sqrt(newSq);

    if (Math.abs(newNorm - origNorm) > normTolerance) {
      return false;
    }
  }

  return true;
}

/**
 * Mencari himpunan indeks kolom berstatus Dry dengan jumlah flip seminimal mungkin
 * sehingga penjumlahan XOR kolom-kolom tersebut pada H_MATRIX sama dengan diffVec.
 * Prioritas: 1-bit, lalu 2-bit, lalu 3-bit.
 */
function solveWetPaperFlips(diffVec, dryMask) {
  const target = [diffVec[0], diffVec[1], diffVec[2]];
  if (target[0] === 0 && target[1] === 0 && target[2] === 0) {
    return [];
  }

  // Precompute columns
  const cols = [];
  for (let c = 0; c < 7; c++) {
    cols.push([H_MATRIX[0][c], H_MATRIX[1][c], H_MATRIX[2][c]]);
  }

  // Prioritas 1: 1-bit flip pada kolom Dry
  for (let c = 0; c < 7; c++) {
    if (dryMask[c] && cols[c][0] === target[0] && cols[c][1] === target[1] && cols[c][2] === target[2]) {
      return [c];
    }
  }

  // Prioritas 2: 2-bit flip pada pasangan kolom Dry
  for (let c1 = 0; c1 < 7; c1++) {
    if (!dryMask[c1]) continue;
    for (let c2 = c1 + 1; c2 < 7; c2++) {
      if (!dryMask[c2]) continue;
      const xor2 = [
        cols[c1][0] ^ cols[c2][0],
        cols[c1][1] ^ cols[c2][1],
        cols[c1][2] ^ cols[c2][2],
      ];
      if (xor2[0] === target[0] && xor2[1] === target[1] && xor2[2] === target[2]) {
        return [c1, c2];
      }
    }
  }

  // Prioritas 3: 3-bit flip pada kombinasi tiga kolom Dry
  for (let c1 = 0; c1 < 7; c1++) {
    if (!dryMask[c1]) continue;
    for (let c2 = c1 + 1; c2 < 7; c2++) {
      if (!dryMask[c2]) continue;
      for (let c3 = c2 + 1; c3 < 7; c3++) {
        if (!dryMask[c3]) continue;
        const xor3 = [
          cols[c1][0] ^ cols[c2][0] ^ cols[c3][0],
          cols[c1][1] ^ cols[c2][1] ^ cols[c3][1],
          cols[c1][2] ^ cols[c2][2] ^ cols[c3][2],
        ];
        if (xor3[0] === target[0] && xor3[1] === target[1] && xor3[2] === target[2]) {
          return [c1, c2, c3];
        }
      }
    }
  }

  return null;
}

/**
 * Menyisipkan pesan teks UTF-8 ke dalam kontainer .glb
 */
export function embedMessageInGlb(glbBytes, message, attributes = TARGET_ATTRIBUTES) {
  const parser = GLBMultiAttrParser.fromArrayBuffer(glbBytes);
  const allSlots = parser.extractInterleavedChannels(attributes);
  const totalVertices = parser.getVertexCount();

  // Saring slot invarian (0.0 dan TANGENT.w = +/-1.0) secara simetris
  const activeSlots = allSlots.filter(s => !isSlotInvariantBoundary(s));
  const dryFlags = activeSlots.map(s => isSlotDry(s, parser.binChunk));

  const dryCount = dryFlags.filter(d => d).length;
  const wetCount = allSlots.length - dryCount;

  const payloadRaw = new TextEncoder().encode(message);
  const payloadLenBytes = new Uint8Array(4);
  new DataView(payloadLenBytes.buffer).setUint32(0, payloadRaw.length, true);

  // Frame: MAGIC (4) + LEN (4) + PAYLOAD
  const framedPayload = new Uint8Array(4 + 4 + payloadRaw.length);
  framedPayload.set(PAYLOAD_MAGIC, 0);
  framedPayload.set(payloadLenBytes, 4);
  framedPayload.set(payloadRaw, 8);

  const msgBits = bytesToBits(framedPayload);

  // Padding agar habis dibagi 3
  const padLen = (3 - (msgBits.length % 3)) % 3;
  const msgBitsPadded = [...msgBits, ...new Array(padLen).fill(0)];
  const numBlocks = msgBitsPadded.length / 3;

  const maxBlocks = Math.floor(activeSlots.length / 7);
  if (numBlocks > maxBlocks) {
    const maxBytes = Math.max(0, Math.floor((maxBlocks * 3) / 8) - 8);
    throw new StegoCapacityError(
      `Kapasitas kanal tidak mencukupi: butuh ${numBlocks} blok (7 float/blok), ` +
      `tersedia ${maxBlocks} blok (maksimal ~${maxBytes} byte pesan).`
    );
  }

  const updates = {};
  const attrFlips = { NORMAL: 0, TANGENT: 0, TEXCOORD_0: 0 };
  let totalFlips = 0;
  const slotsUsed = numBlocks * 7;

  for (let bIdx = 0; bIdx < numBlocks; bIdx++) {
    const mVec = msgBitsPadded.slice(bIdx * 3, bIdx * 3 + 3);
    const blockSlots = activeSlots.slice(bIdx * 7, bIdx * 7 + 7);
    const blockDry = dryFlags.slice(bIdx * 7, bIdx * 7 + 7);

    const xVec = blockSlots.map(s => s.uint32Bits & 1);
    const sVec = multiplyHx(xVec);
    const dVec = [
      sVec[0] ^ mVec[0],
      sVec[1] ^ mVec[1],
      sVec[2] ^ mVec[2],
    ];

    const flips = solveWetPaperFlips(dVec, blockDry);
    if (flips === null) {
      throw new StegoCapacityError(
        `Blok ke-${bIdx} memiliki terlalu banyak posisi Wet sehingga sindrom tidak dapat diselesaikan.`
      );
    }

    for (const colIdx of flips) {
      const targetSlot = blockSlots[colIdx];
      const newBits = (targetSlot.uint32Bits ^ 1) >>> 0;
      updates[targetSlot.byteOffset] = newBits;
      attrFlips[targetSlot.attrName] = (attrFlips[targetSlot.attrName] || 0) + 1;
      totalFlips++;
    }
  }

  parser.writeUint32Updates(updates);
  const stegoGlb = parser.toGlbBytes();

  const actualPayloadBits = msgBits.length;
  const embRate = slotsUsed > 0 ? actualPayloadBits / slotsUsed : 0;
  const embEff = totalFlips > 0 ? actualPayloadBits / totalFlips : actualPayloadBits;

  const report = new EmbeddingReport();
  report.totalVertices = totalVertices;
  report.totalSlots = allSlots.length;
  report.drySlots = dryCount;
  report.wetSlots = wetCount;
  report.slotsUsed = slotsUsed;
  report.payloadBytes = payloadRaw.length;
  report.payloadBits = actualPayloadBits;
  report.blocksUsed = numBlocks;
  report.bitsFlipped = totalFlips;
  report.embeddingRate = Math.round(embRate * 10000) / 10000;
  report.embeddingEfficiency = Math.round(embEff * 10000) / 10000;
  report.attrFlips = attrFlips;

  return { stegoGlb, report };
}

/**
 * Mengekstraksi pesan tersembunyi dari berkas .glb ber-stego secara buta
 */
export function extractMessageFromGlb(glbBytes, attributes = TARGET_ATTRIBUTES) {
  const parser = GLBMultiAttrParser.fromArrayBuffer(glbBytes);
  const allSlots = parser.extractInterleavedChannels(attributes);
  const activeSlots = allSlots.filter(s => !isSlotInvariantBoundary(s));

  if (activeSlots.length < 7 * 22) {
    throw new StegoExtractionError("Berkas .glb tidak memiliki cukup kanal atribut untuk menampung header.");
  }

  const extractedBits = [];
  let targetTotalBits = null;

  for (let i = 0; i <= activeSlots.length - 7; i += 7) {
    const blockSlots = activeSlots.slice(i, i + 7);
    const xPrime = blockSlots.map(s => s.uint32Bits & 1);
    const mPrime = multiplyHx(xPrime);
    extractedBits.push(...mPrime);

    if (targetTotalBits === null && extractedBits.length >= 64) {
      const headerBytes = bitsToBytes(extractedBits.slice(0, 64));
      // Check magic
      let magicMatch = true;
      for (let j = 0; j < 4; j++) {
        if (headerBytes[j] !== PAYLOAD_MAGIC[j]) {
          magicMatch = false;
          break;
        }
      }
      if (!magicMatch) {
        throw new StegoExtractionError(
          "Header steganografi GLB-StegaGuard tidak ditemukan pada berkas .glb ini."
        );
      }
      const msgLen = new DataView(headerBytes.buffer, 4, 4).getUint32(0, true);
      if (msgLen > 10000000) {
        throw new StegoExtractionError("Panjang payload pada header tidak valid.");
      }
      targetTotalBits = (8 + msgLen) * 8;
    }

    if (targetTotalBits !== null && extractedBits.length >= targetTotalBits) {
      break;
    }
  }

  if (targetTotalBits === null || extractedBits.length < targetTotalBits) {
    throw new StegoExtractionError("Data pesan terpotong atau tidak lengkap di dalam berkas .glb.");
  }

  const fullBytes = bitsToBytes(extractedBits.slice(0, targetTotalBits));
  const payloadBytes = fullBytes.slice(8);

  try {
    return new TextDecoder("utf-8").decode(payloadBytes);
  } catch (exc) {
    throw new StegoExtractionError(`Gagal mendekode pesan UTF-8: ${exc.message}`);
  }
}