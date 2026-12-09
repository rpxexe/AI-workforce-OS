// Voice cloning on ElevenLabs: what a clone looks like, and the rules an upload must meet.
import { z } from "zod";

export const CONSENT_TEXT = "I have the speaker's permission to clone this voice and to use it for calls made by this organization.";
export const VOICE_CLONE_MAX_FILES = 5;
export const VOICE_CLONE_MAX_BYTES = 10 * 1024 * 1024;
export const VOICE_PREVIEW_TEXT = "Hello, this is how I sound.";

/** The text fields of the multipart upload. */
export const voiceCloneFieldsSchema = z.object({
  name: z.string().trim().min(1).max(60),
  consent: z.literal("yes"),
});

export type VoiceCloneInfo = {
  id: string;
  name: string;
  provider: "elevenlabs";
  /** The organization's own connection it was made on; null: the platform's key (counts against the plan). */
  connectionId: string | null;
  providerVoiceId: string;
  createdAt: string;
};
