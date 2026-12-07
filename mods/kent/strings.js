// Every word the sidebar shows, in one place. `tr` reads the language from the
// shared kent.lang ("en" or "zh"); a key missing from a translation falls back to
// English, so a half-finished table shows a sentence and never a key.

import { shared, setShared } from "herdr";

const EN = {
  spaces: "Spaces",
  agentsWaitingOne: "1 agent waiting on you",
  agentsWaiting: "{n} agents waiting on you",
  windowTitleNeedsYou: "Kent · {n} need you",

  filterSpaces: "Filter spaces",
  closeFilter: "Close filter",
  newGroup: "New group",
  newSpace: "New space",
  creatingSpace: "Creating a space…",
  updateTip: "Kent {version} is out{notes}. Click to update.",
  bootstrapChip: "↻ updater",
  bootstrapChipTip: "Kent's updater needs one manual reinstall. Click for the command.",

  undo: "Undo",
  undoTip: "Take it back (ctrl-z)",
  dismiss: "Dismiss",
  forgotFolder: "Forgot {name}.",
  deletedGroup: "Deleted “{name}”.",
  replacedGroups: "Replaced this machine's groups.",

  onboardTitle: "Group your spaces",
  onboardBody: "Right-click a space to put it in a group, or drag it onto one. Click a group header to fold it.",
  dontShowAgain: "Don't show again",

  defaultGroup: "default",
  newSpaceIn: "New space in {name}",
  countBlocked: "{n} blocked",
  countDone: "{n} done",
  countWorking: "{n} working",

  parked: "Parked",
  parkedTip: "Closed spaces keep their folder here; click one to reopen it.",
  forgetFolder: "Forget this folder",
  reopenFailed: "Couldn't reopen {name} — is the folder still there?",

  agentsHereOne: "1 agent here",
  agentsHere: "{n} agents here",
  openAgentOn: "Open {name} on {machine}",

  thisComputer: "This computer",
  needsLoginRun: "needs a login: run",
  needsLoginTip: "{machine} needs a login: run {command}. Click for Copy.",
  machineStateTip: "{machine} · {state}",
  connected: "connected",
  agentsStopTip: "Agents stop when you disconnect. Click for the fix.",
  rebuilt: "rebuilt ·",
  rebuiltTip: "This machine was rebuilt or replaced. Click to connect to the new one.",
  connecting: "Connecting…",
  connect: "Connect",
  loading: "Loading…",
  creating: "Creating…",
  newSpaceThere: "New space there",
  newSpaceOn: "New space on {machine}",
  copy: "Copy",
  copied: "Copied",
  rowsInView: "The rows in view are on {machine}. Click for its header.",

  menuNewSpaceInGroup: "New space in group",
  menuFold: "Fold group",
  menuUnfold: "Unfold group",
  menuRenameGroup: "Rename group…",
  menuDeleteGroup: "Delete group",
  menuMoveUp: "Move up",
  menuMoveDown: "Move down",
  menuOpen: "Open",
  menuRename: "Rename",
  menuNewWorktree: "New worktree",
  menuOpenWorktree: "Open worktree",
  menuRemoveWorktree: "Remove worktree",
  menuMoveToDefault: "Move to default",
  menuMoveTo: "Move to {name}",
  menuGroupThis: "Group this space…",
  menuCloseSpace: "Close space",
  groupGone: "This group is gone.",

  promptRenameGroup: "Rename group",
  promptName: "Name",
  groupNamePlaceholder: "Group name",
  groupExists: "A group named “{name}” already exists",
  cancel: "Cancel",
  create: "Create",
  rename: "Rename",

  goToSpace: "Go to space",
  noMatchingSpaces: "No matching spaces",

  openProjectTemplate: "Open project template",
  noTemplates: "No project templates found in kent.projects.json.",
  readTemplatesFailed: "Couldn't read project templates: {error}",

  importTitle: "Import Kent groups?",
  importSummary: "{groups} groups · {matched}/{entries} spaces matched · {projects} Parked",
  importUnmatched: "{n} spaces have no current folder/name match and will be skipped.",
  merge: "Merge",
  replace: "Replace",
  importQueued: "Import queued.",
  importSkipped: "{n} skipped: {names}",
  exportedTitle: "Kent groups exported",
  exportedBody: "{n} groups written to {path}",
  exportFailed: "Couldn't export groups: {error}",
  importFailed: "Couldn't import groups: {error}",
  importFailedTitle: "Kent import failed",
  mergedTitle: "Kent groups merged",
  replacedTitle: "Kent groups replaced",
  createSpaceFailed: "Couldn't create the new space.",

  bootstrapTitle: "Kent's updater needs one reinstall",
  bootstrapBodyVersion: "Kent {version} ships a newer updater than the one installed here, and an updater cannot replace itself.",
  bootstrapBody: "A newer updater is available, and an updater cannot replace itself.",
  bootstrapHow: "Run this once in a terminal; from then on updates install on their own. If you already have a checkout, run scripts/install.sh from it instead.",
  close: "Close",
};

const ZH = {
  spaces: "空间",
  agentsWaitingOne: "1 个 agent 在等你",
  agentsWaiting: "{n} 个 agent 在等你",
  windowTitleNeedsYou: "Kent · {n} 个需要你",

  filterSpaces: "筛选空间",
  closeFilter: "关闭筛选",
  newGroup: "新建分组",
  newSpace: "新建空间",
  creatingSpace: "正在创建空间…",
  updateTip: "Kent {version} 已发布{notes}，点击更新。",
  bootstrapChip: "↻ 更新器",
  bootstrapChipTip: "Kent 的更新器需要手动重装一次。点击查看命令。",

  undo: "撤销",
  undoTip: "撤销（ctrl-z）",
  dismiss: "忽略",
  forgotFolder: "已忘记 {name}。",
  deletedGroup: "已删除“{name}”。",
  replacedGroups: "已替换本机的分组。",

  onboardTitle: "给空间分组",
  onboardBody: "右键点击空间可把它放进分组，也可以直接拖到分组上。点击分组标题可折叠。",
  dontShowAgain: "不再提示",

  defaultGroup: "默认",
  newSpaceIn: "在 {name} 中新建空间",
  countBlocked: "{n} 个已阻塞",
  countDone: "{n} 个已完成",
  countWorking: "{n} 个进行中",

  parked: "已停放",
  parkedTip: "关闭的空间会在这里保留它的文件夹；点击即可重新打开。",
  forgetFolder: "忘记这个文件夹",
  reopenFailed: "无法重新打开 {name} —— 文件夹还在吗？",

  agentsHereOne: "这里有 1 个 agent",
  agentsHere: "这里有 {n} 个 agent",
  openAgentOn: "打开 {machine} 上的 {name}",

  thisComputer: "本机",
  needsLoginRun: "需要登录，请运行",
  needsLoginTip: "{machine} 需要登录：运行 {command}。点击复制。",
  machineStateTip: "{machine} · {state}",
  connected: "已连接",
  agentsStopTip: "断开连接后 agent 会停止。点击查看解决办法。",
  rebuilt: "已重建 ·",
  rebuiltTip: "这台机器已重建或更换。点击连接到新的机器。",
  connecting: "正在连接…",
  connect: "连接",
  loading: "加载中…",
  creating: "创建中…",
  newSpaceThere: "在那里新建空间",
  newSpaceOn: "在 {machine} 上新建空间",
  copy: "复制",
  copied: "已复制",
  rowsInView: "当前显示的是 {machine} 的行。点击查看它的标题。",

  menuNewSpaceInGroup: "在分组中新建空间",
  menuFold: "折叠分组",
  menuUnfold: "展开分组",
  menuRenameGroup: "重命名分组…",
  menuDeleteGroup: "删除分组",
  menuMoveUp: "上移",
  menuMoveDown: "下移",
  menuOpen: "打开",
  menuRename: "重命名",
  menuNewWorktree: "新建 worktree",
  menuOpenWorktree: "打开 worktree",
  menuRemoveWorktree: "移除 worktree",
  menuMoveToDefault: "移到默认分组",
  menuMoveTo: "移到 {name}",
  menuGroupThis: "为这个空间新建分组…",
  menuCloseSpace: "关闭空间",
  groupGone: "这个分组已经不存在了。",

  promptRenameGroup: "重命名分组",
  promptName: "名称",
  groupNamePlaceholder: "分组名称",
  groupExists: "已存在名为“{name}”的分组",
  cancel: "取消",
  create: "创建",
  rename: "重命名",

  goToSpace: "跳转到空间",
  noMatchingSpaces: "没有匹配的空间",

  openProjectTemplate: "打开项目模板",
  noTemplates: "在 kent.projects.json 中没有找到项目模板。",
  readTemplatesFailed: "无法读取项目模板：{error}",

  importTitle: "导入 Kent 分组？",
  importSummary: "{groups} 个分组 · 已匹配 {matched}/{entries} 个空间 · {projects} 个已停放",
  importUnmatched: "{n} 个空间没有匹配的文件夹或名称，将被跳过。",
  merge: "合并",
  replace: "替换",
  importQueued: "导入已排队。",
  importSkipped: "已跳过 {n} 个：{names}",
  exportedTitle: "Kent 分组已导出",
  exportedBody: "已将 {n} 个分组写入 {path}",
  exportFailed: "无法导出分组：{error}",
  importFailed: "无法导入分组：{error}",
  importFailedTitle: "Kent 导入失败",
  mergedTitle: "Kent 分组已合并",
  replacedTitle: "Kent 分组已替换",
  createSpaceFailed: "无法创建新空间。",

  bootstrapTitle: "Kent 的更新器需要重装一次",
  bootstrapBodyVersion: "Kent {version} 附带了比本机更新的更新器，而更新器无法替换自己。",
  bootstrapBody: "有更新的更新器可用，而更新器无法替换自己。",
  bootstrapHow: "在终端里运行一次；之后更新会自行安装。如果你已经有仓库副本，直接在其中运行 scripts/install.sh。",
  close: "关闭",
};

const TABLES = { en: EN, zh: ZH };

export function lang() {
  return shared("kent.lang") === "zh" ? "zh" : "en";
}

export function setLang(next) {
  setShared("kent.lang", next === "zh" ? "zh" : "en");
  return lang();
}

export function tr(key, params = null) {
  const table = TABLES[lang()] ?? EN;
  const template = table[key] ?? EN[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name) => (
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole
  ));
}
