# PGR 战区作战台

《战双帕弥什》战区配队与操作流程工具。队伍、角色和流程都在一个 HTML 文件中，可以离线查看、编辑和分享，无需安装 Python 或启动服务。

## 快速开始

1. 打开 [PGR-Warzone.html](./PGR-Warzone.html)，点击 GitHub 文件页右上角的 **Download raw file**。
2. 双击下载的文件，用 Chrome 或 Edge 打开。在「队伍矩阵」按角色或能量查找配队，点开队伍即可查看配装和流程。
3. 编辑后点击保存。要把最新配队发给别人，选择 **数据与分享 → 另存为单文件 HTML**，发送新下载的文件即可。

日常修改保存在当前浏览器中。换浏览器、移动文件或清理浏览器数据前，请先另存一份 HTML。「数据与分享」也支持导入、导出 JSON 和恢复历史备份。

## 功能

- 管理角色、三人配队、站位、队长、首发及装备。
- 编辑启动和循环流程。错轮轴支持 A/B 两套操作，可指定首次使用的变体。
- 自定义能量、职业与操作分类，将队伍流程导出为 PNG 长图。

## 开发与贡献

界面源码位于 `web/`，内置资料位于 `data/warzone.json`。在项目根目录运行以下命令，用 Python 3.10+ 标准库重新生成单文件。

```bash
python tools/build_offline.py
```

开发时也可以运行 `python server.py`，然后打开 [本地作战台](http://127.0.0.1:4174/)。欢迎通过 [Issues](https://github.com/sharjulo/PGR_Warzone/issues) 报告问题，或提交 Pull Request。修改界面或内置资料时，请一并提交重新生成的 HTML。

## 许可证

项目代码采用 [MIT 许可证](./LICENSE)。
