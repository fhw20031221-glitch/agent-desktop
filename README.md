# agent-desktop

桌面端负责：

- 打开本地项目目录
- 读取文件与基础搜索
- 生成本地 repo-map
- 组织 snippets
- 登录 `agent-server`
- 安全保存 refresh token
- 发起 ask-only SSE 问答

## 运行

```powershell
cd E:\codes\agent-desktop
npm install
npm run desktop:dev
```

生产构建：

```powershell
npm run build
npm run desktop:start
```

## 默认服务端地址

- `https://localhost:8443`

如果开发环境证书未被系统信任，可在设置中临时开启 `允许不安全 TLS`。

## 说明

- access token 只保存在内存
- refresh token 通过 Electron `safeStorage` 加密后落到用户目录
- 第一阶段只支持 ask-only，不支持 code mode
