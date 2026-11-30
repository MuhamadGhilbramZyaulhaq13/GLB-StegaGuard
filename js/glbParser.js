/**
 * glbParser.js
 * Parser dan writer kontainer biner glTF 2.0 (.glb) untuk mengekstraksi serta
 * memodifikasi kanal multi-atribut non-posisi (NORMAL, TANGENT, TEXCOORD_0)
 * dalam format IEEE-754 float32 pada BIN Chunk tanpa menyentuh atribut POSITION.
 */

export const GLB_MAGIC = "glTF";
export const GLB_VERSION = 2;
export const CHUNK_TYPE_JSON = 0x4E4F534A; // "JSON"
export const CHUNK_TYPE_BIN = 0x004E4942;   // "BIN\0"

export const COMPONENT_TYPE_FLOAT = 5126; // IEEE-754 float32
export const TYPE_COMPONENTS = {
  "SCALAR": 1,
  "VEC2": 2,
  "VEC3": 3,
  "VEC4": 4,
};

export const TARGET_ATTRIBUTES = ["NORMAL", "TANGENT", "TEXCOORD_0"];

/**
 * Merepresentasikan satu komponen float32 pada BIN Chunk.
 */
export class FloatChannelSlot {
  constructor(byteOffset, attrName, primitiveIdx, vertexIdx, componentIdx, floatValue, uint32Bits, vectorPeerOffsets) {
    this.byteOffset = byteOffset;
    this.attrName = attrName;
    this.primitiveIdx = primitiveIdx;
    this.vertexIdx = vertexIdx;
    this.componentIdx = componentIdx;
    this.floatValue = floatValue;
    this.uint32Bits = uint32Bits;
    this.vectorPeerOffsets = vectorPeerOffsets;
  }
}

export class GLBParseError extends Error {
  constructor(message) {
    super(message);
    this.name = "GLBParseError";
  }
}

/**
 * Membaca, memetakan kanal multi-atribut, dan menulis ulang berkas .glb.
 */
export class GLBMultiAttrParser {
  constructor(glbBytes) {
    this.rawBytes = glbBytes instanceof ArrayBuffer ? new Uint8Array(glbBytes) : new Uint8Array(glbBytes);
    this.gltf = {};
    this.binChunk = new Uint8Array();
    this.extraChunks = [];
    this._parseGlb();
  }

  static fromFile(path) {
    // Browser version - for file input handling
    throw new Error("Use fromArrayBuffer in browser context");
  }

  static fromArrayBuffer(arrayBuffer) {
    return new GLBMultiAttrParser(arrayBuffer);
  }

  _parseGlb() {
    if (this.rawBytes.length < 12) {
      throw new GLBParseError("Ukuran berkas terlalu kecil untuk header GLB (minimal 12 byte).");
    }

    const view = new DataView(this.rawBytes.buffer, this.rawBytes.byteOffset, this.rawBytes.byteLength);
    const magic = this._readString(view, 0, 4);
    const version = view.getUint32(4, true);
    const totalLength = view.getUint32(8, true);

    if (magic !== GLB_MAGIC) {
      throw new GLBParseError(`Magic header tidak valid: ${magic} (harus 'glTF').`);
    }
    if (version !== GLB_VERSION) {
      throw new GLBParseError(`Versi glTF tidak didukung: ${version} (harus 2).`);
    }
    if (totalLength > this.rawBytes.length) {
      throw new GLBParseError("Header total_length melebihi ukuran berkas aktual.");
    }

    let offset = 12;
    let jsonFound = false;
    let binFound = false;

    while (offset + 8 <= totalLength) {
      const chunkLen = view.getUint32(offset, true);
      const chunkType = view.getUint32(offset + 4, true);
      offset += 8;

      if (offset + chunkLen > totalLength) {
        throw new GLBParseError("Ukuran chunk melebihi batas berkas GLB.");
      }

      const chunkData = this.rawBytes.slice(offset, offset + chunkLen);
      offset += chunkLen;

      if (chunkType === CHUNK_TYPE_JSON && !jsonFound) {
        const decoder = new TextDecoder("utf-8");
        const jsonText = decoder.decode(chunkData).replace(/[\s\x00]+$/, "");
        this.gltf = JSON.parse(jsonText);
        jsonFound = true;
      } else if (chunkType === CHUNK_TYPE_BIN && !binFound) {
        this.binChunk = chunkData;
        binFound = true;
      } else {
        this.extraChunks.push({ type: chunkType, data: chunkData });
      }
    }

    if (!jsonFound) {
      throw new GLBParseError("JSON Chunk tidak ditemukan di dalam berkas .glb.");
    }
    if (!binFound) {
      throw new GLBParseError("BIN Chunk tidak ditemukan di dalam berkas .glb.");
    }
  }

  _readString(view, offset, length) {
    const bytes = new Uint8Array(view.buffer, view.byteOffset + offset, length);
    return new TextDecoder("ascii").decode(bytes);
  }

  getVertexCount() {
    let total = 0;
    const accessors = this.gltf.accessors || [];
    for (const mesh of this.gltf.meshes || []) {
      for (const prim of mesh.primitives || []) {
        const posIdx = prim.attributes?.POSITION;
        if (posIdx !== undefined && posIdx < accessors.length) {
          total += accessors[posIdx].count || 0;
        }
      }
    }
    return total;
  }

  getAvailableAttributes() {
    const counts = { NORMAL: 0, TANGENT: 0, TEXCOORD_0: 0 };
    for (const slot of this.extractInterleavedChannels()) {
      counts[slot.attrName] = (counts[slot.attrName] || 0) + 1;
    }
    return counts;
  }

  extractInterleavedChannels(attributes = TARGET_ATTRIBUTES) {
    const accessors = this.gltf.accessors || [];
    const bufferViews = this.gltf.bufferViews || [];
    const slots = [];
    const seenOffsets = new Set();

    let primCounter = 0;
    for (const mesh of this.gltf.meshes || []) {
      for (const prim of mesh.primitives || []) {
        const primAttrs = prim.attributes || {};
        const attrMeta = {};
        let maxCount = 0;

        for (const attrName of attributes) {
          const accIdx = primAttrs[attrName];
          if (accIdx === undefined || accIdx >= accessors.length) continue;
          const acc = accessors[accIdx];
          if (acc.componentType !== COMPONENT_TYPE_FLOAT) continue;
          const nComp = TYPE_COMPONENTS[acc.type] || 0;
          if (nComp === 0) continue;

          const bvIdx = acc.bufferView;
          if (bvIdx === undefined || bvIdx >= bufferViews.length) continue;
          const bv = bufferViews[bvIdx];
          if (bv.buffer !== 0) continue;

          const baseOffset = (bv.byteOffset || 0) + (acc.byteOffset || 0);
          const stride = bv.byteStride || nComp * 4;
          const count = acc.count || 0;
          maxCount = Math.max(maxCount, count);

          attrMeta[attrName] = { baseOffset, stride, nComp, count };
        }

        for (let vIdx = 0; vIdx < maxCount; vIdx++) {
          for (const attrName of attributes) {
            const meta = attrMeta[attrName];
            if (!meta || vIdx >= meta.count) continue;

            const { baseOffset, stride, nComp } = meta;
            const vecOffsets = [];
            for (let c = 0; c < nComp; c++) {
              vecOffsets.push(baseOffset + vIdx * stride + c * 4);
            }

            for (let cIdx = 0; cIdx < vecOffsets.length; cIdx++) {
              const bytePos = vecOffsets[cIdx];
              if (seenOffsets.has(bytePos)) continue;
              if (bytePos + 4 > this.binChunk.length) continue;
              seenOffsets.add(bytePos);

              const view = new DataView(this.binChunk.buffer, this.binChunk.byteOffset + bytePos, 4);
              const fVal = view.getFloat32(0, true);
              const uBits = view.getUint32(0, true);

              slots.push(new FloatChannelSlot(
                bytePos,
                attrName,
                primCounter,
                vIdx,
                cIdx,
                fVal,
                uBits,
                vecOffsets
              ));
            }
          }
        }
        primCounter++;
      }
    }

    return slots;
  }

  writeUint32Updates(updates) {
    for (const [bytePos, newUint32] of Object.entries(updates)) {
      const pos = parseInt(bytePos, 10);
      if (pos >= 0 && pos <= this.binChunk.length - 4) {
        const view = new DataView(this.binChunk.buffer, this.binChunk.byteOffset + pos, 4);
        view.setUint32(0, newUint32, true);
      }
    }
  }

  toGlbBytes() {
    const jsonBytes = new TextEncoder().encode(JSON.stringify(this.gltf));
    const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
    const jsonChunkData = new Uint8Array(jsonBytes.length + jsonPad);
    jsonChunkData.set(jsonBytes);
    // Padding with spaces (0x20)
    for (let i = 0; i < jsonPad; i++) {
      jsonChunkData[jsonBytes.length + i] = 0x20;
    }

    const binPad = (4 - (this.binChunk.length % 4)) % 4;
    const binChunkData = new Uint8Array(this.binChunk.length + binPad);
    binChunkData.set(this.binChunk);
    // Padding with zeros

    let extraBytes = new Uint8Array(0);
    for (const chunk of this.extraChunks) {
      const pad = (4 - (chunk.data.length % 4)) % 4;
      const padded = new Uint8Array(chunk.data.length + pad);
      padded.set(chunk.data);
      const chunkHeader = new Uint8Array(8);
      const chunkView = new DataView(chunkHeader.buffer);
      chunkView.setUint32(0, padded.length, true);
      chunkView.setUint32(4, chunk.type, true);
      extraBytes = concatUint8Arrays(extraBytes, chunkHeader, padded);
    }

    const totalLength = 12 + 8 + jsonChunkData.length + 8 + binChunkData.length + extraBytes.length;

    const header = new Uint8Array(12);
    const headerView = new DataView(header.buffer);
    headerView.setUint32(0, 0x46546C67, true); // "glTF" in little-endian
    headerView.setUint32(4, GLB_VERSION, true);
    headerView.setUint32(8, totalLength, true);

    const jsonChunkHeader = new Uint8Array(8);
    const jsonChunkView = new DataView(jsonChunkHeader.buffer);
    jsonChunkView.setUint32(0, jsonChunkData.length, true);
    jsonChunkView.setUint32(4, CHUNK_TYPE_JSON, true);

    const binChunkHeader = new Uint8Array(8);
    const binChunkView = new DataView(binChunkHeader.buffer);
    binChunkView.setUint32(0, binChunkData.length, true);
    binChunkView.setUint32(4, CHUNK_TYPE_BIN, true);

    const result = new Uint8Array(totalLength);
    let pos = 0;
    result.set(header, pos); pos += header.length;
    result.set(jsonChunkHeader, pos); pos += jsonChunkHeader.length;
    result.set(jsonChunkData, pos); pos += jsonChunkData.length;
    result.set(binChunkHeader, pos); pos += binChunkHeader.length;
    result.set(binChunkData, pos); pos += binChunkData.length;
    if (extraBytes.length > 0) {
      result.set(extraBytes, pos);
    }

    return result.buffer;
  }

  save(outPath) {
    throw new Error("Use toGlbBytes() and download via Blob in browser");
  }
}

function concatUint8Arrays(...arrays) {
  const totalLength = arrays.reduce((sum, arr) => sum + arr.length, 0);
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const arr of arrays) {
    result.set(arr, offset);
    offset += arr.length;
  }
  return result;
}

/**
 * Membuat berkas .glb sampel berbentuk bola UV (UV Sphere) dengan atribut lengkap:
 * POSITION, NORMAL, TANGENT, dan TEXCOORD_0 (> 86 verteks) untuk keperluan uji coba.
 */
export function generateSampleSphereGlb(latSegments = 16, lonSegments = 24) {
  const positions = [];
  const normals = [];
  const tangents = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= latSegments; i++) {
    const theta = i * Math.PI / latSegments;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);

    for (let j = 0; j <= lonSegments; j++) {
      const phi = j * 2 * Math.PI / lonSegments;
      const sinP = Math.sin(phi);
      const cosP = Math.cos(phi);

      const nx = cosP * sinT;
      const ny = cosT;
      const nz = sinP * sinT;

      // Tangent along increasing phi (normalized)
      let tx = -sinP;
      let ty = 0;
      let tz = cosP;
      const tLen = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
      tx /= tLen; ty /= tLen; tz /= tLen;

      const u = j / lonSegments;
      const v = i / latSegments;

      positions.push(nx, ny, nz);
      normals.push(nx, ny, nz);
      tangents.push(tx, ty, tz, 1.0);
      uvs.push(u, v);
    }
  }

  for (let i = 0; i < latSegments; i++) {
    for (let j = 0; j < lonSegments; j++) {
      const first = i * (lonSegments + 1) + j;
      const second = first + lonSegments + 1;
      indices.push(first, second, first + 1, second, second + 1, first + 1);
    }
  }

  const vCount = positions.length / 3;

  // Build binary buffer
  const posBin = new Float32Array(positions).buffer;
  const normBin = new Float32Array(normals).buffer;
  const tanBin = new Float32Array(tangents).buffer;
  const uvBin = new Float32Array(uvs).buffer;
  const idxBin = new Uint16Array(indices).buffer;

  const binData = concatUint8Arrays(
    new Uint8Array(posBin),
    new Uint8Array(normBin),
    new Uint8Array(tanBin),
    new Uint8Array(uvBin),
    new Uint8Array(idxBin)
  );

  const binPad = (4 - (binData.length % 4)) % 4;
  const binChunkData = new Uint8Array(binData.length + binPad);
  binChunkData.set(binData);

  const offsetPos = 0;
  const offsetNorm = posBin.byteLength;
  const offsetTan = offsetNorm + normBin.byteLength;
  const offsetUv = offsetTan + tanBin.byteLength;
  const offsetIdx = offsetUv + uvBin.byteLength;

  const gltfDict = {
    asset: { version: "2.0", generator: "GLB-StegaGuard Sample Generator" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: "StegaSphere" }],
    meshes: [{
      name: "StegaSphereMesh",
      primitives: [{
        attributes: {
          POSITION: 0,
          NORMAL: 1,
          TANGENT: 2,
          TEXCOORD_0: 3,
        },
        indices: 4,
      }],
    }],
    buffers: [{ byteLength: binData.length }],
    bufferViews: [
      { buffer: 0, byteOffset: offsetPos, byteLength: posBin.byteLength, target: 34962 },
      { buffer: 0, byteOffset: offsetNorm, byteLength: normBin.byteLength, target: 34962 },
      { buffer: 0, byteOffset: offsetTan, byteLength: tanBin.byteLength, target: 34962 },
      { buffer: 0, byteOffset: offsetUv, byteLength: uvBin.byteLength, target: 34962 },
      { buffer: 0, byteOffset: offsetIdx, byteLength: idxBin.byteLength, target: 34963 },
    ],
    accessors: [
      {
        bufferView: 0, componentType: 5126, count: vCount, type: "VEC3",
        min: [-1, -1, -1], max: [1, 1, 1]
      },
      { bufferView: 1, componentType: 5126, count: vCount, type: "VEC3" },
      { bufferView: 2, componentType: 5126, count: vCount, type: "VEC4" },
      { bufferView: 3, componentType: 5126, count: vCount, type: "VEC2" },
      { bufferView: 4, componentType: 5123, count: indices.length, type: "SCALAR" },
    ],
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(gltfDict));
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const jsonChunkData = new Uint8Array(jsonBytes.length + jsonPad);
  jsonChunkData.set(jsonBytes);
  for (let i = 0; i < jsonPad; i++) {
    jsonChunkData[jsonBytes.length + i] = 0x20;
  }

  const totalLen = 12 + 8 + jsonChunkData.length + 8 + binChunkData.length;

  const header = new Uint8Array(12);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, 0x46546C67, true);
  headerView.setUint32(4, GLB_VERSION, true);
  headerView.setUint32(8, totalLen, true);

  const jsonChunkHeader = new Uint8Array(8);
  const jsonChunkView = new DataView(jsonChunkHeader.buffer);
  jsonChunkView.setUint32(0, jsonChunkData.length, true);
  jsonChunkView.setUint32(4, CHUNK_TYPE_JSON, true);

  const binChunkHeader = new Uint8Array(8);
  const binChunkView = new DataView(binChunkHeader.buffer);
  binChunkView.setUint32(0, binChunkData.length, true);
  binChunkView.setUint32(4, CHUNK_TYPE_BIN, true);

  const result = new Uint8Array(totalLen);
  let pos = 0;
  result.set(header, pos); pos += header.length;
  result.set(jsonChunkHeader, pos); pos += jsonChunkHeader.length;
  result.set(jsonChunkData, pos); pos += jsonChunkData.length;
  result.set(binChunkHeader, pos); pos += binChunkHeader.length;
  result.set(binChunkData, pos);

  return result.buffer;
}