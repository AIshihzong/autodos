## 代码审查发现

以下按严重程度排序。审查覆盖了 `server/`、`web/src/`、`desktop/` 和 `mcp/`；未修改文件。

### 高

1. **看板可以把仍在执行的任务改成 Review，并在进程写文件时合并。** [server/index.js:192](/Users/chenshizhong/projects/todos/app/server/index.js:192)、[server/runner.js:81](/Users/chenshizhong/projects/todos/app/server/runner.js:81)  
   将 Building 卡片拖到「Needs」会直接把阶段设为 `review`，却不终止正在运行的 CLI。此时再点 Done，`complete()` 仅检查阶段，便可能提交、合并、删除工作树；原进程仍可继续写入，随后又把任务设回 Review。**建议：**阶段转换由 Runner 统一校验；运行中只能先取消并等待进程退出，合并时还应检查该任务没有活动进程。

2. **重复启动同一任务会并发运行多个 turn。** [server/runner.js:40](/Users/chenshizhong/projects/todos/app/server/runner.js:40)、[server/runner.js:106](/Users/chenshizhong/projects/todos/app/server/runner.js:106)  
   对 Building 任务调用 `start` 会把它重新设为 `queued`。只要并发额度有空位，`pump()` 就会再次调用 `#turn`，覆盖 `running` 中的控制器；两个 CLI 可同时编辑同一工作树，较早的 turn 结束时还会删除较新的控制器。**建议：**启动前拒绝或串行化已有活动 turn；清理 `running` 时只删除属于本 turn 的控制器。

3. **创建工作树失败后会静默让代理直接编辑项目主目录。** [server/runner.js:192](/Users/chenshizhong/projects/todos/app/server/runner.js:192)  
   例如同名分支已在另一工作树检出，`git worktree add` 失败，任务却继续在 `project.path` 执行。多个任务可因此同时修改主目录；Review 的分支 diff 和 Done 的合并也不再覆盖这些改动。**建议：**已启用工作树时让任务失败并说明原因；只有用户明确选择直接编辑项目目录时才使用该目录。

4. **合并失败的清理可能撤销用户原本正在进行的合并。** [server/git.js:56](/Users/chenshizhong/projects/todos/app/server/git.js:56)  
   如果主目录已有一次未完成的 Git merge，Crewboard 的 `git merge` 会报错，随后无条件执行 `git merge --abort`，撤销那次由用户发起的合并。**建议：**合并前检查 `MERGE_HEAD` 和工作区状态；仅在确认本次调用启动了合并后才执行 abort。

### 中

5. **停止或关闭任务后，异步收尾仍可能覆盖用户选择的阶段。** [server/runner.js:69](/Users/chenshizhong/projects/todos/app/server/runner.js:69)、[server/runner.js:149](/Users/chenshizhong/projects/todos/app/server/runner.js:149)  
   CLI 返回后，build turn 还会执行提交和 diff 统计。若用户此时点 Stop 或 Close，后续代码不再检查取消信号，最后仍会将任务设为 `review`。若取消发生在创建工作树期间，`spawnLines()` 对已取消的 signal 也不会立即杀掉刚启动的子进程。**建议：**在工作目录准备完成、CLI 返回以及每个异步收尾步骤后检查 signal；启动子进程时处理 signal 已取消的情况。

6. **可在任务排队等待时将其标记完成并合并旧内容。** [server/runner.js:81](/Users/chenshizhong/projects/todos/app/server/runner.js:81)  
   Review 中提交修改意见后，任务进入 `queued`。在它开始执行前调用 Done，`complete()` 因只排除 `planning/building` 而接受请求，可能把尚未处理意见的旧分支合并。**建议：**合并只接受 `review` 阶段，并在整个完成操作期间锁定任务状态。

7. **本地 API 的来源校验挡不住 DNS rebinding。** [server/index.js:241](/Users/chenshizhong/projects/todos/app/server/index.js:241)、[server/index.js:280](/Users/chenshizhong/projects/todos/app/server/index.js:280)  
   服务绑定在回环地址，但没有校验 `Host` 或使用授权令牌。若恶意站点的域名重绑定到 `127.0.0.1`，请求的 `Origin` 与 `Host` 可以同属该域名，从而通过当前检查，读取 `/api/state` 或提交启动代理的 JSON 请求。实际利用还取决于浏览器的本地网络限制。**建议：**限制 Host 为预期回环主机，并为读写 API 使用每次启动生成的令牌。

8. **Codex 并发任务可能共用同一个输出文件。** [server/runtimes.js:151](/Users/chenshizhong/projects/todos/app/server/runtimes.js:151)  
   文件名只包含 PID 和毫秒时间戳。默认允许三个并发任务；同一毫秒启动的两个 `codex exec` 会写同一路径，一个任务可能读到另一个任务的总结并删除文件，使后者得到空结果。失败或取消时文件也不会清理。**建议：**用随机名称创建独占临时文件，并在 `finally` 中删除。

9. **Electron 的站内导航检查使用字符串前缀，且直接外部打开任意 URL。** [desktop/main.js:56](/Users/chenshizhong/projects/todos/app/desktop/main.js:56)  
   `http://127.0.0.1:4747@evil.example/` 以允许的字符串开头，实际主机却是 `evil.example`，可在应用窗口内加载外部页面。`window.open` 传来的 URL 又直接交给 `shell.openExternal`，未限制协议。**建议：**解析 URL 后精确比较协议、主机名和端口；外部打开仅允许明确支持的协议。

### 低

10. **实时输出在状态刷新后可能停留在旧文本。** [web/src/api.ts:102](/Users/chenshizhong/projects/todos/app/web/src/api.ts:102)  
    `useLive` 只在任务 ID 或阶段变化时从新快照同步文本。SSE 断线重连后，如果 `/state` 取回了同阶段任务的新 `live` 内容，抽屉仍显示旧内容，直到下一条 delta 到来。**建议：**让实时文本随快照中的 `todo.live` 同步，或把它放入可订阅的独立状态。

本次是静态审查；没有运行会创建测试目录或写入仓库的验证命令。