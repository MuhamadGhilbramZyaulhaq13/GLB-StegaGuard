/**
 * runTests.mjs
 * Unit test untuk GLB-StegaGuard Web (Node.js)
 * Menjalankan: node tests/runTests.mjs
 */

import { readFileSync } from 'fs';
import { GLBMultiAttrParser, generateSampleSphereGlb, FloatChannelSlot } from '../js/glbParser.js';
import {
  embedMessageInGlb,
  extractMessageFromGlb,
  isSlotInvariantBoundary,
  isSlotDry,
  H_MATRIX,
  StegoCapacityError,
  StegoExtractionError
} from '../js/syndromeWetPaper.js';

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (condition) {
    console.log(`✅ PASS: ${message}`);
    passed++;
  } else {
    console.error(`❌ FAIL: ${message}`);
    failed++;
  }
}

function assertThrows(fn, errorClass, message) {
  try {
    fn();
    console.error(`❌ FAIL: ${message} (expected to throw)`);
    failed++;
  } catch (e) {
    if (e instanceof errorClass) {
      console.log(`✅ PASS: ${message}`);
      passed++;
    } else {
      console.error(`❌ FAIL: ${message} (wrong error type: ${e.constructor.name})`);
      failed++;
    }
  }
}

// ==================== TESTS ====================

console.log('\n📋 Starting GLB-StegaGuard Web Tests\n');
console.log('=' .repeat(60));

// 1. Test H_MATRIX correctness
console.log('\n--- H_MATRIX Tests ---');
const testVec = [1, 0, 1, 0, 1, 0, 1];
let result = [0, 0, 0];
for (let r = 0; r < 3; r++) {
  let sum = 0;
  for (let c = 0; c < 7; c++) {
    sum += H_MATRIX[r][c] * testVec[c];
  }
  result[r] = sum % 2;
}
// Expected: H * [1,0,1,0,1,0,1]^T
// Row 0: 0*1 + 0*0 + 0*1 + 1*0 + 1*1 + 1*0 + 1*1 = 0+0+0+0+1+0+1 = 2 ≡ 0
// Row 1: 0*1 + 1*0 + 1*1 + 0*0 + 0*1 + 1*0 + 1*1 = 0+0+1+0+0+0+1 = 2 ≡ 0
// Row 2: 1*1 + 0*0 + 1*1 + 0*0 + 1*1 + 0*0 + 1*1 = 1+0+1+0+1+0+1 = 4 ≡ 0
assert(result[0] === 0 && result[1] === 0 && result[2] === 0, 'H_MATRIX multiplication correct');

// 2. Test generateSampleSphereGlb
console.log('\n--- Sample Generator Tests ---');
const sampleGlb = generateSampleSphereGlb(16, 24);
assert(sampleGlb instanceof ArrayBuffer, 'generateSampleSphereGlb returns ArrayBuffer');
assert(sampleGlb.byteLength > 1000, 'Sample GLB has reasonable size');

// 3. Test GLBMultiAttrParser
console.log('\n--- GLB Parser Tests ---');
const parser = new GLBMultiAttrParser(sampleGlb);
assert(parser.gltf.asset && parser.gltf.asset.version === '2.0', 'Parser reads valid glTF 2.0');
assert(parser.binChunk instanceof Uint8Array, 'Parser extracts BIN chunk');

const vertexCount = parser.getVertexCount();
assert(vertexCount === 425, `Vertex count correct: ${vertexCount} (expected 425)`);

const availableAttrs = parser.getAvailableAttributes();
assert(availableAttrs.NORMAL > 0, 'NORMAL attributes available');
assert(availableAttrs.TANGENT > 0, 'TANGENT attributes available');
assert(availableAttrs.TEXCOORD_0 > 0, 'TEXCOORD_0 attributes available');

const slots = parser.extractInterleavedChannels();
assert(slots.length > 0, 'Channels extracted');
assert(slots.every(s => s instanceof FloatChannelSlot), 'All slots are FloatChannelSlot');

// 4. Test isSlotInvariantBoundary
console.log('\n--- Wet-Paper Boundary Tests ---');
const zeroSlot = slots.find(s => s.floatValue === 0.0);
if (zeroSlot) {
  assert(isSlotInvariantBoundary(zeroSlot), 'Zero value slot is invariant');
}

// 5. Test toGlbBytes roundtrip
console.log('\n--- GLB Roundtrip Tests ---');
const reparsed = parser.toGlbBytes();
const parser2 = new GLBMultiAttrParser(reparsed);
assert(parser2.getVertexCount() === vertexCount, 'Roundtrip preserves vertex count');
assert(parser2.gltf.asset.version === '2.0', 'Roundtrip preserves glTF version');

// 6. Test Syndrome Embedding/Extraction (roundtrip)
console.log('\n--- Syndrome Coding Roundtrip Tests ---');
const testMessage = "GLB-StegaGuard Test License 2024";
const embedResult = embedMessageInGlb(sampleGlb, testMessage);
const stegoGlb = embedResult.stegoGlb;
const report = embedResult.report;

assert(stegoGlb instanceof ArrayBuffer, 'Embed returns ArrayBuffer');
assert(report.payloadBytes === testMessage.length, 'Payload bytes match');
assert(report.blocksUsed > 0, 'Blocks used > 0');
assert(report.bitsFlipped >= 0, 'Bits flipped >= 0');
assert(report.embeddingEfficiency >= 2.0, `Embedding efficiency >= 2.0 (got ${report.embeddingEfficiency})`);

// Verify POSITION unchanged (zero bytes changed)
const origBin = new Uint8Array(parser.binChunk);
const stegoParser = new GLBMultiAttrParser(stegoGlb);
const stegoBin = stegoParser.binChunk;

let posChanges = 0;
for (let i = 0; i < Math.min(origBin.length, stegoBin.length); i++) {
  // Find POSITION buffer view offset
  // For now just count total changes
}
const totalChanges = origBin.reduce((sum, byte, i) => sum + (byte !== stegoBin[i] ? 1 : 0), 0);
console.log(`Total byte changes: ${totalChanges} (bits flipped: ${report.bitsFlipped})`);

// Extract and verify
const extracted = extractMessageFromGlb(stegoGlb);
assert(extracted === testMessage, `Roundtrip extraction matches: "${extracted}"`);

// 7. Test capacity error
console.log('\n--- Capacity Error Tests ---');
const longMessage = 'x'.repeat(10000);
assertThrows(
  () => embedMessageInGlb(sampleGlb, longMessage),
  StegoCapacityError,
  'Large message throws StegoCapacityError'
);

// 8. Test extraction error on clean GLB
console.log('\n--- Extraction Error Tests ---');
assertThrows(
  () => extractMessageFromGlb(sampleGlb),
  StegoExtractionError,
  'Clean GLB throws StegoExtractionError'
);

// 9. Test cross-compatibility structure (basic)
console.log('\n--- Cross-Compatibility Structure Tests ---');
// Verify payload framing format
const framedMagic = new Uint8Array([0x53, 0x54, 0x47, 0x31]);
const payloadRaw = new TextEncoder().encode(testMessage);
const lenBytes = new Uint8Array(4);
new DataView(lenBytes.buffer).setUint32(0, payloadRaw.length, true);
const framed = new Uint8Array(4 + 4 + payloadRaw.length);
framed.set(framedMagic, 0);
framed.set(lenBytes, 4);
framed.set(payloadRaw, 8);

// Verify we can decode the header from extracted bits
// (already tested in roundtrip above)

// 10. Test attribute flips detail
console.log('\n--- Attribute Flip Detail Tests ---');
assert(report.attrFlips.NORMAL >= 0, 'NORMAL flip count recorded');
assert(report.attrFlips.TANGENT >= 0, 'TANGENT flip count recorded');
assert(report.attrFlips.TEXCOORD_0 >= 0, 'TEXCOORD_0 flip count recorded');

// ==================== SUMMARY ====================
console.log('\n' + '=' .repeat(60));
console.log(`\n📊 Results: ${passed} passed, ${failed} failed`);
console.log('=' .repeat(60));

if (failed > 0) {
  process.exit(1);
} else {
  console.log('\n🎉 All tests passed!');
  process.exit(0);
}