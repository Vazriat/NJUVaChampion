# NJUVaChampion v2.4 版本公告

> **发布状态：** 正式版
> **发布日期：** 2026 年 11 月 28 日
> **访问地址：** <https://njuvlr.online>
> **分支 / 标签：** `master`（合并自 `hyl`，v2.3 之后的 6 个提交）

---

## 一句话公告（可直接发群）

**v2.4 上线：参赛队队长现在能自己申报赛果了。** 不再等裁判到场，两边队长提交、管理员审核通过即落库；淘汰赛首轮改成了真随机抽签（之前那套"种子排序"其实把 1、2 号种子排到了首轮互杀），误抽可以在开打前重新抽一次。工作台新增「我的比赛」，赛事列表和详情页对你自己参加的赛事显示红色「参与中」。顺带修掉一个会让审核彻底卡死的问题：按 BO3 申报 0:2，管理员点通过永远报「BO1 需一方达到 1 胜」。

---

## v2.4 相对 v2.3 的变化

### 1. 参赛队队长可申报赛果

之前申报赛果是裁判专属，队长只能把比分发到群里等人录。现在资格放宽为二选一：

- 通过裁判认证的用户（页面右上角开启「裁判模式」后可见入口）
- **本场比赛参赛队的队长**

判定口径的关键点：只看**这一场对阵的两支队伍**里有没有他当队长的队，而不是"他是不是某支队的队长"。一人多队的情况下，只有他带的队在这场里，才给申报入口。

流程没有变松：队长提交的只是 `PENDING` 申报单，管理员审核通过才写入正式赛果。申报单新增申报人身份字段：

| 字段 | 值 | 说明 |
|---|---|---|
| `submitterRole` | `REFEREE` / `CAPTAIN` | 新列 `match_result_submissions.submitter_role` |
| `submitterLabel` | 「裁判」/「队长」 | 管理端列表与驳回弹窗直接显示 |

历史申报单该列为空，一律按 `REFEREE` 处理，不会因为加列而显示成空白。

### 2. 淘汰赛首轮改为随机抽签，支持重新抽签

**这是修 bug，不是新增偏好。** 旧代码的 `getSeedOrder()` 注释写的是 `1v8 / 4v5 / 3v6 / 2v7`，实际返回 `[1,3,5,7,8,6,4,2]`，而调用方是按下标当"第 i+1 号种子"取的——结果 8 队首轮排成 `1v2 / 3v4 / 5v6 / 7v8`，4 队更离谱，第一轮就让 1、2 号种子互杀。既然所谓种子保护从来没生效过，这次干脆删掉它，首轮直接用 `Collections.shuffle` 随机配对，抽签结果即首轮对阵。

配套新增重新抽签接口，赛事详情页有「重新抽签」按钮（深红确认框）：

| 方法 | 路径 |
|---|---|
| POST | `/api/admin/tournaments/{id}/redraw` |

三个前置条件，缺一即 400：

1. 赛事状态为 `PROGRESSION`
2. 赛制为 `SINGLE_ELIM` 或 `DOUBLE_ELIM`
3. **所有比赛都还是 `PENDING` 且没有 winner**——只要有一场出过结果，败者组归属和后续轮次已有依赖，重排会让数据自相矛盾

### 3. 工作台「我的比赛」+ 赛事「参与中」标记

「我报了名，但翻不到自己那场比赛」——这个问题在赛事数量上来之后很明显。

- 工作台（含移动端）在模块区上方新增「我的比赛」横条，列出你所在战队处于**报名中 / 进行中**的赛事，显示队名、`已报名/上限` 和状态；**没有比赛时整块不渲染**，不占位
- 赛事中心列表页、赛事详情页：自己参加且正在进行的赛事，状态徽章由「进行中」改为红色**「参与中」**
- 赛事详情页的报名队伍列表里，自己的队伍高亮并打「参与中」标签

接口：

| 方法 | 路径 |
|---|---|
| GET | `/api/tournaments/mine` |

返回 `tournamentId / name / status / format / maxTeams / registeredCount / myTeamIds / myTeams / createdAt`，按「进行中优先、创建时间倒序」。一人多队时 `myTeams` 会给出多支队名。列表页与工作台都对该接口做了降级处理——接口失败按"没有参赛"处理，不拖垮整页加载。

### 4. 修复：BO 局制被赛程默认值卡死

**现象**：裁判按 BO3 申报 0:2，管理员点「通过并写入赛果」，报错

```
无效总比分：BO1 需一方达到 1 胜（例如 1-0 或 0-1）
```

怎么改都过不去。识别特征：**报错里的 BO 数和申报单上的不一致**（列表显示 `BO3 · 3 局`，报错说 BO1）。

**根因**：`TournamentMatch.gamesPerMatch` 默认值就是 `1`（BO1），赛程生成、轮空晋级等所有 `builder()` 都没显式设置它。而 `applyResultPayload()` 原先只在 `gamesPerMatch == null` 时才写入申报的 `boType`——这个分支永远进不去，于是 `finalizeMatch()` 拿 `gamesPerMatch == 1` 去校验 0:2，必然失败。

**修复**：`gamesPerMatch` 是「本场几局制」的唯一口径，以申报/审核确认的 `boType` 覆盖。同时：

- 补齐 `1..boType` 的空白小局占位（**已存在的局一律不重建**，不覆盖历史比分/截图/选手数据）
- 删除序号超出新局制、且**完全空白**的占位局（有比分、有截图、有选手数据的保留）
- 裁判申报页的 BO 默认值改为取 `match.gamesPerMatch`（原先硬编码 `useState(3)`，BO1 的比赛会被按 BO3 申报）
- 总比分确认页多一行提示：`本场按 BOx 校验：一方先到 N 胜`

---

## 技术要点（面向开发）

| 问题 | 处理 |
|---|---|
| 队长身份怎么判 | `ResultSubmissionService.resolveSubmitterRole()`：认证裁判优先，其次遍历 `match.team1Id/team2Id` 比对 `team.captainId`。集中一处判定，未来改指派制只改这里 |
| 为什么复用 `referee_id` 列 | 列名是历史遗留，实际存的是提交人 `userId`；真实身份由新增的 `submitter_role` 区分，避免大改表 |
| 历史申报单怎么办 | `submitterRole` 为空一律按 `REFEREE` 输出，`submitterLabel` 兜底为「裁判」 |
| 重新抽签为什么限制这么死 | `deleteAll` + 重建整张表。已有结果时重建会让胜者/败者组归属对不上，宁可报错要求人工处理 |
| 随机抽签用什么 | `Collections.shuffle`（默认 `Random`）。比赛级抽签不需要可复现性，没有引入种子 |
| `mine` 接口怎么避免 N+1 | 一次查 `teamMember` → `tournamentTeam` → `tournamentRepository`，按需 `findById`；战队名用 `findAllById` 批量取 |
| 前端为什么接口失败也要 catch | `Promise.all` 里任一 reject 会整体失败。`mine` 自带 catch 降级为空数组，保证列表/工作台其他模块正常渲染 |

改动文件：

- `backend/.../service/ResultSubmissionService.java`、`entity/MatchResultSubmission.java`、`controller/ResultSubmissionController.java`
- `backend/.../service/TournamentService.java`、`controller/TournamentController.java`、`controller/AdminTournamentController.java`、`dto/TournamentVO.java`
- `backend/.../service/MatchService.java`
- `frontend/app/tournaments/[id]/page.tsx`、`frontend/app/tournaments/page.tsx`、`frontend/app/dashboard/page.tsx`、`frontend/app/admin/tournaments/[id]/page.tsx`
- `frontend/components/GameRecordWizard.tsx`、`frontend/lib/api.ts`
- `docs/api.md`、`AGENTS.md`

数据库：`match_result_submissions` 新增 `submitter_role VARCHAR(20)`（JPA `ddl-auto: update` 自动加列，无需手工迁移）。

---

## 发布信息

- Git：`master` 合并 `hyl` 最新提交（v2.3 之后共 6 个提交）
- 上线方式：`bash scripts/deploy.sh`
- 影响范围：赛事详情页、赛事中心列表、工作台、裁判/队长申报、管理端赛果审核、管理端抽签
- 本次无需 nginx reload、无需手工数据迁移

---

## 注意事项 / 已知限制

1. **重新抽签只保 PENDING 状态之外的一场都不能有。** 哪怕只是点开某场比赛录了一个小局（比赛变 `COMPLETED`），也会被拒绝。此时只能人工删赛程重生成。
2. **随机抽签不带种子保护。** 单败/双败都完全随机，强队首轮相遇是正常结果，不是 bug。需要种子制的话得重新设计（按评分排序后蛇形排位），本次没做。
3. **队长申报与裁判申报不能同时存在。** 同一场比赛只要有一份 `PENDING` 申报，另一方的入口就会被拦掉并提示「该比赛已有申报待审核」。谁先提交谁占坑，撤销后才能换人。
4. **局制修复不会追溯修改历史比赛。** 只在该场申报/审核时按 `boType` 覆盖 `gamesPerMatch`；已经落库完结的历史赛事不动。
5. **`/api/tournaments/mine` 不包含已结束赛事。** 只想看"正在参与"，历史战绩请走赛事列表或生涯统计。
6. **队长看不到入口时先查两点**：赛事是否已进 `PROGRESSION`（报名阶段无申报入口）；`tournament.registeredTeams` 里该队的 `captainId` 是否等于当前账号 `userId`——换过队长的队伍按新队长算。

---

## 后续规划

- [x] 参赛队队长申报赛果
- [x] 淘汰赛首轮随机抽签 + 重新抽签
- [x] 工作台「我的比赛」与参与中标记
- [x] BO 局制与申报口径统一
- [ ] 抽签结果留痕（记录抽签时间/操作人，便于赛后复盘）
- [ ] 种子制排位（按队伍评分蛇形分组，作为随机抽签的可选模式）
- [ ] 段位审核结果作为分组/开赛的硬性前置（需产品确认是否强制）
- [ ] 管理后台权限细化与操作审计
- [ ] 视频内容审核流程（提交后待审，而非直接展示）
- [ ] 数据看板与导出
