# Kent 项目审查记录

基线：`e491acc`（main），Herdr 0.1.18 / herdr-core 0.1.22。审查范围：全部 mod 源码、layout、安装/校验/测试脚本、文档。
本文沉淀审查结论与处理结果，为后续开发提供线索。行号以当前工作区为准。

**状态：两轮审查发现的问题已全部处理。** 第一轮修复 default 组折叠 bug；第二轮处理全部待审阅项（下文逐条记录改法）。所有校验通过：`check.py`（含三个 mod 的 `herdr-app check`）、`build-manifest.py --check`、`test-group-sync.js`（含 `--core` 真实 core 集成）、`test-update.js`。

## 一、新建 space 路径

### 1. default 组折叠状态丢失（产品 bug，第一轮已修复）

- **位置**：`mods/kent/main.js` `defaultGroupFor()`。
- **根因**：`defaultFolded` 有两种形状——`machineStore(m).data` 里是布尔值，`readStore()` 聚合视图里是按机器名为键的对象。原实现只按对象形状读取，传入每机器数据时 `folded` 永远是 `false`。
- **影响**：default 组折叠时，顶部 **New space**（active 未归组时）、机器头 `+`、空态行、Parked 重开（原组已删）新建的 space 留在折叠组里看不见，也不自动展开。
- **修复**：兼容两种形状。回归测试 `testDefaultGroupFoldedShapes`（已验证旧代码上失败）。

### 2. 创建过程无视觉反馈（已处理）

- 新增 `creatingFor(machine, group)`：汇总在途请求（`this.creating`）与排队请求（`this.newSpaceRequests`）。
- 四处入口在途时把 `+` 换成 spinner（复用折叠组 working 计数的 `spinner.svg` + `.spin(900)` 样式）：组头 `+`（按组匹配）、机器头 `+` 与空态行（按 default 匹配）、顶部按钮（按 active 机器上任意创建匹配）。
- `newSpaceInGroup` 对"同一目标的普通点击"去重：在途时直接忽略；带 folder/name 的请求（Parked 重开）视为有意新建，始终入队。`newSpaceHere` 则在该机器有任何创建在途时忽略。
- worker 开始/结束与入队时 `cx.notify()`，spinner 即时出现/消失。

### 3. 非 Parked 路径失败静默（已处理）

- `createSpaceInGroup` 超时未找到新 space 时统一弹 notice：`request.notice ?? "Couldn't create the new space."`。Parked 保留原有的针对性文案。

### 4. `createdSpace` 可能认领其他客户端的 space（已处理）

- 签名改为 `createdSpace(before, request)`：给定 folder 时先按 `normPath` 匹配 folder（容忍尾斜杠），其次按 name 匹配，最后才回退"active 的新 space / 最后一个"。Parked 重开（folder+name 已知）不再可能拿错。

### 5. 落位只处理单方向（已处理）

- `dest` 计算与 `moveInDefault` 统一：`adj = made < target ? target - 1 : target; dest = adj + 2`，两个方向都正确；已相邻时仍跳过 move。

### 6. 直发路径不经串行队列（已处理）

- 删除 `newSpaceInGroup` 的直发分支，所有创建统一走 worker 队列，行为一致且都受 `beginSpaceCreation` 的 prune 保护。
- 顺带消除一处空操作：default 组创建不再 enqueue assign intent（新 space 必不在任何组，assign 是 no-op，原来会多一次 docGet 往返）；组内落位仍由 `space.move` 完成。

## 二、更新器 / 更新检查

### 7. semver 助手重复且注释失实（已处理）

- 采用"逐字副本 + 机器校验"方案：`core.js` 与 `update-check.js` 用成对标记注释包裹同一份 version helpers 块（`// --- shared version helpers ... ---` / `// --- end shared version helpers ---`）。
- `core.js` 的 `compareVersions` 改为块内普通函数 + 块后 `export { compareVersions };`；`test-update.js` 的 `stripExports` 同步支持该导出形式。
- `check.py` 新增 `check_version_helpers()`：提取两个标记块逐字比较，漂移即失败（已做负向验证）。`core.js` 头注释改为如实描述"mod 各自加载，副本由 check.py 保持一致"。

### 8. 侧栏更新检查无超时（已处理）

- `update-check.js` 引入与 `updater.js` 相同的 `withTimeout`（15s，`Promise.race`；mod shell 的 fetch 不接受 AbortSignal，超时函数由视图的 `cx.timer` 提供）。
- `checkKentUpdate(timeout = null)` 贯穿 `remoteManifest`/`getText`/commit 查询；`main.js` 的六小时检查传入 `(ms) => new Promise(r => cx.timer.after(ms, r))`。网络挂起现在 15s 后落入 error 状态，不再永久 pending。

## 三、代码质量

### 9. `gitTail` 变量遮蔽（已处理）

- 局部 `where` 改名 `tail`，不再遮蔽模块级 `where(s, ps)` 助手。

### 10. `readProjects` 每帧重复 parse（已处理）

- raw 字符串键控缓存：`localStorage.getItem` 每次仍读（廉价），仅当文本变化才 `JSON.parse`；`writeProjects` 写入后同步缓存。
- `writeProjectCache` 改为先浅拷贝再修改，杜绝"写失败但缓存已被原地改动"的不一致。返回的缓存对象约定不可原地修改（注释已写明）。

## 四、测试覆盖（已补齐创建路径）

`testSpaceCreationPaths`（`scripts/test-group-sync.js`）覆盖：

- 折叠 default 经队列创建后自动展开（机器头 `+` 路径）；
- 在途时普通点击去重、folder 请求仍入队；
- `createdSpace` 的 folder/name/active 三级识别；
- 锚点落位双向 + 已相邻不动（三个用例）；
- 失败通用 notice 与自定义 notice；
- 折叠命名组：assign 入组 + 自动展开（落到 core 文档断言）；
- Parked 重开：folder/name 传参、回原组、抽屉条目移除；
- 顶部按钮：折叠 default 展开、落在 active 下方、机器忙时忽略。

harness 配套改动：`loadKent` 支持 `runImpl`（捕获 `space.new`/`space.move` 并模拟新 space 出现的位置）；导出块补 `defaultGroupFor`。

**仍存在的已知限制**：渲染层行为（组头计数、tooltip、拖拽落点、spinner 的实际绘制）在 harness 里无法断言（UI builder 直接 throw），仍需真窗口手工/HID 验证——RECIPE "Watch out" 已说明。本轮的 spinner/去重 UI 建议做一次真窗口确认。

## 五、已核实无问题（避免重复审查）

- **kent-agents `title()` 的守卫不是死代码**：`l?.terminal ?? l?.address` 对两种入参都正确——`PaneInfo.terminal` 是地址字符串（mod pane 为 null），`AgentInfo` 没有 `.terminal`、回退 `.address`。
- **`closeToNeighbor`**：prevSeen/prevOrderAll 快照选择 + 300ms 后存在性/非 active 复查，边界完备。
- **更新器主体**（kent-updater）：哈希+大小双校验、临时 home 预检、备份、失败回滚、版本标记最后写，逻辑健全。
- **install.sh / check.py / build-manifest.py / CI**：相互一致；check.py 用一次性 home/core 隔离校验。
- **icon-chip / icon-metrics 副本**：两个 mod 间字节一致。
- **文档**：README.md / README.zh-CN.md / RECIPE.md 描述一致（本轮已同步新增的 spinner/去重/notice 行为）；SPEC.md 为历史文档。

## 六、发版注意事项

- 本轮改动涉及 manifest 管理的 `mods/kent/main.js` 与 `mods/kent/update-check.js`，哈希已重新生成，CI `--check` 通过。`mods/kent-updater/core.js` 是引导器的一部分，不在 manifest 内，随安装脚本分发。
- **已发版 1.3.1**（本轮修复随该版本推送）。已安装客户端最迟 6 小时内的只读检查会看到提示，点开后在 kent-updater 窗口手动确认安装。发版命令留档：
  ```sh
  python3 scripts/build-manifest.py --version 1.3.1 --notes "Fix folded-default creation; creation spinner, dedup and failure notices; update-check timeout"
  ```
- 注意：`core.js` 的导出形式变了（`export { compareVersions }`），但引导器不参与自更新，已安装的旧引导器不受影响；新装/手动复制时三个 mod 一起更新即可。