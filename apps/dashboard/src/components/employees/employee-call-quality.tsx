"use client";

import { EXPRESSIVENESS, IDLE_MODES, LANGUAGE_SWITCH_MODES, LANGUAGES, LISTENING_PRESET_VALUES, LISTENING_PRESETS, type CallSettings } from "@workforce/shared";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Field } from "@/components/employees/employee-calls";

const PRESET_LABELS: Record<CallSettings["listening"]["preset"], string> = {
  default: "Standard",
  quiet_office: "Quiet office",
  noisy_street: "Noisy street",
  elderly: "Elderly callers",
  custom: "Custom",
};
const SWITCH_LABELS: Record<CallSettings["languageSwitch"], string> = {
  fixed: "Stay in the employee's language",
  first_turn: "Follow the caller's first words",
  any_time: "Follow the caller at any time",
};
const EXPRESSIVENESS_LABELS: Record<CallSettings["expressiveness"], string> = { voice: "Voice default", steady: "Steady", natural: "Natural", lively: "Lively" };
const IDLE_SLOTS = 3;
const IDLE_MODE_LABELS: Record<CallSettings["idleMode"], string> = { fixed: "Say the prompts below", ai: "Let the AI write them from the conversation" };
type Language = keyof typeof LANGUAGES;

function Toggle({ id, label, hint, checked, onChange }: { id: string; label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex flex-col gap-1">
        <Label htmlFor={id}>{label}</Label>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

/** "Call quality" (Phase C): how the employee listens, languages, fillers, idle prompts, screeners and speech speed. */
export function EmployeeCallQuality({
  value,
  language,
  onChange,
  issues = {},
}: {
  value: CallSettings;
  /** The employee's own language: always heard, so not offered as an extra one. */
  language: Language;
  onChange: (next: CallSettings) => void;
  issues?: Record<string, string>;
}) {
  const set = (patch: Partial<CallSettings>) => onChange({ ...value, ...patch });
  const listen = (patch: Partial<CallSettings["listening"]>) => set({ listening: { ...value.listening, ...patch, preset: "custom" } });
  const idle = (i: number, text: string) => {
    const slots = Array.from({ length: IDLE_SLOTS }, (_, k) => (k === i ? text : (value.idleMessages[k] ?? "")));
    set({ idleMessages: slots.filter((m) => m.trim() !== "") });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Call quality</CardTitle>
        <CardDescription>How this employee listens, which languages it follows, and what callers hear while it thinks.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field id="listeningPreset" label="Listening" hint="A preset fills the values next to it and below.">
            <Select value={value.listening.preset} onValueChange={(p) => set({ listening: { ...LISTENING_PRESET_VALUES[p as CallSettings["listening"]["preset"]] } })}>
              <SelectTrigger id="listeningPreset" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LISTENING_PRESETS.map((p) => (
                  <SelectItem key={p} value={p}>
                    {PRESET_LABELS[p]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field id="endpointingMs" label="Pause that ends a turn (ms)" hint="Longer waits for slow speakers." error={issues["calls.listening.endpointingMs"]}>
            <Input id="endpointingMs" type="number" min={100} max={3000} step={50} value={value.listening.endpointingMs} onChange={(e) => listen({ endpointingMs: Number(e.target.value) || 0 })} />
          </Field>
          <Field id="minWordsToInterrupt" label="Words to interrupt" hint="Words the caller says before the employee stops talking." error={issues["calls.listening.minWordsToInterrupt"]}>
            <Input id="minWordsToInterrupt" type="number" min={1} max={5} value={value.listening.minWordsToInterrupt} onChange={(e) => listen({ minWordsToInterrupt: Number(e.target.value) || 0 })} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="confidence"
            label={`Ignore unsure speech (${Math.round((value.listening.confidence ?? 0) * 100)}%)`}
            hint="Speech the recognizer is less sure of is ignored, like a TV or people nearby. 0% hears everything."
          >
            <Slider id="confidence" min={0} max={0.9} step={0.05} value={[value.listening.confidence ?? 0]} onValueChange={([v]) => listen({ confidence: v ?? 0 })} />
          </Field>
          <Field id="minSpeechMs" label="Talk this long to interrupt (ms)" hint="A cough or a quick “hmm” does not cut the employee off. 0: any speech." error={issues["calls.listening.minSpeechMs"]}>
            <Input id="minSpeechMs" type="number" min={0} max={2000} step={50} value={value.listening.minSpeechMs ?? 0} onChange={(e) => listen({ minSpeechMs: Number(e.target.value) || 0 })} />
          </Field>
        </div>

        <Field id="languages" label="Other languages callers may speak" hint="Detected with Deepgram speech recognition; other providers stay in the employee's language. Up to 4.">
          <ToggleGroup
            id="languages"
            type="multiple"
            variant="outline"
            size="sm"
            className="flex-wrap justify-start"
            value={value.languages}
            onValueChange={(picked) => set({ languages: (picked as Language[]).slice(0, 4) })}
          >
            {(Object.keys(LANGUAGES) as Language[])
              .filter((l) => l !== language)
              .map((l) => (
                <ToggleGroupItem key={l} value={l}>
                  {LANGUAGES[l]}
                </ToggleGroupItem>
              ))}
          </ToggleGroup>
        </Field>
        <Field id="languageSwitch" label="Language switching">
          <Select value={value.languageSwitch} disabled={value.languages.length === 0} onValueChange={(m) => set({ languageSwitch: m as CallSettings["languageSwitch"] })}>
            <SelectTrigger id="languageSwitch" className="w-full sm:w-80">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LANGUAGE_SWITCH_MODES.map((m) => (
                <SelectItem key={m} value={m}>
                  {SWITCH_LABELS[m]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <Field id="idleMode" label="When the caller goes quiet">
          <Select value={value.idleMode} onValueChange={(m) => set({ idleMode: m as CallSettings["idleMode"] })}>
            <SelectTrigger id="idleMode" className="w-full sm:w-96">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {IDLE_MODES.map((m) => (
                <SelectItem key={m} value={m}>
                  {IDLE_MODE_LABELS[m]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field
          id="idle0"
          label={value.idleMode === "ai" ? "Fallback prompts" : "Silence prompts"}
          hint={
            value.idleMode === "ai"
              ? "The AI writes a short line tied to the conversation; these are said if it takes too long. Empty: “Are you still there?”."
              : "Said in turn when the caller goes quiet, before the goodbye. Empty: “Are you still there?”."
          }
          error={issues["calls.idleMessages"]}
        >
          <div className="flex flex-col gap-2">
            {Array.from({ length: IDLE_SLOTS }, (_, i) => (
              <Input
                key={i}
                id={`idle${i}`}
                aria-label={`Silence prompt ${i + 1}`}
                maxLength={200}
                disabled={i > value.idleMessages.length}
                value={value.idleMessages[i] ?? ""}
                onChange={(e) => idle(i, e.target.value)}
              />
            ))}
          </div>
        </Field>

        <Field id="endCallWhen" label="End the call when" hint="The employee says its own goodbye, then hangs up (with the End the call tool)." error={issues["calls.endCallWhen"]}>
          <Textarea id="endCallWhen" rows={2} maxLength={300} value={value.endCallWhen} onChange={(e) => set({ endCallWhen: e.target.value })} />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="ringSeconds" label="Ring before answering (seconds)" hint="Inbound calls only; 0 answers straight away." error={issues["calls.ringSeconds"]}>
            <Input id="ringSeconds" type="number" min={0} max={10} value={value.ringSeconds} onChange={(e) => set({ ringSeconds: Number(e.target.value) || 0 })} />
          </Field>
          <Field id="voiceSpeed" label={`Speaking speed (${value.voiceSpeed.toFixed(2)}×)`} hint="ElevenLabs, OpenAI, Google, Azure and PlayHT voices.">
            <Slider id="voiceSpeed" min={0.7} max={1.3} step={0.05} value={[value.voiceSpeed]} onValueChange={([v]) => set({ voiceSpeed: v ?? 1 })} />
          </Field>
          <Field id="expressiveness" label="Expressiveness" hint="ElevenLabs voices: how much the tone rises and falls. Lively sounds most human, and now and then has odd intonation.">
            <ToggleGroup
              id="expressiveness"
              type="single"
              variant="outline"
              size="sm"
              className="flex-wrap justify-start"
              value={value.expressiveness}
              onValueChange={(v) => v && set({ expressiveness: v as CallSettings["expressiveness"] })}
            >
              {EXPRESSIVENESS.map((e) => (
                <ToggleGroupItem key={e} value={e}>
                  {EXPRESSIVENESS_LABELS[e]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </Field>
        </div>

        <Toggle id="fillers" label="Fillers when slow" hint={`Plays "One moment." when a reply takes longer than 0.7 seconds to start (English, Hindi, Hinglish).`} checked={value.fillers} onChange={(fillers) => set({ fillers })} />
        <Toggle id="hesitations" label="Natural hesitations" hint={`Lets the employee say "um" or "let me see" now and then.`} checked={value.hesitations} onChange={(hesitations) => set({ hesitations })} />
        <Toggle id="backchannel" label="Listening sounds" hint={`Says a short "okay" or "achha" now and then while the caller talks for a long time, like a person listening.`} checked={value.backchannel} onChange={(backchannel) => set({ backchannel })} />
        <Toggle id="welcomeInterruptible" label="Caller can talk over the greeting" hint="Off: the greeting always plays to the end." checked={value.welcomeInterruptible} onChange={(welcomeInterruptible) => set({ welcomeInterruptible })} />
        <Toggle id="keypad" label="Caller key presses" hint={`The employee hears keys the caller presses ("Pressed 1 2"). To let the employee press keys itself, turn on "Press keys" under Tools.`} checked={value.keypad} onChange={(keypad) => set({ keypad })} />
        <Toggle id="noiseReduction" label="Noise reduction" hint="Silences background noise between the caller's words before they are transcribed. The recording keeps the original sound." checked={value.noiseReduction} onChange={(noiseReduction) => set({ noiseReduction })} />
        <Toggle id="knowledgeTerms" label="Listen for names from knowledge" hint="Adds up to 20 product and company names from the employee's knowledge to the custom words." checked={value.knowledgeTerms} onChange={(knowledgeTerms) => set({ knowledgeTerms })} />
        <Toggle
          id="screener"
          label="Handle call screeners"
          hint="Outbound calls: when a call-screening assistant answers, the employee says who is calling and waits."
          checked={value.screener.enabled}
          onChange={(enabled) => set({ screener: { ...value.screener, enabled } })}
        />
        {value.screener.enabled && (
          <Field id="screenerMessage" label="What to tell the screener" hint="{name} is replaced with the employee's name. Empty: a standard line." error={issues["calls.screener.message"]}>
            <Textarea id="screenerMessage" rows={2} maxLength={300} value={value.screener.message} onChange={(e) => set({ screener: { ...value.screener, message: e.target.value } })} />
          </Field>
        )}
      </CardContent>
    </Card>
  );
}
