# od-chat

一个面向 Cindy 和其他 Agent 的本地 Open Design CLI：列出项目与会话、向**明确的会话**发送提示词、跟踪运行事件并读取产物信息。

`od-chat` 只编排本机正在运行的 Open Design Daemon。它不是 LLM SDK，不直接调用模型，不保存模型凭据，也不会替你启动或重启 Open Design。

## 为什么需要它

Open Design 在运行请求缺少 `conversationId` 时，可能回退到项目的最早会话。`od-chat` 要求发送时同时提供项目和会话，并在写入前验证它们的归属关系。

- 精确 ID 或唯一的完整名称匹配；拒绝模糊、前缀、`current` 或活跃项目回退
- 发送前预检，支持 `--dry-run`
- 使用 `clientRequestId` 做幂等保护；结果未知时不自动重试
- SSE 监听保留事件 ID，支持中断后续传
- 文本输出和 NDJSON 机器输出
- 零运行时依赖，Node.js 22+

## 安装

需要 Node.js 22+，以及本机正在运行的 Open Design。

```bash
git clone https://github.com/csh0101/od-chat.git
cd od-chat
npm ci --ignore-scripts
npm link
```

也可以不链接，直接运行：

```bash
node bin/od-chat.js --help
```

## 配置 Daemon

地址解析顺序：

1. `--daemon-url <url>`
2. `OD_DAEMON_URL`
3. 最后尝试 `http://127.0.0.1:7456`

`7456` 只是默认探测候选，不代表你的当前端口。Open Design 重启后端口可能变化。连接失败时，请查询当前 Daemon 地址并设置：

```bash
export OD_DAEMON_URL=http://127.0.0.1:7456  # 替换为实际端口
od-chat doctor
```

首版只允许 loopback HTTP 地址（`127.0.0.1`、`localhost`、`::1`），不支持远程 Daemon、URL 内凭据或重定向。

### Workspace 范围

不带 Workspace 参数时，`project list` 读取的是 **unbound** 项目范围，可能看不到 Workspace 项目。

需要时使用成对的 Workspace 参数：

```bash
export OD_WORKSPACE_ID=workspace_id
export OD_WORKSPACE_MEMBER_ID=member_id
```

也可以使用 `--workspace` 和 `--workspace-member`。这两个值会作为请求头贯穿预检、发送、状态、事件和产物请求。

## 快速开始

```bash
# 1. 检查本机 Daemon
od-chat doctor

# 2. 列出项目
od-chat project list

# 3. 列出指定项目的会话
od-chat conversation list --project project_id

# 4.  dry-run：只验证目标，不发送
od-chat send \
  --project project_id \
  --conversation conversation_id \
  --message-file revision.md \
  --dry-run

# 5. 确认目标后发送并跟踪
od-chat send \
  --project project_id \
  --conversation conversation_id \
  --message-file revision.md \
  --follow
```

也支持唯一完整项目名和会话标题。若存在同名候选，命令会拒绝发送并要求使用精确 ID。

`send` 可以按次指定风格和界面语言：`--design-system <id-or-title>` 把该设计系统的 DESIGN.md 注入这一次运行（精确 id 或唯一标题，和 `style get` 同一套解析），`--locale zh-CN` 让生成的界面文案用中文。不给 `--design-system` 时沿用项目默认。运行状态里 `designSystemSelectionSource` 会是 `request`，可以据此确认注入来源。

### 新建和读取会话

```bash
od-chat conversation new --project project_id --title "设计修改" --mode design
od-chat conversation read --project project_id --conversation conversation_id
```

### 运行状态和产物

```bash
od-chat run status run_id
od-chat run artifacts run_id
od-chat run watch run_id
od-chat run watch run_id --after 42
```

`run artifacts` 只读取结果包元数据，不会导出或覆盖文件。

### 风格（设计系统）

OpenDesign 里的“风格”就是设计系统（design system）。一个设计系统是一个本地文件夹，最少包含 `DESIGN.md`（给模型看的规范，至少 7 个 H2 小节），完整包还带 `manifest.json` 和 `tokens.css`。导入后它会出现在网页左侧的「设计系统」页面，以及对话输入框的「风格」选择器里；选中后 `DESIGN.md` 全文作为颜色、字体、间距、组件规则的权威来源进入提示词。

```bash
# 列出所有设计系统（内置 + 已导入）
od-chat style list

# 按 id 或唯一标题读取一份，输出 DESIGN.md 正文
od-chat style get user:warm-board
od-chat style get "暖白板手绘"

# 导入本地文件夹。--dir 可以是相对路径，会按当前目录转成绝对路径
od-chat style import --dir ./warm-board --name "warm-board" --dry-run
od-chat style import --dir ./warm-board --name "warm-board"

# 导入器会用 tokens 和组件重新生成 DESIGN.md；把自己的规范写回去，顺手把标题、分类和状态改对
od-chat style update user:warm-board --title "暖白板手绘" --category "Creative & Artistic" \
  --status published --body-file ./warm-board/DESIGN.md
```

两个实测出来的坑：

- 导入器的 id 是从 `--name` 的 ASCII 部分推出来的。`--name "暖白板手绘"` 会得到 `user:imported-design-system`，`--name "warm-board"` 才会得到 `user:warm-board`。所以 `--name` 用 ASCII，中文名留给 `update --title`。
- `normalized` / `hybrid` / `verbatim` 三种模式都会把包里的 `DESIGN.md` 换成一份“抽取报告”，`USAGE.md` 也会被改写。所以导入后要立刻 `style update --body-file DESIGN.md` 把自己的规范写回去；`tokens.css` 里不在 schema 内的自定义 token（比如品牌私有的粉彩色）会被丢掉，需要手动补到 `data/design-systems/<id>/tokens.css`。

`import` 在发送前会先检查文件夹存在且含有 `DESIGN.md` 或 `manifest.json`，不发请求就不会在 OpenDesign 里留下空的目录项。`--import-mode` 默认 `hybrid`，与网页端导入一致。`--dry-run` 只输出将要发送的 `baseDir`、`name`、`importMode`。

`get` 和 `update` 和 `conversation` 一样只接受精确 id 或唯一的完整标题；同名多个会拒绝并列出候选 id。`update` 只发送显式给出的字段，没给的字段不会被清空。

## 在 Cindy / Agent 中使用

推荐使用 `--json` 获取逐行 JSON（NDJSON）：

```bash
od-chat project list --json
od-chat conversation list --project project_id --json
od-chat send --project project_id --conversation conversation_id \
  --message-file revision.md --json
```

发送会依次输出：

```json
{"type":"send.prepared","projectId":"project_id","conversationId":"conversation_id","clientRequestId":"...","messageBytes":123}
{"type":"send.accepted","runId":"run_id","conversationId":"conversation_id","reused":false}
```

`send.prepared` 一定先于 POST。普通输出不包含提示词正文，只包含字节数和目标信息。

## 结果未知时如何恢复

网络中断、超时、202 响应格式异常或返回身份不匹配，都可能发生在 Open Design 已接受请求之后。因此 `od-chat` **不会自动重试**。

1. 记录错误中的 `clientRequestId`。
2. 先在 Open Design 中检查会话和运行状态。
3. 只有确认需要重试时，才使用完全相同的提示词和原来的 ID：

```bash
od-chat send \
  --project project_id \
  --conversation conversation_id \
  --message-file revision.md \
  --client-request-id original_request_id
```

不要直接重新执行一个会生成新 ID 的命令。相同 ID 对应不同逻辑请求时，Open Design 会返回 `409 IDEMPOTENCY_CONFLICT`。

## 退出码

| 代码 | 含义 |
|---|---|
| 0 | 成功 |
| 2 | 用法或配置错误 |
| 3 | 连接、超时或事件流错误 |
| 4 | API、目标归属、歧义或响应校验错误 |
| 5 | 发送结果未知；没有自动重试 |
| 6 | 幂等冲突 |
| 7 | 运行失败或取消 |
| 130 | 用户中断 |

## 开发与测试

```bash
npm test
npm run check
npm pack --dry-run
```

测试使用本地模拟 Daemon，不需要安装 Open Design，不会调用真实模型或发送真实提示词。

## 当前边界

- 需要已有且正在运行的本机 Open Design Daemon
- 不自动发现 UI 当前选中的会话
- 不支持远程 Daemon、模型 SDK、凭据管理或自动重启
- 不依赖上游 MCP 会话 PR；直接复用现有本地 HTTP API

MIT License
