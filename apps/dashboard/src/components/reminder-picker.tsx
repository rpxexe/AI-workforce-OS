"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

/** A reminder lead time in minutes: preset buttons (0 = off) and "Custom" with a number field. */
export function ReminderPicker({
  id,
  value,
  onChange,
  presets,
  max,
  disabled,
  label,
  invalid,
}: {
  id: string;
  value: number;
  onChange: (minutes: number) => void;
  /** [minutes, label]; include [0, "Off"] to allow turning it off. */
  presets: [number, string][];
  max: number;
  disabled?: boolean;
  /** For screen readers: what the buttons choose. */
  label: string;
  invalid?: boolean;
}) {
  const preset = presets.some(([m]) => m === value);
  const [custom, setCustom] = useState(!preset);
  const showCustom = custom || !preset;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ToggleGroup
        type="single"
        variant="outline"
        value={showCustom ? "custom" : String(value)}
        onValueChange={(v) => {
          if (!v) return;
          setCustom(v === "custom");
          if (v !== "custom") onChange(Number(v));
        }}
        disabled={disabled}
        aria-label={label}
        className="flex-wrap"
      >
        {presets.map(([m, text]) => (
          <ToggleGroupItem key={m} value={String(m)} className="px-3">
            {text}
          </ToggleGroupItem>
        ))}
        <ToggleGroupItem value="custom" className="px-3">
          Custom
        </ToggleGroupItem>
      </ToggleGroup>
      {showCustom && (
        <div className="flex items-center gap-2">
          <Input
            id={id}
            type="number"
            min={0}
            max={max}
            value={value}
            onChange={(e) => onChange(Number(e.target.value) || 0)}
            disabled={disabled}
            aria-invalid={invalid}
            aria-label={`${label}, minutes`}
            className="w-24"
          />
          <span className="text-sm text-muted-foreground">minutes</span>
        </div>
      )}
    </div>
  );
}
