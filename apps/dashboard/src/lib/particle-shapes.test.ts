import assert from "node:assert/strict";
import { test } from "node:test";
import { sampleShape } from "./particle-shapes.ts";

// A 4x4 RGBA image whose only opaque pixels are (1,1) and (2,2).
function image() {
  const data = new Uint8ClampedArray(4 * 4 * 4);
  for (const [x, y] of [[1, 1], [2, 2]] as const) data[(y * 4 + x) * 4 + 3] = 255;
  return data;
}

test("sampleShape: every point sits on an opaque pixel, centred and scaled to the image", () => {
  const points = sampleShape(image(), 4, 4, 10, () => 0.5);
  assert.equal(points.length, 20);
  // Pixel centres (1.5, 1.5) and (2.5, 2.5) on a 4-wide image, centred: -0.125 and 0.125.
  for (let i = 0; i < points.length; i += 2) {
    assert.ok([-0.125, 0.125].includes(points[i]!), `x ${points[i]}`);
    assert.equal(points[i], points[i + 1]);
  }
});

test("sampleShape: uses every opaque pixel before repeating one", () => {
  const points = sampleShape(image(), 4, 4, 2, Math.random);
  assert.deepEqual([...points].sort(), [-0.125, -0.125, 0.125, 0.125]);
});

test("sampleShape: an empty image gives points at the centre", () => {
  const points = sampleShape(new Uint8ClampedArray(64), 4, 4, 3, Math.random);
  assert.deepEqual([...points], [0, 0, 0, 0, 0, 0]);
});
