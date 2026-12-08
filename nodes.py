"""
Prompt Gallery Node - ComfyUI 节点定义

这个文件包含 Prompt Gallery 的三个核心节点类：
- PromptGallery: 画师图库管理面板
- PromptSelector: 画师选择器节点
- SaveToGallery: 保存图片到画廊节点

相关功能已拆分到以下模块：
- utils.py: 文件名解析和目录扫描工具函数
- routes/: HTTP API 端点处理
- storage/: 数据持久化层
"""
import json
import re
import random
import threading
from pathlib import Path
from .storage import get_storage
from .storage._prompt_reader import (
    filter_prompts_by_search,
    format_prompt_record,
    select_prompt_records,
)
from .utils import decode_filename

# 导入所有 API 路由（注册 HTTP 端点）
from . import routes

# 全局循环状态存储
_cycle_states = {}

# prompt_string 画师匹配缓存（三个值必须在 _prompt_match_lock 下整体读写）
_prompt_match_cache = None           # 按长度降序的名称列表
_prompt_match_names = None           # frozenset 指纹
_prompt_match_lookup = None          # name/alias -> [prompt, ...]
_prompt_match_lock = threading.Lock()
_quick_save_prompt_lock = threading.Lock()


def _sanitize_dir_segment(name: str) -> str:
    """把分类名转成安全目录名：去掉路径分隔符和 Windows 非法字符。"""
    cleaned = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", str(name or "")).strip().strip(".")
    return cleaned or "category"


class PromptGallery:
    """画师图库节点 - 管理面板"""

    CATEGORY = "🎨 Prompt Gallery"
    RETURN_TYPES = ()
    FUNCTION = "gallery"
    OUTPUT_NODE = True

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {},
            "optional": {
                "action": (["打开画廊", "刷新数据", "统计信息"], {"default": "打开画廊"}),
            }
        }

    def gallery(self, action="打开画廊"):
        """画师图库管理功能"""
        if action == "打开画廊":
            print("[PromptGallery] 点击页面右下角的 🎨 按钮打开画廊")
        elif action == "刷新数据":
            print("[PromptGallery] 数据已刷新 - 请在画廊中查看")
        elif action == "统计信息":
            try:
                prompt_storage, mapping_storage, _ = get_storage()
                prompts = prompt_storage.get_all_prompts()
                total_prompts = len(prompts)
                total_images = len(mapping_storage.get_all_mappings())
                print(f"[PromptGallery] 统计: {total_prompts} 个画师, {total_images} 张图片")
            except Exception as e:
                print(f"[PromptGallery] 获取统计信息失败: {e}")
        return ()


class PromptSelector:
    """画师选择节点"""

    CATEGORY = "🎨 Prompt Gallery"
    RETURN_TYPES = ("STRING", "STRING")
    RETURN_NAMES = ("prompts_string", "metadata_json")
    FUNCTION = "select_prompts"

    @classmethod
    def IS_CHANGED(cls, **kwargs):
        return float("nan")

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                # 隐藏字段，用于从前端接收选择的画师字符串
                "selected_prompts": ("STRING", {"default": "", "widget": "hidden"}),
            },
            "optional": {
                # 隐藏字段，用于从前端接收元数据
                "metadata": ("STRING", {"default": "{}", "widget": "hidden"}),
            }
        }

    def select_prompts(self, selected_prompts, metadata):
        """
        返回选择的画师信息
        根据分区配置处理输出
        """
        # 解析 metadata
        try:
            metadata_dict = json.loads(metadata) if metadata else {}
        except:
            metadata_dict = {}

        if metadata_dict.get('version') != 1:
            return ("", "{}")

        return self._process_v1_metadata(metadata_dict, metadata)

    def _resolve_category_to_prompts(self, category_id, all_prompts, category_storage):
        """
        解析分类的输出内容，优先级：
        1) 分类封面图对应的 promptString（保存该图时写入的提示词）
        2) 分类创建/编辑时填写的默认提示词
        3) 兜底：收集该分类及其所有子分类下的 Prompt 值
        """
        category = None
        try:
            category = category_storage.get_category_by_id(category_id)
        except Exception as e:
            print(f"[PromptSelector] 读取分类失败: {e}")

        if category:
            cover_path = (category.get("coverImagePath") or "").strip()
            if cover_path:
                try:
                    _, mapping_storage, _ = get_storage()
                    mapping = mapping_storage.get_mappings_by_image(cover_path)
                    cover_prompt = ((mapping or {}).get("promptString") or "").strip()
                except Exception as e:
                    cover_prompt = ""
                    print(f"[PromptSelector] 读取分类封面提示词失败: {e}")
                if cover_prompt:
                    return [cover_prompt]

            default_prompt = (category.get("defaultPrompt") or "").strip()
            if default_prompt:
                return [default_prompt]

        # 兜底：先获取所有后代分类ID（含自身），O(C)
        descendant_ids = set(category_storage.get_descendant_ids(category_id))
        # 再从 prompts 中过滤，O(P)
        names = []
        for prompt in all_prompts:
            if prompt.get('categoryId') in descendant_ids:
                name = prompt.get('value', '').strip()
                if name:
                    names.append(name)
        return names

    def _process_v1_metadata(self, metadata_dict, raw_metadata):
        """处理新版 v1 格式的 metadata，返回 (格式化结果, 富化后的 metadata JSON)"""

        try:
            prompt_storage, _, category_storage = get_storage()
            all_prompts = prompt_storage.get_all_prompts()
        except Exception as e:
            print(f"[PromptSelector] Failed to load storage: {e}")
            return ("", "{}")

        partitions = metadata_dict.get('partitions', [])
        prompt_weights = metadata_dict.get('promptWeights', {})
        if not partitions:
            return ("", "{}")

        formatted_results = []
        # 跨分区收集全部已解析画师（用于 SaveToGallery）
        all_resolved = []      # [{categoryId, value}, ...]
        seen_keys = set()
        def collect_prompt(cat_id, name):
            key = f"{cat_id}:{name}"
            if key not in seen_keys:
                seen_keys.add(key)
                all_resolved.append({
                    "categoryId": cat_id,
                    "value": name,
                })

        for partition in partitions:
            if not partition.get('enabled', True):
                continue

            config = partition.get('config', {})
            partition_format = config.get('format', '{content}')
            random_mode = config.get('randomMode', False)
            random_count = config.get('randomCount', 1)
            cycle_mode = config.get('cycleMode', False)
            # 收集画师名：直接选择 + 分类递归解析
            prompt_entries = []  # [(cat_id, name), ...]

            # 优先从 orderItems 读取（统一格式），否则 fallback 到旧格式
            order_items = partition.get('orderItems')
            if order_items is not None:
                for item in order_items:
                    item_type = item.get('type', '')
                    key = item.get('key', '')
                    if item_type == 'prompt':
                        parts = key.split(':', 1)
                        name = parts[-1].strip() if parts else ''
                        cat_id = parts[0] if len(parts) > 1 else ''
                        if name:
                            prompt_entries.append((cat_id, name))
                    elif item_type == 'category':
                        resolved = self._resolve_category_to_prompts(key, all_prompts, category_storage)
                        for n in resolved:
                            prompt_entries.append((key, n))
            else:
                # 向后兼容旧格式
                for key in partition.get('promptKeys', []):
                    parts = key.split(':', 1)
                    name = parts[-1].strip() if parts else ''
                    cat_id = parts[0] if len(parts) > 1 else ''
                    if name:
                        prompt_entries.append((cat_id, name))

                for cat_id in partition.get('categoryIds', []):
                    resolved = self._resolve_category_to_prompts(cat_id, all_prompts, category_storage)
                    for n in resolved:
                        prompt_entries.append((cat_id, n))

            # 去重保序
            seen = set()
            unique_entries = []
            for entry in prompt_entries:
                key = f"{entry[0]}:{entry[1]}"
                if key not in seen:
                    seen.add(key)
                    unique_entries.append(entry)

            if not unique_entries:
                continue

            working_items = unique_entries

            # 处理循环模式
            if cycle_mode:
                node_id = id(self)
                partition_id = partition.get('id', 'default')
                cycle_key = f"{node_id}_{partition_id}"
                cycle_index = _cycle_states.get(cycle_key, 0)
                current_item = working_items[cycle_index % len(working_items)]
                _cycle_states[cycle_key] = (cycle_index + 1) % len(working_items)
                formatted = self._apply_format(current_item[1], partition_format)
                w_key = f"{current_item[0]}:{current_item[1]}"
                formatted_results.append(self._apply_weight(formatted, prompt_weights.get(w_key)))
                collect_prompt(current_item[0], current_item[1])
            else:
                working = working_items
                if random_mode and random_count > 0 and random_count < len(working):
                    working = random.sample(working, random_count)
                for cat_id, name in working:
                    formatted = self._apply_format(name, partition_format)
                    w_key = f"{cat_id}:{name}"
                    formatted_results.append(self._apply_weight(formatted, prompt_weights.get(w_key)))
                    collect_prompt(cat_id, name)

        result = ','.join(formatted_results)

        # 构建富化 metadata：包含解析结果，供 SaveToGallery 直接使用
        enriched_metadata = json.dumps({
            "prompt_names": [a["value"] for a in all_resolved],
            "selected_prompts": all_resolved,
            "formatted_result": result,
        })

        return (result, enriched_metadata)

    def _apply_weight(self, formatted_str, weight):
        """对格式化后的字符串应用 SD 权重包裹"""
        if weight is None or abs(weight - 1.0) < 0.001:
            return formatted_str
        if weight == int(weight):
            weight_str = str(int(weight))
        else:
            weight_str = f"{weight:.1f}".rstrip('0').rstrip('.')
        return f"({formatted_str}:{weight_str})"

    def _apply_format(self, prompt_name, format_str):
        """应用格式字符串到画师名称"""
        # 替换 {content}
        result = format_str.replace('{content}', prompt_name)

        # 处理 {random(min,max,step)}
        # 使用迭代替换函数
        def replace_random(match):
            try:
                min_val = float(match.group(1))
                max_val = float(match.group(2))
                step = float(match.group(3))

                # 生成随机数
                steps = int((max_val - min_val) / step)
                random_step = random.randint(0, steps)
                random_value = min_val + (random_step * step)

                # 格式化数值（避免浮点精度问题）
                if step == int(step):
                    random_value = int(round(random_value))
                else:
                    random_value = round(random_value, 10)

                return str(random_value)
            except Exception as e:
                print(f"[PromptSelector] Error generating random number: {e}")
                return match.group(0)

        # 使用正则替换所有匹配
        pattern = r'\{random\(([^,]+),([^,]+),([^)]+)\)\}'
        result = re.sub(pattern, replace_random, result)

        return result

    def _get_prompt_info(self, metadata_dict, prompt_name):
        """从 metadata 中获取画师信息"""
        selected_prompts = metadata_dict.get('selected_prompts', [])
        for prompt_info in selected_prompts:
            if prompt_info.get('value') == prompt_name:
                return prompt_info
        return None


class SaveToGallery:
    """保存图片到画廊节点"""

    CATEGORY = "🎨 Prompt Gallery"
    RETURN_TYPES = ()
    FUNCTION = "save_image"
    OUTPUT_NODE = True

    @staticmethod
    def _match_prompts_from_prompt(prompt_string):
        """从 prompt_string 中匹配已知 Prompt，返回 [{categoryId, value}, ...]"""
        global _prompt_match_cache, _prompt_match_names, _prompt_match_lookup

        if not prompt_string or not prompt_string.strip():
            return []

        prompt_storage, _, _ = get_storage()
        all_prompts = prompt_storage.get_all_prompts()
        if not all_prompts:
            return []

        # 先计算轻量指纹，只有 Prompt/别名集合变化时才重建查找表。
        current_names = []
        for prompt in all_prompts:
            value = prompt.get("value", "").strip()
            if value:
                current_names.append((value, prompt.get("categoryId", "root"), prompt.get("value", "")))
            alias = prompt.get("alias", "").strip()
            if alias:
                for a in alias.split(","):
                    a = a.strip()
                    if a:
                        current_names.append((a, prompt.get("categoryId", "root"), prompt.get("value", "")))

        # 检查缓存是否需要重建（读写都在锁内进行，三个值作为一个整体原子更新）
        current_fingerprint = frozenset(current_names)
        with _prompt_match_lock:
            match_cache = _prompt_match_cache
            match_names = _prompt_match_names
            match_lookup = _prompt_match_lookup

        if current_fingerprint != match_names:
            name_to_prompts = {}
            for prompt in all_prompts:
                value = prompt.get("value", "").strip()
                if value:
                    name_to_prompts.setdefault(value, []).append(prompt)
                alias = prompt.get("alias", "").strip()
                if alias:
                    for a in alias.split(","):
                        a = a.strip()
                        if a:
                            name_to_prompts.setdefault(a, []).append(prompt)
            # 按名称长度降序排列，确保贪心匹配（长名优先）
            match_cache = sorted(name_to_prompts.keys(), key=len, reverse=True)
            match_lookup = name_to_prompts
            with _prompt_match_lock:
                _prompt_match_cache, _prompt_match_names, _prompt_match_lookup = (
                    match_cache, current_fingerprint, match_lookup,
                )

        # 循环匹配（CPython in 操作使用 C 级优化字符串搜索）
        prompt_lower = prompt_string.lower()
        result = []
        seen = set()
        seen_names = set()

        for name in match_cache:
            if name.lower() in prompt_lower:
                if name not in seen_names:
                    seen_names.add(name)
                    for prompt in match_lookup.get(name, []):
                        value = prompt.get("value")
                        cat_id = prompt.get("categoryId", "root")
                        entry_key = f"{cat_id}:{value}"
                        if entry_key not in seen:
                            seen.add(entry_key)
                            result.append({
                                "categoryId": cat_id,
                                "value": value,
                            })

        return result

    @classmethod
    def _complete_save_async(cls, pending_mappings, prompt_string, first_saved_image_path, auto_fill_cover=True):
        """后台写入图片映射，并完成 Prompt 匹配和缺失封面补齐。"""
        try:
            prompt_storage, mapping_storage, _ = get_storage()

            if pending_mappings:
                mapping_storage.add_mappings_batch(pending_mappings)

            # 开关关闭时只写映射，不做 Prompt 匹配，避免大数据量下的额外开销
            if not auto_fill_cover:
                print(f"[SaveToGallery] 后台保存完成: mappings={len(pending_mappings)}, 自动补封面已关闭")
                return

            if not first_saved_image_path:
                return

            matched = cls._match_prompts_from_prompt(prompt_string)
            updates_by_key = {}
            for p in matched:
                value = p.get("value", "")
                if not value:
                    continue
                updates_by_key[(p.get("categoryId", "root"), value)] = first_saved_image_path

            if not updates_by_key:
                print("[SaveToGallery] 后台匹配未找到已知 Prompt")
                return

            updated = prompt_storage.set_cover_batch_by_key(updates_by_key)

            print(f"[SaveToGallery] 后台保存完成: mappings={len(pending_mappings)}, prompts={len(updates_by_key)}, covers={updated}")
        except Exception as e:
            print(f"[SaveToGallery] 后台保存失败: {e}")
            import traceback
            traceback.print_exc()

    @classmethod
    def _schedule_save_completion(cls, pending_mappings, prompt_string, first_saved_image_path, auto_fill_cover=True):
        import threading
        thread = threading.Thread(
            target=cls._complete_save_async,
            args=(pending_mappings, prompt_string, first_saved_image_path, auto_fill_cover),
            daemon=True,
        )
        thread.start()

    @classmethod
    def INPUT_TYPES(cls):
        try:
            _, _, category_storage = get_storage()
            options = []
            for cat in category_storage.get_all_categories():
                if cat.get("id") == "root":
                    continue
                path = category_storage.get_category_path(cat["id"])
                if path:
                    options.append(path)
            options = sorted(set(options))
        except Exception as e:
            print(f"[SaveToGallery] 读取分类列表失败: {e}")
            options = []
        category_options = ["（不指定）"] + options

        return {
            "required": {
                "images": ("IMAGE",),
                "prompt_string": ("STRING", {"default": "", "forceInput": True}),
            },
            "optional": {
                "prefix": ("STRING", {"default": "prompt_gallery/AG"}),
                "auto_fill_cover": ("BOOLEAN", {
                    "default": True,
                    "display_name": "自动补充prompt封面",
                    "tooltip": "开启后，每次生成如果命中的prompt没有封面会自动为其补充封面，如果数据量较大可能会比较慢",
                }),
                "category": ("STRING", {
                    "default": "",
                    "display_name": "分类名称（可新建）",
                    "tooltip": "填写分类名称，不存在时自动创建；多级分类用 / 分隔，如 人物/古装。留空则使用右侧选择。",
                }),
                "category_select": (category_options, {
                    "default": "（不指定）",
                    "display_name": "选择已有分类",
                    "tooltip": "列表在 ComfyUI 启动时读取；新建分类后需刷新页面或重启才能出现在这里",
                }),
                "use_category_folder": ("BOOLEAN", {
                    "default": True,
                    "display_name": "按分类保存子文件夹",
                    "tooltip": "开启后图片保存到 output/<分类路径>/ 下；关闭则沿用 prefix 的目录部分",
                }),
            },
            "hidden": {
                "prompt": "PROMPT",
                "extra_pnginfo": "EXTRA_PNGINFO",
            }
        }

    def save_image(self, images, prompt_string="", prefix="prompt_gallery/AG", auto_fill_cover=True,
                   category="", category_select="（不指定）", use_category_folder=True,
                   prompt=None, extra_pnginfo=None):
        """
        保存图片；图片索引写入、Prompt 匹配和补封面异步执行，不阻塞返回。
        :param prefix: 保存路径前缀，支持 strftime 时间格式化（如 "gallery/%Y/%m/AG"）
        :param prompt_string: 提示词字符串，必填并写入图片索引
        :param auto_fill_cover: 是否在后台匹配 Prompt 并为其补充缺失封面
        """
        import folder_paths
        import numpy as np
        from PIL import Image, PngImagePlugin
        import time
        import json
        import uuid

        if not prompt_string or not prompt_string.strip():
            raise ValueError("SaveToGallery 需要连接 prompt_string")

        # 解析 prefix：最后一个 / 分割为目录模板和文件名前缀
        prefix = prefix or "prompt_gallery/AG"
        now = time.time()
        now_struct = time.localtime(now)

        # 解析目标分类：自定义分类名优先，其次下拉选择；不存在时自动创建
        prompt_storage, mapping_storage, category_storage = get_storage()
        target_category = None
        category_path_name = ""
        category_input = (category or "").strip()
        if not category_input:
            selected = (category_select or "").strip()
            if selected and selected not in ("（不指定）",):
                category_input = selected
        if category_input:
            try:
                target_category = category_storage.ensure_category_path(category_input)
                if target_category:
                    category_path_name = category_storage.get_category_path(target_category["id"])
            except Exception as exc:
                print(f"[SaveToGallery] 解析分类失败: {exc}")

        parts = prefix.rsplit("/", 1)
        if len(parts) == 2:
            dir_template, file_prefix = parts
        else:
            dir_template, file_prefix = "", parts[0]

        # 开启「按分类保存子文件夹」时，用分类路径覆盖目录部分
        if target_category and bool(use_category_folder) and category_path_name:
            dir_template = "/".join(
                _sanitize_dir_segment(seg) for seg in category_path_name.split("/") if seg.strip()
            )

        # 对目录和文件名前缀都应用 strftime 时间格式化
        dir_path = time.strftime(dir_template, now_struct) if dir_template else ""
        file_prefix = time.strftime(file_prefix, now_struct)

        output_dir = Path(folder_paths.get_output_directory())
        save_dir = output_dir / dir_path if dir_path else output_dir
        save_dir.mkdir(parents=True, exist_ok=True)

        # 预序列化 PNG 公共 metadata（循环内每张图内容相同）
        prompt_json = json.dumps(prompt) if prompt is not None else None
        gallery_payload = {"promptString": prompt_string or ""}
        if target_category and target_category.get("id"):
            gallery_payload["categoryId"] = target_category["id"]
            gallery_payload["categoryName"] = category_path_name
        gallery_json = json.dumps(gallery_payload, ensure_ascii=False)
        extra_pnginfo_items = []
        if extra_pnginfo is not None:
            for key, value in extra_pnginfo.items():
                extra_pnginfo_items.append((key, json.dumps(value) if isinstance(value, (dict, list)) else str(value)))

        # 批量转换 tensor → numpy（避免逐张 .cpu().numpy()）
        image_arrays = images.cpu().numpy()

        saved_count = 0
        results = []
        pending_mappings = []
        first_saved_image_path = None

        for idx in range(len(images)):
            img = Image.fromarray(np.clip(255. * image_arrays[idx], 0, 255).astype(np.uint8))

            # 每张图单独取时间戳并附加随机后缀，避免同一毫秒内多次保存的文件名冲突
            timestamp = int(time.time() * 1000)
            filename = f"{file_prefix}_{timestamp}_{idx:01}_{uuid.uuid4().hex[:4]}.png"
            save_path = save_dir / filename

            pnginfo = PngImagePlugin.PngInfo()
            if prompt_json is not None:
                pnginfo.add_text("prompt", prompt_json)
            pnginfo.add_text("prompt_gallery", gallery_json)
            for key, val_str in extra_pnginfo_items:
                pnginfo.add_text(key, val_str)

            try:
                img.save(save_path, format="PNG", pnginfo=pnginfo)
                saved_count += 1

                results.append({
                    "filename": filename,
                    "subfolder": dir_path,
                    "type": "output",
                })

                # 构建相对路径
                image_path = f"{dir_path}/{filename}" if dir_path else filename
                if first_saved_image_path is None:
                    first_saved_image_path = image_path

                # 构建 fileInfo
                file_stat = save_path.stat()
                file_info = {
                    "createdAt": timestamp,
                    "size": file_stat.st_size,
                    "type": "image/png",
                    "width": img.width,
                    "height": img.height,
                }

                # 收集映射数据，循环结束后批量写入
                mapping_item = {
                    "image_path": image_path,
                    "file_info": file_info,
                    "prompt_string": prompt_string or "",
                    "generate_prompt": prompt,
                }
                if target_category:
                    mapping_item["category_id"] = target_category.get("id")
                pending_mappings.append(mapping_item)

                print(f"[SaveToGallery] 已保存: {filename}")

            except Exception as e:
                print(f"[SaveToGallery] 保存图片失败: {e}")
                import traceback
                traceback.print_exc()

        if pending_mappings:
            self._schedule_save_completion(
                pending_mappings, prompt_string, first_saved_image_path, bool(auto_fill_cover)
            )

        print(f"[SaveToGallery] 总共保存了 {saved_count} 张图片，映射写入已转后台")
        return { "ui": { "images": results } }


class QuickSavePrompt:
    """快速保存Prompt节点 - 将传入的字符串保存为Prompt"""

    CATEGORY = "🎨 Prompt Gallery"
    RETURN_TYPES = ()
    FUNCTION = "save_prompt"
    OUTPUT_NODE = True

    @classmethod
    def INPUT_TYPES(cls):
        _, _, category_storage = get_storage()
        categories = category_storage.get_all_categories()
        category_list = [cat["name"] for cat in categories]
        if not category_list:
            category_list = ["root"]

        return {
            "required": {
                "prompt_name": ("STRING", {"default": ""}),
                "category": (category_list,),
                "prompt_value": ("STRING", {"forceInput": True}),
            }
        }

    @staticmethod
    def _save_prompt_worker(prompt_name, category, prompt_value):
        try:
            with _quick_save_prompt_lock:
                prompt_storage, _, category_storage = get_storage()

                # 根据分类名称查找分类 ID
                categories = category_storage.get_all_categories()
                category_id = "root"
                for cat in categories:
                    if cat["name"] == category:
                        category_id = cat["id"]
                        break

                # 检查同分类下是否已有同名 prompt
                existing = None
                for p in prompt_storage.get_all_prompts():
                    if p.get("categoryId") == category_id and p.get("name") == prompt_name:
                        existing = p
                        break

                if existing:
                    old_value = existing["value"]
                    if old_value != prompt_value:
                        prompt_storage.update_prompt(
                            category_id=category_id,
                            old_value=old_value,
                            value=prompt_value,
                        )
                        print(f"[QuickSavePrompt] 已更新 prompt: {prompt_name} (value: {old_value} -> {prompt_value}, 分类: {category})")
                    else:
                        print(f"[QuickSavePrompt] prompt 未变化: {prompt_name} (value: {prompt_value}, 分类: {category})")
                else:
                    prompt_storage.add_prompt(
                        value=prompt_value,
                        name=prompt_name,
                        category_id=category_id,
                    )
                    print(f"[QuickSavePrompt] 已创建 prompt: {prompt_name} (value: {prompt_value}, 分类: {category})")

        except Exception as e:
            print(f"[QuickSavePrompt] 后台保存失败: {e}")
            import traceback
            traceback.print_exc()

    def save_prompt(self, prompt_name, category, prompt_value):
        if not prompt_name or not prompt_name.strip():
            print("[QuickSavePrompt] 错误: 请填写 prompt 名称")
            return ()

        if not prompt_value or not prompt_value.strip():
            print("[QuickSavePrompt] 错误: 传入的 prompt 内容为空")
            return ()

        prompt_name = prompt_name.strip()
        prompt_value = prompt_value.strip()

        thread = threading.Thread(
            target=self._save_prompt_worker,
            args=(prompt_name, category, prompt_value),
            name="pg-quick-save-prompt",
            daemon=True,
        )
        thread.start()
        print(f"[QuickSavePrompt] 已提交后台保存任务: {prompt_name} (分类: {category})")

        return ()


def _flatten_categories(categories, tree):
    """将分类树扁平化为名称列表，返回 (名称列表, 名称→ID映射)"""
    name_to_id = {}

    def walk(nodes):
        for node in nodes:
            name_to_id[node["name"]] = node["id"]
            walk(node.get("children", []))

    walk(tree)
    return name_to_id


class PromptCategoryReader:
    """从分类读取Prompt节点"""

    CATEGORY = "🎨 Prompt Gallery"
    RETURN_TYPES = ("STRING",)
    RETURN_NAMES = ("text",)
    FUNCTION = "read_prompts"

    @classmethod
    def INPUT_TYPES(cls):
        _, _, category_storage = get_storage()
        categories = category_storage.get_all_categories()
        tree = category_storage.get_category_tree()
        name_to_id = _flatten_categories(categories, tree)
        category_list = ["全部"] + list(name_to_id.keys())
        cls._cat_name_to_id_map = {"全部": "root", **name_to_id}

        return {
            "required": {
                "category": (category_list, {"default": "全部"}),
                "search": ("STRING", {"default": ""}),
                "property": (["value", "name", "name:value"], {"default": "value"}),
                "mode": (["选取所有", "取最新N个", "随机取N个", "取最旧N个"], {"default": "选取所有"}),
                "count": ("INT", {"default": 10, "min": 1, "max": 9999, "step": 1}),
                "offset": ("INT", {"default": 0, "min": 0, "max": 9999, "step": 1}),
                "separator": ("STRING", {"default": ", "}),
            }
        }

    @classmethod
    def IS_CHANGED(cls, **kwargs):
        return float("nan")

    def read_prompts(self, category, property, mode, count, separator, search="", offset=0):
        category_id = self.__class__._cat_name_to_id_map.get(category, "root")

        prompt_storage, _, category_storage = get_storage()
        descendant_ids = set(category_storage.get_descendant_ids(category_id))
        all_prompts = prompt_storage.get_all_prompts()
        filtered = [p for p in all_prompts if p.get("categoryId") in descendant_ids]
        filtered = filter_prompts_by_search(filtered, search)

        if not filtered:
            return ("",)

        filtered = select_prompt_records(filtered, mode, count, offset)
        result = separator.join(format_prompt_record(p, property) for p in filtered)
        return (result,)


# ===== 快速提示词节点 =====

def _short_label(text: str, limit: int = 30) -> str:
    """从提示词里截一个短标签名（用于 Prompt 的 name）。"""
    flat = re.sub(r"\s+", " ", str(text or "")).strip()
    if len(flat) <= limit:
        return flat
    return flat[: limit - 1].rstrip() + "…"


def _short_category_name(text: str, limit: int = 24) -> str:
    """用提示词生成分类名：折叠空白、去掉非法字符、截断。"""
    flat = re.sub(r"\s+", " ", str(text or "")).strip()
    cleaned = _sanitize_dir_segment(flat)
    # 分类名里不再保留被转义出来的下划线堆
    cleaned = re.sub(r"_{2,}", "_", cleaned).strip("_. ")
    if len(cleaned) > limit:
        cleaned = cleaned[:limit].rstrip("_. ")
    return cleaned or "未命名"


class PromptQuickPick:
    """快速提示词：直接在节点上写提示词，运行后自动建分类 + 标签。

    与 PromptSelector 的区别：
    - 没有分区概念，单条提示词，输入框内容就是最终输出
    - 运行时可自动把这条提示词登记进图库（一个同名分类 + 一条同名标签）
    - 第二个输出 category_name 可接到 SaveToGallery.category，让图片直接归档
    """

    CATEGORY = "🎨 Prompt Gallery"
    RETURN_TYPES = ("STRING", "STRING")
    RETURN_NAMES = ("prompt_text", "category_name")
    FUNCTION = "pick"

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "prompt_text": (
                    "STRING",
                    {
                        "default": "",
                        "multiline": True,
                        "dynamicPrompts": False,
                        "display_name": "提示词",
                        "tooltip": "直接输入提示词；也可以点下方图库里的标签，两者自动同步",
                    },
                ),
            },
            "optional": {
                "auto_create": (
                    "BOOLEAN",
                    {
                        "default": True,
                        "display_name": "运行后自动建档",
                        "tooltip": "开启后，运行时会用这条提示词建一个同名分类和一条标签（已存在则复用）",
                    },
                ),
                "parent_category": (
                    "STRING",
                    {
                        "default": "未分类",
                        "display_name": "归入分类",
                        "tooltip": "自动建出来的分类挂在这个父级下面；留空则建在根目录",
                    },
                ),
                "name_length": (
                    "INT",
                    {
                        "default": 24,
                        "min": 4,
                        "max": 80,
                        "step": 1,
                        "display_name": "分类名长度",
                        "tooltip": "用提示词前 N 个字做分类名",
                    },
                ),
            },
        }

    def pick(self, prompt_text, auto_create=True, parent_category="未分类", name_length=24):
        text = (prompt_text or "").strip()
        if not text:
            return ("", "")
        if not auto_create:
            return (text, "")

        try:
            prompt_storage, _, category_storage = get_storage()

            parent_path = re.sub(r"\s*/\s*", "/", (parent_category or "").strip()).strip("/")
            if parent_path:
                parent_cat = category_storage.ensure_category_path(parent_path)
                if not parent_cat:
                    print("[PromptQuickPick] 父级分类创建失败，改为根目录")
                    parent_path = ""

            leaf = _short_category_name(text, int(name_length))
            full_path = f"{parent_path}/{leaf}" if parent_path else leaf
            category = category_storage.ensure_category_path(full_path)
            if not category:
                print(f"[PromptQuickPick] 分类创建失败: {full_path}")
                return (text, "")

            category_id = category.get("id")
            if category_id and not prompt_storage.get_prompt(category_id, text):
                prompt_storage.add_prompt(value=text, name=_short_label(text), category_id=category_id)

            category_name = category_storage.get_category_path(category_id) or category.get("name", "")
            return (text, category_name)
        except Exception as e:
            print(f"[PromptQuickPick] 自动建档失败: {e}")
            return (text, "")
