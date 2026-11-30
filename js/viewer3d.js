/**
 * viewer3d.js
 * Inisialisasi Three.js & GLTFLoader side-by-side dengan OrbitControls.
 * Mendukung wireframe mode dan sinkronisasi kamera antara kedua viewer.
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export class Viewer3D {
  /**
   * @param {HTMLElement} container - Target container element (div)
   * @param {Object} opts - { backgroundColor, wireframe }
   */
  constructor(container, opts = {}) {
    this.container = container;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(opts.backgroundColor || 0x0f172a);

    const w = container.clientWidth || 300;
    const h = container.clientHeight || 300;

    this.camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 1000);
    this.camera.position.set(0, 1.5, 3);
    this.camera.lookAt(0, 0, 0);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.05;
    this.orbit.minDistance = 0.1;
    this.orbit.maxDistance = 500;

    // Pencahayaan seimbang
    const hemi = new THREE.HemisphereLight(0x8abde0, 0x334455, 1.2);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xffffff, 1.5);
    sun.position.set(3, 5, 3);
    this.scene.add(sun);

    const fill = new THREE.DirectionalLight(0x4488aa, 0.5);
    fill.position.set(-3, 2, -2);
    this.scene.add(fill);

    // State
    this.wireframe = opts.wireframe || false;
    this.modelGroup = null;
    this.loader = new GLTFLoader();
  }

  /**
   * Load model dari ArrayBuffer GLB menggunakan GLTFLoader.parse()
   */
  async loadFromArrayBuffer(glbArrayBuffer) {
    return new Promise((resolve, reject) => {
      this.loader.parse(glbArrayBuffer, '', (gltf) => {
        this._setModel(gltf.scene);
        resolve(gltf);
      }, (err) => {
        reject(new Error(`GLTFLoader parse error: ${err.message || err}`));
      });
    });
  }

  /**
   * Load model dari Uint8Array/ArrayBuffer raw GLB bytes
   */
  loadFromGlbBytes(glbBytes) {
    const buffer = glbBytes instanceof ArrayBuffer
      ? glbBytes
      : glbBytes.buffer.slice(glbBytes.byteOffset, glbBytes.byteOffset + glbBytes.byteLength);
    return this.loadFromArrayBuffer(buffer);
  }

  _setModel(object) {
    // Hapus model lama
    if (this.modelGroup) {
      this.scene.remove(this.modelGroup);
      this._disposeGroup(this.modelGroup);
    }

    // Auto-center & auto-scale menggunakan Box3
    const box = new THREE.Box3().setFromObject(object);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());

    const maxDim = Math.max(size.x, size.y, size.z);
    const scale = maxDim > 0 ? 2 / maxDim : 1;

    object.position.sub(center);
    object.scale.setScalar(scale);

    this.modelGroup = object;
    this.scene.add(object);

    // Apply wireframe
    this._applyWireframe(this.wireframe);

    // Camera reset
    this.camera.position.set(0, 1.5, 3);
    this.camera.lookAt(0, 0, 0);
    this.orbit.target.set(0, 0, 0);
    this.orbit.update();
  }

  setWireframe(enabled) {
    this.wireframe = enabled;
    this._applyWireframe(enabled);
  }

  _applyWireframe(enabled) {
    if (!this.modelGroup) return;
    this.modelGroup.traverse(obj => {
      if (obj.isMesh) {
        if (Array.isArray(obj.material)) {
          obj.material.forEach(m => { m.wireframe = enabled; });
        } else {
          obj.material.wireframe = enabled;
        }
      }
    });
  }

  _disposeGroup(group) {
    group.traverse(obj => {
      if (obj.isMesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach(m => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
  }

  render() {
    this.orbit.update();
    this.renderer.render(this.scene, this.camera);
  }

  resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w === 0 || h === 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  dispose() {
    if (this.modelGroup) {
      this._disposeGroup(this.modelGroup);
    }
    this.renderer.dispose();
  }
}

/**
 * SideBySideViewers: Mengelola dua Viewer3D berdampingan
 * dengan opsional sinkronisasi kamera.
 */
export class SideBySideViewers {
  constructor(containerA, containerB) {
    this.viewerA = new Viewer3D(containerA);
    this.viewerB = new Viewer3D(containerB);
    this.syncCamera = false;
    this._animating = false;
  }

  startAnimate() {
    if (this._animating) return;
    this._animating = true;
    this._loop();
  }

  _loop() {
    if (!this._animating) return;
    requestAnimationFrame(() => this._loop());

    if (this.syncCamera) {
      this.viewerB.camera.position.copy(this.viewerA.camera.position);
      this.viewerB.camera.quaternion.copy(this.viewerA.camera.quaternion);
      this.viewerB.orbit.target.copy(this.viewerA.orbit.target);
    }

    this.viewerA.render();
    this.viewerB.render();
  }

  stopAnimate() {
    this._animating = false;
  }

  setWireframe(enabled) {
    this.viewerA.setWireframe(enabled);
    this.viewerB.setWireframe(enabled);
  }

  resize() {
    this.viewerA.resize();
    this.viewerB.resize();
  }

  setSyncCamera(enabled) {
    this.syncCamera = enabled;
  }
}