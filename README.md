# Prompt Gallery for ComfyUI

用于管理 Prompt、选择 Prompt、保存生成图片和浏览历史图片的 ComfyUI 自定义节点插件。

交流与问题反馈：QQ群 `1082160486`

## 本仓库改动（nickdlkk fork）

本仓库 fork 自 [Lotus0614/ComfyUI-Prompt-Gallery](https://github.com/Lotus0614/ComfyUI-Prompt-Gallery)，基线为上游 v1.2.8（commit `0753455`）。在原功能与既有数据结构完全兼容的前提下（新增字段均可缺省，旧数据无需迁移），新增「保存即归类 + 封面/默认提示词驱动选词」能力：

- **保存图片时归档到分类**：`SaveToGallery` 新增三个控件
  - `分类名称（可新建）`：填名称即归档到该分类，不存在会自动创建，多级分类用 `/` 分隔（如 `人物/古装`）
  - `选择已有分类`：下拉选择已存在的分类（列表在 ComfyUI 启动时读取，新建分类后需刷新页面或重启）
  - `按分类保存子文件夹`：开启后图片保存到 `output/<分类路径>/`，文件名前缀仍可用 `prefix` 或外部连线
  - 图片映射额外写入 `categoryId`，PNG 文本块（tEXt）额外写入 `categoryId` / `categoryName`
- **分类支持默认提示词与封面图**：分类新增 `defaultPrompt`、`coverImagePath` 字段；新增 `GET /prompt_gallery/categories/{id}/images`（分类及子分类下的图片）与 `POST /prompt_gallery/categories/{id}/cover`（设置/清除封面）
- **Prompt 选择器按分类取词**：在 `Prompt选择` 节点中选中分类时，输出优先级为 **分类封面图的提示词 → 分类默认提示词 → 分类内全部提示词拼接**
- **画廊新增「本分类图片」面板**：进入分类即可看到归档到该分类的图片及其提示词；分类卡片与选择器中的分类行会显示封面缩略图和默认提示词摘要
- **详情页顶部编辑入口**：进入分类后顶部工具栏直接有「编辑「分类名」」（名称 / 默认提示词 / 封面），Prompt 详情顶部有「编辑Prompt」，不用再回上一级右键卡片
- **Prompt选择节点支持封面视图**：工具栏新增「列表 ⇄ 封面网格」切换按钮（偏好记在 localStorage）；网格里 Prompt 显示封面缩略图、无封面显示名称，分类无封面显示文件夹图标 + 分类名，悬停仍可看大图；网格视图还带「封面大小（列数）」滑杆，交互与画廊弹窗的卡片大小滑杆一致，首次默认跟随画廊设置
- **新增「🎨 快速提示词」节点**：不用先建标签——上半区是可拖动分隔条调节高度的提示词输入框，下半区**直接复用「Prompt选择」的完整 UI 与功能**（面包屑、搜索排序、列表 ⇄ 封面网格、封面大小滑杆、右键菜单等），只是改为单选；点标签会写入输入框，手改输入框自动解除绑定；运行时按「提示词前 24 字」自动建同名分类 + 标签（已存在则复用，默认挂在「未分类」下），第二个输出 `category_name` 可接到 `SaveToGallery.category`，让图片直接归档到该分类
- **改名/换封面后选择器自动刷新**：画廊里的增删改会广播数据变更事件，`Prompt选择` 节点随即重载分类列表与封面缓存，无需重启 ComfyUI（`SaveToGallery` 的「选择已有分类」下拉仍是启动时快照，改名后请用「分类名称」文本或重启）

安装本 fork：

```bash
git clone https://github.com/nickdlkk/ComfyUI-Prompt-Gallery.git
```

> 注意：版本号仍与上游一致（1.2.8），**不要用 ComfyUI-Manager 的「更新」功能升级本插件**，否则会被上游代码覆盖；升级请使用 `git pull` 后重启 ComfyUI。

![Prompt Gallery](assets/demo1.png)
![Prompt Selector](assets/demo2.png)
![Image Gallery](assets/demo3.png)

## 主要功能

- 按分类管理 Prompt，支持搜索、封面与批量操作
- 在工作流中通过分区选择 Prompt，支持排序、权重、随机、循环和输出格式
- 保存生成图片，并记录 `prompt_string`、工作流和图片元数据
- 按分类读取 Prompt，或将工作流中的文本快速保存为 Prompt
- 浏览历史图片，支持日期、自定义字段、搜索和过滤
- 导入本地图片、ComfyUI 历史输出或 ZIP 数据包，并支持导出
- 图片详情支持复制工作流、复制 API Prompt 和基础图片编辑

## 安装

在 ComfyUI 的 `custom_nodes` 目录执行（本 fork，含上方新增功能；上游为 [Lotus0614](https://github.com/Lotus0614/ComfyUI-Prompt-Gallery)）：

```bash
git clone https://github.com/nickdlkk/ComfyUI-Prompt-Gallery.git
```

安装依赖：

```bash
cd ComfyUI-Prompt-Gallery
pip install -r requirements.txt
```

Windows 便携版可使用 ComfyUI 自带的 Python：

```powershell
..\..\python_embeded\python.exe -m pip install -r requirements.txt
```

安装完成后重启 ComfyUI，并强制刷新浏览器页面。节点搜索中应能看到：

- `Prompt选择`
- `保存到画廊`
- `快速保存Prompt`
- `从分类读取Prompt`

## 快速上手

1. 点击 ComfyUI 页面右下角的画廊悬浮按钮。
2. 创建分类，并添加常用 Prompt。
3. 在工作流中添加 `Prompt选择`，选择需要输出的 Prompt。
4. 将 `prompts_string` 接入提示词链路。
5. 需要保存图片时，添加 `保存到画廊`，连接 `images` 和 `prompt_string`。

`prompt_string` 必须连接。图片会先完成磁盘保存，索引登记、Prompt 匹配和缺失封面设置在后台执行，不阻塞工作流返回。

## 节点说明

### Prompt选择

在节点界面中选择 Prompt 或分类，并按分区组织输出。

点击节点浏览栏中的画廊按钮，可打开精简选择画廊。Prompt 和分类会显示当前选择状态；单击可即时选择或取消，双击分类可进入分类。该模式不提供编辑、删除、历史图片、设置或图片详情功能。

输出：

- `prompts_string`：处理格式、权重、随机或循环规则后的 Prompt 文本
- `metadata_json`：当前选择和分区配置的元数据

每个分区可设置输出格式，其中：

- `{content}` 表示 Prompt 内容
- `{random(min,max,step)}` 表示指定范围内的随机数

例如 `({content}:{random(0.8,1.2,0.1)})`。

### 保存到画廊

将生成图片保存到 ComfyUI 的 `output` 目录。

输入：

- `images`：必填，待保存的图片
- `prompt_string`：必填，写入图片索引，并在后台匹配已有 Prompt
- `prefix`：可选，目录和文件名前缀，默认 `prompt_gallery/AG`
- `自动补充prompt封面`：可选，默认开启。关闭后保存图片时不再匹配 Prompt，也不会为新图片补充封面

`prefix` 的最后一段是文件名前缀，前面的部分是相对 `output` 的目录；目录和文件名前缀均支持 `strftime` 时间格式。

示例：

| `prefix` | 保存结果示例 |
| --- | --- |
| `prompt_gallery/AG` | `output/prompt_gallery/AG_1752724800000_0.png` |
| `gallery/%Y/%m/portrait` | `output/gallery/2026/07/portrait_1752724800000_0.png` |
| `AG` | `output/AG_1752724800000_0.png` |

文件名中的时间戳在同一次批量保存中相同，末尾序号从 `0` 开始。

保存完成后，如果 `自动补充prompt封面` 处于开启状态，插件会根据 Prompt 的 `value` 和别名在 `prompt_string` 中做字符串包含匹配。匹配到的 Prompt 如果没有封面，会使用本批次第一张图片作为封面；未匹配到 Prompt 不影响图片保存。关闭该开关后只写入图片索引，不做匹配。

### 快速保存Prompt

将工作流中的文本保存到指定分类：

- `prompt_name`：显示名称
- `category`：目标分类
- `prompt_value`：必填的 Prompt 内容

同一分类下存在同名 Prompt 时更新内容，否则创建新 Prompt。保存操作在后台执行。

### 从分类读取Prompt

读取指定分类及其子分类中的 Prompt，并拼接为字符串。

- `property`：读取 `value`、`name`，或以 `name:value` 格式同时输出两者
- `mode`：全部、最新 N 个、最旧 N 个或随机 N 个
- `count`：N 的数量
- `separator`：输出分隔符
- `search`：按 `value`、`name`、`alias` 进行大小写不敏感的子串筛选；`a|b` 表示任一命中，`a&b` 表示全部命中，不能混用两种符号
- `offset`：非随机模式下，排序/筛选后跳过的 Prompt 数量；随机模式会忽略此值

## 图库使用

图库中可以管理分类和 Prompt，也可以进行以下操作：

- `导入图片`：向当前图库、分类或 Prompt 登记本地图片
- `导入输出图片`：扫描 ComfyUI `output` 目录并实时显示导入进度
- `导入`：导入插件导出的 ZIP 数据包
- 历史视图：按日期或自定义字段分组浏览全部已登记图片
- 图片详情：查看元数据，复制工作流或 API Prompt，并使用画笔、马赛克等编辑工具

图片编辑仅作用于当前预览，不会修改原图片文件。

需要自行制作 ZIP 导入包时，请参考 [IMPORT_FORMAT.md](IMPORT_FORMAT.md)。

## 封面维护

新建 Prompt 时会尝试使用最新匹配图片作为封面；保存到画廊或导入图片时，也会为没有封面的 Prompt 设置封面。

历史数据没有封面时，可在 `设置 > 图库设置 > 自动匹配封面` 中手动扫描。该操作不会覆盖已有封面；数据量较大时可能需要等待一段时间。

`pyahocorasick` 用于加速这类批量匹配，已包含在 `requirements.txt` 中。

## 数据位置

- 图片文件：ComfyUI 的 `output` 目录，具体子目录由 `SaveToGallery.prefix` 决定
- 图库数据：ComfyUI 的 `user/default/prompt_gallery` 目录

升级或迁移 ComfyUI 前，建议备份上述数据目录和需要保留的图片文件。

## 常见问题

### 页面没有画廊按钮或节点

确认插件目录位于 `ComfyUI/custom_nodes`，依赖安装在 ComfyUI 实际使用的 Python 环境中。随后重启 ComfyUI，并强制刷新浏览器缓存。

### 保存节点提示必须连接 prompt_string

`prompt_string` 是必填输入。可连接 `Prompt选择` 的 `prompts_string`，也可连接其他包含最终 Prompt 文本的字符串输出。

### 图片已保存，但图库暂时没有显示

图片索引在后台写入，短时间内刷新一次图库即可。也请确认 `prefix` 指向 ComfyUI `output` 目录下的有效相对路径。

### 历史图片没有封面

打开 `设置 > 图库设置`，执行一次 `自动匹配封面`。它只处理当前没有封面的 Prompt。

### 更新后前端仍是旧界面

重启 ComfyUI 后对页面执行强制刷新。浏览器仍使用旧资源时，清理站点缓存后重新打开。
