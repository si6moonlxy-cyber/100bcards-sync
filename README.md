# 1000亿分之一 · 存档互通

一个浏览器用户脚本，用来在**电脑和手机之间同步 [100bcards.com](https://100bcards.com/)（1000亿分之一）的游戏进度**。

游戏本身没有账号系统，进度只存在当前浏览器的本地存储里。Firefox 自带的「同步」不会同步网站数据，所以换设备后进度不会跟着走。这个项目负责把存档搬过去：

- **手动模式（零配置）**：一键导出存档 JSON → 另一端导入；
- **云同步模式（可选）**：把存档存进你自己的**私有 GitHub Gist**，电脑改完手机自动拉取，反过来也一样。

不修改游戏逻辑、不改卡牌数值，只搬运 `localStorage` 里的那份存档。

> 非官方项目，与游戏作者无关。使用前建议先自己备份存档。

---

## 一、先回答：能互通吗？

能，但**不是自动的**。

| 问题 | 结论 |
| --- | --- |
| 游戏有账号 / 云存档吗？ | 没有。进度、图鉴、卡包、语言设置都在当前浏览器的 `localStorage`，键名 `human-archive-pixel-2` |
| Firefox 账号同步能带过去吗？ | **不能**。Firefox Sync 只同步书签、密码、历史、标签页、扩展和部分设置，不同步某个网站自己的 `localStorage` / IndexedDB |
| 换个浏览器 / 换台设备会怎样？ | 是一份全新的存档，从头开始 |
| 怎么互通？ | 把存档导出成 JSON，在另一端导入；或者用这个脚本的 Gist 同步 |

所以「数据互通」＝**导出 + 导入**。本项目把这两步做成按钮，并额外提供可选的自动云同步。

---

## 二、功能

- 一键导出存档文件（`.json`）或复制到剪贴板；
- 导入文件 / 粘贴 JSON，导入前显示「本机 vs 导入」对比，并自动备份本机存档（保留最近 3 份）；
- 可选 GitHub Gist 同步：
  - 自动上传本机改动（改动后约 6 秒）；
  - 检测到云端更新时提示「载入并刷新」，也可开启「自动拉取并刷新」；
  - 三路比较保护：本机和云端都改过时弹冲突提示，不会静默覆盖；
  - 首次上传自动创建 secret Gist，之后只更新同一个文件；
- 纯本地判断，除了 `api.github.com` 不请求任何第三方；
- 兼容游戏原始存档 JSON，也可以拿来当普通备份工具。

---

## 三、安装

### 1. 安装用户脚本管理器

- 电脑 Firefox：安装 [Tampermonkey](https://www.tampermonkey.net/)（或 Violentmonkey）；
- 手机 Firefox：需要 **Firefox 120 及以上**，在附加组件里安装 Tampermonkey（Violentmonkey 需要 121+）。

### 2. 安装脚本

任选一种：

- 打开仓库里的 [`userscript/100bcards-sync.user.js`](userscript/100bcards-sync.user.js)，Tampermonkey 会弹出安装页；
- 或先下载文件，再在 Tampermonkey 的「管理面板 → 实用工具 → 从文件导入」安装。

发布到 GitHub 后，安装链接形如：

```text
https://raw.githubusercontent.com/<你的用户名>/100bcards-sync/main/userscript/100bcards-sync.user.js
```

### 3. 打开游戏

访问 <https://100bcards.com/>，左下角会出现「存档同步」按钮。点开就是面板。

> 手机上按钮在左下角、游戏底部导航上方；面板可以滚动。

---

## 四、用法

### 方案 A：手动搬（不配置任何东西）

适合偶尔换设备、或者不想碰 GitHub Token。

1. 旧设备打开游戏 → 「存档同步」→ **导出文件**（或 **复制 JSON**）；
2. 把文件传到另一台设备（微信文件传输助手 / 网盘 / 数据线都行）；
3. 新设备打开游戏 → **导入文件**（或 **粘贴导入**）；
4. 确认对比信息 → 页面刷新，进度就过来了。

导入会覆盖当前进度，但会先在本机 `localStorage` 里留一份备份；刷新前不要关游戏标签页。

### 方案 B：GitHub Gist 云同步

1. 打开 <https://github.com/settings/tokens/new?scopes=gist&description=100bcards-sync>，生成一个 **classic token**，只勾 `gist` 权限；
2. 在手机游戏面板里粘贴 Token → **保存 Token** → 点 **上传到云端**（首次会自动创建一个 secret Gist，Gist ID 会显示在输入框里）；
3. 在电脑上装好脚本，填同一个 Token 和这个 **Gist ID** → 点 **从云端载入**；
4. 之后：
   - 保持「自动上传」勾选，玩完几秒后自动写回云端；
   - 想在另一台设备接着玩时，点 **从云端载入**，或勾选「自动拉取并刷新」；
   - 面板会显示「有未同步改动 / 与云端一致」。

**首次同步建议**：先用存档比较完整的那台设备「上传到云端」，另一台再「从云端载入」，不要两台同时第一次上传。

### 冲突规则（重要）

同步是**整份存档替换**，不做合并。脚本用三路比较判断：

```text
本机 hash、云端 hash、上次同步成功的基准 hash
  三者相同              → 已同步
  只有云端变了          → 提示拉取（或自动拉取）
  只有本机变了          → 自动上传
  两边都变了 / 首次两边都有存档 → 冲突，弹窗让你选方向
```

出现冲突时，面板会让你选「用本机覆盖云端」或「载入云端」，不会替你决定。

---

## 五、原理与数据格式

### 存档位置

```js
localStorage.getItem('human-archive-pixel-2') // 一个 JSON 字符串
```

主要字段（不同版本可能增减，脚本只校验 `keys`）：

| 字段 | 含义 |
| --- | --- |
| `keys` | 已收集卡牌，形如 `["123:45", ...]`（人物 ID:年龄） |
| `level` | 等级与经验 |
| `packs` | 各卡包库存 |
| `market` | 市场货架与领取状态 |
| `pity` / `pitySR` / `urPity` | 保底计数 |
| `gifted` / `pastLives` / `nameOverrides` | 礼物、前世回忆、同名之缘自定义名 |
| `draws` / `favorites` / `sound` / `lang` 等 | 统计与设置 |

### 导出信封

导出和云端文件都用这个格式，`save` 里就是原始存档对象：

```json
{
  "format": "100bcards-save-sync",
  "version": 1,
  "savedAt": "2026-12-02T13:00:00.000Z",
  "device": "dev-ab12cd34",
  "gameKey": "human-archive-pixel-2",
  "summary": { "cards": 273, "level": 12, "packs": 104, "draws": 418 },
  "save": { "keys": ["1:2"], "level": { "lv": 12, "charge": 0 } }
}
```

导入时既接受这个信封，也接受游戏原始存档对象（没有 `format` 字段也行）。

### 避免「刚导入又被游戏覆盖」

导入后如果直接刷新，游戏可能还有旧的内存状态。写存档前脚本会临时锁住游戏用的 `Storage.prototype.setItem`（只锁游戏那个键），写入后立刻 `location.reload()`，避免旧状态把新存档盖回去。

### 同步判断

哈希使用「对象键排序后的 JSON + FNV-1a」，跨设备对同一份数据算出相同结果，不会因为字段顺序不同误判。

---

## 六、安全与隐私

- Token 只保存在当前浏览器的 `localStorage`（键 `100bcards-sync:meta`），只会发往 `api.github.com`；
- 存档写入你**自己的** Gist，脚本作者看不到；脚本不加载远程代码，也没有统计上报；
- **secret gist 不是加密**：知道链接的人能读到内容。存档里只有游戏数据和自定义名字，不要放隐私信息；
- Token 建议只勾 `gist`，泄露了随时在 GitHub 撤销；
- 本脚本不修改存档内容；如果你自己改 JSON，属于单机改档，风险自负。

---

## 七、开发与测试

仓库结构：

```text
userscript/100bcards-sync.user.js   # 全部逻辑，单文件分发
test/core.test.mjs                  # 存档校验 / 信封 / 冲突决策 / 备份（无需依赖）
test/ui.test.mjs                    # jsdom 下的面板与同步流程集成测试
.github/workflows/test.yml          # CI
```

本地跑测试：

```bash
npm install
npm test
```

CI 只在 Node 20+ 上跑；`ui.test.mjs` 在没装 `jsdom` 时会自动跳过。

### 发布到 GitHub

1. 在 GitHub 新建空仓库 `100bcards-sync`；
2. 把 `userscript/100bcards-sync.user.js` 头部改成你自己的信息：

   ```js
   // @namespace    https://github.com/<你的用户名>/100bcards-sync
   // @author       <你的名字>
   // @version      1.0.0
   // @downloadURL  https://raw.githubusercontent.com/<你的用户名>/100bcards-sync/main/userscript/100bcards-sync.user.js
   // @updateURL    https://raw.githubusercontent.com/<你的用户名>/100bcards-sync/main/userscript/100bcards-sync.user.js
   ```

3. 提交推送：

   ```bash
   git init
   git add .
   git commit -m "feat: 100bcards save sync userscript"
   git branch -M main
   git remote add origin https://github.com/<你的用户名>/100bcards-sync.git
   git push -u origin main
   ```

4. 可选：发布到 Greasy Fork（填 raw 链接即可自动更新），并在 README 或游戏社区里说明使用方法。

---

## 八、常见问题

**Q：手机 Firefox 装不了 Tampermonkey？**
先看 Firefox 版本，Android 版需要 120+（Violentmonkey 121+）。装好后打开游戏页刷新一次。

**Q：面板显示「还没读到存档」？**
新号要先进游戏抽一张卡，存档才会写进 `localStorage`；也有可能是清理过浏览器数据。

**Q：在两边同时玩会怎样？**
后玩的一边会覆盖先玩的一边。脚本能检测到「两边都改了」，但不会自动合并，需要你选一个方向。**建议一次只在一台设备上玩。**

**Q：能合并两台设备的收藏吗？**
暂不支持。合并会牵扯保底计数、卡包库存、市场领取状态，容易把存档搞坏；仓库的 issue 可以讨论。

**Q：手机上「导出文件」没反应？**
Firefox 安卓对脚本触发的 blob 下载支持不稳定（1.0.0 会静默失败）。1.0.1 起改为优先调用 Tampermonkey 的下载接口；如果仍没有文件，点「复制 JSON」，粘贴到电脑记事本里存成 `.json` 再导入即可。文件也可以到 Firefox 菜单 → 下载里确认。

**Q：导入后刷新没变化？**
看面板日志；确认导入的是同一游戏的存档（`keys` 数组），且游戏没弹「存储空间不足」。本机会自动备份，可在 `localStorage` 里搜 `100bcards-sync:backup:` 找回。

**Q：游戏更新后失效？**
脚本会扫描 `human-archive*` 前缀的键，尽量兼容改键名的情况；如果面板都加载不出来，说明站点大改，欢迎提 issue。

**Q：云端存档丢了怎么办？**
Gist 有历史版本（右上角 Revisions），可以找回；本机也保留 3 份最近导入前的备份。

---

## 九、相关项目

- [mesakas/100bcards-panel](https://github.com/mesakas/100bcards-panel) —— 卡包面板 / 自动开包
- [boitar/100bcards-helper](https://github.com/boitar/100bcards-helper) —— 自动领包 / 开包统计 / 存档导出导入
- [eric-thy/100bcards](https://github.com/eric-thy/100bcards) —— 游戏的前端存档结构参考

## License

[MIT](LICENSE)

更新记录见 [CHANGELOG.md](CHANGELOG.md)。
