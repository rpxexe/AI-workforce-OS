"use client";

// shadcn's Stack Trace pattern (ui.shadcn.com/docs/ai-elements/base/stack-trace): a failed step as a Trace line whose
// title is the error; open it for the frames. Frames from node_modules stay muted so the app's own frames stand out.
import { CircleX } from "lucide-react";
import { Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceIcon, TraceLine, TraceTitle } from "@/components/ui/trace";

/** `stack`: the error's stack (first line the error, then "at ..." frames); without it only the message is shown. */
export function StackTrace({ error, stack }: { error: string; stack?: string }) {
  const frames = (stack ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("at "));
  const line = (
    <TraceLine status="error">
      <TraceIcon>
        <CircleX />
      </TraceIcon>
      <TraceTitle>Failed: {error}</TraceTitle>
    </TraceLine>
  );
  if (frames.length === 0) return <Trace>{line}</Trace>;
  return (
    <Trace>
      <TraceCollapsible>
        <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
        <TraceCollapsibleContent>
          {/* The title truncates, so the full error leads the frames. */}
          <div className="mt-2 flex flex-col gap-2 overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs">
            <p className="text-destructive">{error}</p>
            <ol className="flex flex-col gap-0.5 text-muted-foreground">
              {frames.map((frame, i) => (
                <li key={i} className={frame.includes("node_modules") ? undefined : "text-foreground"}>
                  {frame}
                </li>
              ))}
            </ol>
          </div>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  );
}
