/**
 * sampleGenerator.js
 * Generator UV Sphere .glb di browser — menghasilkan model bola UV (425 verteks)
 * lengkap dengan POSITION, NORMAL, TANGENT, dan TEXCOORD_0 langsung di memori browser.
 *
 * Re-export dari glbParser.js karena fungsi generate sudah didefinisikan di sana.
 */

export { generateSampleSphereGlb } from './glbParser.js';