import { LogoMark } from "@/components/logo";
import type { CHANNELS } from "@/components/marketing/channel-list";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/** A mock conversation on one channel. Decorative: the same words are in the section text. */
export function ChannelCard({ channel, className }: { channel: (typeof CHANNELS)[number]; className?: string }) {
  const Icon = channel.icon;
  return (
    <Card className={cn("gap-4 bg-card/80 py-4 shadow-lg backdrop-blur", className)} aria-hidden>
      <CardHeader className="flex items-center gap-2 px-4 text-sm">
        <Icon className="size-4 text-muted-foreground" />
        <span className="font-medium">{channel.name}</span>
        <span className="text-muted-foreground">· {channel.meta}</span>
        <Badge variant="outline" className="ml-auto gap-1.5 font-mono text-xs">
          <span className="size-1.5 rounded-full bg-foreground" /> live
        </Badge>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 px-4">
        {channel.lines.map((line) => (
          <div
            key={line.text}
            className={cn(
              "flex max-w-[85%] items-start gap-2 rounded-lg px-3 py-2 text-sm",
              line.from === "customer" ? "self-start bg-muted" : "self-end bg-primary text-primary-foreground",
            )}
          >
            {line.from === "employee" && <LogoMark className="mt-0.5 size-3.5 shrink-0" />}
            <span>{line.text}</span>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
