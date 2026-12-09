#!/usr/bin/env python3
"""Exercise the deployed local browser against Cloudflare's official test widget."""
import argparse
import os
import time

from solver_http import request_json

parser = argparse.ArgumentParser()
parser.add_argument("--base", default="https://cloud.lvyrix.com/capsolver")
parser.add_argument("--proxyscrape", action="store_true", help="Also verify a real ProxyScrape token and issued clearance; never submit a form")
args = parser.parse_args()


def request(path, body=None):
    return request_json(args.base, "GET" if body is None else "POST", path, body)


status, health = request("/health")
assert status == 200 and health["status"] == "ok", health
print("PASS: deployed browser is healthy", flush=True)
status, before = request("/dashboard/metrics?minutes=60")
assert status == 200 and "bySource" in before, before

params = {"url": "https://example.com/", "sitekey": "1x00000000000000000000AA", "timeout": 30}
status, result = request("/solve", params)
assert status == 200 and result["token"] == "XXXX.DUMMY.TOKEN.XXXX" and result["user_agent"], result
assert result["diagnostics"]["stage"] == "complete" and result["diagnostics"]["sdk"]["loaded"], result["diagnostics"]
default_ua = result["user_agent"]
assert result["diagnostics"]["clearance"]["cookieIssued"] is False and "cf_clearance" not in result, result["diagnostics"]
print(f"PASS: real Cloudflare test token from local browser in {result['elapsed']}s", flush=True)

status, created = request("/turnstile", params)
assert status == 200 and created["errorId"] == 0, created
seen_processing = False
for _ in range(40):
    status, result = request("/result?id=" + created["taskId"])
    assert status == 200 and result["errorId"] == 0, result
    if result["status"] == "ready":
        break
    seen_processing = True
    time.sleep(1)
assert seen_processing and result["solution"]["token"] == "XXXX.DUMMY.TOKEN.XXXX", result
print("PASS: processing -> ready through the deployed task API", flush=True)
for _ in range(3):
    status, polled = request("/getTaskResult", {"taskId": created["taskId"]})
    assert status == 200 and polled["status"] == "ready", polled

requested_ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:159.0) Gecko/20100101 Firefox/159.0"
status, explicit = request("/solve", {**params, "userAgent": requested_ua})
assert status == 200 and explicit["token"] == "XXXX.DUMMY.TOKEN.XXXX", explicit
assert explicit["user_agent"] == requested_ua, explicit
identity = explicit["diagnostics"]["browser"]
assert identity["userAgent"] == requested_ua and identity["platform"], identity
assert explicit["diagnostics"]["input"]["userAgent"] == requested_ua, explicit
assert explicit["diagnostics"]["input"]["proxy"]["configured"] is False, explicit
sdk = [item for item in explicit["diagnostics"]["network"] if item["resource"] == "sdk" and item.get("statusCode") == 200]
assert sdk and all(item.get("userAgent") == requested_ua for item in sdk), sdk
print("PASS: explicit UA matches browser, SDK HTTP requests and returned UA without an upstream proxy", flush=True)

task_ua = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36"
status, explicit_task = request("/createTask", {"task": {
    "type": "TurnstileTaskProxyless", "websiteURL": params["url"], "websiteKey": params["sitekey"],
    "user_agent": task_ua, "timeout": 30,
}})
assert status == 200 and explicit_task["errorId"] == 0, explicit_task
for _ in range(40):
    status, task_result = request("/getTaskResult", {"taskId": explicit_task["taskId"]})
    assert status == 200 and task_result["errorId"] == 0, task_result
    if task_result["status"] == "ready":
        break
    time.sleep(1)
assert task_result["solution"]["userAgent"] == task_ua == task_result["solution"]["user_agent"], task_result
assert task_result["diagnostics"]["browser"]["userAgent"] == task_ua, task_result
print("PASS: createTask preserves user_agent and returns both matching UA aliases", flush=True)

status, default_again = request("/solve", params)
assert status == 200 and default_again["user_agent"] == default_ua, default_again
assert default_again["diagnostics"]["input"].get("userAgent") is None, default_again
print("PASS: specified UA does not leak into a later default request", flush=True)
status, invalid = request("/solve", {**params, "userAgent": "one", "user_agent": "two"})
assert status == 400 and invalid["errorCode"] == "ERROR_WRONG_PARAMETERS", invalid

status, result = request("/solve", {**params, "url": "http://127.0.0.1:8000/"})
assert status == 400 and result["errorId"] == 1, result
print("PASS: private targets are rejected", flush=True)

status, result = request("/cf_clearance", {"url": "https://example.com/", "timeout": 20, "user_agent": requested_ua})
assert status == 422 and result["errorCode"] == "ERROR_CF_CLEARANCE_FAILED", result
print("PASS: a page without clearance is not reported as solved", flush=True)
assert result["diagnostics"]["reason"] == "clearance-not-issued", result
assert result["diagnostics"]["clearance"]["httpStatus"] == 200, result
assert result["diagnostics"]["clearance"]["userAgent"] == requested_ua, result
print("PASS: clearance also uses the explicitly requested UA without an upstream proxy", flush=True)

status, failed_task = request("/turnstile", {**params, "sitekey": "invalid-site-key", "timeout": 20})
assert status == 200 and failed_task["errorId"] == 0, failed_task
for _ in range(35):
    status, failed_result = request("/getTaskResult", {"taskId": failed_task["taskId"]})
    if failed_result["errorId"] == 1:
        break
    time.sleep(1)
assert failed_result["errorCode"] in ("ERROR_CAPTCHA_UNSOLVABLE", "ERROR_TIMEOUT"), failed_result
assert failed_result["requestId"] == failed_task["taskId"], failed_result
assert failed_result["diagnostics"]["reason"] in ("cloudflare-error", "deadline-exceeded"), failed_result
assert failed_result["diagnostics"]["sdk"]["errorCodes"], failed_result
print("PASS: invalid test sitekey retains Cloudflare error codes, failure stage and request ID", flush=True)

status, metrics = request("/dashboard/metrics?minutes=60")
assert status == 200 and metrics["requests"] >= before["requests"] + 5, metrics
assert metrics["bySource"]["solver"] >= before["bySource"].get("solver", 0) + 5, metrics
task_events = [event for event in metrics["recentEvents"] if event["id"] == created["taskId"]]
assert len(task_events) == 1 and task_events[0]["success"], task_events
assert task_events[0]["diagnostics"]["operation"] == "solve", task_events
failed_events = [event for event in metrics["recentEvents"] if event["id"] == failed_task["taskId"]]
assert len(failed_events) == 1, failed_events
assert failed_events[0]["diagnostics"]["solver"] == failed_result["diagnostics"], failed_events
assert any(
    event["source"] == "solver"
    and any(timing.get("reason") == "ERROR_CF_CLEARANCE_FAILED" for timing in event.get("diagnostics", {}).get("timings", []))
    for event in metrics["recentFailures"]
), metrics["recentFailures"]
print("PASS: dashboard records solver success and failure codes; polling does not duplicate task history", flush=True)

status, health = request("/health")
assert status == 200 and health["pool"]["busy"] == 0, health
print("PASS: browser leases were returned; verification complete", flush=True)

if args.proxyscrape:
    payload = {"url": "https://dashboard.proxyscrape.com/v2/sign-up", "sitekey": "0x4AAAAAAAFWUVCKyusT9T8r", "userAgent": default_ua, "timeout": 90}
    if os.environ.get("TRAWL_TEST_PROXY"):
        payload["proxy"] = os.environ["TRAWL_TEST_PROXY"]
    status, task = request("/turnstile", payload)
    assert status == 200 and task["errorId"] == 0, task
    for _ in range(100):
        status, solved = request("/result?id=" + task["taskId"])
        assert status == 200 and solved["errorId"] == 0, solved
        if solved["status"] == "ready":
            break
        time.sleep(1)
    solution = solved["solution"]
    assert len(solution["token"]) > 100 and solution["userAgent"] == default_ua, solved["diagnostics"]
    cookie = solution["cf_clearance"]
    domain = cookie["domain"]
    host = "dashboard.proxyscrape.com"
    assert cookie["value"] and (host == domain or (domain.startswith(".") and host.endswith(domain))), "Missing target clearance"
    assert solved["diagnostics"]["clearance"]["cookieIssued"] is True
    assert cookie["value"] not in str(solved["diagnostics"]) and solution["token"] not in str(solved["diagnostics"])
    print(f"PASS: one ProxyScrape /turnstile task returned token ({len(solution['token'])} chars), clearance and matching UA in {solved['elapsed_time']}s", flush=True)
