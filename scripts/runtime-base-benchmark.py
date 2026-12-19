"""Compare Dyntick production API costs with identical assets on two local Docker images."""
import argparse
from contextlib import closing, contextmanager
from http.client import HTTPConnection, HTTPException
import json
from math import ceil
import os
from pathlib import Path
from statistics import median
import subprocess
from time import monotonic, perf_counter_ns, sleep
from uuid import uuid4

PORT = 18086
ROUNDS = 7
WARMUP_ITERATIONS = 12
ITERATIONS = 120
HISTORY_SIZE = 600
IMAGES = {"Alpine": "dyntick-benchmark:alpine", "Debian Slim": "dyntick-benchmark:debian-slim"}
MEASUREMENTS = {
    "Start to healthy (ms)": "startup_ms",
    "Warm idle RSS (MiB)": "idle_rss_mib",
    "Peak workload RSS (MiB)": "peak_rss_mib",
    "Full state read p50 (ms)": "read_p50",
    "Full state read p95 (ms)": "read_p95",
    "Unchanged sync poll p50 (ms)": "poll_p50",
    "Unchanged sync poll p95 (ms)": "poll_p95",
    "Preference save p50 (ms)": "save_p50",
    "Preference save p95 (ms)": "save_p95",
}


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True).strip()


def request(connection, path, payload=None, headers=None, expected=200):
    request_headers = dict(headers or {})
    body = None
    if payload is not None:
        body = json.dumps(payload).encode()
        request_headers.update({
            "Content-Type": "application/json",
            "Origin": f"http://127.0.0.1:{PORT}",
            "X-Dyntick-Request": "1",
        })
    started = perf_counter_ns()
    connection.request("POST" if body is not None else "GET", path, body, request_headers)
    response = connection.getresponse()
    content = response.read()
    elapsed_ms = (perf_counter_ns() - started) / 1_000_000
    if response.status != expected:
        raise RuntimeError(f"{path} returned {response.status}, expected {expected}: {content[:240]!r}")
    return elapsed_ms, content


def wait_ready():
    deadline = monotonic() + 15
    while monotonic() < deadline:
        with closing(HTTPConnection("127.0.0.1", PORT, timeout=0.25)) as connection:
            try:
                _, body = request(connection, "/healthz")
                if body != b"ok\n":
                    raise RuntimeError(f"Unexpected health response: {body!r}")
                return
            except (OSError, HTTPException):
                sleep(0.01)
    raise RuntimeError("Dyntick did not become healthy within 15 seconds")


@contextmanager
def container(image):
    container_id = docker(
        "create", "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges",
        "--tmpfs", "/tmp:rw,noexec,nosuid,size=16m", "--volume", "/data",
        "--publish", f"127.0.0.1:{PORT}:8080", image,
    )
    try:
        # The local image and container already exist. Measure process startup and database opening.
        started = perf_counter_ns()
        docker("start", container_id)
        wait_ready()
        startup_ms = (perf_counter_ns() - started) / 1_000_000
        pid = int(docker("inspect", "--format", "{{.State.Pid}}", container_id))
        yield pid, startup_ms
    except Exception:
        subprocess.run(["docker", "logs", "--tail", "30", container_id], check=False)
        raise
    finally:
        docker("rm", "--force", "--volumes", container_id)


def rss_mib(pid):
    for line in Path(f"/proc/{pid}/status").read_text().splitlines():
        if line.startswith("VmRSS:"):
            return int(line.split()[1]) / 1024
    raise RuntimeError(f"No resident-memory reading for process {pid}")


def seed_activity(connection):
    _, initial = request(connection, "/api/state")
    state = json.loads(initial)
    entries = {}
    for index in range(HISTORY_SIZE):
        session_id = f"benchmark-session-{index:04d}"
        entries[session_id] = {
            "id": session_id,
            # Fixed synthetic history with five sessions spread throughout each day.
            "completedAt": 1_767_225_600_000 + (index // 5) * 86_400_000 + (index % 5) * 3_600_000,
            "minutes": 25,
        }
    _, response = request(connection, "/api/import", {
        "requestId": str(uuid4()),
        "instanceId": state["instanceId"],
        "activity": {"version": 1, "entries": entries},
    })
    state = json.loads(response)
    if len(state["activity"]["entries"]) != HISTORY_SIZE:
        raise RuntimeError("The benchmark history was not fully imported")
    return state


def measure_cycle(connection, state):
    read_ms, _ = request(connection, "/api/state")
    revision = f"{state['instanceId']}:{state['revision']}"
    poll_ms, _ = request(connection, "/api/state", headers={"X-Dyntick-Revision": revision}, expected=204)
    hour_format = "12h" if state["preferences"]["hourFormat"] == "24h" else "24h"
    save_ms, response = request(connection, "/api/action", {
        "requestId": str(uuid4()),
        "instanceId": state["instanceId"],
        "revision": state["revision"],
        "action": {"type": "preferences", "patch": {"hourFormat": hour_format}},
    })
    updated = json.loads(response)
    if updated["preferences"]["hourFormat"] != hour_format or updated["revision"] != state["revision"] + 1:
        raise RuntimeError("The benchmark write did not save a new preference")
    return updated, {"read": read_ms, "poll": poll_ms, "save": save_ms}


def p95(values):
    return sorted(values)[ceil(len(values) * 0.95) - 1]


def measure(image):
    with container(image) as (pid, startup_ms):
        with closing(HTTPConnection("127.0.0.1", PORT, timeout=5)) as connection:
            state = seed_activity(connection)
            for _ in range(WARMUP_ITERATIONS):
                state, _ = measure_cycle(connection, state)
            idle = []
            for _ in range(5):
                idle.append(rss_mib(pid))
                sleep(0.15)

            peak_rss = rss_mib(pid)
            samples = {"read": [], "poll": [], "save": []}
            for _ in range(ITERATIONS):
                state, timings = measure_cycle(connection, state)
                for operation, elapsed in timings.items():
                    samples[operation].append(elapsed)
                peak_rss = max(peak_rss, rss_mib(pid))
    metrics = {"startup_ms": startup_ms, "idle_rss_mib": median(idle), "peak_rss_mib": peak_rss}
    for operation, values in samples.items():
        metrics[f"{operation}_p50"] = median(values)
        metrics[f"{operation}_p95"] = p95(values)
    return metrics


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    metadata = {
        "dyntick_source": os.environ["DYNTICK_SOURCE"],
        "architecture": os.environ["ARCHITECTURE"],
        "bundle_sha256": Path(".ci-output/benchmark-input/benchmark-build.sha256").read_text().split()[0],
        "alpine_reference": os.environ["ALPINE_REFERENCE"],
        "debian_slim": os.environ["DEBIAN_SLIM"],
        "history_entries": HISTORY_SIZE,
        "requests_per_operation_per_round": ITERATIONS,
    }
    series = {variant: [] for variant in IMAGES}
    for index in range(ROUNDS + 1):
        order = list(IMAGES) if index % 2 == 0 else list(reversed(IMAGES))
        for variant in order:
            print(f"{'Warm-up' if index == 0 else f'Round {index}/{ROUNDS}'} | {variant}", flush=True)
            metrics = measure(IMAGES[variant])
            if index:
                series[variant].append(metrics)

    lines = [
        f"## Dyntick runtime base comparison ({metadata['architecture']})",
        "",
        f"Source {metadata['dyntick_source']}, shared build SHA-256 {metadata['bundle_sha256']}.",
        "",
        f"Each median uses {ROUNDS} paired rounds on one native runner with {HISTORY_SIZE} synthetic sessions.",
        f"Each round uses a fresh SQLite volume and {ITERATIONS} calls per API operation after warm-up.",
        "Startup starts at docker start with the image already pulled and ends at the first successful health response.",
        "Memory is the Bun process RSS. Workload memory is the highest RSS observed between request cycles.",
        "Latency includes the HTTP response body over a reused loopback connection.",
        "",
        "| Metric | Alpine | Debian Slim | Debian Slim delta |",
        "| --- | ---: | ---: | ---: |",
    ]
    for label, key in MEASUREMENTS.items():
        alpine = median(row[key] for row in series["Alpine"])
        slim = median(row[key] for row in series["Debian Slim"])
        lines.append(f"| {label} | {alpine:.3f} | {slim:.3f} | {(slim / alpine - 1) * 100:+.1f}% |")
    summary = "\n".join(lines) + "\n"
    (args.output / "summary.md").write_text(summary)
    (args.output / "results.json").write_text(json.dumps({"metadata": metadata, "rounds": series}, indent=2) + "\n")
    if summary_path := os.environ.get("GITHUB_STEP_SUMMARY"):
        with Path(summary_path).open("a") as output:
            output.write(summary)
    print(summary, end="")


if __name__ == "__main__":
    main()
