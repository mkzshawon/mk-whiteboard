# Bangla speech to text in Bangla script, offline, with faster-whisper.
# The model is loaded once; the desktop app sends each WAV piece (16 kHz, mono) to
#   http://127.0.0.1:8765/transcribe?lang=bn
# Usage: py bangla_server.py [model] [port]    (model: small, medium, ... ; default small)
import io
import json
import sys
import time
import wave
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlparse

import numpy as np
from faster_whisper import WhisperModel

MODEL = sys.argv[1] if len(sys.argv) > 1 else "small"
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 8765
import os

model = WhisperModel(MODEL, device="cpu", compute_type="int8", cpu_threads=os.cpu_count() or 4)


def wav_to_samples(wav_bytes):
    # The WAV is read here (no audio decoder needed); the samples are float32 in -1..1
    with wave.open(io.BytesIO(wav_bytes), "rb") as w:
        channels = w.getnchannels()
        raw = w.readframes(w.getnframes())
    samples = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    if channels > 1:
        samples = samples.reshape(-1, channels).mean(axis=1)
    return samples


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        query = parse_qs(urlparse(self.path).query)
        lang = query.get("lang", ["bn"])[0]
        size = int(self.headers.get("Content-Length", 0))
        wav = self.rfile.read(size)
        started = time.time()
        try:
            samples = wav_to_samples(wav)
            segments, info = model.transcribe(
                samples,
                language=lang,
                task="transcribe",          # Bangla letters, not a translation
                beam_size=1,                # fast
                condition_on_previous_text=False,
            )
            text = " ".join(s.text.strip() for s in segments).strip()
            status = 200
            print(f"took {time.time() - started:.1f} s, {len(samples) / 16000:.1f} s of audio, text: {text[:60]!r}", flush=True)
        except Exception as err:            # report the problem to the app, and keep the server running
            text = ""
            status = 500
            print("Error:", err, file=sys.stderr, flush=True)
        body = json.dumps({"text": text, "lang": lang}, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


print(f"Bangla server ready on 127.0.0.1:{PORT} (model {MODEL})", flush=True)
HTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
