/**
 * 画廊模态框顶部工具栏
 * 根据视图模式显示不同的操作按钮
 */
import { h } from '../lib/preact.mjs';
import { Icon } from '../lib/icons.mjs';
import { useGallery } from './GalleryContext.js';

export function GalleryHeader() {
  const ctx = useGallery();
  const isGallery = ctx.viewMode === 'gallery';
  const isPrompt = ctx.viewMode === 'prompt';
  const isHistory = ctx.viewMode === 'history';

  const buttons = [];

  // 标题
  buttons.push(
    h(
      'div',
      { class: 'gallery-modal-title' },
      ctx.isSelectorMode ? '🎨 选择 Prompt' : '🎨 Prompt图库',
    ),
  );

  // 当前所在分类（面包屑中最后一个非 Prompt 项，是完整分类对象）
  const currentCategoryItem = (ctx.categoryPath || [])
    .filter((item) => item && item.type !== 'prompt')
    .slice(-1)[0];

  // 已进入某个分类（非根）时，顶部直接提供编辑入口，不必再回外面右键卡片
  if (
    isGallery &&
    !ctx.isSelectorMode &&
    ctx.currentCategory &&
    ctx.currentCategory !== 'root' &&
    currentCategoryItem
  ) {
    buttons.push(
      h(
        'button',
        {
          class: 'gallery-modal-btn',
          title: '编辑当前分类：名称 / 默认提示词 / 封面',
          onClick: () => ctx.handleEditCategory(currentCategoryItem),
        },
        [h(Icon, { name: 'edit', size: 14 }), ` 编辑「${currentCategoryItem.name || '分类'}」`],
      ),
    );
  }

  // 画廊视图才显示的管理按钮
  if (isGallery && !ctx.isSelectorMode) {
    buttons.push(
      h('button', { class: 'gallery-modal-btn', onClick: ctx.handleAddCategory }, [
        h(Icon, { name: 'folder-plus', size: 14 }),
        ' 新建分类',
      ]),
      h('button', { class: 'gallery-modal-btn', onClick: ctx.openAddDialog }, [
        h(Icon, { name: 'plus', size: 14 }),
        ' 添加Prompt',
      ]),
      h(
        'button',
        {
          class: 'gallery-modal-btn',
          onClick: () => ctx.setShowImportDialog(true),
        },
        [h(Icon, { name: 'download', size: 14 }), ' 导入图片'],
      ),
      h(
        'button',
        {
          class: 'gallery-modal-btn',
          onClick: () => ctx.setShowImportZipDialog(true),
        },
        [h(Icon, { name: 'upload', size: 14 }), ' 导入'],
      ),
    );
  }

  // Prompt详情视图：顶部提供编辑入口
  if (isPrompt && !ctx.isSelectorMode && ctx.currentPrompt) {
    buttons.push(
      h(
        'button',
        {
          class: 'gallery-modal-btn',
          title: '编辑当前 Prompt：名称 / 内容 / 所属分类',
          onClick: () => ctx.openEditDialog(ctx.currentPrompt),
        },
        [h(Icon, { name: 'edit', size: 14 }), ' 编辑Prompt'],
      ),
    );
  }

  // Prompt详情视图：只显示导入图片
  if (isPrompt && !ctx.isSelectorMode) {
    buttons.push(
      h(
        'button',
        {
          class: 'gallery-modal-btn',
          onClick: () => ctx.setShowImportDialog(true),
        },
        [h(Icon, { name: 'download', size: 14 }), ' 导入图片'],
      ),
    );
  }

  // 历史视图：导入输出图片
  if (isHistory && !ctx.isSelectorMode) {
    buttons.push(
      h('button', {
        class: 'gallery-modal-btn',
        onClick: () => ctx.setShowImportOutputDialog(true),
      }, [h(Icon, { name: 'download', size: 14 }), ' 导入输出图片']),
    );
  }

  // 通用按钮：刷新
  buttons.push(
    h('button', { class: 'gallery-modal-btn', onClick: ctx.loadData }, [
      h(Icon, { name: 'refresh-cw', size: 14 }),
      ' 刷新',
    ]),
  );

  // 批量操作按钮（历史视图仅支持批量删除，同样从这里进入多选模式）
  !ctx.isSelectorMode &&
    buttons.push(
      h(
        'button',
        {
          class: 'gallery-modal-btn',
          onClick: ctx.handleToggleSelectionMode,
          title: ctx.selectionMode ? '退出多选模式' : '批量操作',
        },
        [h(Icon, { name: 'clipboard-list', size: 14 }), ctx.selectionMode ? ' 已选' : ' 批量操作'],
      ),
    );

  buttons.push(
    h('button', { class: 'gallery-modal-btn primary', onClick: ctx.onClose }, [
      h(Icon, { name: 'x', size: 14 }),
      ' 关闭',
    ]),
  );

  return h('div', { class: 'gallery-modal-header' }, buttons);
}
