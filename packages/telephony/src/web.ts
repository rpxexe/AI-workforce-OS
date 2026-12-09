// Browser calls: the caller's browser opens our media stream itself (voice-client.js), so there is no phone
// network, no webhook and nothing to dial. Messages are JSON; audio is base64 8 kHz mu-law like every other provider.
import { TelephonyError, type MediaEvent, type TelephonyProvider } from "./types.ts";

const refuse = (what: string) => () => Promise.reject(new TelephonyError(`Browser calls cannot ${what}`));

export function webTelephony(): TelephonyProvider {
  return {
    name: "web",
    hangsUpByClosingStream: true,
    verifyWebhook: () => false,
    connectToStream: () => "",
    sayAndHangUp: () => "",
    statusOf: () => ({ providerCallId: "", status: null, durationSec: null }),
    placeCall: refuse("be placed"),
    transferCall: refuse("be transferred"),
    configureNumber: refuse("have a number"),
    endCall: async () => {},
    parseMedia(message): MediaEvent {
      let m: { event?: string; callId?: string; token?: string; audio?: string; name?: string };
      try {
        m = JSON.parse(message);
      } catch {
        return { type: "other" };
      }
      const callId = m.callId ?? "";
      if (m.event === "start") return { type: "start", streamId: callId, providerCallId: `web:${callId}`, parameters: { callId, token: m.token ?? "" } };
      if (m.event === "audio" && typeof m.audio === "string") return { type: "audio", audio: Buffer.from(m.audio, "base64") };
      if (m.event === "mark" && typeof m.name === "string") return { type: "mark", name: m.name };
      if (m.event === "stop") return { type: "stop" };
      return { type: "other" };
    },
    audioMessage: (_id, audio) => JSON.stringify({ event: "audio", audio: audio.toString("base64") }),
    markMessage: (_id, name) => JSON.stringify({ event: "mark", name }),
    clearMessage: () => JSON.stringify({ event: "clear" }),
  };
}
