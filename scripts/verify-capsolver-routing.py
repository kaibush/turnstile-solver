#!/usr/bin/env python3
"""Check the public entrypoint and one official test task without submitting a form."""
import argparse
import json
import subprocess
import time

from solver_http import request_json

parser = argparse.ArgumentParser()
parser.add_argument("--base", default="https://cloud.lvyrix.com/capsolver")
args = parser.parse_args()
base = args.base.rstrip("/")


def page(path, expected, marker=None):
    response = subprocess.run([
        "curl", "--silent", "--show-error", "--connect-timeout", "10", "--max-time", "20",
        "--write-out", "\n%{http_code}\t%{redirect_url}", "--url", base + path,
    ], capture_output=True, timeout=25, check=True)
    body, _, metadata = response.stdout.rpartition(b"\n")
    status, redirect = metadata.decode().split("\t", 1)
    assert int(status) == expected, f"{path or '(base)'}: HTTP {status}, expected {expected}"
    if marker:
        assert marker.encode() in body, f"{path}: expected page content is missing"
    if expected == 308:
        assert redirect == base + "/", f"Unexpected redirect for {path or '(base)'}"
    return body


page("", 308)
page("/", 200, "API 使用手册")
page("/docs", 200, "API 使用手册")
page("/dashboard", 200, "TRAWL · Metrics")
health = json.loads(page("/health", 200))
assert health["status"] == "ok", "Backend health is not OK"
page("/routing-check-unavailable", 404)
page("/sessions", 404)
page("/sessions/private-session/cookies", 404)
page("/sessions/public-" + "0" * 32 + "/cookies", 404)
print("PASS: public documentation, dashboard, health, redirect and route restrictions", flush=True)

status, created = request_json(base, "POST", "/createTask", {"task": {
    "type": "TurnstileTaskProxyless",
    "websiteURL": "https://example.com/",
    "websiteKey": "1x00000000000000000000AA",
    "timeout": 30,
}})
assert status == 200 and created.get("errorId") == 0 and created.get("taskId"), "Task creation failed"
deadline = time.monotonic() + 40
seen_processing = False
while time.monotonic() < deadline:
    status, result = request_json(base, "POST", "/getTaskResult", {"taskId": created["taskId"]})
    assert status == 200 and result.get("errorId") == 0, "Task polling failed"
    if result.get("status") == "ready":
        break
    assert result.get("status") == "processing", "Unexpected task status"
    seen_processing = True
    time.sleep(1)
else:
    raise RuntimeError("Official test task did not finish within 40 seconds")
solution = result["solution"]
assert seen_processing, "Did not observe the async processing state"
assert solution["token"] == "XXXX.DUMMY.TOKEN.XXXX", "Official test token differs"
assert solution["userAgent"] and solution["userAgent"] == solution["user_agent"], "Returned UA aliases differ"
print("PASS: createTask -> processing -> ready, official test token and matching returned UA", flush=True)
