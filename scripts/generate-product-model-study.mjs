import { writeFile } from 'node:fs/promises';
import { BoxGeometry, Group, LatheGeometry, Mesh, MeshStandardMaterial, Vector2 } from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// GLTFExporter uses FileReader to assemble binary output in the browser.
globalThis.FileReader = class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend();
  }
};

const bottle = new Group();
const material = (color, roughness) => new MeshStandardMaterial({ color, roughness });

function addProfile(name, points, surface) {
  const shape = new LatheGeometry(points.map(([radius, height]) => new Vector2(radius, height)), 64);
  const mesh = new Mesh(shape, surface);
  mesh.name = name;
  bottle.add(mesh);
}

// Provisional proportions in metres. Cap, base, fill and rear are assumptions.
// The plain wrap is a placeholder. The verified photo carries the real label.
addProfile('Bottle study', [
  [0, 0], [.024, 0], [.032, .002], [.036, .007], [.037, .02],
  [.037, .128], [.036, .139], [.033, .151], [.027, .164],
  [.023, .175], [.022, .186], [.0235, .2], [0, .2],
], material('#89992d', .26));

const label = material('#f1efe0', .83);
const labelShape = new LatheGeometry(
  [new Vector2(.03715, .027), new Vector2(.03715, .120)],
  40, -.88, 1.76
);
const labelMesh = new Mesh(labelShape, label);
labelMesh.name = 'Unprinted label study';
bottle.add(labelMesh);

const cap = material('#e4e2d2', .49);
addProfile('Cap study', [
  [0, .193], [.0245, .193], [.0255, .194], [.0263, .197],
  [.0263, .209], [.0252, .212], [.0237, .213], [0, .213],
], cap);
const grips = Array.from({ length: 64 }, (_, index) => {
  const angle = index * Math.PI / 32;
  return new BoxGeometry(.0007, .012, .0014)
    .rotateY(angle)
    .translate(Math.sin(angle) * .0263, .203, Math.cos(angle) * .0263);
});
bottle.add(new Mesh(mergeGeometries(grips), cap));

const output = await new GLTFExporter().parseAsync(bottle, { binary: true, trs: false });
if (!(output instanceof ArrayBuffer) || output.byteLength > 1_000_000) {
  throw new Error('The binary model exceeds the product model budget or failed to export.');
}
await writeFile(new URL('../public/models/products/kissed-by-gods-study-v1.glb', import.meta.url), Buffer.from(output));
