"""Local dev server that tells the browser never to cache, so edits always show up on reload."""

import http.server
import sys


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 5173
    with http.server.ThreadingHTTPServer(("127.0.0.1", port), NoCacheHandler) as server:
        print(f"Serving on http://localhost:{port}")
        server.serve_forever()
