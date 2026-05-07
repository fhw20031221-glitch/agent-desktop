# Ringo Agent Desktop

Ringo Agent Desktop 是 Ringo 全栈 Agent 项目的桌面客户端。它基于 Electron + Vite 构建，负责打开本地工作区、提供代码浏览与编辑体验，并把本地 MCP 工具暴露给远程 `agent-server` 调度。

关联仓库：

| 仓库 | 职责 |
|---|---|
| `agent-desktop` | 桌面客户端、本地工作区索引、MCP 工具、编辑预览与应用 |
| `agent-server` | FastAPI 服务端、认证、配额、会话、模型管理、OpenAI-compatible SSE Agent Turn |

## 全栈协作方式

1. 用户在桌面端登录并打开本地项目目录。
2. 桌面端生成 Repo Map，并注册本地工作区 MCP 工具。
3. 桌面端向服务端 `/agent/turn/stream` 发起 SSE 请求，携带会话、模型、消息与工具定义。
4. 服务端负责鉴权、模型选择、额度检查、上游模型流式调用和用量入库。
5. 模型需要代码上下文时，服务端通过 SSE 下发 tool call；桌面端在本地执行工具后继续下一轮 Agent Turn。
6. Code 模式下，模型只能生成结构化编辑预览；最终文件写入由桌面端校验哈希后执行。

当前客户端默认连接服务端 `http://124.221.83.225:18000`，配置位置在 `electron/main.cjs` 的 `FIXED_SERVER_URL`。

## 功能

### Ask 模式（只读问答）

- 向 AI 提问，自动调用本地工作区工具搜索、读取和检索代码上下文
- 最多 8 轮模型与工具调用，支持流式返回
- 支持推理过程 `reasoning` 折叠展示
- 自动带入最近会话历史、当前激活文件、in-chat files 和 Repo Map

### Code 模式（代码编辑）

- AI 生成结构化 search/replace 编辑计划
- Monaco DiffEditor 侧边对比视图
- 预览卡片展示文件列表、unified diff 和失败原因
- 支持 Apply / Cancel / Undo
- Apply 前基于文件哈希检测并发修改，避免覆盖用户本地改动
- 文件树标记待新增、待修改文件和预览中的新增目录
- 编辑预览失败时自动反馈给模型重试

### 本地 MCP 工具

| 工具 | 说明 |
|---|---|
| `workspace_list_files` | 按路径前缀或通配符列出文件 |
| `workspace_search` | 关键词搜索，支持路径与内容评分、CJK 分词 |
| `workspace_retrieve_context` | 搜索并读取最相关的代码片段 |
| `workspace_read_file` | 读取 UTF-8 文件内容，支持行范围 |
| `workspace_propose_edit` | 提交结构化编辑，生成 diff 预览，不直接写入 |

### 桌面体验

- 文件树、代码编辑器、聊天面板三栏布局
- 会话创建、切换与消息缓存
- 上下文文件添加到当前对话
- 用户配额展示、模型选择
- 管理员面板：用户额度管理、用户状态管理、模型配置
- 深色/浅色主题切换，Monaco 主题同步

## 技术栈

- Electron 31：桌面主进程、IPC、`safeStorage`、本地文件操作
- Vite 5：前端开发与构建
- Monaco Editor 0.45：代码编辑器与 DiffEditor
- marked + highlight.js：Markdown 渲染与语法高亮
- split.js：可拖拽三栏布局
- undici：服务端 API 与 SSE 请求

## 项目结构

```text
├── electron/
│   ├── main.cjs              # Electron 主进程（IPC、认证、SSE、工作区操作）
│   ├── preload.cjs           # contextBridge，暴露 window.agentApi
│   ├── workspace-edit.cjs    # 编辑引擎（search/replace、diff、哈希）
│   ├── workspace-mcp.cjs     # MCP 工具服务器（本地工作区工具）
│   └── dev-runner.cjs        # 开发启动器（Vite + Electron）
├── src/
│   ├── main.js               # 前端入口与页面状态编排
│   ├── style.css             # 全局样式和主题
│   ├── auth/session-store.js # 运行时状态（用户、配额、会话、模型）
│   ├── components/
│   │   ├── chat-panel.js     # 聊天面板（Markdown、时间线、预览卡片）
│   │   ├── code-editor.js    # Monaco 编辑器封装（标签页、Diff）
│   │   └── file-tree.js      # 文件资源管理器
│   ├── lib/desktop-api.js    # window.agentApi 薄封装
│   ├── server/client.js      # 服务端 API 客户端
│   └── workspace/
│       ├── agent-runner.js   # Agent 循环（模型与工具调用）
│       ├── indexer.js        # 路径工具
│       └── repo-map.js       # Repo Map 生成
└── tests/                    # node:test 测试
```

## 运行

### 前置条件

- Node.js 18+
- 已可访问 `agent-server`
- 如果联调本地服务端，需要先启动 `E:\codes\agent-server`

### 开发环境

```powershell
cd E:\codes\agent-desktop
npm install
npm run desktop:dev
```

### 生产构建

```powershell
npm run build
npm run desktop:start
```

### 测试

```powershell
npm test
```

## 服务端接口依赖

桌面端依赖 `agent-server` 提供以下主要接口：

| 接口 | 用途 |
|---|---|
| `POST /auth/register` | 注册 |
| `POST /auth/login` | 登录并获取 access token / refresh token |
| `POST /auth/refresh` | 刷新 token |
| `POST /auth/logout` | 注销 refresh token |
| `GET /quota/me` | 查询当前用户额度 |
| `GET /models` | 查询可用模型 |
| `POST /chat/sessions` | 创建聊天会话 |
| `GET /chat/sessions` | 查询会话列表 |
| `GET /chat/sessions/{session_id}/messages` | 查询会话消息 |
| `POST /agent/turn/stream` | Agent Turn SSE，支持 partial、reasoning、tool_call、working、result |
| `GET /admin/users` | 管理员查询用户 |
| `PATCH /admin/users/{user_id}/quota-limit` | 管理员设置月度额度 |
| `PATCH /admin/users/{user_id}/remaining-quota` | 管理员校准剩余额度 |
| `PATCH /admin/users/{user_id}/status` | 管理员启用或停用用户 |
| `GET /admin/models` | 管理员查询模型配置 |
| `POST /admin/models` | 管理员新增模型配置 |
| `PATCH /admin/models/{model_id}` | 管理员更新模型配置 |
| `DELETE /admin/models/{model_id}` | 管理员删除模型配置 |

## 安全设计

- Access token 仅保存在内存中，不落盘
- Refresh token 通过 Electron `safeStorage` 加密后存储到用户目录
- 支持启动时使用 refresh token 自动换取新 access token
- 401 响应自动刷新 token 后重试
- 工作区文件只在桌面端本地读取，服务端不直接访问用户本地文件
- Code 模式写入前校验 base hash，并保留最近一次 Apply 的 Undo 记录

## 环境变量

| 变量 | 说明 |
|---|---|
| `AGENT_DESKTOP_USE_DIST=1` | 使用 `dist/index.html` 启动生产构建 |
| `AGENT_DESKTOP_DEBUG_AGENT=1` | 启用 Agent 调试日志 |
| `AGENT_DESKTOP_DEBUG_LOG_FILE` | 指定 Agent 调试日志文件路径 |
