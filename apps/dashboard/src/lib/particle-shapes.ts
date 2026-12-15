/**
 * `count` points on the opaque pixels of an RGBA image, as x,y pairs centred on the image and scaled by its longer
 * side (so a square image spans -0.5..0.5). Pixels are shuffled and each is used once before any repeats, so the
 * points cover the whole shape. An image with no opaque pixel gives points at the centre.
 */
export function sampleShape(rgba: ArrayLike<number>, width: number, height: number, count: number, random: () => number): Float32Array {
  const opaque: number[] = [];
  for (let i = 0; i < width * height; i++) if (rgba[i * 4 + 3]! > 128) opaque.push(i);
  for (let i = opaque.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [opaque[i], opaque[j]] = [opaque[j]!, opaque[i]!];
  }
  const points = new Float32Array(count * 2);
  if (opaque.length === 0) return points;
  const side = Math.max(width, height);
  for (let p = 0; p < count; p++) {
    const pixel = opaque[p % opaque.length]!;
    points[p * 2] = ((pixel % width) + 0.5 - width / 2) / side;
    points[p * 2 + 1] = (Math.floor(pixel / width) + 0.5 - height / 2) / side;
  }
  return points;
}
