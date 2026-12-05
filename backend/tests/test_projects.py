import io
import stat
import zipfile

import pytest


def _project(c, **kw):
    r = c.post("/api/projects", json={"name": "Demo", **kw})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_create_from_template_and_list(alice):
    pid = _project(alice, template="python")
    files = [f["path"] for f in alice.get(f"/api/projects/{pid}/files").json()]
    assert {"main.py", "test_main.py", "README.md"} <= set(files)
    assert alice.get("/api/projects").json()[0]["language"] == "python"


def test_file_crud_rename_search(alice):
    pid = _project(alice)
    assert alice.post(f"/api/projects/{pid}/files", json={"path": "src/app.py", "content": "x = 1\n"}).status_code == 201
    assert alice.post(f"/api/projects/{pid}/files", json={"path": "src/app.py", "content": ""}).status_code == 409
    assert alice.put(f"/api/projects/{pid}/file", json={"path": "src/app.py", "content": "x = 2\nprint(x)\n"}).status_code == 200
    assert alice.get(f"/api/projects/{pid}/file", params={"path": "src/app.py"}).json()["content"].startswith("x = 2")
    paths = [f["path"] for f in alice.get(f"/api/projects/{pid}/files").json()]
    assert "src" in paths  # parent folder auto-created
    assert alice.post(f"/api/projects/{pid}/rename", json={"path": "src", "new_path": "lib"}).status_code == 200
    assert alice.get(f"/api/projects/{pid}/file", params={"path": "lib/app.py"}).status_code == 200
    hits = alice.get(f"/api/projects/{pid}/search", params={"q": "print"}).json()
    assert hits[0]["path"] == "lib/app.py" and hits[0]["line"] == 2
    assert alice.delete(f"/api/projects/{pid}/file", params={"path": "lib"}).json()["deleted"] == 2
    assert alice.get(f"/api/projects/{pid}/file", params={"path": "lib/app.py"}).status_code == 404


@pytest.mark.parametrize(
    "bad",
    ["../etc/passwd", "/etc/passwd", "a/../../b", "..", "a\\b", "C:/win.ini", ".git/config", "a/\x00b", "a//../b"],
)
def test_path_traversal_rejected(alice, bad):
    pid = _project(alice)
    r = alice.post(f"/api/projects/{pid}/files", json={"path": bad, "content": "x"})
    assert r.status_code in (400, 422), bad


def test_history_and_revert(alice):
    pid = _project(alice)
    alice.post(f"/api/projects/{pid}/files", json={"path": "a.txt", "content": "one"})
    alice.put(f"/api/projects/{pid}/file", json={"path": "a.txt", "content": "two"})
    hist = alice.get(f"/api/projects/{pid}/history", params={"path": "a.txt"}).json()
    assert hist[0]["action"] == "edit" and hist[0]["before"] == "one"
    assert alice.post(f"/api/projects/{pid}/history/{hist[0]['id']}/revert").status_code == 200
    assert alice.get(f"/api/projects/{pid}/file", params={"path": "a.txt"}).json()["content"] == "one"


def _zip(entries):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, data, *mode in entries:
            info = zipfile.ZipInfo(name)
            if mode:
                info.external_attr = mode[0] << 16
            z.writestr(info, data)
    return buf.getvalue()


def test_zip_upload_security(alice):
    pid = _project(alice)
    data = _zip([
        ("repo/ok.py", "print('hi')"),
        ("repo/../evil.py", "x"),
        ("repo/link", "/etc/passwd", stat.S_IFLNK | 0o777),
        ("repo/virus.exe", "MZ"),
        ("repo/node_modules/x.js", "x"),
    ])
    r = alice.post(f"/api/projects/{pid}/upload", files={"file": ("p.zip", data, "application/zip")})
    assert r.status_code == 200, r.text
    body = r.json()
    paths = [f["path"] for f in alice.get(f"/api/projects/{pid}/files").json()]
    assert "ok.py" in paths
    assert not any("evil" in p or "virus" in p or p == "link" or "node_modules" in p for p in paths)
    assert len(body["skipped"]) == 3


def test_zip_bomb_rejected(alice):
    pid = _project(alice)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("big.txt", b"0" * (30 * 1024 * 1024))
    r = alice.post(f"/api/projects/{pid}/upload", files={"file": ("b.zip", buf.getvalue(), "application/zip")})
    assert r.status_code == 413


def test_not_a_zip(alice):
    pid = _project(alice)
    r = alice.post(f"/api/projects/{pid}/upload", files={"file": ("b.zip", b"not a zip", "application/zip")})
    assert r.status_code == 400


def test_blocked_single_upload(alice):
    pid = _project(alice)
    r = alice.post(f"/api/projects/{pid}/upload", files={"file": ("run.exe", b"MZ", "application/octet-stream")})
    assert r.status_code == 400


def test_download_zip(alice):
    pid = _project(alice, template="website")
    r = alice.get(f"/api/projects/{pid}/download")
    assert r.status_code == 200
    names = zipfile.ZipFile(io.BytesIO(r.content)).namelist()
    assert "index.html" in names


def test_archive_rename_delete(alice):
    pid = _project(alice)
    alice.patch(f"/api/projects/{pid}", json={"archived": True, "name": "Renamed"})
    assert alice.get("/api/projects").json() == []
    assert alice.get("/api/projects", params={"archived": True}).json()[0]["name"] == "Renamed"
    assert alice.delete(f"/api/projects/{pid}").status_code == 200
    assert alice.get(f"/api/projects/{pid}").status_code == 404


def test_file_size_quota(alice):
    pid = _project(alice)
    r = alice.post(f"/api/projects/{pid}/files", json={"path": "big.txt", "content": "x" * (1024 * 1024 + 10)})
    assert r.status_code == 413


def test_cross_user_isolation(alice, bob):
    pid = _project(alice, template="python")
    conv = alice.post("/api/conversations", json={"title": "secret chat"}).json()["id"]
    for method, url, kw in [
        ("get", f"/api/projects/{pid}", {}),
        ("get", f"/api/projects/{pid}/files", {}),
        ("get", f"/api/projects/{pid}/file", {"params": {"path": "main.py"}}),
        ("put", f"/api/projects/{pid}/file", {"json": {"path": "main.py", "content": "pwned"}}),
        ("delete", f"/api/projects/{pid}", {}),
        ("get", f"/api/projects/{pid}/download", {}),
        ("get", f"/api/projects/{pid}/history", {}),
        ("get", f"/api/projects/{pid}/search", {"params": {"q": "def"}}),
        ("patch", f"/api/projects/{pid}", {"json": {"name": "x"}}),
        ("get", f"/api/conversations/{conv}", {}),
        ("delete", f"/api/conversations/{conv}", {}),
        ("post", "/api/conversations", {"json": {"project_id": pid}}),
        ("post", "/api/ws-ticket", {"json": {"channel": f"project:{pid}"}}),
    ]:
        r = getattr(bob, method)(url, **kw)
        assert r.status_code == 404, (method, url, r.status_code)
    assert bob.get("/api/projects").json() == []
    assert bob.get("/api/conversations").json() == []
    assert "def greet" in alice.get(f"/api/projects/{pid}/file", params={"path": "main.py"}).json()["content"]


def test_unauthenticated_access_blocked(client):
    for url in ["/api/projects", "/api/conversations", "/api/dashboard", "/api/usage", "/api/ai/credentials"]:
        assert client.get(url).status_code == 401, url


def test_dashboard_uses_real_data(alice):
    _project(alice, template="website")
    d = alice.get("/api/dashboard").json()
    assert d["total_projects"] == 1
    assert d["recent_projects"][0]["name"] == "Demo"
    assert any(a["kind"] == "project_created" for a in d["activity"])
    assert d["streak_days"] == 1
