以下是对 `ea86ca7` 的代码审查结果，按严重程度排序。未修改文件。`/workers/*` 会校验机器密钥，状态接口也移除了密钥哈希；这部分没有发现可确认的认证绕过。

1. **严重｜远程结果可能被下一轮强制推送抹掉** — [server/runner.js](/Users/chenshizhong/projects/todos/app/server/runner.js:384)、[worker/worker.js](/Users/chenshizhong/projects/todos/app/worker/worker.js:78)。Worker 已提交并推送后，如果 `/done` 请求失败、Hub 重启，或任务在取消后被重新启动，Hub 仍以旧的本地 worktree 为“事实来源”执行 `push --force`。这会覆盖远端刚完成的提交；随后 `reset --hard` 也可能丢弃 Hub worktree 中的改动。**建议：**记录每次交接的预期提交 ID，用带租约的推送；重试前先核对远端提交并恢复已完成结果，禁止用过期本地分支覆盖远端。

2. **严重｜不同仓库 URL 可共用同一 Worker 目录** — [worker/worker.js](/Users/chenshizhong/projects/todos/app/worker/worker.js:33)。`safe(job.repo)` 把不同字符都替换成 `_`，例如 URL 中的 `a-b` 与 `a_b` 会映射到同一路径。第二个仓库的任务会复用第一个仓库的 clone，并可能对同名任务分支执行 `reset --hard`、`clean -fd` 和强制推送，造成错误仓库执行或数据丢失。**建议：**目录名使用完整 URL 的哈希；复用前验证 clone 的 `origin`，并限制 Worker 可接受的仓库 URL 或配置仓库映射。

3. **高｜取消或超预算后，已派发的远程任务不会立即结束** — [server/workers.js](/Users/chenshizhong/projects/todos/app/server/workers.js:53)、[worker/worker.js](/Users/chenshizhong/projects/todos/app/worker/worker.js:55)。任务一旦标为 `running`，Abort 只设置 `rec.cancel`，Hub 的 Promise 要等 Worker 再报进度或完成才会 settle。Worker 无法联系 Hub 时，进度请求的错误被吞掉，代理继续运行；预算已耗尽的任务仍可能提交并强推。**建议：**Abort 时立即拒绝等待中的调用并保留可供 Worker 查询的取消状态；Worker 在运行结束、提交和推送之前再次检查取消信号，通信失败时停止任务。

4. **高｜停止或关闭“合并中”任务仍可能把代码合入主分支** — [server/runner.js](/Users/chenshizhong/projects/todos/app/server/runner.js:117)、[server/runner.js](/Users/chenshizhong/projects/todos/app/server/runner.js:184)。`stop()`、`close()` 可修改正在合并的任务状态，但 `#mergeOne()` 不检查该状态，检查完成后仍调用 `mergeBranch()`，最后还把任务设成 `done`。用户在耗时检查期间点击关闭即可遇到。**建议：**为合并任务增加取消控制，并在执行 Git 合并前复核任务仍处于 `merging`；界面上的关闭操作也应等待合并安全停止。

5. **高｜基线在检查后移动时，未经检查的代码也能落地** — [server/runner.js](/Users/chenshizhong/projects/todos/app/server/runner.js:190)、[server/runner.js](/Users/chenshizhong/projects/todos/app/server/runner.js:208)。队列把当时的主分支合入任务分支并运行检查；若用户随后在主 worktree 提交了一个不冲突的改动，`mergeBranch()` 会直接将两者合并，最终组合从未运行检查。**建议：**记录检查所依据的主分支提交 ID；落地前比较 HEAD，发生变化就重新合入基线并检查。

6. **高｜合并成功后的重启窗口会把已落地任务退回 Review** — [server/runner.js](/Users/chenshizhong/projects/todos/app/server/runner.js:209)、[server/runner.js](/Users/chenshizhong/projects/todos/app/server/runner.js:212)、[server/runner.js](/Users/chenshizhong/projects/todos/app/server/runner.js:187)。Git 合并及 worktree 删除发生在任务改为 `done` 并持久化之前。若进程在删除 worktree 后退出，重启恢复仍看到 `merging`，随即因 worktree 不存在而退回 `review`，尽管提交已经在主分支。**建议：**恢复时依据合并提交或提交祖先关系核实是否已落地；把 Git 操作进度持久化，并使清理与恢复可重复执行。

7. **高｜Hub 重启会重复派发仍在 Worker 上运行的任务** — [server/workers.js](/Users/chenshizhong/projects/todos/app/server/workers.js:11)、[server/runner.js](/Users/chenshizhong/projects/todos/app/server/runner.js:34)。Job 只存在于内存，重启时 Hub 把 `building` 任务改回 `queued`，但旧 Worker 的代理可能仍在执行。Hub 会派发新 job，旧 Worker 的 `/done` 则找不到记录；两个执行可同时写同一远端分支，并触发上述强推覆盖。**建议：**持久化 job 与租约；重启后先与 Worker 对账，等待或取消旧 job，确认其状态后再重新派发。

8. **中｜“weekly retro”被创建成定时规则** — [server/chief.js](/Users/chenshizhong/projects/todos/app/server/chief.js:129)、[server/chief.js](/Users/chenshizhong/projects/todos/app/server/chief.js:166)。`parseEvery()` 先匹配 `weekly` 并直接返回，因此输入文档支持的 `weekly retro` 不会走回顾命令，而会创建每周执行的规则及任务。**建议：**先识别回顾命令，再解析定时请求，或让定时解析排除该命令。

9. **中｜远程机器有运行时，本机没有时 UI 无法选择** — [web/src/pages.tsx](/Users/chenshizhong/projects/todos/app/web/src/pages.tsx:67)、[web/src/pages.tsx](/Users/chenshizhong/projects/todos/app/web/src/pages.tsx:74)。代理即使选了远程机器，运行时下拉框仍使用 Hub 本机的 `available` 值禁用选项。比如 Claude 仅安装在 Worker 上，用户无法为该远程代理指定 Claude。**建议：**选定机器后按该机器上报的 `runtimes` 决定可选项。

10. **中｜周回顾的“一次通过率”取的是最新检查结果** — [server/retro.js](/Users/chenshizhong/projects/todos/app/server/retro.js:13)、[server/retro.js](/Users/chenshizhong/projects/todos/app/server/retro.js:44)。统计以窗口内运行过的任务为分母，却读取任务当前的 `checks`；任务首轮失败、后来修好，或下周再次运行，都会改变上周显示的“一次通过率”。**建议：**在每轮检查时保存带时间与轮次的结果，按统计窗口内首次检查计算。

本次是静态审查；未运行会写入仓库或任务数据的测试。