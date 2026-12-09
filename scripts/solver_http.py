"""JSON transport for project API checks, using curl's IPv4/IPv6 fallback."""

import json
import subprocess


def request_json(base, method, path, body=None, timeout=45):
    command = [
        "curl", "--silent", "--show-error",
        "--connect-timeout", "10", "--max-time", str(timeout),
        "--request", method,
        "--header", "User-Agent: trawl-project-verifier/1.0",
        "--header", "Accept: application/json",
        "--write-out", "\n%{http_code}",
        "--url", base.rstrip("/") + path,
    ]
    data = None
    if body is not None:
        command += ["--header", "Content-Type: application/json", "--data-binary", "@-"]
        # Passwords, tokens and proxy credentials stay off the process command line.
        data = json.dumps(body).encode()
    try:
        response = subprocess.run(command, input=data, capture_output=True, timeout=timeout + 5)
    except FileNotFoundError:
        raise RuntimeError("The API verification scripts require curl") from None
    except subprocess.TimeoutExpired:
        raise RuntimeError(f"{method} {path}: request timed out") from None
    if response.returncode:
        raise RuntimeError(f"{method} {path}: transport failed (curl exit {response.returncode})")
    raw, _, status = response.stdout.rpartition(b"\n")
    status = int(status)
    try:
        result = json.loads(raw)
    except ValueError:
        raise RuntimeError(f"{method} {path}: HTTP {status}, response was not JSON") from None
    if not isinstance(result, dict):
        raise RuntimeError(f"{method} {path}: HTTP {status}, response was not a JSON object")
    return status, result
