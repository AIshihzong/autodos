按严重程度，确认有以下问题：

1. **高：显示“就绪”后，默认智能体仍可能因未登录而失败。** [server/doctor.js](/Users/chenshizhong/projects/todos/app/server/doctor.js:127) 只要 Claude Code 或 Codex 其中一个已登录就设为 `ready`。但默认 `auto` 运行时按安装顺序选第一个可执行文件，不看登录状态（[server/runtimes.js](/Users/chenshizhong/projects/todos/app/server/runtimes.js:45)、[server/runtimes.js](/Users/chenshizhong/projects/todos/app/server/runtimes.js:56)）。因此，Claude Code 已安装但未登录、Codex 已登录时，环境页会显示可以开始，默认任务却仍调用 Claude Code 并失败。

2. **中：旧版 Node 的“一键升级”无法让体检变绿。** [server/doctor.js](/Users/chenshizhong/projects/todos/app/server/doctor.js:44) 始终检查当前服务进程的 `process.versions.node`，[server/doctor.js](/Users/chenshizhong/projects/todos/app/server/doctor.js:49) 则另行运行 `brew install node`。安装结束不会改变正在运行的进程；若服务原本由旧版 Node 启动，页面会继续判定版本过旧，也没有提示重启或切换启动所用的 Node。

3. **中：Windows 上的工具检测会把已安装的 CLI 判成缺失。** [server/doctor.js](/Users/chenshizhong/projects/todos/app/server/doctor.js:14) 用 `:` 拆分 `PATH`，并按无扩展名的文件查找；Windows 使用 `;` 分隔且通常通过 `.exe`、`.cmd` 找到这些工具。即使 Node、Git、Codex 等已安装，环境页仍可能要求安装，无法按页面完成配置。

4. **中：首次打开时，已有“设置”页面偏好会使自动跳转落不到环境页。** [App.tsx](/Users/chenshizhong/projects/todos/app/web/src/App.tsx:169) 写入 `#/settings/setup` 并再次把页面设为 `settings`；但已挂载的 `SettingsPage` 只在初始化时从地址读取小节（[team-settings.tsx](/Users/chenshizhong/projects/todos/app/web/src/team-settings.tsx:374)）。如果本地保存的页面本来就是“设置”，且当前小节为“通用”，首次体检发现未就绪后，地址虽变成环境页，画面仍停在通用设置；同时 `setupShown` 已被置位，自动引导不会再触发。

安全方面，修复接口只接受固定检查 ID 和固定命令；现有 `/api` 的同源、JSON 与 Host 检查也阻止普通外站网页直接调用它。本次没有发现可由网页传入任意命令的路径。未修改文件。