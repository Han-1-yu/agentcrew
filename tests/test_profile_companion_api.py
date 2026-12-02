"""R71 O2-FE：companion 读写端点（SOUL.md / MEMORY.md 的 Studio 编辑入口）。

覆盖两层：
- 服务层（``profiles.service``）：读取全文不截断 / 缺失与空态 / 保存往返 /
  超限拒绝且旧文件不动 / .bak 备份 / 档案不存在与非法 key/kind 分流；
- HTTP 层（``/profiles/{key}/companion/{kind}``）：200 形状 / 400 / 404 /
  503 / RBAC（viewer 读拒、operator 写拒、admin 全通）。

与 R70 的分工：R70 钉住「注入侧」（read_companion 截断、提示词逐字不变），
这里钉住「编辑侧」——全文可读、超限拒写、写失败旧文件原样保留。
"""

from __future__ import annotations

import asyncio
import contextlib
import json
from pathlib import Path

import pytest

from agentcrew.api.rbac import KeyStore, MultiKeyAuth
from agentcrew.api.server import ApiServer
from agentcrew.config import Settings
from agentcrew.profiles.service import (
    CompanionNotFoundError,
    companion_document,
    save_companion,
)
from agentcrew.profiles.store import COMPANION_MAX_CHARS, ProfileStoreError
from agentcrew.roles.binding import AgentProfile


def _settings(tmp_path: Path) -> Settings:
    directory = tmp_path / "agents.d"
    directory.mkdir()
    return Settings(
        default_model="mock:model",
        agent_profiles={"fast": AgentProfile(key="fast", title="快速档")},
        profiles_dir=directory)


# ── 服务层 ─────────────────────────────────────────────────────────────────


def test_document_missing_is_honest_empty(tmp_path):
    settings = _settings(tmp_path)
    doc = companion_document(settings, "fast", "SOUL")
    assert doc["text"] == "" and doc["chars"] == 0
    assert doc["exists"] is False and doc["truncated"] is False
    assert doc["max_chars"] == COMPANION_MAX_CHARS
    assert doc["path"] == str(settings.profiles_dir / "fast.SOUL.md")
    assert doc["profiles_dir"] == str(settings.profiles_dir)


def test_save_roundtrip_is_verbatim_and_backs_up(tmp_path):
    settings = _settings(tmp_path)
    first = save_companion("先给结论再给细节。", settings, "fast", "SOUL")
    assert first["ok"] is True and first["created"] is True
    assert first["chars"] == len("先给结论再给细节。")
    path = Path(first["path"])
    assert path.read_text(encoding="utf-8") == "先给结论再给细节。"

    second = save_companion("改过的版本", settings, "fast", "SOUL")
    assert second["created"] is False
    backup = path.with_name(path.name + ".bak")
    assert backup.read_text(encoding="utf-8") == "先给结论再给细节。"
    doc = companion_document(settings, "fast", "SOUL")
    assert doc["text"] == "改过的版本" and doc["exists"] is True


def test_save_empty_is_off_state(tmp_path):
    settings = _settings(tmp_path)
    save_companion("旧内容", settings, "fast", "MEMORY")
    save_companion("", settings, "fast", "MEMORY")
    doc = companion_document(settings, "fast", "MEMORY")
    # 空文件 = 关闭态：exists=False，注入侧 read_companion 同样返回 ""
    assert doc["text"] == "" and doc["exists"] is False


def test_overlong_save_rejected_and_old_file_intact(tmp_path):
    settings = _settings(tmp_path)
    save_companion("旧内容", settings, "fast", "SOUL")
    with pytest.raises(ProfileStoreError, match="超出字符上限"):
        save_companion("x" * (COMPANION_MAX_CHARS + 1), settings, "fast", "SOUL")
    doc = companion_document(settings, "fast", "SOUL")
    assert doc["text"] == "旧内容"


def test_overlong_file_reports_truncated_but_returns_full_text(tmp_path):
    settings = _settings(tmp_path)
    long_text = "y" * (COMPANION_MAX_CHARS + 50)
    (settings.profiles_dir / "fast.SOUL.md").write_text(long_text, encoding="utf-8")
    doc = companion_document(settings, "fast", "SOUL")
    # 编辑需要全文：不截断，只标记「注入时会被截断」
    assert doc["text"] == long_text
    assert doc["chars"] == COMPANION_MAX_CHARS + 50
    assert doc["truncated"] is True


def test_unknown_key_and_bad_input_split(tmp_path):
    settings = _settings(tmp_path)
    with pytest.raises(CompanionNotFoundError):
        companion_document(settings, "ghost", "SOUL")
    with pytest.raises(CompanionNotFoundError):
        save_companion("x", settings, "ghost", "SOUL")
    with pytest.raises(ProfileStoreError, match="key 不合法"):
        companion_document(settings, "Bad Key", "SOUL")
    with pytest.raises(ProfileStoreError, match="未知的 companion 类型"):
        companion_document(settings, "fast", "HEART")
    with pytest.raises(ProfileStoreError, match="text 必须是字符串"):
        save_companion(None, settings, "fast", "SOUL")  # type: ignore[arg-type]


def test_unreadable_path_reports_error_not_silence(tmp_path):
    settings = _settings(tmp_path)
    # 目录占着同名路径：注入侧静默置空（R70），编辑侧必须如实报错
    (settings.profiles_dir / "fast.SOUL.md").mkdir()
    with pytest.raises(ProfileStoreError, match="读取 companion 失败"):
        companion_document(settings, "fast", "SOUL")
    with pytest.raises(ProfileStoreError, match="写入 companion 失败"):
        save_companion("x", settings, "fast", "SOUL")


def test_profiles_dir_fallback_next_to_config(tmp_path, monkeypatch):
    config = tmp_path / "agentcrew.yaml"
    config.write_text("default_model: mock:model\n", encoding="utf-8")
    monkeypatch.setenv("AGENTCREW_CONFIG", str(config))
    settings = Settings(
        default_model="mock:model",
        agent_profiles={"fast": AgentProfile(key="fast")})
    assert settings.profiles_dir is None
    result = save_companion("人格", settings, "fast", "SOUL")
    assert Path(result["path"]) == tmp_path / "agents.d" / "fast.SOUL.md"


# ── HTTP 层 ────────────────────────────────────────────────────────────────


async def _request(
    port: int, method: str, path: str,
    body: dict | None = None, key: str | None = None,
) -> tuple[int, dict]:
    """裸 HTTP 请求（Connection: close，读到 EOF——超长响应也不截断）。"""
    reader, writer = await asyncio.open_connection("127.0.0.1", port)
    payload = json.dumps(body).encode() if body is not None else b""
    headers = [f"{method} {path} HTTP/1.1", "Host: localhost",
               f"Content-Length: {len(payload)}", "Connection: close"]
    if key:
        headers.append(f"Authorization: Bearer {key}")
    writer.write(("\r\n".join(headers) + "\r\n\r\n").encode() + payload)
    await writer.drain()
    raw = await asyncio.wait_for(reader.read(-1), timeout=10)
    writer.close()
    with contextlib.suppress(ConnectionError, asyncio.CancelledError):
        await writer.wait_closed()
    head, _, body_text = raw.partition(b"\r\n\r\n")
    status = int(head.split(b"\r\n", 1)[0].split()[1])
    try:
        return status, json.loads(body_text.decode("utf-8") or "{}")
    except json.JSONDecodeError:
        return status, {}


@pytest.fixture
async def server(tmp_path):
    srv = ApiServer(port=0, output_dir=tmp_path, settings=_settings(tmp_path))
    await srv.start()
    port = srv._server.sockets[0].getsockname()[1]
    try:
        yield srv, port
    finally:
        await srv.stop()


async def test_get_empty_state_shape(server):
    _, port = server
    status, data = await _request(port, "GET", "/profiles/fast/companion/SOUL")
    assert status == 200
    assert set(data) >= {
        "key", "kind", "text", "chars", "truncated", "max_chars",
        "exists", "path", "profiles_dir"}
    assert data["key"] == "fast" and data["kind"] == "SOUL"
    assert data["text"] == "" and data["exists"] is False


async def test_put_then_get_roundtrip(server):
    srv, port = server
    status, data = await _request(
        port, "PUT", "/profiles/fast/companion/MEMORY",
        {"text": "- 项目 A 用 pnpm"})
    assert status == 200 and data["ok"] is True and data["created"] is True
    assert data["chars"] == len("- 项目 A 用 pnpm")
    status, doc = await _request(port, "GET", "/profiles/fast/companion/MEMORY")
    assert status == 200 and doc["text"] == "- 项目 A 用 pnpm"
    assert doc["exists"] is True
    # 落盘位置与 settings 一致（不碰运行中的 run，只改文件）
    assert Path(data["path"]) == srv._settings.profiles_dir / "fast.MEMORY.md"


async def test_put_overlong_is_400_and_keeps_old(server):
    _, port = server
    await _request(port, "PUT", "/profiles/fast/companion/SOUL", {"text": "旧"})
    status, data = await _request(
        port, "PUT", "/profiles/fast/companion/SOUL",
        {"text": "x" * (COMPANION_MAX_CHARS + 1)})
    assert status == 400 and "超出字符上限" in data["error"]
    _, doc = await _request(port, "GET", "/profiles/fast/companion/SOUL")
    assert doc["text"] == "旧"


async def test_put_bad_bodies_are_400(server):
    _, port = server
    for body in ({"text": 42}, {"text": None}, {}, {"other": "x"}):
        status, data = await _request(
            port, "PUT", "/profiles/fast/companion/SOUL", body)
        assert status == 400, body
        assert "error" in data
    # 非 JSON / 非对象：直接发裸字节
    reader, writer = await asyncio.open_connection("127.0.0.1", port)
    payload = b"not json"
    writer.write(
        b"PUT /profiles/fast/companion/SOUL HTTP/1.1\r\nHost: localhost\r\n"
        + f"Content-Length: {len(payload)}\r\nConnection: close\r\n\r\n".encode()
        + payload)
    await writer.drain()
    raw = await asyncio.wait_for(reader.read(-1), timeout=10)
    writer.close()
    with contextlib.suppress(ConnectionError, asyncio.CancelledError):
        await writer.wait_closed()
    assert b" 400 " in raw.split(b"\r\n", 1)[0]


async def test_unknown_key_404_bad_key_kind_400(server):
    _, port = server
    status, _ = await _request(port, "GET", "/profiles/ghost/companion/SOUL")
    assert status == 404
    status, _ = await _request(
        port, "PUT", "/profiles/ghost/companion/SOUL", {"text": "x"})
    assert status == 404
    status, _ = await _request(port, "GET", "/profiles/fast/companion/HEART")
    assert status == 400
    status, _ = await _request(port, "GET", "/profiles/Bad%20Key/companion/SOUL")
    assert status == 400


async def test_no_settings_is_503(tmp_path):
    srv = ApiServer(port=0, output_dir=tmp_path)
    await srv.start()
    port = srv._server.sockets[0].getsockname()[1]
    try:
        status, _ = await _request(port, "GET", "/profiles/fast/companion/SOUL")
        assert status == 503
        status, _ = await _request(
            port, "PUT", "/profiles/fast/companion/SOUL", {"text": "x"})
        assert status == 503
    finally:
        await srv.stop()


@pytest.fixture
async def rbac_server(tmp_path):
    store = KeyStore(tmp_path / "_auth" / "keys.json")
    _, admin_key = store.add(name="root", role="admin")
    _, viewer_key = store.add(name="alice", role="viewer")
    _, operator_key = store.add(name="bob", role="operator")
    srv = ApiServer(
        port=0, output_dir=tmp_path, settings=_settings(tmp_path),
        auth=MultiKeyAuth(store, required=True))
    await srv.start()
    port = srv._server.sockets[0].getsockname()[1]
    try:
        yield port, admin_key, viewer_key, operator_key
    finally:
        await srv.stop()


async def test_rbac_read_needs_config_read_write_needs_admin(rbac_server):
    port, admin_key, viewer_key, operator_key = rbac_server
    # viewer 没有 config:read → 读也拒
    status, data = await _request(
        port, "GET", "/profiles/fast/companion/SOUL", key=viewer_key)
    assert status == 403 and "config:read" in data["error"]
    # operator 可读不可写（写 = 改变所有后续 run 的提示词）
    status, _ = await _request(
        port, "GET", "/profiles/fast/companion/SOUL", key=operator_key)
    assert status == 403  # operator 同样没有 config:read
    status, data = await _request(
        port, "PUT", "/profiles/fast/companion/SOUL", {"text": "x"},
        key=operator_key)
    assert status == 403 and "runs:admin" in data["error"]
    # admin 全通
    status, _ = await _request(
        port, "PUT", "/profiles/fast/companion/SOUL", {"text": "人格"},
        key=admin_key)
    assert status == 200
    status, doc = await _request(
        port, "GET", "/profiles/fast/companion/SOUL", key=admin_key)
    assert status == 200 and doc["text"] == "人格"
    # 匿名一律 401
    status, _ = await _request(port, "GET", "/profiles/fast/companion/SOUL")
    assert status == 401
