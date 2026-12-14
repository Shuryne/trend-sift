# trend-sift

[在线阅读 GitHub Trending 中文榜和 Hacker News 热帖](https://trend-sift.shuryne.com/)

`trend-sift` 定时聚合 GitHub Trending 与 Hacker News，使用兼容 OpenAI API 的 LLM
生成简洁中文摘要，并通过飞书自定义机器人推送。原始响应、结构化快照、富化数据、摘要与
通知记录分层保存在 SQLite 中，支持重放和历史查询。

```text
GitHub Trending ─┐
                 ├─ 抓取 → 解析与归档 → 富化 → LLM 摘要 → 飞书卡片
Hacker News ─────┘
```

## 功能

- GitHub 日榜、周榜、月榜抓取，以及 topics、README 和项目元信息富化。
- Hacker News 指定 UTC 日期的高分帖子抓取与原文正文提取。
- 独立、版本化的中文摘要提示词，单条失败不会阻断整批任务。
- SQLite 分层归档、历史查询、解析重放和首次推送记录。
- 原生 uv 与 Docker Compose 两种部署方式。

## 原生 uv 快速开始

请安装 Python 3.11 或更高版本，以及 [uv](https://docs.astral.sh/uv/)。

```bash
git clone https://github.com/Shuryne/trend-sift.git
cd trend-sift
uv sync --locked
cp .env.example .env
# 编辑 .env
uv run trend-sift doctor
uv run trend-sift run --dry-run  # 会抓取、写库，可能调用模型，跳过飞书发送
uv run trend-sift run
```

`uv sync` 只需在首次安装或依赖变更后执行。正常启动不需要先运行测试；测试和静态检查是
开发/CI 环节，通过 `make check` 执行。

## Docker 快速开始

Docker 用户不需要安装 Python 或 uv：

```bash
cp .env.example .env
# 编辑 .env
docker compose up -d --build
```

一个 Web 服务内置每日定时任务，默认北京时间 **09:00** 抓取、生成摘要并推送，无需 crontab。
时间通过 `.env` 的 `SCHEDULE_TIME` / `SCHEDULE_TIMEZONE` 配置；数据库在项目 **`data/trending.db`**，
日志在 `logs/`。启动后等待下一次计划时间，不立即抓取或补跑。
更新代码后重新执行 `docker compose up -d --build`。仅修改 `.env` 时执行 `docker compose up -d`。

## 网页阅读

首页支持单栏、双栏、搜索、排序、点赞、收藏和分享。GitHub 可切换日、周、月榜。
游客可直接点赞，再点一次取消。相同仓库或 HN 帖子跨日期、跨榜单共享赞数，原榜排序保持不变。
首次点赞时本站会设置一年有效的匿名 Cookie。反向代理配置见[收藏与点赞](docs/deployment.md#收藏与点赞)。
HN 默认展示两天前的 UTC 内容。榜单与日报由服务端输出正文，关闭脚本也能阅读和翻期。
在「项目库」按仓库名、语言或简介查找项目，也可从榜单上的「查看历史」进入详情，回看排名走势、原榜单和已匹配的 HN 讨论。
收录条件、讨论匹配和匿名点击统计见[项目库与上榜历史](docs/architecture.md#项目库与上榜历史)。

**收藏夹全站共享，任何访客都能读取。** 设置 `BOOKMARK_TOKEN` 可限制新增和删除，留空时任何访客均可修改。
部署公开站点前请设置 `TREND_SIFT_PUBLIC_URL`，参见[搜索与链接预览](docs/deployment.md#搜索与链接预览)。

Docker Compose 默认仅绑定服务器本机 `127.0.0.1:8111`，本地打开 http://127.0.0.1:8111。
公网域名与反向代理配置见 [部署指南](docs/deployment.md#网页服务)。
网页读取共享归档，后端定时任务负责生成数据；首次抓取完成前页面可能为空。

前端开发（需要 Node.js 22 和 pnpm 10.33.2）：

```bash
uv sync --locked
pnpm --dir web install --frozen-lockfile
make dev  # 同时启动前后端，打开 http://127.0.0.1:8111；Ctrl+C 一起停止
```

本地预览服务端生成的页面时，运行 `make web-build` 和 `SCHEDULE_ENABLED=false make api-dev`，
打开 http://127.0.0.1:8000。开发时 8111 端口的 Vite 首页使用热更新，独立榜单和往期页面使用已构建资源。
前端提交前运行 `make web-build`；Python 检查仍使用 `make check`。

`make dev` 强制关闭调度，仅在缺少 Vite 清单时自动构建。修改前端后如需检查服务端页面，请重新运行 `make web-build`。

## 配置

| 变量 | 必填 | 默认值 | 说明 |
|---|:---:|---|---|
| `LLM_BASE_URL` | 调用模型时 | — | OpenAI 兼容 API 地址 |
| `LLM_API_KEY` | 调用模型时 | — | LLM API 密钥 |
| `LLM_MODEL` | 否 | `deepseek-chat` | 模型名称 |
| `LLM_RESPONSE_FORMAT` | 否 | `auto` | `auto`、`json_schema`、`json_object` 或 `text`；已知服务商能力时可固定 |
| `LLM_SUMMARY_INITIAL_TOKENS` | 否 | `1500` | 摘要首次请求的输出额度 |
| `LLM_SUMMARY_MAX_TOKENS` | 否 | `6000` | 推理耗尽时自适应增长的硬上限 |
| `LLM_SUMMARY_CONCURRENCY` | 否 | `5` | 同时生成的摘要数，范围 1–20；设为 1 可恢复串行 |
| `GITHUB_TOKEN` | 建议 | — | 公开仓库只读 token；避免匿名限流 |
| `GITHUB_PERIODS` | 否 | `daily,weekly,monthly` | GitHub 榜单周期 |
| `GITHUB_REQUEST_DELAY_SECONDS` | 否 | `2.0` | GitHub 请求间隔 |
| `FEISHU_WEBHOOK_URL` | 推送时 | — | 飞书自定义机器人 Webhook |
| `FEISHU_SECRET` | 否 | — | 机器人签名密钥 |
| `HN_LAG_DAYS` | 否 | `2` | 默认抓取几天前的 UTC 榜单 |
| `HN_MIN_POINTS` | 否 | `100` | HN 最低分数 |
| `HN_TOP_N` | 否 | `25` | HN 最多条数，范围 1–35 |
| `NOTIFY_MODE` | 否 | `digest` | `digest` 重跑可能重复发送，`new_only` 过滤已有推送记录的条目 |
| `EXPANDED_PER_SECTION` | 否 | `5` | 卡片默认展开条数 |
| `TREND_SIFT_DB_PATH` | 否 | `data/trending.db` | SQLite 文件位置 |
| `TREND_SIFT_LOG_DIR` | 否 | `logs` | 日志目录 |
| `TREND_SIFT_BIND` | 否 | `127.0.0.1` | Compose 宿主监听地址 |
| `TREND_SIFT_PORT` | 否 | `8111` | Compose 宿主端口 |
| `BOOKMARK_TOKEN` | 否 | 空 | 共享收藏夹的写入口令，不限制读取 |
| `TREND_SIFT_PUBLIC_URL` | 否 | 请求来源 | 公开站点根地址，填写后飞书卡片附本站链接 |
| `GOOGLE_SITE_VERIFICATION` | 否 | 空 | Google Search Console 的 HTML 标记验证值 |
| `SCHEDULE_ENABLED` | 否 | Compose 为 `true`，原生未配置为 `false` | 示例文件显式开启调度 |
| `SCHEDULE_TIME` | 否 | `09:00` | 每日时间，格式 `HH:MM` |
| `SCHEDULE_TIMEZONE` | 否 | `Asia/Shanghai` | 调度时区 |

密钥只应保存在 `.env` 或部署平台的秘密管理系统中，不要提交到 Git。

## CLI

```bash
trend-sift run [--dry-run] [--github-date YYYY-MM-DD] [--hn-date YYYY-MM-DD]
trend-sift doctor

trend-sift github run|fetch|enrich|summarize|notify|show|history|reparse
trend-sift hacker-news run|fetch|enrich|summarize|notify|show|reparse
```

使用 `trend-sift <命令> --help` 查看完整参数。GitHub 默认使用上海时区当天；HN 默认使用
UTC 的 `HN_LAG_DAYS` 天前。顶层命令使用两个独立日期参数，避免混淆。

## 定时运行

推荐使用 `docker compose up -d --build` 启动单个 Web 服务，后端单 worker 内按 `.env` 配置定时执行。
默认每天北京时间 09:00，启动不立即运行，不补跑或整批自动重试。
首次需数据可执行 `docker compose exec web trend-sift run --dry-run`。
原有 cron 方式保留为可选方案，不应与内置调度同时启用。详见 [部署文档](docs/deployment.md)。

## 开发

```bash
make setup
make check
```

代码遵循 Ruff 格式和检查规则，公共接口提供类型标注。代码标识符、注释和 docstring 使用
英文，面向用户的文档和 CLI 输出使用中文。详见 [贡献指南](CONTRIBUTING.md)。

## 文档

- [架构与数据分层](docs/architecture.md)
- [网页设计与交互](DESIGN.md)
- [原生与 Docker 部署](docs/deployment.md)
- [安全策略](SECURITY.md)

## 许可证

[MIT](LICENSE) © 2026 trend-sift contributors
