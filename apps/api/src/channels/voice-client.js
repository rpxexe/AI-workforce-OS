// Browser side of a voice call, served at GET /voice-client.js. Plain JS, no build step.
//
//   const stream = await WorkforceVoice.microphone();   // ask first: no call is set up for a refused microphone
//   const call = await WorkforceVoice.start({ stream, streamUrl, callId, token, onState, onLine });
//   call.mute(true); call.hangUp();
//
// onState("connecting" | "live" | "ended"), onLine({ speaker: "CUSTOMER" | "EMPLOYEE", text }). start() rejects when the
// microphone is refused (error.name "NotAllowedError"). Audio on the socket is 8 kHz mono mu-law, 20 ms (160 bytes) frames.
(function () {
  if (window.WorkforceVoice) return;

  // Runs on the audio thread: microphone -> 8 kHz -> mu-law, 160 samples at a time.
  var CAPTURE = [
    "class Capture extends AudioWorkletProcessor {",
    "  constructor() { super(); this.ratio = sampleRate / 8000; this.phase = 0; this.sum = 0; this.n = 0; this.out = new Uint8Array(160); this.len = 0; }",
    "  mulaw(s) {",
    "    var sign = (s >> 8) & 0x80; if (sign) s = -s; if (s > 32635) s = 32635; s += 0x84;",
    "    var exp = 7; for (var m = 0x4000; (s & m) === 0 && exp > 0; exp--, m >>= 1);",
    "    return ~(sign | (exp << 4) | ((s >> (exp + 3)) & 0x0f)) & 0xff;",
    "  }",
    "  process(inputs) {",
    "    var x = inputs[0] && inputs[0][0]; if (!x) return true;",
    "    for (var i = 0; i < x.length; i++) {",
    "      this.sum += x[i]; this.n++; this.phase++;",
    "      if (this.phase >= this.ratio) {",
    "        this.phase -= this.ratio;",
    "        var v = Math.max(-1, Math.min(1, this.sum / this.n)); this.sum = 0; this.n = 0;",
    "        this.out[this.len++] = this.mulaw(Math.round(v * 32767));",
    "        if (this.len === 160) { this.port.postMessage(this.out); this.out = new Uint8Array(160); this.len = 0; }",
    "      }",
    "    }",
    "    return true;",
    "  }",
    "}",
    "registerProcessor('wf-capture', Capture);",
  ].join("\n");

  // Plays mu-law as it arrives. A mark is answered once the audio queued before it has played; clear drops what is queued.
  var PLAYBACK = [
    "class Playback extends AudioWorkletProcessor {",
    "  constructor() {",
    "    super(); this.q = []; this.pos = 0; this.total = 0; this.played = 0; this.marks = []; this.s0 = 0; this.s1 = 0; this.t = 0; this.step = 8000 / sampleRate;",
    "    this.port.onmessage = (e) => {",
    "      var m = e.data;",
    "      if (m.audio) { var f = new Float32Array(m.audio.length); for (var i = 0; i < f.length; i++) f[i] = this.dec(m.audio[i]); this.q.push(f); this.total += f.length; }",
    "      else if (m.mark !== undefined) this.marks.push({ name: m.mark, at: this.total });",
    "      else if (m.clear) { this.q = []; this.pos = 0; this.total = this.played; this.flush(); }",
    "    };",
    "  }",
    "  dec(u) { u = ~u & 0xff; var s = (((u & 15) << 3) + 0x84) << ((u >> 4) & 7); s -= 0x84; return (u & 0x80 ? -s : s) / 32768; }",
    "  next() {",
    "    while (this.q.length && this.pos >= this.q[0].length) { this.q.shift(); this.pos = 0; }",
    "    if (!this.q.length) return 0;",
    "    this.played++; return this.q[0][this.pos++];",
    "  }",
    "  flush() { while (this.marks.length && this.marks[0].at <= this.played) this.port.postMessage({ mark: this.marks.shift().name }); }",
    "  process(_i, outputs) {",
    "    var o = outputs[0][0];",
    "    for (var i = 0; i < o.length; i++) {",
    "      o[i] = this.s0 + (this.s1 - this.s0) * this.t;",
    "      this.t += this.step;",
    "      while (this.t >= 1) { this.s0 = this.s1; this.s1 = this.next(); this.t -= 1; }",
    "    }",
    "    this.flush();",
    "    return true;",
    "  }",
    "}",
    "registerProcessor('wf-playback', Playback);",
  ].join("\n");

  var b64 = function (bytes) { return btoa(String.fromCharCode.apply(null, bytes)); };
  var unb64 = function (s) { var r = atob(s), a = new Uint8Array(r.length); for (var i = 0; i < r.length; i++) a[i] = r.charCodeAt(i); return a; };
  var moduleUrl = function (source) { return URL.createObjectURL(new Blob([source], { type: "application/javascript" })); };

  window.WorkforceVoice = {
    microphone: function () {
      return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    },
    start: async function (o) {
      var state = function (s) { if (o.onState) o.onState(s); };
      state("connecting");
      var stream = o.stream;
      try {
        if (!stream) stream = await window.WorkforceVoice.microphone();
      } catch (err) {
        state("ended");
        throw err;
      }
      var context = new (window.AudioContext || window.webkitAudioContext)();
      var urls = [moduleUrl(CAPTURE), moduleUrl(PLAYBACK)];
      await context.audioWorklet.addModule(urls[0]);
      await context.audioWorklet.addModule(urls[1]);
      urls.forEach(function (u) { URL.revokeObjectURL(u); });

      var socket = new WebSocket(o.streamUrl);
      var send = function (m) { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(m)); };
      var muted = false;
      var ended = false;

      var capture = new AudioWorkletNode(context, "wf-capture");
      var playback = new AudioWorkletNode(context, "wf-playback", { numberOfInputs: 0, outputChannelCount: [1] });
      var silent = context.createGain();
      silent.gain.value = 0; // some browsers only run a capture node that reaches the destination
      context.createMediaStreamSource(stream).connect(capture);
      capture.connect(silent).connect(context.destination);
      playback.connect(context.destination);
      capture.port.onmessage = function (e) { if (!muted) send({ event: "audio", audio: b64(e.data) }); };
      playback.port.onmessage = function (e) { send({ event: "mark", name: e.data.mark }); };

      var finish = function () {
        if (ended) return;
        ended = true;
        stream.getTracks().forEach(function (t) { t.stop(); });
        context.close().catch(function () {});
        state("ended");
      };
      socket.onopen = function () {
        send({ event: "start", callId: o.callId, token: o.token });
        state("live");
      };
      socket.onmessage = function (e) {
        var m = JSON.parse(e.data);
        if (m.event === "audio") playback.port.postMessage({ audio: unb64(m.audio) });
        else if (m.event === "mark") playback.port.postMessage({ mark: m.name });
        else if (m.event === "clear") playback.port.postMessage({ clear: true });
        else if (m.event === "line" && o.onLine) o.onLine({ speaker: m.speaker, text: m.text });
      };
      socket.onclose = finish;
      socket.onerror = finish;

      return {
        hangUp: function () {
          send({ event: "stop" });
          socket.close();
          finish();
        },
        mute: function (on) {
          muted = !!on;
          stream.getAudioTracks().forEach(function (t) { t.enabled = !muted; });
        },
      };
    },
  };
})();
