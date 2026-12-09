#!/usr/bin/env python3
"""Check ProxyScrape signup through TRAWL; stop at email verification.

Uses https://cloud.lvyrix.com/capsolver, including its browser session endpoints.
Each run submits one signup with a generated password and an Outlook test email.
It never enters an email code or resends one, and closes its browser session.
"""

import argparse
import base64
import os
from pathlib import Path
import secrets
import sys
import time

from solver_http import request_json


SIGNUP_URL = "https://dashboard.proxyscrape.com/v2/sign-up"
VERIFY_URL = "https://dashboard.proxyscrape.com/v2/verify"
API_BASE = "https://cloud.lvyrix.com/capsolver"
SNAPSHOT = """(() => ({
  url: location.href,
  title: document.title,
  tokenLength: document.querySelector('[name="cf-turnstile-response"]')?.value.length || 0,
  continueEnabled: [...document.querySelectorAll('button')]
    .some(e => e.innerText.trim() === 'Continue' && !e.disabled),
  termsAccepted: !!document.querySelector('input[type="checkbox"]')?.checked,
  verificationPage: location.pathname === '/v2/verify'
    && document.body.innerText.includes('Verify your email')
    && !!document.querySelector('input[placeholder="Verification code"]'),
  errors: [...document.querySelectorAll('[role="alert"]')]
    .map(e => e.innerText.trim()).filter(Boolean).slice(0, 3)
}))()"""


class Api:
    def __init__(self, base, timeout):
        self.base = base.rstrip("/")
        self.timeout = timeout

    def request(self, method, path, body=None, timeout=None):
        status, result = request_json(self.base, method, path, body, timeout or self.timeout)
        if not 200 <= status < 300:
            detail = result.get("error") or result.get("errorDescription") or "request failed"
            raise RuntimeError(f"{method} {path}: HTTP {status}, {detail}")
        return result


def verify(api, timeout, email, proxy=None, screenshot=None):
    health = api.request("GET", "/health")
    if health.get("status") != "ok":
        raise RuntimeError("TRAWL's browser pool is not ready")

    session_id = "public-" + secrets.token_hex(16)
    session_path = "/sessions/" + session_id
    password = "TrawlTest!" + secrets.token_hex(10) + "9a"
    max_ms = int(timeout * 1000)
    submitted = False

    def call(operation, body):
        return api.request("POST", session_path + "/" + operation, body)

    def snapshot():
        return call("eval", {"expression": SNAPSHOT, "maxTimeout": 10000})["value"]

    try:
        options = {"id": session_id, "keepPage": True, "publicOnly": True}
        if proxy:
            options["proxy"] = proxy
        api.request("POST", "/sessions", options)
        page = call("scrape", {
            "url": SIGNUP_URL, "skipHttp": True, "maxTier": 3, "maxTimeout": max_ms,
        })
        if page.get("statusCode") != 200 or page.get("url") != SIGNUP_URL:
            raise RuntimeError("The browser did not reach the ProxyScrape signup page")
        print("PASS: signup page returned HTTP 200", flush=True)
        print("Test email:", email, flush=True)

        for selector, text in [
            ("input[type=email]", email),
            ("#auth-login-v2-password", password),
            ("#auth-login-v2-confirm-password", password),
        ]:
            call("type", {"selector": selector, "text": text, "maxTimeout": 20000})
        call("click", {"selector": "input[type=checkbox]", "maxTimeout": 10000})
        solved = call("solveCaptchas", {"awaitTypes": ["turnstile"], "maxTimeout": max_ms})
        state = snapshot()
        if (
            "turnstile" not in solved.get("solved", [])
            or state["tokenLength"] <= 10
            or not state["continueEnabled"]
            or not state["termsAccepted"]
        ):
            raise RuntimeError("Turnstile or the signup form was not ready for submission")
        print(f"PASS: Turnstile completed ({state['tokenLength']} token characters)", flush=True)

        # Submit once. A network error must not cause another signup or code resend.
        submitted = True
        call("click", {"text": "Continue", "maxTimeout": 20000})
        deadline = time.monotonic() + timeout
        while True:
            state = snapshot()
            if state["verificationPage"]:
                break
            if state["errors"] or time.monotonic() >= deadline:
                raise RuntimeError(
                    f"Email verification page was not reached: {state['url']}, "
                    f"title={state['title']!r}, errors={state['errors']}"
                )
            time.sleep(0.5)
        print("PASS: verification code input is visible at", state["url"], flush=True)

        if screenshot:
            page = call("scrape", {
                "url": VERIFY_URL, "skipHttp": True, "maxTier": 3,
                "maxTimeout": max_ms, "screenshot": True,
            })
            if page.get("statusCode") != 200 or not snapshot()["verificationPage"]:
                raise RuntimeError("Verification page changed before screenshot capture")
            if not page.get("screenshot"):
                raise RuntimeError("The API did not return a screenshot")
            screenshot.parent.mkdir(parents=True, exist_ok=True)
            screenshot.write_bytes(base64.b64decode(page["screenshot"], validate=True))
            print("Saved screenshot:", screenshot, flush=True)
    finally:
        # Also attempt cleanup if session creation succeeded but its response was lost.
        operation_failed = sys.exc_info()[0] is not None
        try:
            api.request("DELETE", session_path, timeout=15)
            print("Browser session closed; email verification was not continued", flush=True)
        except Exception:
            print(f"Session cleanup failed; retry DELETE {session_path}", file=sys.stderr, flush=True)
            if not operation_failed:
                raise RuntimeError(f"Could not close test session; retry DELETE {session_path}") from None
        if submitted:
            print("Submission was attempted once; no verification code was entered or resent", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default=API_BASE, help=f"API URL (default: {API_BASE})")
    parser.add_argument("--email", help="Test Outlook address; a random one is generated by default")
    parser.add_argument("--timeout", type=float, default=90, help="Per-operation budget in seconds (5-180)")
    parser.add_argument("--proxy-env", default="TRAWL_TEST_PROXY", help="Optional environment variable holding the proxy URL")
    parser.add_argument("--screenshot", type=Path, help="Optional JPEG output; no files are written by default")
    args = parser.parse_args()
    if not 5 <= args.timeout <= 180:
        parser.error("--timeout must be between 5 and 180 seconds")
    email = args.email or "trawltest." + secrets.token_hex(8) + "@outlook.com"
    if not email.lower().endswith("@outlook.com") or not email.split("@", 1)[0] or email.count("@") != 1:
        parser.error("--email must be an Outlook address")
    try:
        print("API:", args.base, flush=True)
        verify(Api(args.base, args.timeout + 15), args.timeout, email, os.environ.get(args.proxy_env), args.screenshot)
    except (RuntimeError, OSError, ValueError) as error:
        print("FAIL:", error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
