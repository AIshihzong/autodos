按严重程度排序，发现以下问题：

1. **高：群成员可以用文字命令合并所有待审核任务。** [server/feishu.js](/Users/chenshizhong/projects/todos/app/server/feishu.js:165) 的策略允许已绑定群内任何 `@机器人` 的成员发消息；[server/feishu.js](/Users/chenshizhong/projects/todos/app/server/feishu.js:241) 把消息交给 `chief.handle`。该函数的 `合并吧`、`lgtm` 等命令会处理**全局所有**处于 review 的任务，未校验发送者或话题（[server/chief.js](/Users/chenshizhong/projects/todos/app/server/chief.js:153)）。因此，非绑定者虽不能按“合并”按钮，仍可通过群消息触发合并。

2. **高：没有绑定群时，群白名单实际上不限制任何群。** [server/feishu.js](/Users/chenshizhong/projects/todos/app/server/feishu.js:165) 在 `chatId` 为空时传入 `groupAllowlist: []`。SDK 的策略实现只在白名单**非空**时检查群 ID。只要机器人出现在其他群，该群成员就能通过 `@机器人` 发需求；即使 [server/feishu.js](/Users/chenshizhong/projects/todos/app/server/feishu.js:193) 拒绝将那个群登记为绑定群，也挡不住消息进入。

3. **高：群话题里的普通回复不会进入任务。** [server/feishu.js](/Users/chenshizhong/projects/todos/app/server/feishu.js:167) 对群消息始终要求提及机器人；SDK 在派发消息前据 `mentionedBot` 过滤。用户按卡片提示在话题中“直接回复”而没有再次 `@机器人` 时，[server/feishu.js](/Users/chenshizhong/projects/todos/app/server/feishu.js:201) 根本收不到消息，无法继续或返工。

4. **高：解绑或重连可与正在建立的连接竞态。** [server/feishu.js](/Users/chenshizhong/projects/todos/app/server/feishu.js:129) 先断开旧连接，再异步创建并等待新连接；[server/feishu.js](/Users/chenshizhong/projects/todos/app/server/feishu.js:170) 的解绑没有使这个待完成的 `connect()` 失效。SDK 对尚未完成连接的 channel 调用 `disconnect()` 会直接返回。若此时解绑，原连接稍后仍可完成并把状态改回 `on`，留下使用旧密钥的活动连接；并发重连也可能让较早的连接覆盖较新的连接。

5. **中：同一群的相邻消息可能被合成一个需求并归到错误话题。** [server/feishu.js](/Users/chenshizhong/projects/todos/app/server/feishu.js:205) 用收到的 `messageId/rootId/threadId` 建立话题映射，但这里收到的是 SDK 默认按群、延迟约 600 毫秒批处理后的消息。SDK 将批内正文拼接，保留**最后一条**的 ID 和话题字段。两个成员接连发不同需求，或在不同话题接连回复时，前一条内容会被并入后一条对应的话题或任务。

6. **中：引用卡片时，任务查找没有限定当前话题。** [server/feishu.js](/Users/chenshizhong/projects/todos/app/server/feishu.js:207) 先识别当前话题，但 [server/feishu.js](/Users/chenshizhong/projects/todos/app/server/feishu.js:210) 在全部任务中按 `replyToMessageId` 找卡片，未检查 `quoted.topicId === topic.id`。若消息的话题字段与所引用卡片所属话题不同，反馈会写入另一话题的任务；完成后的引用也可能据此建立错误的返工任务。

7. **中：卡片按钮没有核对事件来自哪张卡片。** [server/feishu.js](/Users/chenshizhong/projects/todos/app/server/feishu.js:245) 只根据 `action.value.todo` 和操作者决定任务，没有比对事件的 `messageId`、`chatId` 与该任务保存的 `cardId`、话题群 ID。SDK 的 `CardActionEvent` 提供这两个字段。旧卡片或其他仍可触发回调的卡片只要携带该任务 ID，绑定者点击时就能操作当前处于相应阶段的任务。

8. **中：关闭自动启动后，新需求不会生成承诺的任务卡片。** [server/feishu.js](/Users/chenshizhong/projects/todos/app/server/feishu.js:46) 只在任务阶段变化时发送卡片；[server/chief.js](/Users/chenshizhong/projects/todos/app/server/chief.js:208) 创建任务后，仅在 `autoStart` 为真时调用 `runner.start`。关闭自动启动时任务停在 `todo`，没有阶段事件，因此飞书话题里不会出现该任务的卡片。

本次未发现 `appSecret` 经 `/api/state` 返回前端的路径；桌面打包配置包含 `server/`，且本地生成的 `server/vendor/lark.cjs` 可加载并导出所需的两个 SDK 函数。未修改文件。