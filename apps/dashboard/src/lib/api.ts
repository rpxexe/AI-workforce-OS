"use client";

import { useAuth } from "@clerk/nextjs";
import type { ApiError } from "@workforce/shared";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export class ApiRequestError extends Error {
  status: number;
  issues: NonNullable<ApiError["issues"]>;

  constructor(status: number, body: ApiError | null) {
    super(body?.error ?? `Request failed (${status})`);
    this.status = status;
    this.issues = body?.issues ?? [];
  }
}

/**
 * What a change announces as a toast. A string is the success message; `loading` also shows a spinner
 * toast while the request runs, which then turns into the success or error. `false` stays silent,
 * for changes the page already shows as they happen (a chat message appearing, a toggle flipping).
 */
export type ToastOption = string | { loading?: string; success: string; description?: string } | false;

/** "template.goals.2" -> "Goals (line 3)"; "approvedTools.0.config.url" -> "Url". The last named part of a field path, in words. */
const fieldName = (path: string) => {
  const parts = path.split(".");
  const name = parts.filter((p) => !/^\d+$/.test(p)).at(-1) ?? path;
  const index = parts.at(-1)?.match(/^\d+$/) ? ` (line ${Number(parts.at(-1)) + 1})` : "";
  const words = name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1) + index;
};

/** A failed request as a toast: the reason, and which fields caused it when the API named them. */
const errorToast = (err: unknown) => {
  if (!(err instanceof ApiRequestError) || err.issues.length === 0)
    return { title: err instanceof Error ? err.message : "Something went wrong. Try again.", description: undefined };
  const shown = err.issues.slice(0, 3).map((i) => (i.path ? `${fieldName(i.path)}: ${i.message}` : i.message));
  const more = err.issues.length > 3 ? `\nand ${err.issues.length - 3} more` : "";
  const title = err.message === "Validation failed" ? (err.issues.length === 1 ? "Check this field" : `Check these ${err.issues.length} fields`) : err.message;
  return { title, description: shown.join("\n") + more };
};

/**
 * `file` sends the file itself as the request body (uploads); otherwise `body` is sent as JSON.
 * Changes (anything but GET) show a toast when they fail, and a success toast when `toast` names one.
 */
type Init = { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown; file?: File; toast?: ToastOption };

/** Calls the API as the signed-in user. The Clerk session token carries the active organization. */
export function useApi() {
  const request = useRequest();
  return useCallback(
    async <T>(path: string, init: Init = {}): Promise<T> => {
      const { method = "GET", toast: option } = init;
      if (method === "GET" || option === false) return request<T>(path, init);
      const { loading, success, description } = typeof option === "string" ? { loading: undefined, success: option, description: undefined } : (option ?? {});
      const id = loading ? toast.loading(loading) : undefined;
      try {
        const data = await request<T>(path, init);
        if (success) toast.success(success, { id, description });
        else if (id !== undefined) toast.dismiss(id);
        return data;
      } catch (err) {
        const { title, description: detail } = errorToast(err);
        toast.error(title, { id, description: detail });
        throw err;
      }
    },
    [request],
  );
}

function useRequest() {
  const { getToken } = useAuth();
  return useCallback(
    async <T>(path: string, { method = "GET", body, file }: Init = {}): Promise<T> => {
      // The platform area (Phase 19) signs in with its own cookie, never Clerk; every write carries the CSRF header.
      // Its calls go through the dashboard's own origin (next.config.ts rewrites), so the cookie stays same-site.
      const platform = path.startsWith("/platform/");
      const token = platform ? null : await getToken();
      let res: Response;
      try {
        res = await fetch(platform ? `/api${path}` : `${API_URL}${path}`, {
          method,
          headers: {
            ...(token && { authorization: `Bearer ${token}` }),
            ...(platform && { "x-platform-request": "1" }),
            ...(file ? { "content-type": "application/octet-stream" } : body !== undefined && { "content-type": "application/json" }),
          },
          body: file ?? (body === undefined ? undefined : JSON.stringify(body)),
        });
      } catch {
        throw new ApiRequestError(0, { error: "Cannot reach the server. Check your connection and try again." });
      }
      const data: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const error = new ApiRequestError(res.status, data as ApiError | null);
        // A missing or expired platform session (not a wrong password or code, which are 401s too): sign in again, then come back.
        if (platform && res.status === 401 && error.message === PLATFORM_SIGNED_OUT && !window.location.pathname.startsWith("/platform/login"))
          // A full load on purpose: it also drops every in-memory response of the ended session.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.assign(`/platform/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
        throw error;
      }
      return data as T;
    },
    [getToken],
  );
}

/** The API's 401 message when a platform request has no valid session (apps/api/src/platform/auth.ts). */
const PLATFORM_SIGNED_OUT = "Sign in required";

/**
 * POSTs `body` to an endpoint that answers with server-sent events and calls `onEvent` for each
 * one until the stream ends. Requests refused before the stream opens throw `ApiRequestError`.
 */
export function useApiStream() {
  const { getToken } = useAuth();
  return useCallback(
    async <E>(path: string, body: unknown, onEvent: (event: E) => void, signal?: AbortSignal) => {
      const token = await getToken();
      let res: Response;
      try {
        res = await fetch(`${API_URL}${path}`, {
          method: "POST",
          headers: { ...(token && { authorization: `Bearer ${token}` }), "content-type": "application/json" },
          body: JSON.stringify(body),
          signal,
        });
      } catch {
        throw new ApiRequestError(0, { error: "Cannot reach the server. Check your connection and try again." });
      }
      if (!res.ok || !res.body) throw new ApiRequestError(res.status, (await res.json().catch(() => null)) as ApiError | null);

      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        buffer += value;
        // Events are separated by a blank line; the last piece may be incomplete.
        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";
        for (const frame of frames) if (frame.startsWith("data: ")) onEvent(JSON.parse(frame.slice(6)) as E);
      }
    },
    [getToken],
  );
}

type Result<T> = { key: string; attempt: number; data?: T; error?: ApiRequestError };

/**
 * The last good response per user, organization and path, kept in memory only (never in browser storage), so a page
 * opened again shows its data at once while it reloads. Keys carry the user and the organization, so a response is
 * never shown to another account or in another organization. Entries older than CACHE_MS are not shown, and the
 * app shell empties the cache when the user signs out or switches account.
 */
const cache = new Map<string, { data: unknown; at: number }>();
const CACHE_ENTRIES = 100;
const CACHE_MS = 5 * 60_000;
function remember(key: string, data: unknown) {
  cache.delete(key);
  cache.set(key, { data, at: Date.now() });
  if (cache.size > CACHE_ENTRIES) cache.delete(cache.keys().next().value as string);
}
function recall<T>(key: string): T | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at > CACHE_MS) {
    cache.delete(key);
    return undefined;
  }
  return hit.data as T;
}
/** Forgets every cached response; called when the signed-in user or the organization changes. */
export function clearApiCache() {
  cache.clear();
}

// How many loads are refreshing data already on screen, for the app shell's busy indicator.
let refreshing = 0;
const listeners = new Set<() => void>();
const bump = (by: number) => {
  refreshing += by;
  for (const l of listeners) l();
};
/** True while any page is refreshing data it already shows (cached or from before a reload). */
export function useRefreshing() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => refreshing > 0,
    () => false,
  );
}

/**
 * Loads `path` and reloads when it changes. `data` from the previous attempt stays visible while
 * a reload is in flight, so lists do not flash back to a skeleton after every action. A path loaded
 * before in this session shows its cached data straight away while the fresh copy loads.
 *
 * `keepPrevious`: while a new path with nothing cached loads, keep returning the last path's data, so a chart can
 * morph to the new numbers instead of being rebuilt. A failed load still returns no data, so the error shows.
 */
export function useApiQuery<T>(path: string | null, { keepPrevious = false }: { keepPrevious?: boolean } = {}) {
  const api = useApi();
  const { userId, orgId } = useAuth();
  const key = path === null ? null : `${userId ?? ""}|${orgId ?? ""}|${path}`;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result<T>>();

  useEffect(() => {
    if (path === null || key === null) return;
    let cancelled = false;
    // Something is already on screen (cached or the last load): this is a refresh, shown by the app shell.
    const background = recall(key) !== undefined || attempt > 0;
    if (background) bump(1);
    let counted = background;
    const done = () => {
      if (counted) bump(-1);
      counted = false;
    };
    api<T>(path).then(
      (data) => {
        done();
        if (cancelled) return;
        remember(key, data);
        setResult({ key, attempt, data });
      },
      (error: ApiRequestError) => {
        done();
        if (cancelled) return;
        // A failed refresh keeps what was shown and says so, instead of swapping it for an error box.
        if (recall(key) !== undefined) toast.error(`Could not refresh: ${error.message} Showing what was loaded before.`, { id: `refresh:${path}` });
        setResult({ key, attempt, error });
      },
    );
    return () => {
      cancelled = true;
      done();
    };
  }, [api, path, key, attempt]);

  const sameKey = result?.key === key ? result : undefined;
  const settled = sameKey?.attempt === attempt;
  const cached = key !== null ? recall<T>(key) : undefined;
  const failed = settled ? sameKey?.error : undefined;
  return {
    // After a failed refresh, the cached copy stays; `error` is then only set when there is nothing to show.
    data: sameKey?.data ?? cached ?? (keepPrevious && !settled ? result?.data : undefined),
    error: failed && cached === undefined ? failed : undefined,
    loading: path !== null && !settled,
    reload: useCallback(() => setAttempt((n) => n + 1), []),
    /** Replace the loaded value with one the server just returned from a mutation. */
    setData: useCallback(
      (data: T) => {
        if (key === null) return;
        remember(key, data);
        setResult({ key, attempt, data });
      },
      [key, attempt],
    ),
  };
}
