# 架构与数据分层

[命令行](../src/trend_sift/cli/) 和 [定时任务](../src/trend_sift/scheduler.py) 调用同一套同步流水线。[FastAPI](../src/trend_sift/api/app.py) 提供网页和 JSON 接口，读取本地 SQLite 归档。浏览网页不会触发抓取或模型调用。

## 数据流水线

`run` 依次处理 GitHub 和 Hacker News，各自执行抓取、解析入库、富化和摘要。两者共用配置、数据库连接和 LLM 客户端。仓库与帖子使用不同的标识和指标，因此[各数据源](../src/trend_sift/sources/)独立维护模型、解析、查询和提示词。

| 层 | GitHub | Hacker News | 用途 |
|---|---|---|---|
| 原始归档 | `gh_raw_pages` | `hn_raw_feeds` | gzip 压缩的 HTML 或 JSON，可供重放 |
| 快照 | `gh_snapshots` | `hn_snapshots` | 每个日期和周期最近一次有效榜单 |
| 富化 | `gh_repos` | `hn_stories` | 仓库元信息、README 或原文正文 |
| 摘要 | `gh_summaries` | `hn_summaries` | 按条目和提示词版本保存 |

- `runs` 记录抓取结果。等待抓取和富化请求时释放 SQLite 写锁。原始响应和整榜快照在同一事务更新，解析失败、写入失败或意外空榜均保留已有有效归档。没有旧归档时保留首次解析失败的响应，方便修复后用 `reparse` 按原抓取时间重放。
- 榜单保留来源的热度排序，LLM 负责翻译和摘要，不再按主题筛选。HN 外链正文正常缓存 30 天，抓取失败缓存 1 天，便于瞬时故障后恢复。
- [LLM 客户端](../src/trend_sift/core/llm.py) 遇到空正文且 `finish_reason=length` 时将输出额度翻倍，最多到 `LLM_SUMMARY_MAX_TOKENS`。其他空响应按原额度重试。强制刷新失败时保留同版本上次成功的摘要。
- 网页取最新非空摘要，历史排名与指标取当期快照。
- 每次命令只初始化一次数据库。Web 启动时补齐历史期号和项目登记，日常采集只登记本批数据。摘要部分失败时任务标记为 `partial`，本次尝试全部失败时标记为 `failed`。两种情况都会记录日志并返回非零退出码。全部命中缓存视为成功。

## 时间与归档

- GitHub 默认使用上海当天。Trending 只提供当前榜单，`--github-date` 和 GitHub 抓取时的 `--date` 指定写入日期。修复历史数据请用 `github reparse`，直接重抓会用当前榜单覆盖指定日期。
- HN 按 UTC 内容日采集，默认延迟两天，给帖子留出积累分数的时间。先按 `HN_MIN_POINTS` 过滤，再取前 `HN_TOP_N` 条。`--hn-date` 或 HN 子命令的 `--date` 指定内容日。
- [期号映射](../src/trend_sift/core/editions.py) 在 Web 启动时补齐历史数据，新快照入库时登记。HN 期号按内容日加当时的 `HN_LAG_DAYS` 写入 `hn_editions`。之后调整延迟不会重排已登记的期号。若新内容日与旧期号冲突，抓取会报错并保留原始响应。调整延迟后可用 `hacker-news reparse` 重放。
- 日报取 GitHub 日榜日期与 HN 期号的并集。周榜和月榜仅列出对应周期有快照的日期。切换周期时若所选日期缺榜，跳到该周期最新一期。首次有数据时，`archive_window.first_edition` 固定最近至多 30 期中最早的日期。新日报持续追加，旧链接保留。更早的归档仍可阅读。

## 网页与接口

[页面路由](../src/trend_sift/api/pages.py) 与 [JSON 路由](../src/trend_sift/api/routes/) 共用[榜单查询](../src/trend_sift/api/boards.py)。Jinja2 输出正文，Vite 清单定位静态资源。首页和日报嵌入当期 HN 和所选 GitHub 榜单，React 预取其他周期并处理搜索、排序和翻期。收藏和点赞状态单独加载。布局与交互见[设计系统](../DESIGN.md)。

| 接口 | 行为 |
|---|---|
| `GET /api/health` | 检查归档数据库可读性 |
| `GET /api/github?period=daily&date=YYYY-MM-DD` | 周期支持 `daily`、`weekly`、`monthly` |
| `GET /api/hacker-news?date=YYYY-MM-DD` | 默认按内容日查询，加 `date_basis=edition` 按期号查询，`content_date` 为 UTC 内容日 |
| `POST /api/search` | 查询公开归档，返回去重条目、来源计数及扩大筛选范围后的数量 |
| `GET /api/bookmarks` | 返回私密收藏列表 |
| `POST /api/bookmarks/verify` | 验证收藏口令 |
| `POST /api/bookmarks`、`DELETE /api/bookmarks` | 保存收藏，或按 `source` 与 `item_key` 删除 |
| `POST /api/likes/query` | 每次传入 1～100 个条目，返回已归档条目的计数和当前游客的点赞状态 |
| `PUT /api/likes/visitor`、`PUT /api/likes` | 创建或沿用游客 Cookie，再按 `source`、`item_key`、`liked` 设置目标状态 |
| `POST /api/repo-clicks` | 汇总已登记项目的点击，成功返回 204 |

榜单接口省略日期时取该来源和周期的最新数据。返回 `date`、倒序 `dates`、`updated_at` 和 `items`。合法日期无快照时列表为空，非法日期或周期返回 422。GitHub 的 `is_new`、`first_seen` 和 `days_on_board` 只使用截至所选日期的记录，跨周期按天去重。`previous_rank` 取同周期上一份可用榜单的排名。

GitHub 收藏按仓库名忽略大小写去重，保留展示名称。所有收藏接口都要求有效的 `X-Bookmark-Token`。缺少或口令错误时返回 401，服务端未配置口令时返回 404。`likes` 按来源、条目标识、匿名访客 ID 去重，跨日期与榜单共享赞数。点赞写入在同一事务中检查条目和当前状态，重复设置相同状态不增加计数。无有效身份、条目不存在、请求过频分别返回 401、404、429。部署时参见[收藏与点赞](deployment.md#收藏与点赞)。

## 全站搜索

[查询实现](../src/trend_sift/api/search.py) 只读 SQLite 公开快照和最新有效摘要，不查询收藏、原文正文或 README。无需建索引或回填。输入多个词时要求全部命中，可以分布在 GitHub 仓库名、描述、语言和中文摘要，或 HN 标题、域名和中文摘要中。仓库名或标题完整匹配优先，其次为连续短语、标题多词、其他字段。

- `POST /api/search` 接收 JSON，例如 `{"q":"Rust 数据库","source":"github","days":30}`。关键词 1～120 字符，`source` 可省略或填 `github`、`hacker-news`。`sort` 可填 `relevance` 或 `recent`。`offset` 从 0 开始，`limit` 默认 20、最大 100。
- `days` 支持 7、30、90，按上海自然日含当天计算。也可指定 `start`、`end` 中的一个或两个（含首尾日期），两种方式互斥。日期按期号计算，HN 另返回 UTC 内容日。先匹配快照，再按仓库名（忽略大小写）或帖子 ID 选范围内最近命中的一次。同日优先日榜、周榜、月榜。
- `total` 为筛选结果数，`counts` 为所选时间内各来源数量，`all_time_total` 仅去除时间限制，`unfiltered_total` 同时去除时间和来源限制。
- 普通查询通过请求体传词，前端不携带 Cookie 或来源地址。应用不落库、不记录关键词，响应为 `private, no-store`。部署时应避免在代理和监控系统里采集请求体。
- 最近搜索使用当前站点的 `localStorage`。启用记录时，离开结果页会在 `sessionStorage` 暂存本标签页的条件和位置，供刷新和返回使用。关闭开关同时清空最近记录。其他浏览器配置不共享该列表。手动复制的链接包含当前查询，不含最近记录或收藏。

## 项目库与上榜历史

[登记逻辑](../src/trend_sift/sources/github/store.py) 按完整仓库名忽略大小写统计。首次初始化扫描历史数据，后续写入快照或摘要时只检查本批仓库。以下条件必须同时满足。

- 累计上榜至少 7 个不同日期，同一天跨榜只计一次。
- 覆盖至少两类榜单，且有非空中文摘要。
- 至少两个不同日期上过日榜，日榜最佳排名进入前五。

`gh_public_repos` 只追加小写仓库名。项目下榜或修正排名后保留地址。全部快照移除后，详情返回 404，目录和站点地图同步隐藏。大小写变体重定向到小写路径，仓库改名或转移不会自动合并。

[项目目录](../src/trend_sift/api/repositories.py) 按最近上榜日期、累计天数降序排列。详情按周期展示排名、当时的总 Star 和当期增量。图表跳过缺失日期并断开连线，周榜和月榜的增量窗口有重叠，不能逐日累加。HN 讨论只匹配原文直达 GitHub 仓库首页的链接，按帖子 ID 去重，忽略 Issue、PR 和仅标题相似的帖子。

[前端](../web/src/repositories.ts) 在浏览器本地筛选项目。点击请求只传仓库、操作和来源类别，不携带 Cookie、搜索词或原始来路。禁用脚本或开启 DNT、GPC 时不发送。`gh_repo_clicks` 按上海日期汇总，记录进入详情、打开 GitHub、查看讨论和返回榜单等操作，不记录访客标识。计数代表操作次数，无法推算独立访客数。
