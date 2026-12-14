# @workforce/web

Browser SDK for chat and voice calls with an AI employee on your own website. It uses a web chat channel's widget key,
so the channel's allowed origins, identity rule and `calls` switch apply. No dependencies.

```ts
import { WebSession } from "@workforce/web";

// customer: only when the channel requires identity. hash = HMAC-SHA256(identity secret, id) in hex, made on your server.
const session = new WebSession({ widgetKey: "wk_...", apiUrl: "https://api.example.com", customer: { id: "rahul@example.com", hash } });

const reply = await session.chat("What are your hours?", { onToken: (t) => (box.textContent += t) });

const call = await session.call({ onState: (s) => console.log(s), onLine: (l) => console.log(l.speaker, l.text) });
call.mute(true);
call.hangUp();
```

`call()` asks for the microphone, then loads the audio code from `<apiUrl>/voice-client.js` (one copy, shared with the
chat widget). Errors throw `Error` with the server's message; a refused microphone rejects with `NotAllowedError`.
Works with a demo link's key too.
