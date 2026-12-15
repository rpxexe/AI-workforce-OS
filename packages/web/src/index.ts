/** Browser SDK: chat and voice calls with an AI employee over a widget channel's public endpoints. */
export type CallState = "connecting" | "live" | "ended";
export type CallLine = { speaker: "CUSTOMER" | "EMPLOYEE"; text: string };
export type WebSessionOptions = { widgetKey: string; apiUrl: string; customer?: { id: string; hash: string } };
export type CallHandle = { mute(on: boolean): void; hangUp(): void };

type Voice = {
  microphone(): Promise<{ getTracks(): { stop(): void }[] }>;
  start(o: Record<string, unknown>): Promise<CallHandle>;
};
type VoiceWindow = { WorkforceVoice?: Voice; document: { createElement(t: string): { src: string; onload: () => void; onerror: () => void }; head: { appendChild(n: unknown): void } } };

const errorOf = async (res: Response) => ((await res.json().catch(() => null)) as { error?: string } | null)?.error || `Something went wrong (${res.status}).`;

export class WebSession {
  private base: string;
  private token: string | null = null;
  private o: WebSessionOptions;

  constructor(o: WebSessionOptions) {
    this.o = o;
    this.base = `${o.apiUrl.replace(/\/+$/, "")}/chat/${encodeURIComponent(o.widgetKey)}`;
  }

  private post(path: string, body: unknown) {
    return fetch(`${this.base}/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) },
      body: JSON.stringify(body),
    });
  }

  private async start() {
    const { customer } = this.o;
    const res = await this.post("session", customer ? { customer: customer.id, customerHash: customer.hash } : {});
    if (!res.ok) throw new Error(await errorOf(res));
    this.token = ((await res.json()) as { token: string }).token;
  }

  /** Runs `send` with a live session; an expired one is started again once. */
  private async authed(send: () => Promise<Response>) {
    if (!this.token) await this.start();
    let res = await send();
    if (res.status === 401) {
      await this.start();
      res = await send();
    }
    if (!res.ok) throw new Error(await errorOf(res));
    return res;
  }

  /** Sends a message and resolves with the whole reply; `onToken` gets each piece as it streams. */
  async chat(text: string, o: { onToken?: (t: string) => void } = {}): Promise<string> {
    const res = await this.authed(() => this.post("messages", { message: text }));
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let reply = "";
    const frame = (raw: string) => {
      const data = raw.split("\n").find((l) => l.startsWith("data:"));
      if (!data) return;
      const event = JSON.parse(data.slice(5)) as { type: string; text?: string; error?: string };
      if (event.type === "text") {
        reply += event.text;
        o.onToken?.(event.text!);
      } else if (event.type === "error") throw new Error(event.error);
    };
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const frames = buffer.split("\n\n");
      buffer = frames.pop()!;
      frames.forEach(frame);
      if (done) break;
    }
    if (buffer.trim()) frame(buffer);
    return reply;
  }

  /** Starts a browser voice call. Asks for the microphone first; the audio code is loaded from the API. */
  async call(o: { onState?: (s: CallState) => void; onLine?: (l: CallLine) => void } = {}): Promise<CallHandle> {
    const w = globalThis as unknown as VoiceWindow;
    if (!w.WorkforceVoice)
      await new Promise<void>((resolve, reject) => {
        const s = w.document.createElement("script");
        s.src = `${this.o.apiUrl.replace(/\/+$/, "")}/voice-client.js`;
        s.onload = () => resolve();
        s.onerror = () => reject(new Error("Voice calls could not be loaded."));
        w.document.head.appendChild(s);
      });
    const voice = w.WorkforceVoice!;
    const stream = await voice.microphone();
    try {
      const res = await this.authed(() => this.post("call", {}));
      const c = (await res.json()) as { streamUrl: string; callId: string; token: string };
      return await voice.start({ stream, streamUrl: c.streamUrl, callId: c.callId, token: c.token, onState: o.onState, onLine: o.onLine });
    } catch (err) {
      stream.getTracks().forEach((t) => t.stop());
      throw err;
    }
  }
}
