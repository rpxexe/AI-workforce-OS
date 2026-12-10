import js from "@eslint/js";
import tseslint from "typescript-eslint";

// The dashboard lints itself with eslint-config-next (apps/dashboard/eslint.config.mjs).
export default tseslint.config(
  { ignores: ["apps/dashboard/**", "**/node_modules/**", "**/generated/**", "**/dist/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  // Served to browsers (voice client, widget), not run on Node.
  { files: ["apps/api/src/channels/voice-client.js"], languageOptions: { globals: { window: "readonly", document: "readonly", navigator: "readonly", location: "readonly", URL: "readonly", WebSocket: "readonly", AudioWorkletNode: "readonly", AudioContext: "readonly", MediaRecorder: "readonly", Blob: "readonly", fetch: "readonly", FormData: "readonly", localStorage: "readonly", sessionStorage: "readonly", console: "readonly", setTimeout: "readonly", clearTimeout: "readonly", setInterval: "readonly", clearInterval: "readonly", requestAnimationFrame: "readonly", cancelAnimationFrame: "readonly", atob: "readonly", btoa: "readonly", Float32Array: "readonly", Int16Array: "readonly", Uint8Array: "readonly", TextEncoder: "readonly", TextDecoder: "readonly", performance: "readonly" } } },
);
