# 架构与数据分层

[命令行](../src/trend_sift/cli/) 和 [定时任务](../src/trend_sift/scheduler.py) 调用同一套同步流水线。[FastAPI](../src/trend_sift/api/app.py) 提供网页和 JSON 接口，读取本地 SQLite 归档。浏览网页不会触发抓取、模型调用或飞书推送。

## 数据流水线

`run` 依次处理 GitHub 和 Hacker News，各自执行抓取、解析入库、富化、摘要和通知。两者共用配置、数据库连接、LLM 客户端与飞书传输。仓库与帖子使用不同的标识和指标，因此[各数据源](../src/trend_sift/sources/)独立维护模型、解析、查询和提示词。

| 层 | GitHub | Hacker News | 用途 |
|---|---|---|---|
| 原始归档 | `gh_raw_pages` | `hn_raw_feeds` | gzip 压缩的 HTML 或 JSON，可供重放 |
| 快照 | `gh_snapshots` | `hn_snapshots` | 每个日期和周期最近一次有效榜单 |
| 富化 | `gh_repos` | `hn_stories` | 仓库元信息、README 或原文正文 |
| 摘要 | `gh_summaries` | `hn_summaries` | 按条目和提示词版本保存 |
| 通知 | `gh_notifications` | `hn_notifications` | 首次推送记录，供新条目标记和筛选使用 |

- `runs` 记录抓取结果。等待抓取和富化请求时释放 SQLite 写锁。原始响应和整榜快照在同一事务更新，解析失败、写入失败或意外空榜均保留已有有效归档。没有旧归档时保留首次解析失败的响应，方便修复后用 `reparse` 按原抓取时间重放。
- 榜单保留来源的热度排序，LLM 负责翻译和摘要，不再按主题筛选。HN 外链正文正常缓存 30 天，抓取失败缓存 1 天，便于瞬时故障后恢复。
- [LLM 客户端](../src/trend_sift/core/llm.py) 遇到空正文且 `finish_reason=length` 时将输出额度翻倍，最多到 `LLM_SUMMARY_MAX_TOKENS`。其他空响应按原额度重试。强制刷新失败时保留同版本上次成功的摘要。
- 网页取最新非空摘要，历史排名与指标取当期快照。飞书使用当前提示词版本，缺少摘要时仍可推送。GitHub 各周期按新增 Star 独立成卡，HN 按得分成卡。没有待推送条目时跳过。
- `run --dry-run` 仍会抓取、写库并可能调用 LLM，跳过飞书发送和推送标记。默认 `digest` 重跑可能重复发送。`new_only` 只筛出尚无推送记录的条目。发送与本地记账分两步完成，中途失败后重试仍可能重复。

## 时间与归档

- GitHub 默认使用上海当天。Trending 只提供当前榜单，`--github-date` 和 GitHub 抓取时的 `--date` 指定写入日期。修复历史数据请用 `github reparse`，直接重抓会用当前榜单覆盖指定日期。
- HN 按 UTC 内容日采集，默认延迟两天，给帖子留出积累分数的时间。先按 `HN_MIN_POINTS` 过滤，再取前 `HN_TOP_N` 条。`--hn-date` 或 HN 子命令的 `--date` 指定内容日。
- [期号映射](../src/trend_sift/core/editions.py) 在初始化时补齐历史数据，新快照入库时登记。HN 期号按内容日加当时的 `HN_LAG_DAYS` 写入 `hn_editions`。之后调整延迟不会重排已登记的期号。
- 日报取 GitHub 日榜日期与 HN 期号的并集。首次有数据时，`archive_window.first_edition` 固定最近至多 30 期中最早的日期。新日报持续追加，旧链接保留。更早的归档仍可阅读。

## 网页与接口

[页面路由](../src/trend_sift/api/pages.py) 与 [JSON 路由](../src/trend_sift/api/routes/) 共用[榜单查询](../src/trend_sift/api/boards.py)。Jinja2 输出正文，Vite 清单定位静态资源。首页和日报嵌入当期 HN 和所选 GitHub 榜单，React 预取其他周期并处理搜索、排序和翻期。收藏和点赞状态单独加载。布局与交互见[设计系统](../DESIGN.md)。

| 接口 | 行为 |
|---|---|
| `GET /api/health` | 检查归档数据库可读性 |
| `GET /api/github?period=daily&date=YYYY-MM-DD` | 周期支持 `daily`、`weekly`、`monthly` |
| `GET /api/hacker-news?date=YYYY-MM-DD` | 默认按内容日查询，加 `date_basis=edition` 按期号查询，`content_date` 为 UTC 内容日 |
| `GET /api/bookmarks` | 返回共享收藏列表和是否需要写入口令 |
| `POST /api/bookmarks/verify` | 校验 `X-Bookmark-Token`。启用口令后，新增和删除也要携带此请求头 |
| `POST /api/bookmarks`、`DELETE /api/bookmarks` | 保存收藏，或按 `source` 与 `item_key` 删除 |
| `POST /api/likes/query` | 每次传入 1～100 个条目，返回已归档条目的计数和当前游客的点赞状态 |
| `PUT /api/likes/visitor`、`PUT /api/likes` | 创建或沿用游客 Cookie，再按 `source`、`item_key`、`liked` 设置目标状态 |
| `POST /api/repo-clicks` | 汇总已登记项目的点击，成功返回 204 |

榜单接口省略日期时取该来源和周期的最新数据。返回 `date`、倒序 `dates`、`updated_at` 和 `items`。合法日期无快照时列表为空，非法日期或周期返回 422。GitHub 的 `is_new`、`first_seen` 和 `days_on_board` 只使用截至所选日期的记录，跨周期按天去重。`previous_rank` 取同周期上一份可用榜单的排名。

`bookmarks` 是全站共享列表。`likes` 按来源、条目标识、匿名访客 ID 去重，跨日期与榜单共享赞数。点赞写入在同一事务中检查条目和当前状态，重复设置相同状态不增加计数。无有效身份、条目不存在、请求过频分别返回 401、404、429。部署时参见[收藏与点赞](deployment.md#收藏与点赞)。

## 项目库与上榜历史

[登记逻辑](../src/trend_sift/sources/github/store.py) 按完整仓库名忽略大小写统计。首次初始化扫描历史数据，后续写入快照或摘要时只检查本批仓库。以下条件必须同时满足。

- 累计上榜至少 7 个不同日期，同一天跨榜只计一次。
- 覆盖至少两类榜单，且有非空中文摘要。
- 至少两个不同日期上过日榜，日榜最佳排名进入前五。

`gh_public_repos` 只追加小写仓库名。项目下榜或修正排名后保留地址。全部快照移除后，详情返回 404，目录和站点地图同步隐藏。大小写变体重定向到小写路径，仓库改名或转移不会自动合并。

[项目目录](../src/trend_sift/api/repositories.py) 按最近上榜日期、累计天数降序排列。详情按周期展示排名、当时的总 Star 和当期增量。图表跳过缺失日期并断开连线，周榜和月榜的增量窗口有重叠，不能逐日累加。HN 讨论只匹配原文直达 GitHub 仓库首页的链接，按帖子 ID 去重，忽略 Issue、PR 和仅标题相似的帖子。

[前端](../web/src/repositories.ts) 在浏览器本地筛选项目。点击请求只传仓库、操作和来源类别，不携带 Cookie、搜索词或原始来路。禁用脚本或开启 DNT、GPC 时不发送。`gh_repo_clicks` 按上海日期汇总，记录进入详情、打开 GitHub、查看讨论和返回榜单等操作，不记录访客标识。计数代表操作次数，无法推算独立访客数。
