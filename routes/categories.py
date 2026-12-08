"""
Category CRUD + 移动端点
"""
from aiohttp import web
import server
from ..storage import get_storage
from ._delete_utils import delete_category_cascade


# ============ Category CRUD API ============

@server.PromptServer.instance.routes.get("/prompt_gallery/categories")
async def get_categories(request):
    """获取所有分类（树形结构）"""
    try:
        _, _, category_storage = get_storage()
        tree = category_storage.get_category_tree()
        return web.json_response({"categories": tree})
    except Exception as e:
        return web.json_response({"error": str(e)}, status=500)


@server.PromptServer.instance.routes.post("/prompt_gallery/categories")
async def add_category(request):
    """添加分类"""
    try:
        data = await request.json()
        name = data.get("name", "").strip()
        parent_id = data.get("parentId", "root")

        if not name:
            return web.json_response({"error": "分类名称不能为空"}, status=400)

        _, _, category_storage = get_storage()

        # 验证父分类存在（root/None 除外）
        if parent_id not in (None, "root") and not category_storage.get_category_by_id(parent_id):
            return web.json_response({"error": "父分类不存在"}, status=400)

        category = category_storage.add_category(name, parent_id)
        if data.get("defaultPrompt"):
            category_storage.update_category(category["id"], defaultPrompt=str(data["defaultPrompt"]).strip())
            category = category_storage.get_category_by_id(category["id"]) or category

        return web.json_response({"category": category, "success": True})
    except ValueError as e:
        return web.json_response({"error": str(e)}, status=400)
    except Exception as e:
        return web.json_response({"error": str(e)}, status=500)


@server.PromptServer.instance.routes.put("/prompt_gallery/categories/{category_id}")
async def update_category(request):
    """更新分类"""
    try:
        category_id = request.match_info['category_id']
        data = await request.json()

        _, _, category_storage = get_storage()

        kwargs = {}
        if "name" in data:
            kwargs["name"] = data["name"]
        if "order" in data:
            kwargs["order"] = data["order"]
        if "metadata" in data:
            kwargs["metadata"] = data["metadata"]
        if "defaultPrompt" in data:
            kwargs["defaultPrompt"] = str(data["defaultPrompt"] or "").strip()
        if "coverImagePath" in data:
            kwargs["coverImagePath"] = str(data["coverImagePath"] or "").strip()

        success = category_storage.update_category(category_id, **kwargs)

        if success:
            category = category_storage.get_category_by_id(category_id)
            return web.json_response({"category": category, "success": True})
        else:
            return web.json_response({"error": "分类不存在"}, status=404)
    except ValueError as e:
        return web.json_response({"error": str(e)}, status=400)
    except Exception as e:
        return web.json_response({"error": str(e)}, status=500)


@server.PromptServer.instance.routes.delete("/prompt_gallery/categories/{category_id}")
async def delete_category(request):
    """删除分类（含子分类和分类下 Prompt，不清理图片映射）。"""
    try:
        category_id = request.match_info['category_id']

        prompt_storage, _, category_storage = get_storage()

        category = category_storage.get_category_by_id(category_id)
        if not category:
            return web.json_response({"error": "分类不存在"}, status=404)

        result = delete_category_cascade(
            category_id,
            prompt_storage,
            category_storage,
        )

        return web.json_response({
            "success": True,
            "message": f"已删除分类 '{category.get('name')}'",
            "deletedCategories": len(result["deleted_categories"]),
            "deletedPrompts": len(result["deleted_prompts"]),
        })
    except ValueError as e:
        return web.json_response({"error": str(e)}, status=400)
    except Exception as e:
        return web.json_response({"error": str(e)}, status=500)


@server.PromptServer.instance.routes.get("/prompt_gallery/categories/{category_id}/images")
async def get_category_images(request):
    """获取显式绑定到该分类（含子分类）的图片"""
    try:
        category_id = request.match_info['category_id']
        limit = max(1, min(int(request.query.get("limit", 200)), 1000))

        _, mapping_storage, category_storage = get_storage()

        category = category_storage.get_category_by_id(category_id)
        if not category:
            return web.json_response({"error": "分类不存在"}, status=404)

        category_ids = category_storage.get_descendant_ids(category_id)
        mappings = mapping_storage.get_mappings_by_category(category_ids)
        mappings.sort(
            key=lambda m: (m.get("fileInfo") or {}).get("createdAt", 0),
            reverse=True,
        )

        cover_path = category.get("coverImagePath") or ""
        images = [
            {
                "imagePath": m.get("imagePath"),
                "promptString": m.get("promptString", ""),
                "fileInfo": m.get("fileInfo") or {},
                "isCover": bool(cover_path) and m.get("imagePath") == cover_path,
            }
            for m in mappings[:limit]
        ]

        return web.json_response({
            "category": {
                "id": category.get("id"),
                "name": category.get("name"),
                "parentId": category.get("parentId"),
                "defaultPrompt": category.get("defaultPrompt") or "",
                "coverImagePath": cover_path,
            },
            "images": images,
            "total": len(mappings),
            "limit": limit,
        })
    except Exception as e:
        return web.json_response({"error": str(e)}, status=500)


@server.PromptServer.instance.routes.post("/prompt_gallery/categories/{category_id}/cover")
async def set_category_cover(request):
    """设置或清除分类封面（必须是图库已索引的图片）"""
    try:
        category_id = request.match_info['category_id']
        data = await request.json()
        image_path = str(data.get("imagePath") or "").strip()

        _, mapping_storage, category_storage = get_storage()

        category = category_storage.get_category_by_id(category_id)
        if not category:
            return web.json_response({"error": "分类不存在"}, status=404)

        if image_path and not mapping_storage.get_mappings_by_image(image_path):
            return web.json_response({"error": "图片未在图库索引中"}, status=404)

        success = category_storage.update_category(category_id, coverImagePath=image_path)
        if not success:
            return web.json_response({"error": "分类不存在"}, status=404)

        return web.json_response({
            "success": True,
            "category": category_storage.get_category_by_id(category_id),
        })
    except Exception as e:
        return web.json_response({"error": str(e)}, status=500)


@server.PromptServer.instance.routes.post("/prompt_gallery/categories/{category_id}/move")
async def move_category(request):
    """移动分类到其他分类下"""
    try:
        category_id = request.match_info['category_id']
        data = await request.json()
        new_parent_id = data.get("newParentId", "root")

        if new_parent_id == category_id:
            return web.json_response({"error": "不能将分类移动到自己下面"}, status=400)

        _, _, category_storage = get_storage()

        # 验证目标父分类存在（root/None 除外）
        if new_parent_id not in (None, "root") and not category_storage.get_category_by_id(new_parent_id):
            return web.json_response({"error": "目标分类不存在"}, status=400)

        # 检查是否会形成循环（迭代 + visited 集合，容忍数据中已有的环）
        def check_cycle(parent_id, target_id):
            seen = {target_id}
            while parent_id and parent_id != "root":
                if parent_id in seen:
                    return True
                seen.add(parent_id)
                cat = category_storage.get_category_by_id(parent_id)
                if not cat:
                    return False
                parent_id = cat.get("parentId")
            return False

        if new_parent_id != "root" and check_cycle(new_parent_id, category_id):
            return web.json_response({"error": "不能将分类移动到自己的子分类下"}, status=400)

        # 更新分类的父分类
        success = category_storage.update_category(category_id, parentId=new_parent_id)

        if success:
            category = category_storage.get_category_by_id(category_id)
            return web.json_response({"category": category, "success": True})
        else:
            return web.json_response({"error": "分类不存在"}, status=404)
    except ValueError as e:
        return web.json_response({"error": str(e)}, status=400)
    except Exception as e:
        return web.json_response({"error": str(e)}, status=500)
