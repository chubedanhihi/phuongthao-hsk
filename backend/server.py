"""
HSK Learn — Backend REST API & Static Server
---------------------------------------------
Runs on Python 3 standard library (http.server + sqlite3).
Usage: python backend/server.py [port]
"""
import json
import mimetypes
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FRONTEND_DIR = os.path.join(BASE_DIR, "frontend")

if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from database import db  # noqa: E402


class HSKRequestHandler(BaseHTTPRequestHandler):
    server_version = "HSKLearnBackend/1.0"

    def log_message(self, format, *args):
        # Clean concise request log
        sys.stdout.write(f"[API/HTTP] {self.address_string()} - {format % args}\n")

    def _send_json(self, status: int, payload: dict | list) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> dict | None:
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except Exception:
            return None

    def _serve_static(self, url_path: str) -> None:
        rel_path = url_path.lstrip("/")
        if not rel_path or rel_path == "/":
            rel_path = "index.html"

        # Prevent directory traversal
        safe_rel = os.path.normpath(rel_path).lstrip(os.sep)
        if safe_rel.startswith(".."):
            self.send_error(403, "Forbidden")
            return

        # Look in frontend/ first, then project root (for data/ and lib/)
        candidate = os.path.join(FRONTEND_DIR, safe_rel)
        if not os.path.isfile(candidate):
            if safe_rel.startswith("data" + os.sep) or safe_rel.startswith("lib" + os.sep):
                candidate = os.path.join(BASE_DIR, safe_rel)

        if not os.path.isfile(candidate):
            self.send_error(404, "File not found")
            return

        ctype, _ = mimetypes.guess_type(candidate)
        if not ctype:
            ctype = "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype += "; charset=utf-8"

        with open(candidate, "rb") as f:
            data = f.read()

        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        path = urlparse(self.path).path

        if not path.startswith("/api/"):
            return self._serve_static(path)

        try:
            if path == "/api/health":
                return self._send_json(200, {"status": "ok", "database": "sqlite3"})

            if path == "/api/users":
                return self._send_json(200, {"users": db.list_users()})

            if path == "/api/assignments":
                return self._send_json(200, {"assignments": db.list_assignments()})

            if path == "/api/announcements":
                return self._send_json(200, {"announcements": db.list_announcements()})

            # GET /api/users/<id>/learning
            parts = [p for p in path.split("/") if p]
            if len(parts) == 4 and parts[0] == "api" and parts[1] == "users" and parts[3] == "learning":
                uid = parts[2]
                return self._send_json(200, db.get_user_learning_data(uid))

            if path == "/api/admin/overview":
                users = db.list_users()
                students = [u for u in users if u["role"] != "admin"]
                enriched = []
                for s in students:
                    ldata = db.get_user_learning_data(s["id"])
                    enriched.append({**s, **ldata})
                return self._send_json(
                    200,
                    {
                        "students": enriched,
                        "assignments": db.list_assignments(),
                        "announcements": db.list_announcements(),
                    },
                )

            return self._send_json(404, {"error": "Endpoint not found"})
        except Exception as exc:
            return self._send_json(500, {"error": str(exc)})

    def do_POST(self):
        path = urlparse(self.path).path
        if not path.startswith("/api/"):
            return self._send_json(405, {"error": "Method not allowed"})

        body = self._read_json_body()
        if body is None:
            return self._send_json(400, {"error": "Invalid JSON body"})

        try:
            if path == "/api/auth/login":
                user = db.authenticate_user(body.get("username", ""), body.get("password", ""))
                if not user:
                    return self._send_json(401, {"error": "Tên đăng nhập hoặc mật khẩu không chính xác!"})
                return self._send_json(200, {"user": user})

            if path == "/api/auth/register":
                user, err = db.create_user(
                    body.get("name", ""),
                    body.get("username", ""),
                    body.get("password", ""),
                    body.get("avatar", "🐼"),
                    "student",
                )
                if err:
                    return self._send_json(409, {"error": err})
                return self._send_json(201, {"user": user})

            if path == "/api/users":
                user, err = db.create_user(
                    body.get("name", ""),
                    body.get("username", ""),
                    body.get("password", ""),
                    body.get("avatar", "🐼"),
                    "student",
                )
                if err:
                    return self._send_json(409, {"error": err})
                return self._send_json(201, {"user": user})

            if path == "/api/assignments":
                if not body.get("title"):
                    return self._send_json(400, {"error": "Thiếu tiêu đề bài tập"})
                created = db.create_assignment(body)
                return self._send_json(201, {"assignment": created})

            if path == "/api/announcements":
                if not body.get("title") or not body.get("content"):
                    return self._send_json(400, {"error": "Thiếu tiêu đề hoặc nội dung thông báo"})
                created = db.create_announcement(body)
                return self._send_json(201, {"announcement": created})

            parts = [p for p in path.split("/") if p]
            if len(parts) == 4 and parts[0] == "api" and parts[1] == "users":
                uid, action = parts[2], parts[3]
                if action == "streak":
                    streak = db.bump_user_streak(uid)
                    return self._send_json(200, {"streak": streak})
                if action == "quiz-stats":
                    stats = db.record_user_quiz(uid, body.get("score", 0), body.get("total", 0))
                    return self._send_json(200, {"quizStats": stats})
                if action == "reset":
                    db.reset_user_learning(uid)
                    return self._send_json(200, {"ok": True})

            if len(parts) == 5 and parts[0] == "api" and parts[1] == "users" and parts[3] == "notifications" and parts[4] == "read":
                uid = parts[2]
                db.mark_notifications_read(uid, body.get("notifIds", []))
                return self._send_json(200, {"ok": True})

            return self._send_json(404, {"error": "Endpoint not found"})
        except Exception as exc:
            return self._send_json(500, {"error": str(exc)})

    def do_PUT(self):
        path = urlparse(self.path).path
        body = self._read_json_body()
        if body is None:
            return self._send_json(400, {"error": "Invalid JSON body"})

        try:
            parts = [p for p in path.split("/") if p]
            if len(parts) == 4 and parts[0] == "api" and parts[1] == "users" and parts[3] == "progress":
                uid = parts[2]
                db.save_user_learning_data(uid, body.get("progress", {}), body.get("srsQueue", []))
                return self._send_json(200, {"ok": True})
            return self._send_json(404, {"error": "Endpoint not found"})
        except Exception as exc:
            return self._send_json(500, {"error": str(exc)})

    def do_DELETE(self):
        path = urlparse(self.path).path
        parts = [p for p in path.split("/") if p]
        try:
            if len(parts) == 3 and parts[0] == "api" and parts[1] == "users":
                ok = db.delete_user(parts[2])
                return self._send_json(200 if ok else 404, {"ok": ok})
            if len(parts) == 3 and parts[0] == "api" and parts[1] == "assignments":
                ok = db.delete_assignment(parts[2])
                return self._send_json(200 if ok else 404, {"ok": ok})
            if len(parts) == 3 and parts[0] == "api" and parts[1] == "announcements":
                ok = db.delete_announcement(parts[2])
                return self._send_json(200 if ok else 404, {"ok": ok})
            return self._send_json(404, {"error": "Endpoint not found"})
        except Exception as exc:
            return self._send_json(500, {"error": str(exc)})


def run_server(port: int = 8080) -> None:
    db.init_db()
    server = ThreadingHTTPServer(("0.0.0.0", port), HSKRequestHandler)
    print(f"HSK Learn Server running at http://localhost:{port}")
    print(f"Database initialized at {db.DB_PATH}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server...")
        server.server_close()


if __name__ == "__main__":
    p = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    run_server(p)
