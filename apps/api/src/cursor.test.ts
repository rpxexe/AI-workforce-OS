import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeCursor, keysetQuery, pagingContext } from "./cursor.ts";

// 45 rows, newest first, two sharing a timestamp so the id breaks the tie.
const rows = Array.from({ length: 45 }, (_, i) => ({ id: `r${String(i).padStart(2, "0")}`, at: new Date(Date.UTC(2026, 0, 1, 0, i === 10 ? 11 : i)) }));
const context = pagingContext("org", "test");

/** What the database does with the helper's where/order/take, in memory. */
function fetch(q: { limit: number; cursor?: string; before?: string; last?: "1" }) {
  const k = keysetQuery(q, context, "date", "at");
  const position = decodeCursor(q.cursor ?? q.before, context, "date");
  const sign = k.order === "desc" ? -1 : 1;
  const cmp = (a: { at: Date; id: string }, b: { at: Date; id: string }) => sign * (a.at.getTime() - b.at.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const sorted = rows.toSorted(cmp);
  const after = position ? sorted.filter((r) => cmp(r, { at: position.value, id: position.id }) > 0) : sorted;
  return k.page(after.slice(0, k.take), (r) => r.at);
}
const ids = (p: { page: { id: string }[] }) => p.page.map((r) => r.id);
const newestFirst = rows.toSorted((a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? 1 : -1)).map((r) => r.id);

test("forward pages cover the list once, in order, with cursors both ways", () => {
  const one = fetch({ limit: 20 });
  assert.equal(one.prevCursor, null);
  const two = fetch({ limit: 20, cursor: one.nextCursor! });
  const three = fetch({ limit: 20, cursor: two.nextCursor! });
  assert.deepEqual([...ids(one), ...ids(two), ...ids(three)], newestFirst);
  assert.equal(three.nextCursor, null);
  assert.ok(two.prevCursor && three.prevCursor);
});

test("the last page is the list's end, and walking back from it meets the first page", () => {
  // The dashboard asks for the remainder (45 % 20 = 5) so pages line up with the forward ones.
  const last = fetch({ limit: 5, last: "1" });
  assert.deepEqual(ids(last), newestFirst.slice(40));
  assert.equal(last.nextCursor, null);
  const middle = fetch({ limit: 20, before: last.prevCursor! });
  assert.deepEqual(ids(middle), newestFirst.slice(20, 40));
  assert.ok(middle.nextCursor, "a page reached backward still has a next page");
  const first = fetch({ limit: 20, before: middle.prevCursor! });
  assert.deepEqual(ids(first), newestFirst.slice(0, 20));
  assert.equal(first.prevCursor, null);
  // And forward again from a page reached backward.
  assert.deepEqual(ids(fetch({ limit: 20, cursor: middle.nextCursor! })), newestFirst.slice(40));
});

test("a cursor from another list, or two directions at once, is refused", () => {
  const one = fetch({ limit: 20 });
  assert.throws(() => keysetQuery({ limit: 20, cursor: one.nextCursor! }, pagingContext("org", "other"), "date", "at"), /another search or filter/);
  assert.throws(() => keysetQuery({ limit: 20, cursor: one.nextCursor!, last: "1" }, context, "date", "at"), /only one of/);
});
