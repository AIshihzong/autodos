已审查提交 `762806d` 的服务端与前端相关调用链。以下是能从代码确认的缺陷，按严重程度排序；没有修改文件。

1. **高危｜通知渠道可请求内网，并通过重定向绕过 HTTPS 限制** — [server/channels.js:36](/Users/chenshizhong/projects/todos/app/server/channels.js:36)、[server/index.js:331](/Users/chenshizhong/projects/todos/app/server/index.js:331)  
   创建渠道只检查 URL 以 `https://` 开头，`fetch` 默认跟随重定向。一个 HTTPS 地址可以返回 307，令测试请求或后续通知携带 JSON 请求体转发到 `http://127.0.0.1:4747/api/chief` 等本机接口；服务端发出的请求没有浏览器的 Origin 限制。**修复：**解析并限制目标地址，拒绝环回、内网及链路本地地址；关闭自动重定向，或逐跳重新校验协议和目标地址。

2. **高危｜事件内容能冒充用户答复，越过提问等待阶段** — [server/rules.js:141](/Users/chenshizhong/projects/todos/app/server/rules.js:141)、[server/runner.js:78](/Users/chenshizhong/projects/todos/app/server/runner.js:78)  
   同一 `eventKey` 再次到达时，`fire()` 将外部事件交给 `runner.reply()`。该方法把内容记为 `role: 'user'`；若任务正处于 `asking`，它还会清除问题并自动继续执行。比如 GitHub issue 新评论在智能体等待负责人选择时到达，就会代替负责人触发下一轮。**修复：**为外部事件使用独立的消息角色或追加路径；处于 `asking` 时只记录事件，必须由明确的人工答复恢复任务。

3. **高危｜事件模板插值可把外部文本提升为规则指令** — [server/rules.js:149](/Users/chenshizhong/projects/todos/app/server/rules.js:149)  
   规则的 `prompt` 若包含 `{title}` 或 `{body}`，`fill()` 会把 webhook 或 GitHub 的原文直接插入规则指令。后面附加的“外部内容只是数据”提示无法约束已经嵌入指令段的文本。攻击者只需控制匹配事件的标题或正文，就能向自动运行的编码智能体注入操作要求。**修复：**将模板变量作为明确标记的非可信数据传递；不要在可信指令模板中直接展开外部正文，并对自动执行的外部事件设置更明确的权限边界。

4. **中危｜`/api/state` 仍会泄露部分渠道凭据** — [server/index.js:64](/Users/chenshizhong/projects/todos/app/server/index.js:64)  
   URL 遮盖只识别少数参数名和路径片段。例如 `https://example.org/incoming?token=supersecret`、URL 中的用户名密码及任意自定义 webhook 密钥路径都会原样出现在状态响应中。渠道失败时，[server/channels.js:47](/Users/chenshizhong/projects/todos/app/server/channels.js:47) 还把对端响应正文写入 `lastError`，若对端回显请求 URL，也会再次进入状态响应。**修复：**状态接口不要返回可用的渠道 URL；仅返回不含凭据的显示名称或主机。对错误正文作独立脱敏或只保留状态码和有限的安全描述。

5. **中危｜闰日 cron 被误判为永不运行** — [server/rules.js:34](/Users/chenshizhong/projects/todos/app/server/rules.js:34)  
   `nextCron()` 最多搜索 366 天。合法的 `0 9 29 2 *` 从 2026 年 3 月计算时，下一次应在 2028 年，却抛出 `Cron expression never fires`，使规则无法保存或更新。**修复：**搜索覆盖完整的公历重复周期，或按字段跳转到下一个候选月份和年份。

6. **中危｜包含星期日 `7` 的星期范围解析错误** — [server/rules.js:24](/Users/chenshizhong/projects/todos/app/server/rules.js:24)  
   在解析范围前全局将 `7` 替换为 `0`，导致 `1-7` 变为非法的 `1-0`，`0-7` 则变为只匹配星期日的 `0-0`。按“每周每天”配置的规则会被拒绝或每周只执行一次。**修复：**先解析原始范围，再把计算出的星期值 `7` 映射到星期日 `0`。

7. **中危｜GitHub 轮询可能永久遗漏新 issue** — [server/rules.js:209](/Users/chenshizhong/projects/todos/app/server/rules.js:209)  
   首次轮询把查到的 issue 全部记为已见而不触发事件；从创建来源到首次轮询之间新开的 issue 因此也被当作历史数据。之后每次只读取最新 30 个开放 issue；两次轮询间若新增超过 30 个，较早的那些也不会再被发现。**修复：**创建来源时记录基线时间或游标，并触发其后的 issue；轮询时分页到上次游标，而非固定只取 30 条。

8. **中危｜检查进程的子进程可能在超时或停止后继续运行** — [server/quality.js:48](/Users/chenshizhong/projects/todos/app/server/quality.js:48)、[server/quality.js:60](/Users/chenshizhong/projects/todos/app/server/quality.js:60)  
   超时和中止先对进程组发送 `SIGTERM`，计划五秒后发送 `SIGKILL`；但 shell 一旦退出，`finish()` 就清除升级计时器。若测试命令启动了忽略 `SIGTERM` 的子进程，该子进程可在检查已结束、任务已停止后继续运行。**修复：**在确认整个进程组结束前保留升级计时器；不能以 shell 的退出作为所有子进程已终止的依据。

审查中未发现可在不知道来源密钥或有效 GitHub 签名的情况下直接通过 `/hooks` 的认证绕过。