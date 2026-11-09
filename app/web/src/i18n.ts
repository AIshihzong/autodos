import { createContext, useContext } from 'react';

const en = {
  workspace: 'Workspace', agents: 'Agents', projects: 'Projects', schedules: 'Schedules', usage: 'Usage', settings: 'Settings', search: 'Search',
  lead: 'Lead', leadSub: 'Tell the lead what you want; it files todos and assigns your agents.',
  askPlaceholder: 'What should the team do?', send: 'Send', newline: 'new line', thinking: 'Splitting the work…', clearChat: 'Clear conversation',
  leadEmpty: 'Describe a goal in plain words, for example “Add a dark mode toggle and fix the broken footer links”. The lead splits it into todos and starts them.',
  board: 'Board', chat: 'Chat',
  col_backlog: 'Backlog', col_progress: 'In progress', col_needs: 'Needs you', col_done: 'Done',
  empty_backlog: 'Nothing waiting to start', empty_progress: 'Nothing running', empty_needs: 'Nothing waiting on you', empty_done: 'Nothing finished yet',
  newTodo: 'New todo', filter: 'Filter', allProjects: 'All projects', noProject: 'No project',
  title: 'Title', description: 'Description', agent: 'Agent', project: 'Project', labels: 'Labels', create: 'Create', createStart: 'Create & start', cancel: 'Cancel', save: 'Save', delete: 'Delete',
  planFirst: 'Plan first', runNow: 'Run now', mode: 'Mode', autoBest: 'Auto (best installed)',
  ph_todo: 'To do', ph_queued: 'Queued', ph_planning: 'Planning', ph_confirm: 'Confirm', ph_building: 'Building', ph_review: 'Review', ph_done: 'Done', ph_failed: 'Failed', ph_closed: 'Closed',
  start: 'Start', confirm: 'Confirm plan', markDone: 'Done', doneNoMerge: 'Done without merging', stop: 'Stop', retry: 'Retry', close: 'Close todo', reopen: 'Reopen',
  replyPlaceholder: 'Reply to the agent… (asks for changes, or approves)', plan: 'Plan', changes: 'Changes', liveOutput: 'Working…', noMessages: 'No conversation yet. Start the todo, or write instructions below.',
  branch: 'Branch', runtime: 'Runtime',
  paletteHint: 'Search todos, or jump to a page', goTo: 'Go to', todos: 'Todos', noResults: 'No results',
  agentsSub: 'Each agent has a role, a runtime and a model. The lead assigns todos by role.', addAgent: 'Add agent', name: 'Name', role: 'Role', model: 'Model', modelHint: 'blank = runtime default', auto: 'Use default',
  projectsSub: 'A project is a folder on this machine. In a git repository every todo runs on its own branch and worktree, and Done merges it back.', addProject: 'Add project', folder: 'Folder path', gitRepo: 'git repository', plainFolder: 'plain folder', missingFolder: 'Folder not found',
  schedulesSub: 'A schedule files and starts a fresh todo every interval.', addSchedule: 'Add schedule', every: 'Every', minutes: 'minutes', next: 'Next run', enabled: 'Enabled', last: 'Last run',
  usageSub: 'Every agent turn, with time, tokens and cost as reported by the runtime.', runs: 'Runs', time: 'Agent time', tokens: 'Tokens', cost: 'Cost', byAgent: 'By agent', recent: 'Recent runs', success: 'Success rate', noRuns: 'No runs yet.',
  settingsSub: 'How todos run on this machine.', concurrency: 'Parallel todos', concurrencyHint: 'More todos than this wait in Queued.',
  defaultRuntime: 'Default runtime', leadRuntime: 'Lead runtime', permission: 'Claude Code permissions', permissionHint: 'acceptEdits lets agents edit files; bypassPermissions also lets them run any command.',
  worktrees: 'Isolated worktree per todo', autoStart: 'Start todos as soon as the lead files them', planFirstDefault: 'Plan first by default (stop at Confirm before changing files)',
  runtimes: 'Detected runtimes', rescan: 'Rescan', notInstalled: 'not installed', appearance: 'Appearance', theme: 'Theme', language: 'Language', light: 'Light', dark: 'Dark', system: 'System', data: 'Data folder',
  offline: 'Reconnecting to the server…', shortcuts: 'Shortcuts',
};
export type Dict = typeof en;

const zh: Dict = {
  workspace: '工作台', agents: '智能体', projects: '项目', schedules: '定时任务', usage: '用量', settings: '设置', search: '搜索',
  lead: '主管', leadSub: '告诉主管你想要什么，它会拆成任务并分派给智能体。',
  askPlaceholder: '想让团队做什么？', send: '发送', newline: '换行', thinking: '正在拆分任务…', clearChat: '清空对话',
  leadEmpty: '用大白话描述目标，例如“加一个深色模式开关，并修好页脚里失效的链接”。主管会拆成几个任务并开始执行。',
  board: '看板', chat: '对话',
  col_backlog: '待开始', col_progress: '进行中', col_needs: '等你处理', col_done: '已完成',
  empty_backlog: '没有待开始的任务', empty_progress: '没有正在运行的任务', empty_needs: '没有等你处理的事', empty_done: '还没有完成的任务',
  newTodo: '新建任务', filter: '筛选', allProjects: '全部项目', noProject: '无项目',
  title: '标题', description: '描述', agent: '智能体', project: '项目', labels: '标签', create: '创建', createStart: '创建并开始', cancel: '取消', save: '保存', delete: '删除',
  planFirst: '先出计划', runNow: '直接执行', mode: '方式', autoBest: '自动（选已安装的最佳项）',
  ph_todo: '待办', ph_queued: '排队中', ph_planning: '规划中', ph_confirm: '待确认', ph_building: '执行中', ph_review: '待审核', ph_done: '已完成', ph_failed: '失败', ph_closed: '已关闭',
  start: '开始', confirm: '确认计划', markDone: '完成', doneNoMerge: '完成但不合并', stop: '停止', retry: '重试', close: '关闭任务', reopen: '重新打开',
  replyPlaceholder: '回复智能体…（提修改，或表示同意）', plan: '计划', changes: '改动', liveOutput: '正在处理…', noMessages: '还没有对话。开始这个任务，或在下面写下要求。',
  branch: '分支', runtime: '运行时',
  paletteHint: '搜索任务，或跳转到页面', goTo: '跳转', todos: '任务', noResults: '没有结果',
  agentsSub: '每个智能体有自己的角色、运行时和模型。主管按角色分派任务。', addAgent: '添加智能体', name: '名称', role: '角色', model: '模型', modelHint: '留空 = 运行时默认', auto: '使用默认',
  projectsSub: '项目是这台电脑上的一个文件夹。若是 git 仓库，每个任务都在自己的分支和 worktree 里运行，完成时合并回来。', addProject: '添加项目', folder: '文件夹路径', gitRepo: 'git 仓库', plainFolder: '普通文件夹', missingFolder: '找不到该文件夹',
  schedulesSub: '定时任务会按间隔新建并启动一个任务。', addSchedule: '添加定时任务', every: '每隔', minutes: '分钟', next: '下次运行', enabled: '启用', last: '上次运行',
  usageSub: '每一轮智能体运行的耗时、token 和费用（以运行时上报为准）。', runs: '运行次数', time: '智能体耗时', tokens: 'Token', cost: '费用', byAgent: '按智能体', recent: '最近运行', success: '成功率', noRuns: '还没有运行记录。',
  settingsSub: '任务在这台电脑上如何运行。', concurrency: '并行任务数', concurrencyHint: '超出的任务会排队等待。',
  defaultRuntime: '默认运行时', leadRuntime: '主管运行时', permission: 'Claude Code 权限', permissionHint: 'acceptEdits 允许改文件；bypassPermissions 还允许执行任意命令。',
  worktrees: '每个任务使用独立 worktree', autoStart: '主管建好任务后立即开始', planFirstDefault: '默认先出计划（改文件前停在“待确认”）',
  runtimes: '检测到的运行时', rescan: '重新检测', notInstalled: '未安装', appearance: '外观', theme: '主题', language: '语言', light: '浅色', dark: '深色', system: '跟随系统', data: '数据目录',
  offline: '正在重新连接服务器…', shortcuts: '快捷键',
};

export const dicts = { en, zh };
export type Lang = keyof typeof dicts;
export const LangContext = createContext<Lang>('en');
export const useT = () => dicts[useContext(LangContext)];
export const useLang = () => useContext(LangContext);
