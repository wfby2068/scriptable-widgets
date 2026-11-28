#!/usr/bin/env python3
"""Authenticated, read-only loopback gateway for an HTTPS reverse proxy."""
import argparse
import hmac
import json
from http.client import HTTPConnection, HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ENDPOINT = '/api/mac-mini'


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        self.request.settimeout(5)
        super().setup()

    def log_message(self, *_):
        pass  # Never log authorization headers or query strings.

    def reply(self, code, body):
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Cache-Control', 'private, no-store, max-age=0')
        self.send_header('X-Content-Type-Options', 'nosniff')
        if code == 401:
            self.send_header('WWW-Authenticate', 'Bearer')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)

    def do_GET(self):
        if self.path != ENDPOINT:
            return self.reply(404, b'{"error":"not_found"}')
        expected = 'Bearer ' + self.server.token
        if not hmac.compare_digest(self.headers.get('Authorization', '').encode(), expected.encode()):
            return self.reply(401, b'{"error":"unauthorized"}')
        upstream = HTTPConnection('127.0.0.1', self.server.backend_port, timeout=3)
        try:
            upstream.request('GET', ENDPOINT)
            response = upstream.getresponse()
            body = response.read(8193)
            if response.status != 200 or len(body) > 8192:
                raise ValueError('unavailable')
            sample = json.loads(body)
            if not isinstance(sample, dict) or sample.get('schema_version') != 1:
                raise ValueError('invalid')
        except (OSError, ValueError, HTTPException):
            return self.reply(503, b'{"error":"metrics_unavailable"}')
        finally:
            upstream.close()
        self.reply(200, body)

    def wrong_method(self):
        self.reply(405, b'{"error":"read_only"}')

    do_POST = do_PUT = do_PATCH = do_DELETE = do_HEAD = do_OPTIONS = wrong_method

    def send_error(self, *_args, **_kwargs):
        self.reply(400, b'{"error":"bad_request"}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--token-file', type=Path, required=True)
    parser.add_argument('--port', type=int, default=8323)
    parser.add_argument('--backend-port', type=int, default=8322)
    args = parser.parse_args()
    token = args.token_file.read_text().strip()
    if len(token) < 32 or any(c.isspace() for c in token):
        parser.error('token must contain at least 32 non-whitespace characters')
    with ThreadingHTTPServer(('127.0.0.1', args.port), Handler) as server:
        server.token = token
        server.backend_port = args.backend_port
        server.daemon_threads = True
        server.serve_forever()


if __name__ == '__main__':
    main()
