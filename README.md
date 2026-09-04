# PGR 战区作战台

一个面向战双战区配队与操作流程管理的本地 Web 工具。

项目采用 **Python 标准库后端 + 原生 HTML/CSS/JavaScript 前端**，不依赖 Node.js、npm 或第三方 Python 包。角色、队伍、能量配置、职业配置和操作流程统一保存在 `data/warzone.json` 中，可直接通过浏览器查看、编辑、保存和导出。

> 当前项目定位为本地单机工具，默认监听 `127.0.0.1:4174`。

## 功能概览

- **队伍矩阵**
  - 查看全部队伍及三人配置。
  - 按队伍、角色、能量进行搜索与筛选。
  - 查看队长、首发、站位与队伍能量。
- **角色管理**
  - 查看角色阶级、职业、属性、效应、专武和武器共鸣状态。
  - 新建、编辑和删除角色。
  - 从角色详情快速查看其参与的全部队伍。
- **队伍编辑**
  - 新建、编辑和删除队伍。
  - 配置三名成员、队长、首发和能量引用。
  - 编辑意识、共鸣、武器共鸣、辅机以及队伍/流程备注。
- **操作流程**
  - 支持启动阶段与循环阶段。
  - 支持普通步骤和交替步骤。
  - 按操作分类进行可视化展示。
  - 支持将单支队伍的操作流程导出为 PNG 图片。
- **统一配置**
  - 在界面中维护职业目录。
  - 在界面中维护 `3 × 6` 能量矩阵。
  - 属性、效应和职业选项均由 JSON 配置动态生成，避免在前端写死。
- **操作目录校验**
  - 保存前检查流程中的未知操作。
  - 未登记操作可在确认后加入对应操作分类，再继续保存。
- **数据管理**
  - 浏览器内一键导出当前 `warzone.json` 备份。
  - 重新读取磁盘中的最新 JSON 数据。
  - 服务端保存前执行结构与引用校验。
  - 每次成功写入前自动备份旧数据，最多保留最近 20 份。

## 技术栈

| 模块 | 技术 |
| --- | --- |
| 前端 | HTML5、CSS3、Vanilla JavaScript（ES Modules） |
| 后端 | Python 3 标准库 `http.server` |
| 数据 | JSON |
| 路由 | 前端 Hash Route |
| 持久化 | 本地 JSON + 临时文件原子替换 |

项目没有构建步骤，也没有额外依赖安装步骤。

## 环境要求

- **Python 3.10+**
- 现代浏览器（Chrome / Edge / Firefox 等）
- Windows 用户可直接使用项目自带的 PowerShell 启动脚本

> `start-pgr.ps1` 当前会从 **系统环境变量 PATH** 中查找 `python.exe`。如果脚本提示找不到 Python，请确认 Python 3.10+ 已安装，并将 Python 安装目录加入系统 PATH。

## 目录结构

请在仓库中保持以下目录关系：

```text
project-root/
├─ data/
│  ├─ warzone.json        # 主数据与配置文件
│  └─ backups/            # 保存时自动生成的历史备份
├─ web/
│  ├─ index.html          # 页面入口
│  ├─ app.js              # 前端渲染、交互、编辑与导出逻辑
│  └─ styles.css          # 页面样式与响应式布局
├─ server.py              # 本地 HTTP 服务、数据 API 与服务端校验
├─ start-pgr.ps1          # Windows 一键启动脚本
├─ .gitignore             # Git 忽略规则（如已配置）
└─ README.md              # 项目说明
```

`server.py` 会固定从以下位置读取资源：

- Web 根目录：`web/`
- 主数据：`data/warzone.json`
- 自动备份：`data/backups/`

因此不要将 `web` 或 `data` 中的文件随意移动到项目根目录，否则服务端将无法按当前路径读取。

## 快速开始

### Windows：推荐方式

在项目根目录打开 PowerShell：

```powershell
.\start-pgr.ps1
```

脚本会：

1. 检查系统 PATH 中是否存在可用的 Python 3。
2. 检查 `http://127.0.0.1:4174/api/data` 是否已有服务运行。
3. 如果服务尚未启动，则后台运行 `server.py`。
4. 等待本地服务就绪后自动打开浏览器。

默认访问地址：

```text
http://127.0.0.1:4174/
```

### Windows：手动启动

```powershell
py -3 -B server.py --host 127.0.0.1 --port 4174
```

如果 `py` 启动器不可用，也可以直接使用：

```powershell
python -B server.py --host 127.0.0.1 --port 4174
```

### macOS / Linux

```bash
python3 -B server.py --host 127.0.0.1 --port 4174
```

然后在浏览器访问：

```text
http://127.0.0.1:4174/
```

### 自定义监听地址或端口

`server.py` 支持：

```bash
python3 server.py --host 127.0.0.1 --port 4174
```

其中：

- `--host` 默认值：`127.0.0.1`
- `--port` 默认值：`4174`

如无明确需求，建议保持默认本地监听地址，不要直接暴露到公网。

## 使用说明

### 队伍

进入“队伍矩阵”后，可以：

- 搜索队伍、角色或能量名称。
- 使用能量标签筛选队伍。
- 点击队伍查看完整配队和操作流程。
- 新建或编辑队伍。
- 在详情页导出当前队伍的操作流程 PNG。

每支队伍固定包含 **3 名不同角色**。

### 角色

进入“角色列表”后，可以：

- 按名称、简称、职业、属性、效应或所属队伍搜索。
- 查看角色基础信息和参与队伍。
- 新建或编辑角色。
- 删除未被任何队伍引用的角色。

角色使用稳定 `id` 与队伍关联。修改角色简称后，相关流程中的角色标签会同步更新。

### 能量配置

顶部“能量配置”对应：

```text
catalogs.effectTaxonomy
```

当前数据结构要求它必须包含 **6 列**，每列可包含：

- `attribute`：属性能量
- `effect`：效应能量
- `specialEffect`：特殊效应

队伍保存的是能量单元格引用，而不是重复保存能量名称。修改已使用的属性或效应名称时，相关角色数据会同步更新。

### 职业配置

顶部“职业配置”对应：

```text
catalogs.professions
```

规则如下：

- 支持新增职业。
- 已有职业当前不提供直接重命名入口。
- 只有未被任何角色引用的职业才允许删除。

### 操作图例与未知操作

流程操作由 `catalogs.knownOperationTokens` 和 `catalogs.operationGroups` 管理。

当前操作分类包括：

- 通用操作 `general`
- 常见特殊操作 `commonSpecial`
- 角色专属操作 `characterSpecific`
- 提示性操作 `prompt`
- 条件提示 `hint`

保存队伍流程时，前端和服务端都会检查未知操作。发现未登记操作时，需要先确认并选择分类，完成登记后才能保存数据。

## 数据文件

主数据文件：

```text
data/warzone.json
```

主要根节点：

| 字段 | 说明 |
| --- | --- |
| `schemaVersion` | 数据结构版本 |
| `meta` | 全局格式配置 |
| `catalogs` | 职业、能量、操作目录等统一配置 |
| `characters` | 角色基础资料 |
| `teams` | 队伍、装备配置与操作流程 |
| `indexes` | 派生索引 |

### `characters`

角色数据包含但不限于：

```text
id
name
shortName
rank
rankStatus
profession
attribute
effect
hasSignatureWeapon
weaponResonanceCount
```

### `teams`

队伍数据包含但不限于：

```text
id
order
name
displayName
energyRef
teamVariant
leaderCharacterId
starterCharacterId
lineup
flow
```

`lineup` 中每名成员还可保存：

```text
position
characterId
consciousness
resonance
weaponResonance
auxiliaryMachine
```

`flow.phases` 用于描述启动和循环流程；步骤支持普通序列以及带多个变体的交替序列。

## 服务端校验规则

所有通过页面发起的保存最终都会由 `server.py` 再次校验。主要规则包括：

- `characters` 和 `teams` 必须为数组。
- `catalogs.professions` 必须为名称非空、无重复的文本数组。
- `catalogs.effectTaxonomy` 必须恰好包含 6 列。
- 角色 ID 和队伍 ID 必须存在且唯一。
- 角色的职业、属性和效应必须来自当前统一配置。
- `hasSignatureWeapon` 必须为布尔值。
- `weaponResonanceCount` 必须为 `0` 到 `3` 的整数。
- 每支队伍必须恰好包含 3 名有效且不重复的角色。
- 队长、首发和流程操作角色必须属于当前队伍。
- 队伍只能引用已配置的能量单元格。
- 流程不能为空，阶段类型只能是 `startup` 或 `loop`。
- 交替步骤至少需要两个非空变体。
- 未登记的操作 token 会阻止服务端保存。

保存成功时，服务端会重新构建：

```text
indexes.characterTeams
```

因此该索引属于派生数据，不建议手工维护。

## 数据保存与备份

### 自动备份

每次成功保存新数据前，服务端会先把当前：

```text
data/warzone.json
```

复制到：

```text
data/backups/warzone-<timestamp>.json
```

并仅保留最近 **20** 个自动备份。

### 原子写入

新数据不会直接覆盖主文件。服务端会先在 `data/` 中写入临时文件并刷新到磁盘，再通过原子替换更新 `warzone.json`，降低写入中断造成主数据损坏的风险。

### 手动导出

页面顶部“导出”按钮会将当前已载入的数据下载为：

```text
warzone-backup-YYYY-MM-DD.json
```

建议在进行大规模数据调整前额外导出一份手动备份。

## API

`server.py` 当前提供两个本地接口：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/data` | 读取当前 `data/warzone.json` |
| `PUT` | `/api/data` | 校验并保存完整数据集，同时创建自动备份 |

### GET `/api/data`

成功时直接返回当前完整 JSON 数据。

### PUT `/api/data`

请求头：

```http
Content-Type: application/json
```

请求体为完整数据集。当前服务端限制请求体最大约 **2 MiB**。

保存成功时响应包含：

```json
{
  "ok": true,
  "savedAt": "...",
  "backup": "warzone-....json",
  "data": {}
}
```

数据结构不合法或存在未知操作时会返回错误响应，前端会将错误信息显示给用户。

## 开发约定

为了保持数据结构一致，建议遵守以下规则：

1. **不要在 `web/app.js` 中写死职业列表。** 职业统一来自 `catalogs.professions`。
2. **不要在角色编辑逻辑中写死属性/效应列表。** 这些选项来自 `catalogs.effectTaxonomy`。
3. **队伍使用角色 ID 建立引用。** 不要使用角色名称作为关联主键。
4. **能量使用 `{ row, column }` 建立引用。** 不要在队伍中重复保存能量显示名称。
5. **修改 JSON 结构时同步更新前后端校验。** 尤其注意 `app.js` 与 `server.py` 的一致性。
6. **不要手工维护 `indexes.characterTeams`。** 保存时服务端会自动重建。
7. **自动备份目录不应作为业务数据源。** 正常运行始终读取 `data/warzone.json`。

## 常见问题

### 1. PowerShell 提示找不到 Python

确认已安装 Python 3.10+，并将包含 `python.exe` 的目录加入 **系统 PATH**，然后重新打开 PowerShell。

### 2. 页面显示“无法读取资料”

检查：

- `data/warzone.json` 是否存在。
- JSON 是否可以正常解析。
- `server.py` 是否正在运行。
- 当前访问地址是否与服务监听端口一致。

### 3. 保存时提示未知操作

表示流程中出现了未登记的操作 token。按页面提示确认创建，并为新操作选择正确分类后再保存。

### 4. 保存失败并提示队伍或角色引用无效

通常说明数据中的 ID、队伍成员、队长/首发、能量引用或流程角色不符合当前约束。建议优先通过网页编辑，而不是直接手改关联字段。

### 5. 端口 `4174` 已被占用

可以结束占用该端口的进程，或手动使用其他端口启动：

```bash
python3 server.py --host 127.0.0.1 --port 4180
```

然后访问：

```text
http://127.0.0.1:4180/
```