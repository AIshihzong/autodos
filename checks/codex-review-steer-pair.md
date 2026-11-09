以下是对 HEAD（`5ec3a03`）的审查结果，按严重程度排序。只列出有具体触发路径的问题；未修改文件。

1. **高｜证据请求可使服务进程崩溃** — [server/index.js](/Users/chenshizhong/projects/todos/app/server/index.js:578)、[server/evidence.js](/Users/chenshizhong/projects/todos/app/server/evidence.js:61)  
   对已有任务请求 `/api/todos/1/evidence/%2F`，文件名解码后成为 `/`，`path.basename` 得到空字符串，最终对证据目录本身调用 `createReadStream`。流发出的 `EISDIR` 错误没有监听器，可能终止 Node 进程。非法百分号编码（如 `%ZZ`）也会使此处的 `decodeURIComponent` 抛错。**建议：**只接受清单中的普通文件名；解码失败返回 400；在打开前确认目标是常规文件，并处理读流错误。

2. **高｜远程 steering 可让新旧任务同时操作同一分支** — [server/runner.js](/Users/chenshizhong/projects/todos/app/server/runner.js:366)、[server/workers.js](/Users/chenshizhong/projects/todos/app/server/workers.js:207)、[worker/worker.js](/Users/chenshizhong/projects/todos/app/worker/worker.js:47)  
   用户给正在远程运行的任务发消息时，hub 的 abort 会立即拒绝旧 job，并马上排入新一轮；旧 worker 要到下次 progress 才知道取消。新 job 可能已经被同一 worker 领取，其 `checkout` 会对同一 worktree 执行 `reset --hard`，此时旧 agent 仍可能在里面写文件。结果可能混入两轮修改、丢失修改或让旧轮推送发生竞争。**建议：**远程取消应等待 worker 确认停止并退出执行流程，才允许该任务的新轮次使用分支；worker 端也应按仓库和分支互斥执行。

3. **中｜删除 SSH 机器不会停止其 SSH 会话** — [server/index.js](/Users/chenshizhong/projects/todos/app/server/index.js:401)、[server/workers.js](/Users/chenshizhong/projects/todos/app/server/workers.js:151)  
   在 Machines 中删除一台在线的 SSH 机器只删除数据库记录，`this.ssh` 中的子进程仍维持隧道和远端 worker。远端继续轮询并收到 401，直到 SSH 自行断开或 hub 退出。**建议：**删除时找到对应子进程并关闭；同时清理连接记录和重连定时器。

4. **中｜页面导航时任务抽屉与地址不一致** — [web/src/App.tsx](/Users/chenshizhong/projects/todos/app/web/src/App.tsx:140)  
   打开任务后点击侧栏页面，`setPage` 用 `history.pushState` 改为 `#/settings` 等地址，却没有清除 `open`；`pushState` 也不会触发这里监听的 `hashchange`。抽屉仍盖在新页面上，刷新后却消失。**建议：**页面导航同步关闭抽屉，并让页面、任务的 URL 变更走同一套状态更新逻辑。

5. **中｜新建任务后未写入任务 URL** — [web/src/App.tsx](/Users/chenshizhong/projects/todos/app/web/src/App.tsx:298)  
   `NewTodo.onCreated` 直接调用 `setOpen(id)`，绕过了新增的 `openTodo` 路由逻辑。新任务抽屉打开时地址仍是原页面；复制链接或刷新无法回到该任务。**建议：**创建成功后调用 `openTodo(id)`，或用返回的任务编号统一写入 `#/todo/N`。

6. **低｜删除行评论标注为错误的新文件行号** — [web/src/TodoDrawer.tsx](/Users/chenshizhong/projects/todos/app/web/src/TodoDrawer.tsx:39)  
   diff 的 `-` 行使用当前 `newLine`（首行还会被改成 1）。例如旧文件第 10 行被删除，评论会发成 `file:9`，指向新文件的另一行；同一位置有多条删除行时，它们还会共用行号。**建议：**同时跟踪旧、新行号，删除行明确发送旧文件行号及删除侧标记；其余行使用新文件行号。

配对码为随机 8 位、首次请求后即占用；SSH target 经字符校验且作为独立 `spawn` 参数传递。本次没有找到可据此确认的配对暴力破解可行路径、SSH 命令注入，或证据内容的脚本执行路径。