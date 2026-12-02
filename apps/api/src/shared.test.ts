import assert from "node:assert/strict";
import { test } from "node:test";
import type { LiveEvent } from "@workforce/shared";
import { localShared, redisShared } from "./shared.ts";

const url = process.env.REDIS_URL;
const log = { error: (obj: object, msg: string) => console.error(msg, obj), warn: (obj: object, msg: string) => console.warn(msg, obj) };

test("the in-process counter counts per key within a window", async () => {
  const { count } = localShared();
  assert.equal((await count("a", 60_000)).count, 1);
  assert.equal((await count("a", 60_000)).count, 2);
  assert.equal((await count("b", 60_000)).count, 1);
  const { resetMs } = await count("a", 60_000);
  assert.ok(resetMs > 0 && resetMs <= 60_000);
  assert.equal(await localShared().ping(), "off");
});

test("two API instances share live events, counters and broadcasts through Redis", { skip: !url && "REDIS_URL not set", timeout: 10_000 }, async () => {
  const a = redisShared(url!, log);
  const b = redisShared(url!, log);
  const id = `test-${Date.now()}-${Math.random()}`;
  try {
    const events: LiveEvent[] = [];
    const elsewhere: LiveEvent[] = [];
    const gotEvent = new Promise<void>((resolve) =>
      b.live.subscribe(id, (e) => {
        events.push(e);
        resolve();
      }),
    );
    const stopOther = b.live.subscribe(`${id}-other`, (e) => elsewhere.push(e));

    const seenOnB: string[] = [];
    let gotBroadcast!: () => void;
    const broadcastArrived = new Promise<void>((r) => (gotBroadcast = r));
    b.broadcast<string>(`t-${id}`, (msg) => {
      seenOnB.push(msg);
      gotBroadcast();
    });
    const seenOnA: string[] = [];
    const sendFromA = a.broadcast<string>(`t-${id}`, (msg) => seenOnA.push(msg));

    // Let the subscriptions reach Redis first; pub/sub does not keep messages for late subscribers.
    await new Promise((r) => setTimeout(r, 300));
    a.live.publish(id, { type: "inbox_changed" });
    sendFromA("hello");
    await Promise.all([gotEvent, broadcastArrived]);
    assert.deepEqual(events, [{ type: "inbox_changed" }]);
    assert.deepEqual(elsewhere, [], "another workspace hears nothing");
    assert.deepEqual(seenOnB, ["hello"]);
    assert.deepEqual(seenOnA, ["hello"], "the sender applies its own message once, not again from Redis");

    assert.equal(await a.ping(), true);

    // One counter across both instances.
    assert.equal((await a.count(id, 60_000)).count, 1);
    assert.equal((await b.count(id, 60_000)).count, 2);
    stopOther();
  } finally {
    await Promise.all([a.close(), b.close()]);
  }
});
