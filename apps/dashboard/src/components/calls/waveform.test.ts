import assert from "node:assert/strict";
import { test } from "node:test";
import { peaksOf } from "./waveform.ts";

test("peaks are the loudest sample per slice, across both channels, scaled to the loudest", () => {
  const left = new Float32Array([0.1, -0.2, 0, 0, 0.05, 0.05]);
  const right = new Float32Array([0, 0, 0.4, 0, 0, -0.1]);
  assert.deepEqual(peaksOf([left, right], 3), [0.5, 1, 0.25]);
  assert.deepEqual(peaksOf([new Float32Array(0)], 10), []);
  assert.deepEqual(peaksOf([new Float32Array(4)], 2), [0, 0], "silence stays flat");
});
