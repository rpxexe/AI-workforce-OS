import { TTSError } from "./types.ts";

/** ElevenLabs instant voice cloning: add a voice from samples, remove it. */
export function elevenLabsVoices({
  apiKey,
  baseUrl = "https://api.elevenlabs.io",
  fetch: fetchImpl = fetch,
}: {
  apiKey: string;
  baseUrl?: string;
  fetch?: typeof fetch;
}) {
  const fail = async (res: Response) => new TTSError(`ElevenLabs answered ${res.status}: ${(await res.text().catch(() => "")).slice(0, 300)}`);
  return {
    async clone(input: { name: string; files: { name: string; type: string; data: Buffer }[]; description?: string }): Promise<{ voiceId: string }> {
      const form = new FormData();
      form.set("name", input.name);
      if (input.description) form.set("description", input.description);
      form.set("remove_background_noise", "true");
      for (const f of input.files) form.append("files", new Blob([new Uint8Array(f.data)], { type: f.type }), f.name);
      const res = await fetchImpl(`${baseUrl}/v1/voices/add`, { method: "POST", headers: { "xi-api-key": apiKey }, body: form });
      if (!res.ok) throw await fail(res);
      const body = (await res.json()) as { voice_id?: string };
      if (!body.voice_id) throw new TTSError("ElevenLabs did not return a voice id");
      return { voiceId: body.voice_id };
    },
    async remove(voiceId: string): Promise<void> {
      const res = await fetchImpl(`${baseUrl}/v1/voices/${encodeURIComponent(voiceId)}`, { method: "DELETE", headers: { "xi-api-key": apiKey } });
      if (!res.ok && res.status !== 404) throw await fail(res);
    },
  };
}
