"""S7: ops-app.toml, ops-role.toml and `nuzehub health --json` validated with the S3.2 ops-core 0.1.1 wheel.

Runs in a throwaway venv with ops-core 0.1.1 (sha256 1a21b2e5...) and jsonschema; NuzeHub itself never imports it.
"""

from __future__ import annotations

import json
import os
import subprocess
import time
from importlib.metadata import version
from pathlib import Path

import ops_core
import pytest

REPO = Path(__file__).resolve().parents[2]
BIN = REPO / "bin" / "nuzehub"
FREE_PORT = "18719"
DEAD_OLLAMA = "18720"


def health(host: str = "airhub", **extra: str) -> subprocess.CompletedProcess[str]:
    env = {"PATH": os.environ["PATH"], "HOME": os.environ["HOME"], "NUZEHUB_OPS_HOST": host,
           "NUZEHUB_OPS_PORT": FREE_PORT, "NUZEHUB_OPS_OLLAMA_PORT": DEAD_OLLAMA, **extra}
    return subprocess.run([str(BIN), "health", "--json"], capture_output=True, text=True, env=env, timeout=10)


def test_ops_core_is_the_s32_wheel() -> None:
    assert version("ops-core") == "0.1.1"
    assert ops_core.__version__ == "0.1.1"


def test_manifest_validates_against_ops_app_2() -> None:
    m = ops_core.load_manifest(REPO / "ops-app.toml", app_version="1.2.16")
    assert m.schema == "ops-app/2"
    assert (m.id, m.name, m.version, m.kind, m.audience) == ("nuzehub", "NuzeHub", "1.2.16", "service", "david")
    assert m.hosts == ("airhub", "alphapro", "airclient")
    assert m.uses_work_ssd is False
    assert m.health_command == ("nuzehub", "health", "--json")
    assert m.provides == ("nuzehub-server",)


def test_manifest_version_matches_cli_version() -> None:
    out = subprocess.run([str(BIN), "--version"], capture_output=True, text=True, timeout=10).stdout.strip()
    assert out == "nuzehub 1.2.16"
    ops_core.load_manifest(REPO / "ops-app.toml", app_version=out.split()[1])


def test_role_validates_against_ops_role_1() -> None:
    r = ops_core.load_role(REPO / "ops-role.toml")
    assert r["schema"] == "ops-role/1" and r["id"] == "nuzehub-server" and r["app"] == "nuzehub"
    assert r["class"] == "service"
    assert r["allowed_hosts"] == ["airhub", "alphapro", "airclient"]  # default host airhub first
    assert r["data"]["paths"] == ["~/Sites/nuzehub-v1"]
    assert r["data"]["exclude"] == [".env", ".env.*", "*.key", "*.pem", ".ssh/"]
    assert r["data"]["max_gb"] == 20
    svc = r["service"]
    for key in ("stop", "start", "ready"):
        assert isinstance(svc[key], list) and all(isinstance(a, str) for a in svc[key])
    assert svc["stop"] == ["/bin/launchctl", "bootout", "gui/$UID/net.secondbrain.nuzehub"]
    assert svc["start"][:3] == ["/bin/launchctl", "bootstrap", "gui/$UID"]
    assert svc["ready"] == ["nuzehub", "health", "--json"]
    assert svc["ready_timeout_s"] == 90
    assert r["clients"]["switch"] == ["launcher:nuzehub-airhub", "launcher:nuzehub-web",
                                      "tailscale-serve:8080", "tui-setting:server_host"]


def test_role_shell_string_would_be_rejected() -> None:
    text = (REPO / "ops-role.toml").read_text().replace(
        'stop = ["/bin/launchctl", "bootout", "gui/$UID/net.secondbrain.nuzehub"]',
        'stop = "launchctl bootout gui/$(id -u)/net.secondbrain.nuzehub"')
    with pytest.raises(ops_core.ValidationFailed):
        ops_core.loads_role(text)


@pytest.mark.parametrize("host", ["airhub", "alphapro", "airclient"])
def test_health_json_is_valid_ops_health_1(host: str) -> None:
    p = health(host)
    assert p.returncode == 0
    raw = p.stdout.strip()
    assert len(raw.encode()) < 4096
    obj = json.loads(raw)
    assert ops_core.health_errors(obj, uses_models=True) == []
    assert ops_core.ensure_health(raw, app="nuzehub", version="1.2.16", host=host, uses_models=True) == obj
    assert obj["host"] == host and obj["summary"] != "invalid-health"
    assert not ops_core.scan(raw)


def test_health_json_planted_env_secrets_pass_the_scrubber() -> None:
    p = health(NUZEHUB_API_KEY="sk-live-PLANTEDsecret0123456789abcdef", XAI_API_KEY="xai-PLANTED0123456789abcdef")
    assert "PLANTED" not in p.stdout
    assert not ops_core.scan(p.stdout)
    assert ops_core.health_errors(json.loads(p.stdout), uses_models=True) == []


def test_health_host_errors_exit_2_empty_stdout() -> None:
    for host in ("", "botmachine", "nope"):
        env = {"PATH": os.environ["PATH"], "HOME": "/nonexistent-home-s7", "NUZEHUB_OPS_HOST": host}
        p = subprocess.run([str(BIN), "health", "--json"], capture_output=True, text=True, env=env, timeout=10)
        assert p.returncode == 2 and p.stdout == ""


def test_health_timing_10_runs() -> None:
    times = []
    for _ in range(10):
        t0 = time.perf_counter()
        assert health().returncode == 0
        times.append(time.perf_counter() - t0)
    times.sort()
    median = (times[4] + times[5]) / 2
    print(f"timing median {median * 1000:.0f} ms max {times[-1] * 1000:.0f} ms")
    assert median < 1.0 and times[-1] < 2.0
