import assert from "node:assert/strict";
import { test } from "node:test";
import * as skullet from "skullet";

// globals.css styles skullet's wrapper elements by these attribute names (flex gap pass-through, .skullet-fill).
test("skullet keeps the wrapper attribute names globals.css relies on", () => {
  // Exported at runtime but not in skullet's public types.
  const { ATTR_REVEAL, ATTR_PANE, ATTR_LOADING, ATTR_GHOST, ATTR_SNAPSHOT } = skullet as unknown as Record<string, string>;
  assert.deepEqual(
    { ATTR_REVEAL, ATTR_PANE, ATTR_LOADING, ATTR_GHOST, ATTR_SNAPSHOT },
    {
      ATTR_REVEAL: "skullet-reveal",
      ATTR_PANE: "skullet-pane",
      ATTR_LOADING: "skullet-loading",
      ATTR_GHOST: "skullet-ghost",
      ATTR_SNAPSHOT: "skullet-snapshot",
    },
  );
});
