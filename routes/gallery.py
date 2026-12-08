"""
Gallery 数据 & HTML 端点
"""
from typing import List

from aiohttp import web
import server
from ..storage import get_storage


# ============ Gallery 数据 API ============

@server.PromptServer.instance.routes.get("/prompt_gallery/data")
async def get_gallery_data(request):
    """获取Prompt图库数据 API（支持分类筛选）"""
    try:
        # 获取分类参数
        category_id = request.query.get("category", "root")

        prompt_storage, mapping_storage, category_storage = get_storage()

        # 验证分类存在
        category = category_storage.get_category_by_id(category_id)
        if not category:
            return web.json_response({"error": "分类不存在"}, status=400)

        # 列表期只读持久化 coverImageId；仅对没有封面的项做一次「默认封面」兜底计算
        # （取最早生成的那张图），显式封面优先。
        result_prompts = []
        for prompt in prompt_storage.get_prompts_by_category(category_id):
            result_prompts.append({
                "value": prompt.get("value"),
                "name": prompt.get("name"),
                "categoryId": prompt.get("categoryId", "root"),
                "coverImagePath": prompt.get("coverImageId"),
                "createdAt": prompt.get("createdAt", 0),
                "metadata": prompt.get("metadata", {}),
            })

        # 排序Prompt
        result_prompts.sort(key=lambda x: x.get("value", "").lower())

        # 获取当前分类的直接子分类
        child_categories = category_storage.get_children(category_id)
        child_payload = [{
            "id": c.get("id"),
            "name": c.get("name"),
            "parentId": c.get("parentId"),
            "defaultPrompt": c.get("defaultPrompt") or "",
            "coverImagePath": c.get("coverImagePath") or "",
            "metadata": c.get("metadata", {}),
        } for c in child_categories]

        # ---- 默认封面兜底：没有显式封面的 Prompt / 分类，用第一张（最早生成）图片 ----
        try:
            missing_prompts = [p for p in result_prompts if not p.get("coverImagePath")]
            if missing_prompts:
                fallback_prompts = mapping_storage.get_default_covers_by_prompt_values(
                    [p["value"] for p in missing_prompts if p.get("value")]
                )
                for p in missing_prompts:
                    path = fallback_prompts.get(p.get("value"))
                    if path:
                        p["coverImagePath"] = path
                        p["coverIsDefault"] = True

            missing_cats = [c for c in child_payload if not c.get("coverImagePath")]
            if missing_cats:
                cat_ids: List[str] = []
                descendants_map = {}
                for c in missing_cats:
                    try:
                        ids = category_storage.get_descendant_ids(c["id"])
                    except Exception:
                        ids = [c["id"]]
                    descendants_map[c["id"]] = ids
                    cat_ids.extend(ids)
                fallback_cats = mapping_storage.get_default_covers_by_category_ids(cat_ids)
                for c in missing_cats:
                    # 优先本分类自己的图，其次按后代顺序取第一个有图的
                    for cid in descendants_map.get(c["id"], []):
                        path = fallback_cats.get(cid)
                        if path:
                            c["coverImagePath"] = path
                            c["coverIsDefault"] = True
                            break
        except Exception as e:
            print(f"[PromptGallery] 默认封面计算失败: {e}")

        return web.json_response({
            "prompts": result_prompts,
            "childCategories": child_payload,
            "category": {
                "id": category.get("id"),
                "name": category.get("name"),
                "parentId": category.get("parentId"),
                "defaultPrompt": category.get("defaultPrompt") or "",
                "coverImagePath": category.get("coverImagePath") or "",
            },
            "totalCount": len(result_prompts),
            "categoryId": category_id,
            "generatedAt": int(__import__('time').time() * 1000)
        })

    except Exception as e:
        import traceback
        traceback.print_exc()
        print(f"Error getting gallery data: {e}")
        return web.json_response({"error": str(e)}, status=500)
