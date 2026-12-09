---
title: Local Turnstile Solver
description: Solve Turnstile in the local Camoufox browser and return a token through HTTP.
---

# Local Turnstile Solver

These endpoints use the local Camoufox browser. They do not call an external CAPTCHA provider or require a provider API key. The browser renders Cloudflare's real Turnstile SDK at the requested URL's origin; use the sitekey registered for that domain.

## Synchronous token

```bash
curl https://cloud.lvyrix.com/capsolver/solve \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://example.com/","sitekey":"1x00000000000000000000AA","timeout":90}'
```

The example uses Cloudflare's always-passing test sitekey. Replace the URL and sitekey for a real integration.

The response contains `token`, `elapsed` (seconds), `attempts` and `user_agent`. Optional `action` and `cdata` must match the site's widget. `proxy` accepts a complete HTTP, HTTPS or SOCKS5 proxy URL, including credentials: `http://username:password@proxy-host:8080`. URL-encode special characters in the username and password. Each request can specify a different proxy; use the same stable egress for solving and submitting the token. `timeout` is 5–180 seconds, default 90.

When the widget also issues a target-scoped `cf_clearance` cookie through Turnstile pre-clearance, the response includes an optional `cf_clearance` cookie object. Asynchronous `/turnstile` and `/createTask` results include it at `solution.cf_clearance`. This is an observed cookie, never an inferred success: a token alone does not establish clearance.

```python
import requests

response = requests.post("https://cloud.lvyrix.com/capsolver/solve", json={
    "url": "https://example.com/",
    "sitekey": "1x00000000000000000000AA",
    "timeout": 90,
}, timeout=105)
response.raise_for_status()
token = response.json()["token"]
```

Use the token promptly in the target site's expected request field. Real acceptance depends on the site's parameters and IP checks.

## Asynchronous token

`proxy` is optional: without it the browser uses the solver server's direct egress. Calls from clients without a proxy work, but a client's later direct request may have a different public IP. Clearance reuse requires the same stable egress, or continuing the workflow in a server browser session.

Set `userAgent` or `user_agent` explicitly in the JSON body (GET endpoints also accept it as a query parameter). For `/createTask`, put it inside `task`. Both aliases must match if supplied together. Values must contain 1–1024 printable ASCII characters and cannot be blank. The isolated context applies the UA to browser HTTP requests and page/iframe `navigator.userAgent`; responses return the measured value. Omitting the field uses the browser default. The API request's HTTP `User-Agent` identifies the caller's SDK and is not copied to the browser. Changing UA does not change the browser engine, platform or TLS fingerprint.

Diagnostics distinguish the requested `input.userAgent`, measured `browser.userAgent` / `platform` / `locale` / `timezone`, preset `browser.profileUserAgent`, and resource HTTP `network[].userAgent`. A measured mismatch returns HTTP 422, `ERROR_USER_AGENT_MISMATCH`, and reason `user-agent-mismatch`.

`GET /turnstile?url=...&sitekey=...` or `POST /turnstile` creates a task and returns `errorId: 0` plus `taskId`. Poll `GET /result?id=...` once per second. Processing results include `errorId: 0, status: "processing"`; completed results contain `status: "ready", solution.token, solution.user_agent`.

`POST /createTask` also accepts:

```json
{"task":{"type":"TurnstileTaskProxyless","websiteURL":"https://example.com/","websiteKey":"1x00000000000000000000AA"}}
```

Poll `POST /getTaskResult` with `{"taskId":"..."}`. `TurnstileTask` requires a `proxy` URL. These task interfaces are local and do not perform billing. Results expire ten minutes after completion and are lost on service restart. Pending work and stored results are bounded; overflow returns HTTP 429.

## Cloudflare clearance

If a token result includes `cf_clearance`, reuse that cookie, the returned UA, and the token through the same stable egress; a second `/cf_clearance` request is unnecessary. If it does not include the cookie and the target still presents an HTTP 403 / Cloudflare interstitial, obtain clearance separately. When two solves are necessary, obtain clearance before a fresh token so the token does not age during the clearance wait. Separate requests use independent contexts; explicitly preserve the same UA and egress.

`GET` or `POST /cf_clearance` accepts `url`, optional `proxy`, `userAgent` (alias `user_agent`) and `timeout`. The local browser visits the actual target page and returns `solution.cf_clearance` (a cookie object), `solution.user_agent`, and the supplied proxy if present. A page that does not issue this cookie produces an explicit failure.

Clearance is bound to the browser's egress IP and User-Agent. A different machine should use the same stable proxy for solving and subsequent requests, and preserve the returned User-Agent exactly.

A returned Turnstile token does not provide a `cf_clearance` cookie. If a later form submission receives Cloudflare's “Just a moment…” HTML, the target is presenting a full-page challenge; that response alone does not establish whether the token was valid. Obtain clearance through the same stable proxy, preserve its cookie and User-Agent in the submitting session, and check the target response's status and `cf-mitigated` header. Targets may also check browser and TLS fingerprints, so matching IP and User-Agent does not guarantee acceptance by a plain HTTP client.

## Errors

Failures contain `errorId: 1`, `errorCode` and `errorDescription`. Invalid input returns HTTP 400, unknown tasks 404, unsolved widgets 422, exhausted capacity 429, initialization 503, and deadlines 504. Upstream proxy authentication (`ERROR_PROXY_AUTHENTICATION`), connection (`ERROR_PROXY_CONNECTION_FAILED`) and SDK loading (`ERROR_SDK_LOAD_FAILED`) failures return HTTP 422 with their diagnostic JSON preserved; public front proxies may replace a 502 response body. Targets and browser traffic use TRAWL's existing public-network egress policy.

Executed solves also retain structured `diagnostics`: the failing stage and its timings, widget error codes, SDK and challenge-resource HTTP/network outcomes, rendering and token length, browser fingerprint, and sanitized request/proxy settings. Synchronous `/solve` responses provide `X-Trawl-Request-ID`; failures include `requestId` and `diagnostics` in JSON. Asynchronous failures use the task ID as their request ID. The dashboard has expandable diagnostic details and supports failure filtering by request ID, widget error code, reason, or proxy endpoint. Tokens and proxy credentials are excluded. Older requests without collected details are labelled accordingly.

The `sdk-load` stage waits within the remaining request budget before widget rendering starts. A first HTTP 407 from the internal egress proxy is Firefox's normal authentication negotiation; successful subsequent resource loading means it recovered. Server-side `proxyConnections` records retain per-request connection targets, actual IPs, ports, durations and failures, including upstream authentication refusals that Firefox reports only as generic network errors. SDK loading deadlines use `ERROR_TIMEOUT` and the diagnostic reason `sdk-load-timeout`.

## Mounting under a path

The Caddy snippet in `deploy/capsolver.caddy` mounts these endpoints at `/capsolver`, strips the prefix before forwarding to `127.0.0.1:8191`, and serves the Chinese API manual at the base path and `/capsolver/docs`. The manual includes parameter tables, response schemas, copyable cURL/Python/JavaScript examples and an optional official test-widget request. Health remains at `/capsolver/health`. Define the `local_capsolver` snippet before the site or shared snippet that imports it, then add `import local_capsolver` inside that block. It also exposes `/capsolver/dashboard` and its metrics and live update endpoints; the page resolves these requests relative to its mounted path. Standalone token and clearance executions appear under `Solver API` with duration, outcome and failure codes. Asynchronous executions use the task ID as their request ID; polling does not add another solve. Solver success means a token or clearance was returned, not that a target accepted a later request. Earlier unrecorded solver executions cannot be recovered. Use asynchronous tasks for long-running solves behind a front proxy with a shorter response timeout.
