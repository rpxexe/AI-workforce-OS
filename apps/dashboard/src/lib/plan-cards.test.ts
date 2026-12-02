import assert from "node:assert/strict";
import { test } from "node:test";
import { PLAN_IDS, PLANS } from "@workforce/shared";
import { planCards } from "./plan-cards.ts";

test("planCards: every plan in PLAN_IDS order, prices from PLANS, demo only on the top plan", () => {
  const cards = planCards();
  assert.deepEqual(
    cards.map((c) => c.id),
    [...PLAN_IDS],
  );
  assert.equal(cards[0]?.priceLabel, "$0");
  for (const card of cards.slice(1)) assert.equal(card.priceLabel, `$${PLANS[card.id].monthlyUsd}/mo`);
  assert.deepEqual(
    cards.map((c) => c.cta),
    ["signup", "signup", "signup", "demo-and-signup"],
  );
  for (const card of cards) {
    assert.equal(card.name, PLANS[card.id].name);
    assert.ok(card.limits.length > 0, card.id);
  }
});

test("planCards: limits read as plain lines with grouped numbers", () => {
  const starter = planCards().find((c) => c.id === "starter");
  assert.ok(starter?.limits.includes("1,000 conversations per period"), starter?.limits.join(" | "));
  assert.ok(starter?.limits.includes("3 AI employees"));
});
