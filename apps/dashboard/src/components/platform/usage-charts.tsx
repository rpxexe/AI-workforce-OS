"use client";

// Usage page charts: billed and provider cost per day (area), and each organization's share of what was billed (donut).
import type { PlatformUsage } from "@workforce/shared";
import { useState } from "react";
import { Area, AreaChart, CartesianGrid, Cell, Label, Pie, PieChart, XAxis, YAxis } from "recharts";
import { useChartMotion, useGrowMotion } from "@/components/chart-motion";
import { count, usd } from "@/components/platform/meta";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

const dayLabel = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const compactUsd = (v: number) => (v >= 1000 ? `$${(v / 1000).toFixed(1)}k` : `$${v.toFixed(v < 10 && v !== 0 ? 1 : 0)}`);

type Metric = "money" | "conversations";
const trendConfig = {
  billedUsd: { label: "Billed", color: "var(--chart-1)" },
  costUsd: { label: "Provider cost", color: "var(--chart-2)" },
  conversations: { label: "Conversations", color: "var(--chart-3)" },
} satisfies ChartConfig;

/** Per UTC day: billed against provider cost (the gap is the margin), or conversations started. */
export function UsageTrend({ daily }: { daily: PlatformUsage["daily"] }) {
  const [metric, setMetric] = useState<Metric>("money");
  const keys = metric === "money" ? (["billedUsd", "costUsd"] as const) : (["conversations"] as const);
  const rows = daily.map((d) => ({ ...d, label: dayLabel(d.date) }));
  const { rows: drawn, motion } = useGrowMotion(rows, keys, `${metric}:${rows.length}`);

  return (
    <Card className="h-full">
      {/* CardAction keeps the toggle in its own top-right column, so the description's length never moves it. */}
      <CardHeader>
        <CardTitle>Per day</CardTitle>
        <CardDescription>{metric === "money" ? "Billed and provider cost; the gap is the margin." : "Conversations started on the platform."}</CardDescription>
        <CardAction>
          <ToggleGroup type="single" variant="outline" size="sm" value={metric} onValueChange={(v) => v && setMetric(v as Metric)} aria-label="Chart metric">
            <ToggleGroupItem value="money" className="px-3">
              Billed vs cost
            </ToggleGroupItem>
            <ToggleGroupItem value="conversations" className="px-3">
              Conversations
            </ToggleGroupItem>
          </ToggleGroup>
        </CardAction>
      </CardHeader>
      <CardContent>
        <ChartContainer config={trendConfig} className="aspect-auto h-64 w-full">
          <AreaChart data={drawn} margin={{ top: 4, right: 4, bottom: 0, left: 4 }}>
            <defs>
              {keys.map((k) => (
                <linearGradient key={k} id={`platform-usage-${k}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={`var(--color-${k})`} stopOpacity={0.45} />
                  <stop offset="95%" stopColor={`var(--color-${k})`} stopOpacity={0.05} />
                </linearGradient>
              ))}
            </defs>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={32} />
            <YAxis tickLine={false} axisLine={false} width={metric === "money" ? 52 : 40} allowDecimals={metric === "money"} tickFormatter={(v: number) => (metric === "money" ? compactUsd(v) : count(v))} />
            <ChartTooltip
              cursor={false}
              content={<ChartTooltipContent indicator="dot" formatter={(v, name) => `${trendConfig[name as keyof typeof trendConfig]?.label}: ${metric === "money" ? usd(Number(v)) : count(Number(v))}`} />}
            />
            {keys.map((k) => (
              <Area key={k} dataKey={k} type="monotone" strokeLinejoin="round" stroke={`var(--color-${k})`} fill={`url(#platform-usage-${k})`} strokeWidth={2} {...motion} />
            ))}
            {metric === "money" && <ChartLegend content={<ChartLegendContent />} />}
          </AreaChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
}

const SLICE_COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)", "var(--muted-foreground)"] as const;

/** The five organizations billed most and everyone else, as a donut with the total in the middle. */
export function BilledShare({ usage }: { usage: PlatformUsage }) {
  const motion = useChartMotion();
  const total = usage.totals.billedUsd;
  const top = usage.organizations.slice(0, 5).filter((o) => o.billedUsd > 0);
  const rest = total - top.reduce((sum, o) => sum + o.billedUsd, 0);
  const slices = [
    ...top.map((o) => ({ key: o.organizationId, name: o.name ?? "Deleted organization", value: o.billedUsd })),
    ...(rest > 0.005 ? [{ key: "other", name: `${usage.organizations.length - top.length} others`, value: rest }] : []),
  ];
  const config = Object.fromEntries(slices.map((s, i) => [s.key, { label: s.name, color: SLICE_COLORS[i] }])) satisfies ChartConfig;

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>Share of billed</CardTitle>
        <CardDescription>Who the amount billed came from.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {slices.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">Nothing was billed in this range.</p>
        ) : (
          <>
            <ChartContainer config={config} className="mx-auto aspect-square h-48">
              <PieChart>
                <ChartTooltip cursor={false} content={<ChartTooltipContent hideLabel nameKey="key" formatter={(v, _n, item) => `${item.payload.name}: ${usd(Number(v))} (${Math.round((Number(v) / total) * 100)}%)`} />} />
                <Pie data={slices} dataKey="value" nameKey="key" innerRadius={56} outerRadius={84} paddingAngle={2} strokeWidth={0} {...motion}>
                  {slices.map((s, i) => (
                    <Cell key={s.key} fill={SLICE_COLORS[i]} />
                  ))}
                  <Label
                    content={({ viewBox }) =>
                      viewBox && "cx" in viewBox && viewBox.cx !== undefined && viewBox.cy !== undefined ? (
                        <text x={viewBox.cx} y={viewBox.cy} textAnchor="middle" dominantBaseline="middle">
                          <tspan x={viewBox.cx} y={viewBox.cy - 6} className="fill-foreground text-lg font-bold">
                            {compactUsd(total)}
                          </tspan>
                          <tspan x={viewBox.cx} y={viewBox.cy + 14} className="fill-muted-foreground text-xs">
                            billed
                          </tspan>
                        </text>
                      ) : null
                    }
                  />
                </Pie>
              </PieChart>
            </ChartContainer>
            <ul className="flex flex-col gap-2 text-sm">
              {slices.map((s, i) => (
                <li key={s.key} className="flex items-center gap-2">
                  <span className="size-2.5 shrink-0 rounded-sm" style={{ background: SLICE_COLORS[i] }} aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{s.name}</span>
                  <span className="tabular-nums text-muted-foreground">{Math.round((s.value / total) * 100)}%</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  );
}
