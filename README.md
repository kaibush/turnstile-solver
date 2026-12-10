# Turnstile Solver

自托管的 **Cloudflare Turnstile / `cf_clearance` 解码网关** 与 **多用户 API Key 管理控制台**。  
基于本机 Camoufox 浏览器池完成真实组件求解，提供完整的账号体系、密钥鉴权、配额与 RPM 限流、调用审计以及在线解码调试台，并兼容 Capsolver 异步任务协议。

---

## 核心特性

- **多用户与权限隔离**：支持用户自助注册与管理员建号；**首个注册账号自动成为超级管理员（无限额度）**，后续普通用户遵循全局默认配额，管理员可随时开关公网注册、调整额度、启停账号。
- **全接口 API Key 鉴权防护**：解码与抓取接口默认开启强制鉴权，统一支持 4 种密钥传入方式：
  - `Authorization: Bearer sk-trawl-...`
  - `X-API-Key: sk-trawl-...`
  - JSON 请求体 `clientKey` / `apiKey`（直接兼容 Capsolver SDK）
  - Query 参数 `?key=` / `?apiKey=` / `?clientKey=`
- **细粒度密钥管控**：每个用户可创建并管理多个独立 API Key，支持配置接口范围（`solver` / `scrape` / `sessions`）、单密钥配额、每分钟速率限制（RPM）、有效期、IP 白名单与一键启停；异步任务结果按创建用户严格隔离。
- **可视化管理控制台（`/console/`）**：
  - **总览大盘**：实时网关链路交互式白板拓扑、请求趋势图、成功率/耗时 KPI 与端点分布。
  - **API 密钥管理**：密钥创建、受控回显、一键复制、配额进度与自动带入真实密钥的代码片段。
  - **在线解码实验室**：直接选用自有密钥或一键验证无密钥 `401` 拦截，在线调试 `/solve`、`/createTask`（自动轮询）与 `/cf_clearance`。
  - **调用审计日志**：按状态/密钥/接口/时间范围检索调用与拦截记录，支持详情抽屉与 CSV 导出。
  - **交互式接入文档**：自动注入当前网关地址与所选密钥，生成即复制即用的 cURL / Python / JavaScript 示例。
- **多架构容器镜像**：通过 GitHub Actions 原生构建 `linux/amd64` 与 `linux/arm64` 镜像并发布至 GHCR。

---

## 快速部署（Docker Compose）

直接使用 GitHub Container Registry 预构建镜像（无需本机编译）：

```yaml
services:
  redis:
    image: redis:8.12.0-alpine
    restart: unless-stopped
    volumes:
      - redis_data:/data
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 2s
      timeout: 1s
      retries: 10

  solver:
    image: ghcr.io/kaibush/turnstile-solver:latest
    restart: unless-stopped
    ports:
      - "127.0.0.1:8191:8191"
    shm_size: 2gb
    environment:
      PORT: 8191
      REDIS_URL: redis://redis:6379
      BROWSER_POOL_SIZE: 4
      BROWSER_VIRTUAL_DISPLAY: "true"
      BROWSER_ACQUIRE_TIMEOUT_MS: 60000
      BROWSER_RECYCLE_AFTER_CONTEXTS: 24
      SOLVER_MAX_PENDING_TASKS: 32
      API_KEY_AUTH_ENABLED: "true"
      METRICS_DB_PATH: /data/metrics/trawl.sqlite
      CAPTCHA_SOLVER: none
    volumes:
      - solver_data:/data/metrics
      - solver_ca:/data/proxy-ca
    depends_on:
      redis:
        condition: service_healthy

volumes:
  redis_data:
  solver_data:
  solver_ca:
```

启动服务：

```bash
docker compose pull
docker compose up -d
```

### 首次初始化

1. 访问 `http://127.0.0.1:8191/console/`（或反向代理后的公网路径）。
2. 注册**首个账号**，系统会自动将其初始化为**超级管理员**。
3. 登录后前往 **API 密钥** 页面创建你的 `sk-trawl-...` 密钥，即可调用所有解码接口。
4. 如需关闭公开注册，可在 **账号与设置 → 网关系统配置** 中关闭「开放新用户注册」。

---

## 解码接口调用示例

### 1. 同步求解 Turnstile（`POST /solve`）

```bash
curl -X POST http://127.0.0.1:8191/solve \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer sk-trawl-your-api-key" \
  -d '{
    "url": "https://example.com/",
    "sitekey": "1x00000000000000000000AA",
    "timeout": 90
  }'
```

成功返回：

```json
{
  "token": "0.xxx...",
  "elapsed": 2.1,
  "attempts": 1,
  "user_agent": "Mozilla/5.0 ..."
}
```

### 2. Capsolver 兼容异步接口（`POST /createTask` + `POST /getTaskResult`）

```python
import time
import requests

BASE = "http://127.0.0.1:8191"
API_KEY = "sk-trawl-your-api-key"

created = requests.post(
    f"{BASE}/createTask",
    json={
        "clientKey": API_KEY,
        "task": {
            "type": "TurnstileTaskProxyless",
            "websiteURL": "https://example.com/",
            "websiteKey": "1x00000000000000000000AA",
        },
    },
    timeout=30,
).json()

task_id = created["taskId"]

while True:
    res = requests.post(
        f"{BASE}/getTaskResult",
        json={"clientKey": API_KEY, "taskId": task_id},
        timeout=30,
    ).json()
    if res.get("errorId"):
        raise RuntimeError(res)
    if res.get("status") == "ready":
        print(res["solution"]["token"])
        break
    time.sleep(1)
```

### 3. 获取 Cloudflare Clearance（`POST /cf_clearance`）

```bash
curl -X POST http://127.0.0.1:8191/cf_clearance \
  -H "Content-Type: application/json" \
  -H "X-API-Key: sk-trawl-your-api-key" \
  -d '{
    "url": "https://example.com/",
    "proxy": "http://user:pass@proxy.example.com:8080",
    "timeout": 90
  }'
```

### 常见鉴权与限流错误码

| HTTP 状态码 | `errorCode` | 说明 |
| --- | --- | --- |
| `401` | `ERROR_KEY_DOES_NOT_EXIST` | 未提供 API Key 或密钥无效 |
| `402` | `ERROR_ZERO_BALANCE` | 密钥或账号额度已耗尽 |
| `403` | `ERROR_KEY_DISABLED` | 密钥或所属用户已被禁用 |
| `403` | `ERROR_KEY_EXPIRED` | 密钥已过期 |
| `403` | `ERROR_SCOPE_DENIED` | 密钥缺少当前接口所需权限范围 |
| `403` | `ERROR_IP_NOT_ALLOWED` | 来源 IP 不在密钥白名单内 |
| `429` | `ERROR_RATE_LIMIT_EXCEEDED` | 超过该密钥设定的 RPM 速率限制 |

---

## 环境变量说明

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8191` | HTTP 服务监听端口 |
| `BROWSER_POOL_SIZE` | `1` | 常驻浏览器实例数量（建议生产环境按内存配置 `4`~`6`，每个实例约 350–450MB） |
| `BROWSER_VIRTUAL_DISPLAY` | `false` | 开启后通过内置 Xvfb 虚拟显示器运行浏览器并启用真实 WebGL，可显著提升 Turnstile 过验率 |
| `BROWSER_ACQUIRE_TIMEOUT_MS` | `30000` | 获取空闲浏览器的最长等待毫秒数（并发突发场景建议设为 `60000`） |
| `BROWSER_RECYCLE_AFTER_CONTEXTS` | `8` | 单浏览器创建多少次临时上下文后滚动替换（建议设为 `24` 降低切换抖动） |
| `SOLVER_MAX_PENDING_TASKS` | `32` | 异步任务队列最大并发待处理数（`/turnstile`、`/createTask`） |
| `SOLVER_MAX_STORED_TASKS` | `500` | 内存中保留的任务结果上限 |
| `REDIS_URL` | — | Redis 地址（用于会话缓存） |
| `API_KEY_AUTH_ENABLED` | `true` | 是否启用 API Key 鉴权中间件 |
| `AUTH_REQUIRE_API_KEY` | `true` | 初始化数据库时的默认强制鉴权开关 |
| `AUTH_DB_PATH` | `<METRICS_DB_PATH目录>/trawl-auth.sqlite` | 用户、密钥与审计日志 SQLite 数据库路径 |
| `AUTH_JWT_SECRET` | 自动生成并持久化 | JWT 签名与密钥加密主密钥 |
| `AUTH_ADMIN_USERNAME` | — | 可选：空库首次启动自动创建的管理员用户名 |
| `AUTH_ADMIN_PASSWORD` | — | 可选：与 `AUTH_ADMIN_USERNAME` 配合使用 |

---

## 本地开发

需要安装 [Bun](https://bun.sh/) `1.4+`：

```bash
bun install

# 启动后端 API（8191）
bun run dev:api

# 启动前端控制台（5173，自动代理 /api 与解码接口到 8191）
bun run dev:console

# 运行后端鉴权与路由测试
bun test apps/api/src/auth/auth.test.ts apps/api/src/routes/authEnforcement.test.ts
```

---

## 许可证

详见 [LICENSE](./LICENSE)。
