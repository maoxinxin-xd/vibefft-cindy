# VibeFFT Cindy 插件

- `src/contract/` 放 Zod 数据结构和 oRPC 契约。它只依赖跨运行时模块，不读取 DOM、文件或系统状态。面板只消费契约和 Zustand 投影。Node、Shell 和系统能力只能从后台入口接入，Biome 会检查前端的导入边界。
- 后台持有任务真相。面板先读快照，再按实例 ID 和修订号同步更新。真实转换任务接入时，需要单独实现持久化和可取消的后台执行，并验证面板销毁、工作进程回收和失败重试。大图片和 WAV 使用 Cindy 已授权的文件接口交接，避免把二进制塞进 JSON-RPC。
- 将每个新子进程、文件监听、定时器和 Socket 绑定后台关闭回调或 AbortController。任何本地 IPC 文件放进当前用户专属目录。生产包走 Cindy 原生桥，开发 WebSocket 只监听回环地址并限制页面 Origin。
- 后台纯 JS 依赖全部打进单文件 `node/worker.cjs`。电子脑单独打成 `main.js`。开发桥和源码不进插件包，安装时没有依赖安装步骤。面板使用本地资源和宿主主题变量。
- 凭证只在后台通过 Cindy 托管接口获取。面板、RPC 数据和日志不承载凭证。新增自主能力时按实际用途更新 `ghost.json`。
- 提交前运行 `bun run check` 和 `bun run build`，用 Cindy Forge 打包 `dist/package`。修改宿主适配时，同时验证广播、stdio 和浏览器开发桥。
