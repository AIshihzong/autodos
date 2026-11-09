审查了 `HEAD`（`8c27938`）。以下是有具体触发场景的缺陷，按严重程度排序；未修改文件。

1. **高 — 远程 worker 的委派限制失效。** [server/runner.js](/Users/chenshizhong/projects/todos/app/server/runner.js:440) 发给远程 worker 的任务没有传入委派环境变量，而 [worker/worker.js](/Users/chenshizhong/projects/todos/app/worker/worker.js:80) 调用 runtime 时也没有设置它们。分配到另一台机器的 agent 调用 `create_todo` 时，MCP 看不到 `CREWBOARD_TODO`，新任务便没有父任务、深度和共享预算，且可以调用 `ask_lead`。**建议：**在 worker 任务中传递当前 todo 和可访问的 hub URL，并把它们设置到该次 runtime 的环境中。

2. **高 — PR 的行内审查意见不会进入反馈循环。** [server/github.js](/Users/chenshizhong/projects/todos/app/server/github.js:93) 只读取 `reviews` 和 `comments`；后者是 PR 对话评论，代码行上的 review comments 属于另一组数据。审查者在某行留言要求修改、提交的 review 正文为空时，agent 收不到具体意见，任务仍停在 `shipping`。**建议：**另行读取 PR 的 review comments 或 review threads，按评论 ID 去重并附上文件、行号后交给 `prFeedback`。

3. **中 — 子任务耗尽共享预算后，回复或重试无法恢复运行。** [server/runner.js](/Users/chenshizhong/projects/todos/app/server/runner.js:94) 的回复及 `start`/`confirm` 只更新当前任务的 `budgetFrom`，但 [server/runner.js](/Users/chenshizhong/projects/todos/app/server/runner.js:460) 的 `spent()` 始终使用根任务的时间戳。子任务因预算失败后，用户按界面提示回复或重试，旧开销仍全部计入，下一轮随即再次超额。**建议：**明确以根任务为单位续给预算；获用户续给时更新根任务的预算起点，并让同一树的任务采用一致的起点。

4. **中 — 推送 PR 失败后，自动补推标记被提前清除。** [server/runner.js](/Users/chenshizhong/projects/todos/app/server/runner.js:335) 在调用 `ship()` 前将 `prFeedback` 设为 `false`。例如 GitHub 暂时不可用时，任务退回 `review`；用户发消息让 agent 重试修复后，这一轮只回到 `review`，不会自动推到原 PR，线上分支继续停留在旧版本。**建议：**仅在 `ship()` 成功后清除标记；失败时保留待推送状态。

5. **中 — 删除任务会遗留其预览进程。** [server/index.js](/Users/chenshizhong/projects/todos/app/server/index.js:254) 删除任务时调用 `runner.stop()`，使阶段变成 `todo`；预览的阶段监听器只在 `done`、`closed`、`merging`、`shipping` 时停止它。随后任务已从列表移除，但 dev server 仍占用端口和一个预览名额，也无法再通过该任务的预览按钮关闭。**建议：**删除任务前显式调用 `previews.stop(t.id)`。

6. **中 — 已关闭的 PR 会被当作仍可交付的 PR 复用。** [server/github.js](/Users/chenshizhong/projects/todos/app/server/github.js:64) 只要 `t.pr` 存在，就跳过创建 PR。若 GitHub 上的 PR 被关闭、用户重新启动该任务并在 `review` 点击交付，代码只推送分支并设为 `shipping`；下一次轮询又发现同一个 PR 为 `CLOSED`，把任务关掉，改动始终没有新的可合并 PR。**建议：**交付前检查现有 PR 状态；关闭后重新创建 PR，或给用户明确的恢复操作。

7. **中 — 没有 worktree 的任务会预览项目主目录。** [server/preview.js](/Users/chenshizhong/projects/todos/app/server/preview.js:55) 在任务尚未运行、worktree 不存在或已丢失时回退到 `project.path`，而预览按钮在这些任务状态下仍可出现。用户以为打开的是该任务的改动，实际看到的是项目主目录内容。**建议：**对以 worktree 工作的 Git 项目要求任务 worktree 存在后才启动预览，并在 UI 中相应禁用按钮；若有意支持共享目录，应明确标示预览来源。