// Telephony providers: Twilio, Telnyx (TeXML) and Plivo and Vonage over webhooks, Exotel over its Voicebot stream, and
// OmniDimension (delegated: its own agent talks).
export * from "./types.ts";
export { exotelNumber, exotelProvider, exotelToken } from "./exotel.ts";
export { muLawToPcm, pcmToMuLaw, toPcm, upsample } from "./pcm.ts";
export { omnidimensionProvider } from "./omnidimension.ts";
export { plivoProvider, plivoSignature, plivoV3Payload } from "./plivo.ts";
export { telnyxFromEnv, telnyxProvider } from "./telnyx.ts";
export { twilioFromEnv, twilioProvider, twilioSignature } from "./twilio.ts";
export { vonageJwt, vonageProvider } from "./vonage.ts";
export { webTelephony } from "./web.ts";
