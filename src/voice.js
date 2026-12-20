// PADA Voice to Text (offline, desktop app only).
// Microphone and / or Speaker (the sound the computer plays) are recorded, cut into short pieces,
// and each piece is sent to the offline Whisper program (run by the desktop app). The text comes back
// and is passed to the board through onText.
window.PADA_VOICE = (function () {
  const RATE = 16000;        // Whisper works with 16 kHz audio
  const CHUNK_SECONDS = 3;   // length of each piece of speech sent to Whisper (shorter = faster subtitles)
  const MIN_LEVEL = 0.0015;  // quieter pieces are skipped, so silence does not turn into made-up words

  let running = false;
  let ctx = null;
  let streams = [];
  let proc = null;
  let pieces = [];
  let pieceLength = 0;
  let queue = Promise.resolve();
  let pending = 0;           // pieces waiting for Whisper
  let lang = "bn";
  let chunkSeconds = 3; // Bangla script (small model) needs 5-second pieces so that Whisper keeps up
  let onText = null;
  let onError = null;
  let onStatus = () => {};

  function stopStreams() {
    streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    streams = [];
  }

  // The microphones that the computer has (labels appear after the first permission is given)
  async function listMics() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      let n = 0;
      return devices
        .filter((d) => d.kind === "audioinput")
        .map((d) => {
          n++;
          return { id: d.deviceId, label: d.label || "Microphone " + n };
        });
    } catch (err) {
      return [];
    }
  }

  // Microphone: the chosen device, or the default one ("Auto detect"). Speaker: the system sound.
  async function openSources(sources) {
    const list = [];
    if (sources.mic) {
      const audio = sources.micId ? { deviceId: { exact: sources.micId } } : true;
      list.push(await navigator.mediaDevices.getUserMedia({ audio: audio, video: false }));
    }
    if (sources.spk) {
      const s = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
      s.getVideoTracks().forEach((t) => t.stop());
      if (!s.getAudioTracks().length) throw new Error("No sound from the computer is available.");
      list.push(new MediaStream(s.getAudioTracks()));
    }
    return list;
  }

  // 16-bit mono WAV file in memory
  function toWav(pcm, rate) {
    const len = pcm.length;
    const view = new DataView(new ArrayBuffer(44 + len * 2));
    const put = (at, text) => {
      for (let i = 0; i < text.length; i++) view.setUint8(at + i, text.charCodeAt(i));
    };
    put(0, "RIFF");
    view.setUint32(4, 36 + len * 2, true);
    put(8, "WAVE");
    put(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    put(36, "data");
    view.setUint32(40, len * 2, true);
    for (let i = 0; i < len; i++) {
      const s = Math.max(-1, Math.min(1, pcm[i]));
      view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return view.buffer;
  }

  // Whisper writes sounds as [clicking], (music), ♪ ... ; these are not speech, so they are removed.
  // A piece with no letters left (or only one short word of noise) is dropped.
  // Phrases that Whisper invents on silence or noise (only when they are the whole piece)
  const INVENTED = [
    "thank you", "thanks for watching", "thank you for watching", "subscribe", "bye", "you",
    "subtitles by", "amara org", "www", "music", "applause", "silence",
  ];

  function cleanSpeech(raw) {
    if (!raw) return "";
    let s = String(raw)
      .replace(/\[[^\]]*\]/g, " ")
      .replace(/\([^)]*\)/g, " ")
      .replace(/\*[^*]*\*/g, " ")
      .replace(/[♪♫♬🎵🎶]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const letters = s.match(/[A-Za-z\u0980-\u09FF]/g) || [];
    if (letters.length < 3) return "";
    const plain = s.toLowerCase().replace(/[^a-z ]/g, "").trim();
    if (INVENTED.includes(plain)) return "";
    return s;
  }

  function sendPiece() {
    const parts = pieces;
    const n = pieceLength;
    pieces = [];
    pieceLength = 0;
    if (!n) return;
    const pcm = new Float32Array(n);
    let at = 0;
    parts.forEach((p) => {
      pcm.set(p, at);
      at += p.length;
    });
    let sum = 0;
    for (let i = 0; i < n; i++) sum += pcm[i] * pcm[i];
    const level = Math.sqrt(sum / n);
    console.log("[voice] piece level " + level.toFixed(5) + (level < MIN_LEVEL ? " (too quiet, skipped)" : ""));
    if (level < MIN_LEVEL) {
      onStatus("Listening… (microphone is very quiet)");
      return; // silence
    }
    console.log("[voice] sending to Whisper (" + lang + ")");
    // Bangla script is slower on this computer: more pieces may wait for Whisper before any is skipped
    const maxPending = lang === "bn-bn" ? 4 : 2;
    if (pending >= maxPending) {
      // Whisper is behind: this piece is skipped, so the caption stays close to the speech
      console.log("[voice] skipped a piece, Whisper is busy");
      return;
    }
    const wav = toWav(pcm, RATE);
    const language = lang;
    pending++;
    onStatus("Recognising…");
    queue = queue
      .then(() => window.padaDesktop.transcribe(wav, language))
      .then((raw) => {
        const text = cleanSpeech(raw);
        console.log("[voice] Whisper: " + (raw || "(no speech)") + (text === raw ? "" : "  -> kept: " + (text || "nothing")));
        if (text && onText) onText(text);
        else if (pending <= 1) onStatus("Listening…");
      })
      .catch((err) => {
        if (onError) onError(String((err && err.message) || err));
      })
      .then(() => {
        pending--;
      });
  }

  async function start(sources, chosenLang, textCallback, errorCallback, statusCallback) {
    if (running) return;
    if (!(window.padaDesktop && window.padaDesktop.transcribe)) {
      errorCallback("Voice to Text works in the PADA desktop app.");
      return;
    }
    running = true;
    lang = chosenLang;
    chunkSeconds = chosenLang === "bn-bn" ? 5 : CHUNK_SECONDS;
    onText = textCallback;
    onError = errorCallback;
    onStatus = statusCallback || (() => {});
    queue = Promise.resolve();
    pending = 0;
    pieces = [];
    pieceLength = 0;
    try {
      streams = await openSources(sources);
      if (!running) {
        stopStreams();
        return;
      }
      if (!streams.length) throw new Error("Choose Microphone or Speaker first.");
      ctx = new AudioContext({ sampleRate: RATE });
      const mix = ctx.createGain();
      streams.forEach((s) => ctx.createMediaStreamSource(s).connect(mix));
      proc = ctx.createScriptProcessor(4096, 1, 1);
      const mute = ctx.createGain();
      mute.gain.value = 0; // the sound is not played back again
      mix.connect(proc);
      proc.connect(mute);
      mute.connect(ctx.destination);
      proc.onaudioprocess = (e) => {
        if (!running) return;
        const data = e.inputBuffer.getChannelData(0);
        pieces.push(new Float32Array(data));
        pieceLength += data.length;
        if (pieceLength >= RATE * chunkSeconds) sendPiece();
      };
    } catch (err) {
      const msg = err && err.name === "NotAllowedError"
        ? "Microphone or sound access was refused."
        : String((err && err.message) || err);
      stop();
      errorCallback(msg);
    }
  }

  // Stop: the last piece is still sent, and its text still arrives
  function stop() {
    if (!running) return;
    running = false;
    if (proc) {
      proc.disconnect();
      proc.onaudioprocess = null;
      proc = null;
    }
    if (pieceLength > RATE / 2) sendPiece();
    stopStreams();
    if (ctx) {
      ctx.close().catch(() => {});
      ctx = null;
    }
  }

  return { start, stop, listMics, isRunning: () => running };
})();
