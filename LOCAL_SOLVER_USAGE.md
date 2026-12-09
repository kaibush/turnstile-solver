# 本机 Turnstile 求解 API

本机 Camoufox 浏览器加载真实 Cloudflare Turnstile 组件并取得 token。无需第三方打码平台或 API Key。

调用地址：`https://cloud.lvyrix.com/capsolver`。测试脚本和对外示例默认使用这个 HTTPS 域名。

在线 API 手册：`https://cloud.lvyrix.com/capsolver/`（也可访问 `/capsolver/docs`）。包含参数表、返回格式、可复制的 cURL / Python / JavaScript 示例及官方测试 key 的在线试用。首页现在显示使用手册，健康检查请访问 `/capsolver/health`。

## 最简单的调用

```bash
curl https://cloud.lvyrix.com/capsolver/solve \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://example.com/","sitekey":"1x00000000000000000000AA","timeout":90}'
```

上面的 key 是 Cloudflare 官方“始终通过”测试 key。实际使用时，将 `url` 换成显示验证码的页面地址，将 `sitekey` 换成该网站公开的 Turnstile key。URL 的域名必须符合 sitekey 的域名设置。

成功返回：

```json
{
  "token": "取得的 Turnstile token",
  "elapsed": 2.1,
  "attempts": 1,
  "user_agent": "本机解题浏览器的 User-Agent"
}
```

如果这次组件验证同时签发了目标网站的 `cf_clearance`，`/solve` 会额外返回 `cf_clearance` Cookie 对象。`/turnstile` 和 `/createTask` 的异步结果则位于 `solution.cf_clearance`。它是可选字段：只有浏览器实际取得该 Cookie 才返回；仅有 token 不代表整页 Cloudflare 验证通过。

Python 示例（`pip install requests`）：

```python
import requests

BASE = "https://cloud.lvyrix.com/capsolver"

def solve_turnstile(url, sitekey, action=None, cdata=None, proxy=None):
    payload = {"url": url, "sitekey": sitekey, "timeout": 90}
    for name, value in {"action": action, "cdata": cdata, "proxy": proxy}.items():
        if value is not None:
            payload[name] = value
    response = requests.post(BASE + "/solve", json=payload, timeout=105)
    response.raise_for_status()
    return response.json()["token"]

token = solve_turnstile("https://example.com/", "1x00000000000000000000AA")
print(token)
# 把 token 放入目标网站请求的 cf-turnstile-response 字段，或该站点约定的字段。
```

JavaScript / Node.js 示例：

```javascript
const response = await fetch("https://cloud.lvyrix.com/capsolver/solve", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    url: "https://example.com/",
    sitekey: "1x00000000000000000000AA",
    timeout: 90,
  }),
  signal: AbortSignal.timeout(105_000),
});
const result = await response.json();
if (!response.ok) throw new Error(result.errorDescription);
console.log(result.token);
```

`action`、`cdata` 应与目标网站的组件参数一致。`proxy` 可传 HTTP(S) 或 SOCKS 代理 URL。`timeout` 的单位是秒，范围 5–180，默认 90。token 需及时使用，并遵守目标站点的单次使用规则；不同站点的参数和 IP 风险会影响实际通过率。

## 每次请求使用不同代理

`proxy` 可省略，求解浏览器使用服务器默认出口；调用方不用代理也可以使用 API。但调用方随后从其他机器直连目标站点时，公网 IP 可能不同。尤其 `cf_clearance` 绑定出口 IP 和 UA，需要同一稳定出口，或继续使用服务器上的浏览器会话。

明确指定浏览器 UA 时，在 `/solve`、`/turnstile`、`/cf_clearance` 请求体或 GET 查询参数中传 `userAgent`（别名 `user_agent`）；`/createTask` 放在 `task.userAgent` 或 `task.user_agent`。两个别名同时提供时必须相同。UA 为 1–1024 个可打印 ASCII 字符，不能为空白。浏览器上下文实际使用该值，页面、iframe 与 HTTP 请求保持一致；响应仍返回实测的 `user_agent`，异步 `solution` 同时返回两个别名。未提供时使用浏览器默认 UA。调用求解 API 的 HTTP `User-Agent` 是 SDK / Python 客户端身份，不会自动作为目标浏览器 UA。

```python
ua = "Mozilla/5.0 (X11; Linux x86_64; rv:159.0) Gecko/20100101 Firefox/159.0"
result = requests.post(BASE + "/solve", json={
    "url": "https://example.com/", "sitekey": "1x00000000000000000000AA",
    "userAgent": ua, "timeout": 90,
}, timeout=105).json()
assert result["user_agent"] == ua
```

指定 UA 不会改变浏览器引擎、平台或 TLS 指纹。诊断的 `input.userAgent` 记录指定值，`browser.userAgent`、`platform`、`locale`、`timezone` 是实际读取值，`profileUserAgent` 单独记录浏览器预设；资源 `network[].userAgent` 记录实际请求头。若实测 UA 不一致，返回 HTTP 422 和 `ERROR_USER_AGENT_MISMATCH`，原因 `user-agent-mismatch`，不会回显一个没有生效的 UA。

自己的注册系统可以逐次调用接口测试；每次调用单独传入 `proxy`，浏览器上下文相互隔离。当前接受一个完整代理 URL，支持 `http://用户名:密码@服务器:端口`、`https://用户名:密码@服务器:端口` 和 `socks5://用户名:密码@服务器:端口`。账号密码有特殊字符时需 URL 编码。

如果你的系统分别保存代理服务器、端口、用户名、密码，可以这样组装：

```python
from urllib.parse import quote
import requests

def make_proxy(server, port, username, password, scheme="http"):
    user = quote(username, safe="")
    password = quote(password, safe="")
    return f"{scheme}://{user}:{password}@{server}:{port}"

proxy = make_proxy("proxy.example.com", 8080, "test-user", "test-password")
response = requests.post("https://cloud.lvyrix.com/capsolver/solve", json={
    "url": "https://example.com/",
    "sitekey": "1x00000000000000000000AA",
    "proxy": proxy,
    "timeout": 90,
}, timeout=105)
response.raise_for_status()
result = response.json()
token = result["token"]

# 后续请求访问你自己的注册页面时，使用相同的代理出口和返回的 UA。
session = requests.Session()
session.proxies.update({"http": proxy, "https": proxy})
session.headers["User-Agent"] = result["user_agent"]
# 按你的注册 API 约定，提交 token、账号等字段。
```

上面的 `proxy.example.com` 是占位符，需替换为可从求解服务器访问的真实公网代理。代理地址不能指向内网。调用求解 API 本身无需走这个代理；`proxy` 指定的是求解浏览器的出口。后续注册请求应使用同一个稳定出口，不要在取得 token 后更换 IP。Requests 使用 SOCKS5 时安装 `requests[socks]`。

## 异步调用

创建任务：

```bash
curl --get https://cloud.lvyrix.com/capsolver/turnstile \
  --data-urlencode 'url=https://example.com/' \
  --data-urlencode 'sitekey=1x00000000000000000000AA'
```

返回 `{"errorId":0,"taskId":"..."}`。每秒查询一次：

```bash
curl 'https://cloud.lvyrix.com/capsolver/result?id=返回的taskId'
```

处理中返回 `{"errorId":0,"status":"processing"}`；成功时读取 `solution.token`。结果保留 10 分钟，服务重启后旧任务失效。最多同时保留 8 个待完成任务，超出返回 HTTP 429。预计耗时较长时，通过公网地址使用异步接口，避免 Cloudflare 前置代理的同步请求超时。

也支持 POST `/turnstile`（与 `/solve` 相同请求体），以及如下任务接口：

```python
created = requests.post(BASE + "/createTask", json={
    "task": {
        "type": "TurnstileTaskProxyless",
        "websiteURL": "https://example.com/",
        "websiteKey": "1x00000000000000000000AA"
    }
}).json()

import time
while True:
    result = requests.post(BASE + "/getTaskResult", json={"taskId": created["taskId"]}).json()
    if result.get("errorId"):
        raise RuntimeError(result)
    if result["status"] == "ready":
        print(result["solution"]["token"])
        break
    time.sleep(1)
```

## 整页 Cloudflare clearance

如果 `/turnstile` 的结果已经带有 `solution.cf_clearance`，直接把该 Cookie、`solution.userAgent` 和 `solution.token` 一起用于目标请求，省去第二次 `/cf_clearance` 调用。返回 Cookie 的对象包含名称、值、域、路径和过期时间；写入目标请求的 Cookie jar，并继续使用求解时相同的稳定出口。调用 API 时不传代理，使用的是服务器出口，其他机器直连目标站不一定是同一出口。

```python
solution = result["solution"]  # /result 或 /getTaskResult 的 ready 结果
session.headers["User-Agent"] = solution["userAgent"]
cookie = solution.get("cf_clearance")
if cookie:
    session.cookies.set(cookie["name"], cookie["value"],
                        domain=cookie["domain"], path=cookie["path"])
token = solution["token"]
# session 的代理应与求解时相同；按目标接口要求提交 token。
```

没有返回 Cookie、且目标访问仍收到 `403 / Just a moment…` 时，再取得 clearance。若需要分开调用，先取得 clearance，接着取得新的 token，避免 token 在等待第二次验证时变旧。两个独立请求不会共享浏览器上下文，不保证 UA 自动相同；请明确传相同 `userAgent` 和稳定代理。

POST `/cf_clearance` 接收 `url`、可选 `proxy`、`userAgent`（或 `user_agent`）、`timeout`，本机浏览器访问目标站点并返回真实 `cf_clearance` Cookie 和绑定 UA。GET 同名接口也可用。

```python
proxy = "http://user:password@proxy-host:8080"
response = requests.post(BASE + "/cf_clearance", json={
    "url": "https://目标网站/",
    "proxy": proxy,
    "timeout": 90,
}, timeout=105)
response.raise_for_status()
solution = response.json()["solution"]
cookie = solution["cf_clearance"]
page = requests.get(
    "https://目标网站/",
    proxies={"http": proxy, "https": proxy},
    headers={"User-Agent": solution["user_agent"]},
    cookies={cookie["name"]: cookie["value"]},
    timeout=30,
)
print(page.status_code)
```

clearance 绑定出口 IP 和 UA。其他机器使用时，解题和后续访问应经过同一稳定代理，并原样使用返回的 UA。目标页面没有签发 clearance，接口会明确失败。

## 从其他机器调用

直接使用 `https://cloud.lvyrix.com/capsolver`。Caddy 去掉 `/capsolver` 前缀后转发到本机的 `8191` 端口，转发求解接口、健康检查以及 `/dashboard`、`/dashboard/metrics`、`/dashboard/events`。健康检查地址：

```bash
curl https://cloud.lvyrix.com/capsolver/health
```

运行看板地址：`https://cloud.lvyrix.com/capsolver/dashboard`。页面的统计请求和实时更新跟随 `/capsolver` 前缀，支持时间范围切换和 JSON 导出。独立 `/solve`、`/turnstile`、`/createTask` 和 `/cf_clearance` 的执行结果记入 `Solver API` 来源，显示成功、失败、耗时和错误码。异步任务使用 taskId 关联日志及记录；结果轮询不重复计数。成功只代表取得 token 或 clearance，目标站点的接受结果由调用方检查。修复前未记录的求解请求无法补回。

## 排查求解失败

看板每条新求解记录有可展开的“Diagnostics”详情，保留请求 ID、目标路径、sitekey、action、cdata 长度和摘要、代理地址及认证是否存在、浏览器 UA、各阶段耗时、SDK 是否加载、资源 HTTP 状态和网络错误、Cloudflare 组件错误码、组件渲染情况、token 长度以及控制台错误。可按请求 ID、组件错误码、失败原因或代理地址筛选失败记录。成功和失败都保留诊断信息；失败详情只记录观察到的原因，不把 `blocked` 自动解释为 IP 被封。

同步 `/solve` 响应头提供 `X-Trawl-Request-ID`，失败 JSON 包含 `requestId` 和 `diagnostics`；异步任务失败同样返回诊断信息，requestId 与 taskId 一致。原有 `errorId`、`errorCode` 和 `errorDescription` 保持兼容。诊断记录不保存 token、密码或代理凭据，旧记录未采集的详情无法补回。

`sdk-load` 阶段按请求剩余超时等待 SDK，加载完成后才开始组件渲染和求解。Firefox 首次访问内部出口代理时会出现一次 407 认证协商；随后资源加载成功的记录属于正常请求。不能用这一次 407 判断上游密码错误或 SDK 加载失败。

`proxyConnections` 保存服务端观察到的连接目标、实际 IP、端口、连接耗时和结果，每个求解请求单独关联。上游拒绝认证返回 `ERROR_PROXY_AUTHENTICATION`，连接失败返回 `ERROR_PROXY_CONNECTION_FAILED`，实际 SDK 加载失败返回 `ERROR_SDK_LOAD_FAILED`（均为 HTTP 422，保留 JSON，避免公网前置层替换 502 响应）；SDK 加载超时返回 `ERROR_TIMEOUT`（HTTP 504），诊断原因是 `sdk-load-timeout`。看板分别显示代理认证失败、代理连接失败、SDK 加载失败和 SDK 加载超时。

## 已返回 token，但注册收到 Just a moment…

这是目标站点返回的整页 Cloudflare 挑战，不能仅凭该页面判断 Turnstile token 是否有效。Turnstile token 不会自动提供整页挑战需要的 `cf_clearance` Cookie。

注册使用代理池时，创建 `/createTask` 请传 `TurnstileTask` 和当前账号使用的完整 `proxy`，并在提交时使用返回的 `solution.userAgent`。仅在注册程序里配置代理，不会让远程求解自动使用相同出口。

整页挑战可先请求 `/cf_clearance`，在同一代理会话中保存返回 Cookie 并使用返回 UA，再取得新的 Turnstile token 后提交。若仍被拦截，核对状态码、`cf-mitigated` 响应头、Cookie 域/路径和浏览器/TLS 指纹；普通 HTTP 客户端使用相同 UA 也不保证获准访问。

浏览器会话也通过这个域名调用：POST `/sessions` 创建会话，返回 `public-` 开头的随机 ID；随后可以调用该 ID 下的 `/scrape`、`/eval`、`/type`、`/click` 和 `/solveCaptchas`，结束后 DELETE `/sessions/{id}`。域名会话只允许公网目标，不提供会话列表或 Cookie 导出。

### Caddy 配置持久化

域名入口由共享 Caddy 转发。2026-12-09 的 404 是共享配置缺少 `/capsolver` 路由导致，后端仍然健康；已通过本机 Caddy 管理 API 恢复。

本机部署使用项目内的 `deploy/capsolver-routing.compose.yml` 路由检查容器，已由 `docker-compose.local.yml` 引入。每 30 秒检查一次，缺失或被覆盖时自动恢复，只管理 `cloud.lvyrix.com` 下的 `/capsolver` 和 `/capsolver/*`。更新使用 ETag 防止覆盖其他部署的并发修改；规则正确时不重载 Caddy。配置变更会记录 `capsolver.routes.restored`，失败会记录 `capsolver.route.check.failed` 并使容器健康检查失败。Caddy 重启后可能最多需要约 30 秒恢复入口。

```bash
docker compose -p trawl -f docker-compose.local.yml up -d --no-deps capsolver-routing
docker logs --tail 20 trawl-capsolver-routing
curl https://cloud.lvyrix.com/capsolver/health
python3 -B scripts/verify-capsolver-routing.py
```

系统 Caddyfile 当前仍不包含该规则。常规部署也可直接持久化 `deploy/capsolver.caddy`：将 `(local_capsolver)` 定义加入系统 Caddyfile，在 `cloud.lvyrix.com` 的站点块中加入 `import local_capsolver`，然后验证并加载。若同步修改路由检查容器使用的 `deploy/capsolver.routes.json`，需保持两个配置一致。

```bash
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
```

## 重新构建和运行

### ProxyScrape 注册流程实测

项目内脚本使用 Python 3 和 curl，通过原生浏览器会话接口打开注册页，填写随机 Outlook 邮箱和随机密码，在同一会话内完成 Turnstile、提交一次，并检查 `/v2/verify` 的验证码输入框。到达验证码页即结束，不输入验证码，也不重发邮件；成功或失败都会尝试关闭本次会话。

```bash
python3 scripts/verify-proxyscrape-registration.py
# 可选：指定测试邮箱并保存一张截图到 Git 忽略的目录。
python3 scripts/verify-proxyscrape-registration.py \
  --email your-test-address@outlook.com \
  --screenshot .artifacts/proxyscrape/verification.jpg
```

需要测试代理时，将完整代理 URL 放在 `TRAWL_TEST_PROXY` 环境变量中，脚本会固定使用该出口。默认调用 `https://cloud.lvyrix.com/capsolver`，可用 `--base` 指定其他部署。脚本默认不写文件，不保存密码、Cookie、token 或原始 HTML。每次运行都会向真实站点提交一次测试注册并触发验证码邮件。

该脚本验证浏览器会话内的完整流程；只取得 token 后再用独立 HTTP 客户端提交的接入方式需单独验证。

### 构建服务镜像

```bash
docker build -f apps/api/Dockerfile.local -t trawl:local-solver-clearance-result-20261208 .
docker compose -p trawl -f docker-compose.local.yml up -d --no-deps trawl
curl https://cloud.lvyrix.com/capsolver/health
```

此部署使用本机镜像，`CAPTCHA_SOLVER=none` 关闭现有第三方兜底。新求解接口始终使用本机浏览器。真实网站的通过率取决于其 Turnstile 设置、参数和出口 IP；官方测试 key 的成功只验证服务和浏览器链路。

### 代理和 SDK 加载回归

`python3 -B scripts/verify-local-solver.py --proxyscrape` 通过域名检查一次 `/turnstile` 是否返回真实 token、clearance 和相同 UA，不提交表单。`scripts/verify-solver-clearance.ts --proxyscrape` 还用独立浏览器重放 Cookie，检查目标页面能否返回 HTTP 200；设置 `TRAWL_RESULT_TASK` 可复用一个尚未过期的线上任务结果，避免再次求解。

`scripts/verify-browser-user-agent.ts` 启动独立浏览器和本地测试页面，核对同源/跨域 iframe、fetch、HTTP 请求头和返回 UA，同时检查指定 UA 不影响后续默认上下文。`--cloudflare` 额外验证官方真实 Turnstile SDK 和跨域挑战请求。它不使用线上浏览器会话，不提交注册表单。

```bash
docker run --rm --shm-size 1gb \
  -v "$PWD/scripts:/app/scripts:ro" --entrypoint bun \
  trawl:local-solver-clearance-result-20261208 run scripts/verify-browser-user-agent.ts --cloudflare
```

`scripts/verify-solver-proxy.ts` 使用自己启动的 SOCKS5 认证代理和 Cloudflare 官方测试 key，检查正常认证、每次连接延迟 12 秒和认证拒绝。它默认通过域名调用接口，不提交注册表单，也不发送邮件。代理仅监听容器网络中的回环地址；运行结束会关闭代理和全部连接。

仅检查认证失败的 JSON 返回时，在脚本命令末尾添加 `--auth-only`。

```bash
docker run --rm --network container:trawl-api \
  -v "$PWD/scripts:/app/scripts:ro" --entrypoint bun \
  trawl:local-solver-clearance-result-20261208 run scripts/verify-solver-proxy.ts
```
