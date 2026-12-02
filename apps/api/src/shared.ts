// State that every API instance must agree on once there is more than one: dashboard live events, rate-limit
// counters, and small facts each instance keeps in memory (widget presence, model cooldowns), copied to the others.
// With REDIS_URL it all goes through Redis; without it (tests, one instance) it stays in this process.
// Redis holds only short-lived counters here (expiring after their window); pub/sub messages are not stored.
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type { LiveEvent } from "@workforce/shared";
import { Redis } from "ioredis";

export type LiveBus = {
  publish(workspaceId: string, event: LiveEvent): void;
  subscribe(workspaceId: string, listener: (event: LiveEvent) => void): () => void;
};

/** Counts one hit against `key` in the current fixed window (aligned to `windowMs`); `resetMs` is when it ends. */
export type Counter = (key: string, windowMs: number) => Promise<{ count: number; resetMs: number }>;

/** Applies `msg` here and on every other instance; returns the function that sends one. */
export type Broadcast = <T>(topic: string, apply: (msg: T) => void) => (msg: T) => void;

export type Shared = {
  live: LiveBus;
  count: Counter;
  broadcast: Broadcast;
  /** Whether Redis answers a PING within a second (for /health); "off" without Redis. */
  ping(): Promise<boolean | "off">;
  close(): Promise<void>;
};

type Log = { error(obj: object, msg: string): void; warn(obj: object, msg: string): void };

/** Every open dashboard tab is a listener; the default limit of 10 is a leak warning, not a real limit. */
const emitter = () => new EventEmitter().setMaxListeners(0);

const windowOf = (windowMs: number, now = Date.now()) => {
  const period = Math.floor(now / windowMs);
  return { period, resetMs: (period + 1) * windowMs - now };
};

/** Shared state for one process: events, counts and broadcasts reach only this instance. */
export function localShared(): Shared {
  const events = emitter();
  const windows = new Map<string, { period: number; count: number }>();
  return {
    live: {
      publish: (workspaceId, event) => void events.emit(workspaceId, event),
      subscribe(workspaceId, listener) {
        events.on(workspaceId, listener);
        return () => void events.off(workspaceId, listener);
      },
    },
    async count(key, windowMs) {
      const { period, resetMs } = windowOf(windowMs);
      if (windows.size > 10_000) for (const [k, w] of windows) if (w.period < period) windows.delete(k);
      const current = windows.get(key);
      const count = current && current.period === period ? current.count + 1 : 1;
      windows.set(key, { period, count });
      return { count, resetMs };
    },
    broadcast: (_topic, apply) => apply,
    ping: async () => "off",
    close: async () => {},
  };
}

const LIVE = "live:workspace:";
const SYNC = "sync:";

/**
 * Shared state through Redis. Live events: each instance subscribes to a workspace's channel only while it has a
 * connected dashboard for it, and fans messages out locally. Counters: INCR on a key per window, expiring with it.
 * Pub/sub keeps nothing: what is sent while Redis is down is lost (the dashboard catches up when its stream
 * reconnects). A counter Redis cannot answer lets the request through rather than failing it.
 */
export function redisShared(url: string, log: Log): Shared {
  const pub = new Redis(url);
  // A connection in subscribe mode cannot run other commands, hence the second one. ioredis resubscribes after a reconnect.
  const sub = new Redis(url);
  for (const conn of [pub, sub]) conn.on("error", (err: unknown) => log.error({ err }, "Redis connection error"));
  const instance = randomUUID();
  const events = emitter();
  const topics = new Map<string, (msg: unknown) => void>();

  sub.on("message", (channel: string, message: string) => {
    try {
      if (channel.startsWith(LIVE)) events.emit(channel.slice(LIVE.length), JSON.parse(message) as LiveEvent);
      else if (channel.startsWith(SYNC)) {
        const { from, msg } = JSON.parse(message) as { from: string; msg: unknown };
        if (from !== instance) topics.get(channel.slice(SYNC.length))?.(msg);
      }
    } catch (err) {
      log.error({ err, channel }, "Unreadable message from Redis");
    }
  });
  const failed = (what: string) => (err: unknown) => log.error({ err }, `Redis ${what} failed`);

  return {
    live: {
      publish: (workspaceId, event) => void pub.publish(LIVE + workspaceId, JSON.stringify(event)).catch(failed("publish")),
      subscribe(workspaceId, listener) {
        if (events.listenerCount(workspaceId) === 0) sub.subscribe(LIVE + workspaceId).catch(failed("subscribe"));
        events.on(workspaceId, listener);
        return () => {
          events.off(workspaceId, listener);
          if (events.listenerCount(workspaceId) === 0) sub.unsubscribe(LIVE + workspaceId).catch(failed("unsubscribe"));
        };
      },
    },
    async count(key, windowMs) {
      const { period, resetMs } = windowOf(windowMs);
      const k = `count:${key}:${period}`;
      try {
        const results = await pub.multi().incr(k).pexpire(k, windowMs).exec();
        return { count: Number(results?.[0]?.[1] ?? 0), resetMs };
      } catch (err) {
        log.warn({ err, key }, "Redis counter unavailable; request not counted");
        return { count: 0, resetMs };
      }
    },
    broadcast<T>(topic: string, apply: (msg: T) => void) {
      topics.set(topic, apply as (msg: unknown) => void);
      sub.subscribe(SYNC + topic).catch(failed("subscribe"));
      return (msg: T) => {
        apply(msg);
        pub.publish(SYNC + topic, JSON.stringify({ from: instance, msg })).catch(failed("publish"));
      };
    },
    async ping() {
      // While disconnected ioredis queues the command until it reconnects, so the timeout is what reports an outage.
      const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Redis PING timed out")), 1000).unref());
      try {
        return (await Promise.race([pub.ping(), timeout])) === "PONG";
      } catch {
        return false;
      }
    },
    async close() {
      // QUIT waits for a reply, which never comes while Redis is unreachable; past a second, drop the connections.
      const quit = Promise.allSettled([pub.quit(), sub.quit()]);
      const late = await Promise.race([quit.then(() => false), new Promise<boolean>((r) => setTimeout(() => r(true), 1000).unref())]);
      if (late) for (const conn of [pub, sub]) conn.disconnect();
    },
  };
}
