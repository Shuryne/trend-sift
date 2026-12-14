# 部署指南

## Docker Compose（推荐）

在项目目录准备 `.env`：

```bash
cp .env.example .env  # 仅首次；已有配置不要覆盖
```

按 [配置表](../README.md#配置) 填写模型与飞书参数。公开部署前先检查[收藏与点赞](#收藏与点赞)和[站点地址](#搜索与链接预览)。默认调度配置如下。

```dotenv
SCHEDULE_ENABLED=true
SCHEDULE_TIME=09:00
SCHEDULE_TIMEZONE=Asia/Shanghai
```

然后启动：

```bash
docker compose up -d --build
```

首次构建或更新代码时加 `--build`；之后只需 `docker compose up -d`。
修改 `.env` 后重新执行 `docker compose up -d`，让容器加载新配置。

Compose 只有一个 `web` 服务：单副本、单 Uvicorn worker，同时提供网页、API 和每日调度。
不需要宿主 crontab、独立 scheduler 容器或任务队列。若以前安装过 cron 任务，请禁用它。

## 每日任务

默认配置下，后端启动后等待下一个北京时间 **09:00**，到点后在线程中调用现有抓取、摘要和飞书推送流水线，
不会阻塞网页请求。执行完成后等待下一次计划时间，任务不会在进程内重叠。

- 启动不立即执行，不补跑停机期间错过的任务。
- 失败记录日志，下一次按计划运行；不增加整批重试，现有外部请求重试逻辑保留。
- `SCHEDULE_TIME` 格式为 `HH:MM`，`SCHEDULE_TIMEZONE` 使用 IANA 时区；修改后需重新创建容器。
- `SCHEDULE_ENABLED=false` 可关闭调度，只提供网页和 API。
- 服务关闭时取消定时等待；已经开始的同步抓取线程不能被 asyncio 强制取消，容器停止可能中断
  尚未完成的流水线。更新服务尽量避开抓取期间。

首次需要数据时，可在每日任务未运行时手动执行一次：

```bash
# 抓取并生成摘要，不推送飞书
docker compose exec web trend-sift run --dry-run
# 或完整运行（会推送飞书）
docker compose exec web trend-sift run
```

需要在启动网页前检查配置，可使用 `docker compose run --rm web trend-sift doctor`。
手动命令与定时任务没有跨进程锁，应避免同时执行。通知沿用现有逻辑，手动重复运行 `digest`
模式仍可能重复推送。

## 数据存储

项目 `./data` 挂载到容器 `/var/lib/trend-sift`，`./logs` 挂载到 `/var/log/trend-sift`：

```text
项目目录/
├── data/
│   ├── trending.db          # Web 与定时抓取使用同一数据库
│   ├── trending.db-wal      # SQLite 运行时文件（可能存在）
│   └── trending.db-shm
└── logs/
    └── trend-sift.log       # 应用日志，自动轮转
```

路径相对于 `compose.yaml` 所在目录。容器重启、删除或重建不会删除宿主文件。
不再使用 `trend-sift-data` 命名卷。Compose 固定容器内的数据库及日志路径，避免原生 `.env` 路径
配置影响 Docker 挂载。

启动入口先为这两个目录及其中的文件设置 UID/GID `10001:10001`，再切换到非 root 用户运行后端，
无需额外初始化容器。Linux 宿主普通用户维护这些文件时可能需要 sudo。SQLite 应使用本机文件系统。

已有原生 `data/trending.db` 会直接使用。若历史数据在旧的 `trend-sift_trend-sift-data` 命名卷内，
需先停止旧写入任务和服务，用 SQLite backup 生成一致性备份，再恢复到项目 `data/trending.db`。
仅修改挂载不会迁移旧卷数据；确认迁移成功前保留旧卷，活跃写入时不要仅复制主数据库文件。

## 网页服务

```bash
docker compose ps
curl -f http://127.0.0.1:8111/api/health
docker compose logs --tail=100 web
```

可通过 `/api/health` 手动检查 Web 数据库可读性；定时任务的下一次执行时间和结果可在日志中查看。
新数据库首次抓取前网页显示空归档。

默认仅绑定 `127.0.0.1:8111`。宿主反向代理可配置：

```caddyfile
trends.example.com {
    reverse_proxy 127.0.0.1:8111
}
```

替换为自己的域名并配置 DNS、HTTPS。代理若在容器内，通过共享 Docker 网络访问 `web:8000`。
临时预览可运行 `ssh -L 8111:127.0.0.1:8111 用户@服务器`，然后打开 http://127.0.0.1:8111。
如需直接公开 HTTP，在 `.env` 中设置 `TREND_SIFT_BIND=0.0.0.0`；`TREND_SIFT_PORT` 默认 8111。
网页和 API 没有统一登录。个人专用时，请在反向代理限制整站访问。

## 收藏与点赞

**共享收藏列表公开可读。** 在 `.env` 中配置随机的 `BOOKMARK_TOKEN` 可限制新增和删除。留空时任何人都能修改。浏览器验证成功后将口令保存在本地存储，共用设备上用完请清除已存口令。代理应跳过 `/api/bookmarks` 和 `/api/likes` 的缓存。

应用启动时自动创建 `likes` 和 `like_signing_key`。签名密钥随数据库保存，重启后原 Cookie 仍有效。
数据库备份包含密钥，需限制访问。首次点赞时设置有效期一年的 `HttpOnly`、`SameSite=Strict` Cookie，
仅发送到 `/api/likes` 及其子路径。应用识别为 HTTPS 时加上 `Secure`。清除 Cookie、换浏览器或设备后会取得新身份。

反向代理需正确转发客户端地址和协议。若 Uvicorn 看到的是代理 IP，在 Compose 的 `.env` 中设置
`FORWARDED_ALLOW_IPS`，只填写实际受信任的代理地址。原生启动时将它导出到 Uvicorn 进程环境。
确认不同网络的访问显示为不同客户端 IP，公网 HTTPS 首次点赞返回的 Cookie 带有 `Secure`，代理不缓存 `/api/likes`。

当前单 worker 在内存中限流。每个 IP 每 10 分钟最多新建 12 个游客身份，每分钟最多 180 次身份或点赞写请求，
每个游客每分钟最多 40 次点赞或取消请求。重启会清空限流记录，保留所有点赞。点赞表不存 IP。

## 搜索与链接预览

公开站点在部署环境的 `.env` 中设置最终的 HTTPS 根地址。使用自己的域名时替换示例值。

```dotenv
TREND_SIFT_PUBLIC_URL=https://trend-sift.shuryne.com
GOOGLE_SITE_VERIFICATION=
```

规范地址、站点地图、分享预览和飞书卡片的本站链接都使用此地址。
留空时，页面按访问请求的协议和域名生成链接，飞书不加本站入口。
反向代理后建议显式填写，以免使用内部 HTTP 地址。无需改动前端源码。

1. 升级前用 SQLite backup 备份数据库，保留原有挂载，前后端从同一提交构建。首次启动会按现有 `HN_LAG_DAYS` 登记历史期号，确定日报公开范围并补齐[项目库](architecture.md#项目库与上榜历史)。无需重新抓取、生成摘要或推送。
2. 通过 HTML 标签验证 [Google Search Console](https://search.google.com/search-console/) 时，将验证标签的 `content` 值填入 `GOOGLE_SITE_VERIFICATION`。已用其他方式验证可留空。
3. 检查公网首页、`/github`、`/github/weekly`、`/github/monthly`、`/hacker-news`、`/archive` 和 `/repos`。从目录各打开一期日报和一个项目。确认原始 HTML 包含正文，规范地址与分享封面使用公网 HTTPS 域名。代理白名单应包含详情页 `/repo/*` 和点击接口 `POST /api/repo-clicks`。
4. 检查公网 `/robots.txt` 与 `/sitemap.xml`。地图只包含有内容的入口、公开日报和项目。完成站长验证后提交地图，抽查抓取结果和规范地址。后续按榜单、日报和项目页分别查看展示与点击。

日榜旧链接按 `date`、`hnDate`、`githubDate` 的顺序取期号，有对应公开日报时 301 跳转到 `/archive/YYYY-MM-DD`。更早的期数和周月榜组合仍可阅读，标记为 `noindex`。指定日期下两榜都无内容时页面返回 404。API 与接口文档也标记为 `noindex`。

## 本地验收

运行 `make web-build` 和 `SCHEDULE_ENABLED=false make api-dev`。使用 Playwright CLI 打开有至少两期数据的本地首页，从仓库根目录执行以下命令。

```bash
playwright-cli open http://127.0.0.1:8000
playwright-cli run-code --filename web/tests/seo.playwright.js
# 项目库有数据时再执行
playwright-cli run-code --filename web/tests/repositories.playwright.js
```

检查翻期、浏览器前进后退、窄屏和无脚本阅读，以及项目搜索、走势图和榜单回链。项目库测试拦截点击请求，不计入实际统计。

## 原生 uv（可选）

```bash
uv sync --locked --no-dev
# 在 .env 中设置 SCHEDULE_ENABLED=true 及每日执行时间
pnpm --dir web install --frozen-lockfile
pnpm --dir web run build
uv run --frozen --no-sync uvicorn trend_sift.api.app:app --host 127.0.0.1 --port 8111 --workers 1
```

需要自己的进程管理器保持服务运行。默认数据在项目 `data/trending.db`，日志在 `logs/`。
未配置 `SCHEDULE_ENABLED` 时，原生运行默认关闭调度；Docker Compose 默认开启。
示例 `.env.example` 已显式开启调度。使用 `make dev` 会自动关闭，单独启动开发 API 时使用 `SCHEDULE_ENABLED=false make api-dev`。

原生 cron 仍可使用 `deploy/run.sh` 和 `deploy/crontab.example`，但应关闭内置调度。
代理配置使用标准 `HTTP_PROXY`、`HTTPS_PROXY`。
