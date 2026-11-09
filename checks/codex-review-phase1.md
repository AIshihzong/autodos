按严重程度排序，以下是这次变更中能对应到具体场景的缺陷。未修改文件；当前工作区为只读，因此没有运行会创建项目或数据文件的测试。

1. **高 — 检查进程可能在停止或超时后一直占住任务。** [server/quality.js:40](/Users/chenshizhong/projects/todos/app/server/quality.js:40) 只向进程组发送一次 `SIGTERM`，随后一直等待 `close`。若测试进程忽略该信号，或子进程继续持有 stdout/stderr，`runCheck` 就不会结束；停止、关闭和预算中止都无法释放 Runner 的运行槽。建议先发 `SIGTERM`，设置短暂宽限期后发 `SIGKILL`，并确保等待有最终期限、定时器和监听器得到清理。

2. **高 — Codex 的美元预算实际无法执行。** [server/runtimes.js:172](/Users/chenshizhong/projects/todos/app/server/runtimes.js:172) 为每次 Codex 调用固定返回 `costUsd: 0`；[server/runner.js:263](/Users/chenshizhong/projects/todos/app/server/runner.js:263) 只用累计的 `costUsd` 判断是否超额。选择 Codex 后，即使实际费用超过设置的上限，任务仍会继续。建议取得可核算的实际用量和费用；取得之前不要把美元上限显示为已受控。

3. **高 — 预算中止会覆盖用户刚执行的“停止”或“关闭”。** [server/runner.js:194](/Users/chenshizhong/projects/todos/app/server/runner.js:194) 优先检查 `ctrl.overBudget`。计时器先触发、用户随后在运行时退出前点击“关闭”时，`close()` 已将任务设为 `closed`，但异常处理最终又将其设为 `failed`。建议记录中止原因及用户操作的先后顺序，让明确的停止或关闭决定最终阶段。

4. **高 — diff 中的指令可以进入自动修复链。** [server/quality.js:90](/Users/chenshizhong/projects/todos/app/server/quality.js:90) 将未经信任的文件改动直接接到审查提示词后；[server/runner.js:341](/Users/chenshizhong/projects/todos/app/server/runner.js:341) 又按审查输出中的 `fix: "auto"` 自动启动有写权限的构建代理。例如，改动中的注释可诱导审查者生成一个要求修改无关文件的“高严重度问题”，该内容随后作为修复指令交给代理。只读审查运行时不能阻断这条路径。建议明确隔离 diff 为不可信数据，并在自动修复前依据真实文件及行号核验发现、限制可修改范围；无法可靠核验的发现交由用户决定。

5. **中 — 自动修复后展示的审查结论与最终代码不一致。** [server/runner.js:344](/Users/chenshizhong/projects/todos/app/server/runner.js:344) 修复代理返回后，代码立即把所有自动修复项标为 `fixed`；只重跑检查，不重新审查修复后的 diff。代理漏修、修错或引入新缺陷时，界面仍显示“已自动修复”。建议重新审查最终改动，或至少把这些项标为“已尝试修复、待确认”，不要仅凭代理返回值标记完成。

6. **中 — 检查超时仍可能被记录为通过。** [server/quality.js:45](/Users/chenshizhong/projects/todos/app/server/quality.js:45) 超时只追加文字并发送信号，而 [server/quality.js:59](/Users/chenshizhong/projects/todos/app/server/quality.js:59) 仍以退出码 `0` 判定成功。若脚本捕获 `SIGTERM` 后以 `0` 退出，一个未完成的检查会显示为通过。建议单独记录 `timedOut`，超时结果一律失败。

7. **中 — 运行时中止和失败的费用、时长没有可靠入账。** [server/runner.js:239](/Users/chenshizhong/projects/todos/app/server/runner.js:239) 仅在运行时成功返回后记录用量；预算计时器或用户停止导致的异常走 [server/runner.js:194](/Users/chenshizhong/projects/todos/app/server/runner.js:194) 分支，不记录该次运行。一个已运行数十分钟的付费调用可能在历史中完全缺失，预算提示也可能显示 `0` 分钟、`$0`。建议对每次已启动的调用在 `finally` 中记录至少实际耗时及中止状态，并尽可能采集部分用量；预算提示应使用本轮真实经过时间。

8. **中 — 非 Claude 的修复轮次丢失任务和项目记忆。** [server/runner.js:311](/Users/chenshizhong/projects/todos/app/server/runner.js:311) 和 [server/runner.js:344](/Users/chenshizhong/projects/todos/app/server/runner.js:344) 直接把检查输出或审查发现作为新提示词。Codex 每轮独立执行，这些提示没有原任务、批准的计划、用户补充要求或 `memoryBlock`；修复时可能违背刚保存的项目决定。建议复用完整任务上下文，并将检查输出和审查发现作为明确标注来源的附加材料。

9. **中 — 快速保存项目记忆会互相覆盖。** [web/src/api.ts:134](/Users/chenshizhong/projects/todos/app/web/src/api.ts:134) 从当前 `project.memory` 快照构造整个对象后发 `PATCH`；[web/src/TodoDrawer.tsx:301](/Users/chenshizhong/projects/todos/app/web/src/TodoDrawer.tsx:301) 的两个保存按钮可以在状态更新前连续点击。两次请求都基于旧快照，后到的请求覆盖先前新增的条目。MemoryEditor 的增删也有相同的整对象写入问题。建议提供服务端原子新增/删除记忆条目的操作，或用版本号处理并发冲突。

10. **中 — 已恢复的 Claude 会话收不到更新后的项目记忆。** [server/runner.js:388](/Users/chenshizhong/projects/todos/app/server/runner.js:388) 在有 `sessionId` 和新留言时提前返回，仅发送留言及“继续修改”的句子。用户在两轮之间新增或撤销项目决定后，下一轮 Claude 提示不会包含新的 `memoryBlock`。建议在恢复会话的提示词中同样附上当前项目记忆。