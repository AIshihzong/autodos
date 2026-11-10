以下是对 `780699d..HEAD` 的代码审查结果，按严重程度排序。仅列可由改动和现有行为确认的问题；未修改文件。

1. **高｜成员自动保存可能把较新的编辑覆盖掉。** [team-settings.tsx](/Users/chenshizhong/projects/todos/app/web/src/team-settings.tsx:42) 每次保存都提交整个 `agent` 对象。用户修改角色后，第一次请求已经发出，再修改模型或机器；若第一次请求最后到达，服务端的 `Object.assign` 会用旧对象覆盖后一次修改。关闭面板也不会取消尚未触发的计时器。建议只提交本次改动的字段，并将保存请求串行化；关闭或切换成员时明确处理待保存内容和计时器。

2. **高｜手机上无法删除机器。** [styles.css](/Users/chenshizhong/projects/todos/app/web/src/styles.css:567) 在 760px 以下将所有 `.tl-machine` 隐藏，而机器行的删除按钮只存在于这一列（[team-settings.tsx](/Users/chenshizhong/projects/todos/app/web/src/team-settings.tsx:204)）。375px 屏幕上用户添加机器后，没有删除入口。建议为机器行保留操作列，或提供移动端操作菜单。

3. **高｜新建任务丢失标签功能。** [Board.tsx](/Users/chenshizhong/projects/todos/app/web/src/Board.tsx:171) 新表单不再包含原有的标签输入，提交时也不传 `labels`（第 186 行）。因此用户无法在创建时添加标签；看板的标签搜索仍在使用这些数据。建议恢复标签输入，并随创建请求提交解析后的标签数组。

4. **中｜规则编辑页可能继续显示上一个规则的内容。** [pages.tsx](/Users/chenshizhong/projects/todos/app/web/src/pages.tsx:361) `RuleSheet` 只在挂载时以 `rule` 初始化状态；[第 645 行](/Users/chenshizhong/projects/todos/app/web/src/pages.tsx:645) 渲染时没有按规则 ID 设置 `key`。面板打开期间若列表更新或编辑对象变更，本地表单不会同步，保存可能提交旧内容。建议按 `rule.id` 重建面板，或在规则身份变化时重置表单，并避免实时更新覆盖未保存编辑。

5. **中｜弹层没有把键盘焦点限制在当前对话框内。** [ui.tsx](/Users/chenshizhong/projects/todos/app/web/src/ui.tsx:75)、[team-settings.tsx](/Users/chenshizhong/projects/todos/app/web/src/team-settings.tsx:48) 和 [Board.tsx](/Users/chenshizhong/projects/todos/app/web/src/Board.tsx:196) 只处理 Escape 或遮罩点击；打开成员／规则面板及新建任务框后，Tab 仍可进入背后的页面、聊天按钮或其他弹层，关闭后也不恢复触发按钮的焦点。建议统一使用带焦点约束及焦点恢复的对话框实现，并给面板设置 `aria-modal="true"`。

6. **中｜手机上的使用量明细隐藏了 Token 和费用。** [styles.css](/Users/chenshizhong/projects/todos/app/web/src/styles.css:633) 在 760px 以下直接隐藏 `.usage-nums` 的第三、四列，包括“按智能体”和“最近运行”的 Token、费用数据。375px 用户无法查看这两项，且没有其他入口。建议让明细横向滚动，或在窄屏把四项排为两行。

7. **中｜新增的输入框失去可见键盘焦点。** [styles.css](/Users/chenshizhong/projects/todos/app/web/src/styles.css:640) 对 `.compose-title`、`.compose-desc`、`.title-input` 等强制 `outline: none !important`；其中标题和描述还清除了边框及阴影。键盘用户在新建任务或编辑抽屉标题时难以判断当前焦点。建议用明确的 `:focus-visible` 边框、背景或轮廓替代被移除的默认焦点样式。

8. **低｜新界面仍有未翻译的英文标签。** [ui.tsx](/Users/chenshizhong/projects/todos/app/web/src/ui.tsx:87) 的面板关闭按钮，以及 [TodoDrawer.tsx](/Users/chenshizhong/projects/todos/app/web/src/TodoDrawer.tsx:353) 的抽屉关闭按钮，均使用固定 `aria-label="Close"`。中文界面的屏幕阅读器会读出英文。建议使用已有的关闭翻译键；面板按钮可使用 `t.closeSheet`。

本次是静态审查，未运行浏览器尺寸或屏幕阅读器测试；有关 375px 的结论基于明确的媒体查询和组件结构。