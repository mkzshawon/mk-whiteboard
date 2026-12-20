# Bangla speech to text in Bangla script, offline, with faster-whisper.
# The model is loaded once; the desktop app sends each WAV piece to http://127.0.0.1:8765/transcribe?lang=bn
# Usage: python bangla_server.py [model] [port]    (model: small, medium, ... ; default small)
import io
import json
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlparse

from faster_whisper import WhisperModel

MODEL = sys.argv[1] if len(sys.argv) > 1 else "small"
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 8765
model = WhisperModel(MODEL, device="cpu", compute_type="int8")


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        query = parse_qs(urlparse(self.path).query)
        lang = query.get("lang", ["bn"])[0]
        size = int(self.headers.get("Content-Length", 0))
        wav = self.rfile.read(size)
        segments, info = model.transcribe(
            io.BytesIO(wav),
            language=lang,
            task="transcribe",          # Bangla letters, not a translation
            beam_size=1,                # fast
            condition_on_previous_text=False,
        )
        text = " ".join(s.text.strip() for s in segments).strip()
        body = json.dumps({"text": text, "lang": info.language}, ensure_ascii=False).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


print(f"Bangla server ready on 127.0.0.1:{PORT} (model {MODEL})", flush=True)
HTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
