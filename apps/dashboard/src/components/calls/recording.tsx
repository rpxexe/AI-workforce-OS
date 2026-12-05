"use client";

import { useAuth } from "@clerk/nextjs";
import { useEffect, useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { API_URL } from "@/lib/api";

/**
 * A call's recording, ready to play. The API needs the session token, which an audio element cannot send, so the file is
 * fetched with it and played from memory; the memory is released when the call is closed.
 */
export function Recording({ path }: { path: string }) {
  const { getToken } = useAuth();
  const [src, setSrc] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let url: string | undefined;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`${API_URL}${path}`, { headers: { authorization: `Bearer ${await getToken()}` } });
        if (!res.ok) throw new Error(String(res.status));
        const blob = await res.blob();
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setSrc(url);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path, getToken]);

  if (failed) return <p className="text-sm text-destructive">The recording could not be loaded. Close the call and open it again.</p>;
  if (!src)
    return (
      <span className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner /> Loading the recording…
      </span>
    );
  return <audio controls src={src} className="h-9 w-full max-w-md" aria-label="Call recording" />;
}
