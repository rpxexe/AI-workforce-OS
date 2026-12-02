import assert from "node:assert/strict";
import { test } from "node:test";
import { firstPage, pageCount, pageIndex, queryOf, settle, step } from "./cursor-pages.ts";

const none = { nextCursor: null, prevCursor: null };

test("Next and Previous follow the shown page's cursors, one page at a time", () => {
  const two = step(firstPage, "next", { nextCursor: "A", prevCursor: null }, 20);
  assert.deepEqual(two, { request: { cursor: "A" }, page: 1, fromEnd: false });
  assert.equal(queryOf(two, 20), "limit=20&cursor=A");
  const three = step(two, "next", { nextCursor: "B", prevCursor: "a" }, 20);
  assert.equal(three.page, 2);
  const back = step(three, "prev", { nextCursor: null, prevCursor: "b" }, 20);
  assert.deepEqual(back, { request: { before: "b" }, page: 1, fromEnd: false });
  assert.equal(queryOf(back, 20), "limit=20&before=b");
  // Previous onto page 1 opens the real first page, with no cursor.
  assert.equal(step(back, "prev", { nextCursor: "B", prevCursor: "x" }, 20), firstPage);
  // No cursor that way: nothing happens.
  assert.equal(step(three, "next", { nextCursor: null, prevCursor: "b" }, 20), three);
  assert.equal(step(firstPage, "prev", none, 20), firstPage);
});

test("Last asks for the remainder when the total is known, so pages line up", () => {
  const last = step(firstPage, "last", none, 20, 45);
  assert.equal(queryOf(last, 20), "limit=5&last=1");
  assert.equal(pageCount(last, 20, 45, null), 3);
  assert.equal(pageIndex(last, 3), 2);
  // Previous from the end walks back with full pages; the front number follows from the total.
  const middle = step(last, "prev", { nextCursor: null, prevCursor: "p" }, 20, 45);
  assert.deepEqual([queryOf(middle, 20), pageIndex(middle, 3)], ["limit=20&before=p", 1]);
  // A total that divides evenly: the last page is a full one.
  assert.equal(queryOf(step(firstPage, "last", none, 20, 40), 20), "limit=20&last=1");
  // No total: a full last page, and its front number is unknown.
  const lastUncounted = step(firstPage, "last", none, 20);
  assert.equal(queryOf(lastUncounted, 20), "limit=20&last=1");
  assert.equal(pageCount(lastUncounted, 20, undefined, null), undefined);
  assert.equal(pageIndex(lastUncounted, undefined), undefined);
});

test("Next from a page reached from the end moves toward the end", () => {
  const last = step(firstPage, "last", none, 20, 45);
  const middle = step(last, "prev", { nextCursor: null, prevCursor: "p" }, 20, 45);
  const again = step(middle, "next", { nextCursor: "n", prevCursor: "q" }, 20, 45);
  assert.deepEqual([again.page, again.fromEnd, queryOf(again, 20)], [0, true, "limit=20&cursor=n"]);
});

test("the page count comes from the total when known, else from the pages reached", () => {
  const two = step(firstPage, "next", { nextCursor: "A", prevCursor: null }, 20);
  assert.equal(pageCount(firstPage, 20, 95, "A"), 5);
  assert.equal(pageCount(two, 20, undefined, "B"), 3);
  assert.equal(pageCount(two, 20, undefined, null), 2);
  // A stale total never hides pages already reached.
  assert.equal(pageCount(two, 20, 10, "B"), 3);
  assert.equal(pageCount(firstPage, 20, 0, null), 1);
});

test("a page emptied by deletions goes back to page 1; page 1 stays", () => {
  const two = step(firstPage, "next", { nextCursor: "A", prevCursor: null }, 20);
  assert.equal(settle(two, 0), firstPage);
  assert.equal(settle(two, 3), two);
  assert.equal(settle(firstPage, 0), firstPage);
});
