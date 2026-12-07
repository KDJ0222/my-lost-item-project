"""Check an isolated production deployment and verify persistence across restart.

Set SMOKE_USERNAME / SMOKE_PASSWORD in the server environment.
First run --save-state, restart the server/container, then run --verify-state.
"""

import argparse
from http.cookiejar import CookieJar
from urllib.request import build_opener, HTTPCookieProcessor
import json
import os
from pathlib import Path
import secrets
import struct
from urllib.error import HTTPError
from urllib.parse import urlparse
from urllib.request import Request, urlopen
import zlib


def sample_png():
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(b"\x00\x14\x5f\x4c")) + chunk(b"IEND", b"")


def sample_report(image_path):
    return {"title":"deployment-check-" + secrets.token_hex(8), "category":"검증용",
            "location":"학생회관 시연용", "author":"배포 검증", "contact":"check@example.com",
            # Ownership proof must contain a feature beyond the public title.
            "keywords":["underside-marker"], "image_path":image_path,
            "latitude":37.4966, "longitude":126.9544}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8000")
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--save-state", type=Path)
    modes.add_argument("--verify-state", type=Path)
    parser.add_argument("--cleanup", action="store_true")
    args = parser.parse_args()
    parsed = urlparse(args.url)
    if parsed.username or parsed.password or parsed.scheme not in ("http", "https"):
        parser.error("Use a service URL without credentials.")
    if parsed.scheme != "https" and parsed.hostname not in ("127.0.0.1", "localhost", "::1"):
        parser.error("Remote checks require HTTPS.")
    password = os.getenv("SMOKE_PASSWORD", "")
    if not password:
        parser.error("SMOKE_PASSWORD must be set in the environment.")
    user = os.getenv("SMOKE_USERNAME", "runtime_check")
    origin = args.url.rstrip("/")
    opener = build_opener(HTTPCookieProcessor(CookieJar()))
    csrf_token = None

    def request(path, *, method="GET", data=None, content_type=None):
        headers = {}
        if method != "GET":
            headers["X-CSRF-Token"] = csrf_token
        if content_type:
            headers["Content-Type"] = content_type
        with opener.open(Request(origin + path, data=data, method=method, headers=headers), timeout=15) as response:
            return response.read()

    assert json.loads(urlopen(origin + "/api/health", timeout=15).read()) == {"status":"ok"}
    assert urlopen(origin + "/", timeout=15).status == 200
    csrf_token = json.loads(request("/api/auth/csrf"))["csrf_token"]
    # Development runtime checks may create a disposable account; remote checks log in only.
    auth_path = "/api/auth/register" if args.save_state and os.getenv("SMOKE_REGISTER") == "true" else "/api/auth/login"
    login_data = {"username": user, "password": password}
    if auth_path.endswith("register"):
        login_data.update(display_name="실행 검증", student_id="00000001", password_confirm=password)
    request(auth_path, method="POST", data=json.dumps(login_data).encode(), content_type="application/json")
    csrf_token = json.loads(request("/api/auth/csrf"))["csrf_token"]
    assert b"/assets/js/app.js" in request("/")
    assert b"function App" in request("/assets/js/app.js")
    assert b"CampusMap" in request("/assets/js/campus-map.js")
    assert b"CameraCapture" in request("/assets/js/photo-capture.js")
    assert b"CampusLocations" in request("/assets/js/campus-locations.js")
    assert json.loads(request('/api/campus'))['type'] == 'FeatureCollection'
    assert b"Leaflet" in request("/assets/vendor/leaflet/leaflet.js")
    assert b"leaflet-container" in request("/assets/vendor/leaflet/leaflet.css")
    assert request("/assets/vendor/leaflet/images/marker-icon.png").startswith(b"\x89PNG")
    if args.save_state:
        if args.save_state.exists():
            parser.error("Choose a new state filename.")
        boundary = secrets.token_hex(16)
        body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"check.png\"\r\nContent-Type: image/png\r\n\r\n".encode()
                + sample_png() + f"\r\n--{boundary}--\r\n".encode())
        upload = json.loads(request("/api/images", method="POST", data=body, content_type="multipart/form-data; boundary=" + boundary))
        payload = sample_report(upload["image_path"])
        item = json.loads(request("/api/items", method="POST", data=json.dumps(payload).encode(), content_type="application/json"))
        state = {"id":item["id"], "title":item["title"], "image_path":item["image_path"],
                 "latitude":item["latitude"], "longitude":item["longitude"]}
        args.save_state.parent.mkdir(parents=True, exist_ok=True)
        with args.save_state.open("x", encoding="utf-8") as output:
            json.dump(state, output)
        print("Health, account login, frontend, image upload and report creation passed.")
    else:
        state = json.loads(args.verify_state.read_text(encoding="utf-8"))
        item = json.loads(request(f"/api/items/{state['id']}"))
        assert item["title"] == state["title"] and item["title"].startswith("deployment-check-")
        assert item["image_path"] == state["image_path"] and item["is_mine"] is True
        assert item["latitude"] == state["latitude"] and item["longitude"] == state["longitude"]
        assert request(item["image_path"]) == sample_png()
        if args.cleanup:
            request(f"/api/items/{state['id']}", method="DELETE")
        print("Restart persistence of report, photo and owner identity passed.")


if __name__ == "__main__":
    main()
