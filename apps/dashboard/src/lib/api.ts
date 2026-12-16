"use client";

import type { ApiError } from "@workforce/shared";
import { keepPreviousData, QueryCache, QueryClient, useIsFetching, useQuery } from "@tanstack/react-query";
import { useCallback } from "react";
import { toast } from "sonner";
import { refreshSession, useAuth } from "@/lib/auth-client";
import { SessionChangedError } from "@/lib/session";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export class ApiRequestError extends Error {
  status: number;
  issues: NonNullable<ApiError["issues"]>;
  /** Better Auth's name for the problem ("EMAIL_NOT_VERIFIED"); only its routes send one. */
  code: string | undefined;

  constructor(status: number, body: (Partial<ApiError> & { message?: string; code?: string }) | null) {
    super(body?.error ?? body?.message ?? `Request failed (${status})`);
    this.status = status;
    this.code = body?.code;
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
/** `form` sends multipart; `blob` returns the response body as a Blob (audio) instead of JSON. */
type Init = { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown; file?: File; form?: FormData; blob?: boolean; toast?: ToastOption };

/** Calls the API as the signed-in user. The token carries the active organization. `/auth/...` is the sign-in API. */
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
    async <T>(path: string, { method = "GET", body, file, form, blob }: Init = {}): Promise<T> => {
      // The platform area (Phase 19) signs in with its own cookie; every write carries the CSRF header.
      // Its calls, and those of customer sign-in (/auth/), go through the dashboard's own origin (next.config.ts rewrites), so the cookies stay same-site.
      const platform = path.startsWith("/platform/");
      const cookie = platform || path.startsWith("/auth/");
      let res: Response;
      try {
        const token = cookie ? null : await getToken();
        res = await fetch(cookie ? `/api${path}` : `${API_URL}${path}`, {
          method,
          headers: {
            ...(token && { authorization: `Bearer ${token}` }),
            ...(platform && { "x-platform-request": "1" }),
            ...(form ? {} : file ? { "content-type": "application/octet-stream" } : body !== undefined && { "content-type": "application/json" }),
          },
          body: form ?? file ?? (body === undefined ? undefined : JSON.stringify(body)),
        });
      } catch (err) {
        throw new ApiRequestError(0, { error: err instanceof SessionChangedError ? err.message : "Cannot reach the server. Check your connection and try again." });
      }
      if (blob && res.ok) return (await res.blob()) as T;
      const data: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const error = new ApiRequestError(res.status, data as ApiError | null);
        // A missing or expired platform session (not a wrong password or code, which are 401s too): sign in again, then come back.
        if (platform && res.status === 401 && error.message === PLATFORM_SIGNED_OUT && !window.location.pathname.startsWith("/platform/login"))
          // A full load on purpose: it also drops every in-memory response of the ended session.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.assign(`/platform/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
        // Signed out on another device or in another window: look again, and AuthProvider takes the person to the sign-in page.
        if (!cookie && res.status === 401) void refreshSession();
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
      let res: Response;
      try {
        const token = await getToken();
        res = await fetch(`${API_URL}${path}`, {
          method: "POST",
          headers: { ...(token && { authorization: `Bearer ${token}` }), "content-type": "application/json" },
          body: JSON.stringify(body),
          signal,
        });
      } catch (err) {
        throw new ApiRequestError(0, { error: err instanceof SessionChangedError ? err.message : "Cannot reach the server. Check your connection and try again." });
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

/**
 * The last good response per user, organization and path, kept in memory only (never in browser storage), so a page
 * opened again shows its data at once while it reloads. Keys carry the user and the organization, so a response is
 * never shown to another account or in another organization. Unused entries are dropped after CACHE_MS, and the
 * app shell empties the cache when the user signs out or switches account.
 */
const CACHE_MS = 5 * 60_000;
const queryClient = new QueryClient({
  queryCache: new QueryCache({
    // A failed refresh keeps what was shown and says so, instead of swapping it for an error box.
    onError: (error, query) => {
      if (query.state.data !== undefined)
        toast.error(`Could not refresh: ${error.message} Showing what was loaded before.`, { id: `refresh:${String(query.queryKey[2])}` });
    },
  }),
  defaultOptions: {
    queries: {
      gcTime: CACHE_MS,
      staleTime: 0,
      // Parity with the hand-written loader: no refetch on focus/reconnect, so open forms are not reset under the user.
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      // One quiet retry for a dropped connection or a server error; a 4xx is the answer, not a glitch.
      retry: (count, error) => count < 1 && error instanceof ApiRequestError && (error.status === 0 || error.status >= 500),
    },
  },
});

/** Forgets every cached response; called when the signed-in user or the organization changes. */
export function clearApiCache() {
  queryClient.removeQueries();
}

/** True while any page is refreshing data it already shows (cached or from before a reload). */
export function useRefreshing() {
  return useIsFetching({ predicate: (q) => q.state.data !== undefined }, queryClient) > 0;
}

/**
 * Loads `path` and reloads when it changes. `data` from the previous attempt stays visible while
 * a reload is in flight, so lists do not flash back to a skeleton after every action. A path loaded
 * before in this session shows its cached data straight away while the fresh copy loads.
 * The same path used by several components on screen is fetched once.
 *
 * `keepPrevious`: while a new path with nothing cached loads, keep returning the last path's data, so a chart can
 * morph to the new numbers instead of being rebuilt. A failed load still returns no data, so the error shows.
 */
export function useApiQuery<T>(path: string | null, { keepPrevious = false }: { keepPrevious?: boolean } = {}) {
  const api = useApi();
  const { userId, orgId } = useAuth();
  const queryKey = [userId ?? "", orgId ?? "", path] as const;
  const query = useQuery<T, ApiRequestError>(
    {
      queryKey,
      queryFn: () => api<T>(path!),
      enabled: path !== null,
      placeholderData: keepPrevious ? keepPreviousData : undefined,
    },
    queryClient,
  );
  const { refetch } = query;
  return {
    data: query.data,
    // After a failed refresh, the cached copy stays; `error` is then only set when there is nothing to show.
    error: query.data === undefined ? (query.error ?? undefined) : undefined,
    loading: path !== null && query.isFetching,
    /** With keepPrevious: `data` is still the previous path's while the new one loads. */
    stale: query.isPlaceholderData,
    reload: useCallback(() => {
      if (path !== null) void refetch();
    }, [path, refetch]),
    /** Replace the loaded value with one the server just returned from a mutation. */
    setData: useCallback(
      (data: T) => {
        if (path !== null) queryClient.setQueryData([userId ?? "", orgId ?? "", path], data);
      },
      [userId, orgId, path],
    ),
  };
}
