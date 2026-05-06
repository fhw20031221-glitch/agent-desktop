# Ringo (agent-desktop)

本地工作区 + 远程 Agent 服务的桌面客户端。基于 Electron 构建，支持 AI 驱动的代码问答与编辑。

## 功能

### Ask 模式（只读问答）
- 向 AI 提问，自动调用本地工作区工具（搜索、读取、检索）定位相关代码
- 多轮工具调用（最多 8 轮），流式返回回答
- 支持推理过程（reasoning）的折叠展示

### Code 模式（代码编辑）
- AI 生成结构化编辑预览（search/replace blocks）
- Monaco DiffEditor 侧边对比视图
- 预览卡片显示文件列表、unified diff，支持 **Apply / Cancel / Undo**
- Apply 时基于哈希检测文件冲突，支持 Undo 回滚
- 文件树显示待编辑文件的标记（A=新增, M=修改）
- 编辑失败自动反馈给模型重试

### 本地 MCP 工具（5 个）
| 工具 | 说明 |
|---|---|
| `workspace_list_files` | 按路径前缀或通配符列出文件 |
| `workspace_search` | 关键词搜索（路径+内容评分，支持 CJK 分词） |
| `workspace_retrieve_context` | 搜索并读取最相关的代码片段 |
| `workspace_read_file` | 读取文件内容（支持行范围） |
| `workspace_propose_edit` | 提交结构化编辑，生成 diff 预览（不直接写入） |

### 其他
- **Repo Map** — 自动生成项目结构文本，注入 Agent 系统提示词
- **会话管理** — 创建、切换、缓存多个对话会话
- **上下文文件** — 将文件添加到对话上下文中
- **Admin 面板** — 用户配额管理、模型配置（仅管理员可见）
- **主题切换** — 深色/浅色模式，Monaco 编辑器主题同步

## 技术栈

- **Electron** ^31 — 桌面应用框架
- **Vite** ^5 — 前端构建
- **Monaco Editor** ^0.45 — 代码编辑器 + Diff 编辑器
- **marked** + **highlight.js** — 聊天消息的 Markdown 渲染与语法高亮
- **split.js** — 可拖拽的三栏布局

## 项目结构

```
├── electron/
│   ├── main.cjs              # Electron 主进程（IPC、认证、SSE、工作区操作）
│   ├── preload.cjs           # contextBridge，暴露 window.agentApi
│   ├── workspace-edit.cjs    # 编辑引擎（search/replace、diff、哈希）
│   ├── workspace-mcp.cjs     # MCP 工具服务器（5 个工作区工具）
│   └── dev-runner.cjs        # 开发启动器（Vite + Electron）
├── src/
│   ├── main.js               # 前端入口
│   ├── style.css             # 全局样式（深色/浅色主题）
│   ├── auth/session-store.js # 运行时状态（用户、配额、会话、模型）
│   ├── components/
│   │   ├── chat-panel.js     # 聊天面板（Markdown、时间线、预览卡片）
│   │   ├── code-editor.js    # Monaco 编辑器封装（标签页、Diff）
│   │   └── file-tree.js      # 文件资源管理器
│   ├── lib/desktop-api.js    # window.agentApi 薄封装
│   ├── server/client.js      # 服务端 API 客户端
│   └── workspace/
│       ├── agent-runner.js   # Agent 循环（模型 <-> 工具调用）
│       ├── indexer.js        # 路径工具
│       └── repo-map.js       # 生成 Repo Map
└── tests/                    # 测试文件
```

## 运行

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

## 安全设计

- Access token 仅保存在内存中，不落盘
- Refresh token 通过 Electron `safeStorage` 加密后存储到用户目录
- 支持自动登录（启动时用 refresh token 换取新 access token）
- 401 响应自动重试刷新 token

## 环境变量

| 变量 | 说明 |
|---|---|
| `AGENT_DESKTOP_DEBUG_AGENT=1` | 启用 Agent 调试日志 |
