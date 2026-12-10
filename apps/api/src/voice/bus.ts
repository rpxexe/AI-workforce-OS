// Messages to and from a live call, whichever API instance holds its media stream: commands go to the call's session
// (voicemail detection, monitoring, takeover), events come from it (transcript lines, audio, state).
import type { Broadcast } from "../shared.ts";

export type CallCommand =
  /** "unknown": the provider could not tell; the call goes on as with a person. */
  | { type: "answered_by"; result: "human" | "machine" | "unknown"; beepDone: boolean }
  // `monitor`: the monitor's own id (its CallMonitorSession row), so the call knows which monitor holds it.
  /** A monitor is open (heartbeat, every 10 s). */
  | { type: "watch"; monitor: string }
  /** base64 mu-law; ignored unless `monitor` holds the call in the browser. */
  | { type: "supervisor_audio"; monitor: string; audio: string }
  /** `by`: the member taking over (the conversation's assignee). */
  | { type: "take_over"; monitor: string; by: string; mode: "browser" | "phone"; to?: string }
  /** Ignored unless `monitor` holds the call. */
  | { type: "hand_back"; monitor: string };

export type CallEvent =
  | { type: "line"; speaker: "CUSTOMER" | "EMPLOYEE" | "AGENT"; text: string; offsetMs: number }
  /** base64 mu-law, batched 100 ms. */
  | { type: "audio"; side: "caller" | "employee"; audio: string }
  /**
   * "supervisor": `monitor` took the call (`mode`). "taken" and "transfer_unavailable" refuse `monitor`'s take_over:
   * someone else holds the call, or the call cannot go to a phone.
   */
  | { type: "state"; state: "ai" | "supervisor" | "ended" | "transfer_unavailable" | "taken"; monitor?: string; mode?: "browser" | "phone" };

export type CallBus = {
  command(callId: string, cmd: CallCommand): void;
  onCommand(callId: string, fn: (cmd: CallCommand) => void): () => void;
  publish(callId: string, event: CallEvent): void;
  onEvent(callId: string, fn: (event: CallEvent) => void): () => void;
};

/** One topic per direction, registered once; each instance delivers to its own listeners of the call. */
export function callBus(broadcast: Broadcast): CallBus {
  const channel = <T>(topic: string) => {
    const listeners = new Map<string, Set<(msg: T) => void>>();
    const send = broadcast<{ callId: string; msg: T }>(topic, ({ callId, msg }) => {
      for (const fn of listeners.get(callId) ?? []) fn(msg);
    });
    const listen = (callId: string, fn: (msg: T) => void) => {
      const set = listeners.get(callId) ?? new Set();
      listeners.set(callId, set.add(fn));
      return () => {
        set.delete(fn);
        if (set.size === 0 && listeners.get(callId) === set) listeners.delete(callId);
      };
    };
    return { send: (callId: string, msg: T) => send({ callId, msg }), listen };
  };
  const commands = channel<CallCommand>("voice:command");
  const events = channel<CallEvent>("voice:event");
  return { command: commands.send, onCommand: commands.listen, publish: events.send, onEvent: events.listen };
}
