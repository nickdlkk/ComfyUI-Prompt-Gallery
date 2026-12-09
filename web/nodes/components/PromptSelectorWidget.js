/**
 * Prompt Selector Preact 组件
 * Prompt选择器的 UI 渲染部分
 */
import { h } from '../../lib/preact.mjs';
import { useState, useMemo, useCallback, useRef, useEffect } from '../../lib/hooks.mjs';
import { Icon } from '../../lib/icons.mjs';
import { usePromptSelector } from './hooks/usePromptSelector.js';
import { useImagePreview } from './hooks/useImagePreview.js';
import { useContextMenu } from '../../components/ContextMenu.js';
import { PartitionList } from './PartitionList.js';
import { PartitionConfigPanel } from './PartitionConfigPanel.js';
import { LazyList } from '../../components/LazyList.js';
import { showToast } from '../../components/Toast.js';
import { useBodyRender } from './hooks/useBodyRender.js';
import { AddPromptDialog } from '../../components/AddPromptDialog.js';
import { CategoryDialog } from '../../components/CategoryDialog.js';
import { addCategory, Storage, buildImageUrl, fetchGalleryData } from '../../utils.js';
import { updateCategoryMetadata, updatePromptMetadata } from '../../services/promptApi.js';

// 辅助函数：构建面包屑路径
function buildBreadcrumbPath(categoryId, categories) {
  const path = [];
  function findPath(id) {
    const cat = categories.find((c) => c.id === id);
    if (!cat) return;
    path.unshift(cat);
    if (cat.parentId) findPath(cat.parentId);
  }
  if (categoryId && categoryId !== 'root') findPath(categoryId);
  return path;
}

// 辅助函数：获取分类的完整路径名
function getCategoryPathName(categoryId, categories) {
  const path = buildBreadcrumbPath(categoryId, categories);
  return path.map((c) => c.name).join(' / ');
}

function isPinned(item) {
  return !!item?.metadata?.pinned;
}

function comparePinned(a, b) {
  return Number(isPinned(b)) - Number(isPinned(a));
}

export function PromptSelectorWidget({ nodeInstance, selectedInput, metadataInput, quickMode = false, textWidget = null }) {
  // 快速提示词模式：记录最后一次由“选中标签”写入的文本，避免覆盖用户手输
  const quickTextRef = useRef(null);
  const {
    prompts,
    categories,
    selectedKeys,
    selectedCategories,
    selectedPromptsCache,
    loading,
    searchQuery,
    sortBy,
    sortOrder,
    currentCategory,
    filteredPrompts,
    filteredCategories,
    refreshing,
    breadcrumbPath,
    partitionData,
    itemsByPartition,
    addPartition,
    deletePartition,
    updatePartition,
    addItemToPartition,
    removeItemFromPartition,
    reorderPartitionItems,
    setPromptWeight,
    togglePartition,
    setAsDefaultPartition,
    reorderPartitions,
    setSearchQuery,
    setSortBy,
    setSortOrder,
    toggleSelection,
    toggleCategorySelection,
    setGalleryPromptSelection,
    setGalleryCategorySelection,
    handleCategoryChange,
    handleRefresh,
    makePromptKey,
    coversCache,
    fetchCoversByIds,
  } = usePromptSelector(nodeInstance, selectedInput, metadataInput, {
    quickMode,
    textWidget,
    externalTextRef: quickTextRef,
  });

  // 选中项缓存可能还没水合完成，此时用 key（categoryId:value）还原一个最小 Prompt 对象
  const promptFromKey = useCallback((key) => {
    const idx = key.indexOf(':');
    const categoryId = idx >= 0 ? key.substring(0, idx) : 'root';
    const value = idx >= 0 ? key.substring(idx + 1) : key;
    return { categoryId, value, name: value };
  }, []);

  const clearSelectionExcept = useCallback(
    (keepKey) => {
      Array.from(selectedKeys).forEach((k) => {
        if (k === keepKey) return;
        setGalleryPromptSelection(selectedPromptsCache[k] ?? promptFromKey(k), false);
      });
      Array.from(selectedCategories).forEach((id) => setGalleryCategorySelection({ id }, false));
    },
    [selectedKeys, selectedCategories, selectedPromptsCache, setGalleryPromptSelection, setGalleryCategorySelection, promptFromKey],
  );

  // 使用图片预览 hook（支持按需获取封面）
  const { showPreview, removePreview } = useImagePreview(coversCache, fetchCoversByIds);

  // 视图模式：列表 / 封面网格（记在 localStorage，全局生效）
  const [viewMode, setViewMode] = useState(() => {
    try {
      return localStorage.getItem('promptGallery.selectorView') === 'grid' ? 'grid' : 'list';
    } catch (e) {
      return 'list';
    }
  });
  const [coverMap, setCoverMap] = useState({});

  // 快速提示词模式：顶部输入框（高度由通用的分隔条拖动控制）
  const [quickText, setQuickText] = useState(() => textWidget?.value || '');

  // 封面大小（列数）控制：与画廊「卡片大小」滑杆同款交互，网格按它计算最小列宽
  const [coverScale, setCoverScale] = useState(() => {
    try {
      const saved = parseFloat(localStorage.getItem('promptGallery.selectorCoverSize'));
      if (!isNaN(saved)) return Math.min(1.5, Math.max(0.5, saved));
      return Storage.getCardSize();
    } catch (e) {
      return 1;
    }
  });

  const handleCoverScaleChange = (value) => {
    const val = Math.min(1.5, Math.max(0.5, parseFloat(value) || 1));
    setCoverScale(val);
    try {
      localStorage.setItem('promptGallery.selectorCoverSize', String(val));
    } catch (e) {
      /* 忽略隐私模式下的写入失败 */
    }
  };

  const toggleViewMode = () => {
    const next = viewMode === 'grid' ? 'list' : 'grid';
    setViewMode(next);
    try {
      localStorage.setItem('promptGallery.selectorView', next);
    } catch (e) {
      /* 忽略隐私模式下的写入失败 */
    }
  };

  // 封面视图下按需拉取当前可见 Prompt 的封面
  useEffect(() => {
    if (viewMode !== 'grid') return undefined;
    const keys = filteredPrompts.map((p) => makePromptKey(p.categoryId, p.value));
    if (keys.length === 0) return undefined;
    let cancelled = false;
    (async () => {
      await fetchCoversByIds(keys);
      if (cancelled) return;
      const next = {};
      for (const k of keys) {
        if (coversCache[k]) next[k] = coversCache[k];
      }
      setCoverMap((prev) => ({ ...prev, ...next }));
    })();
    return () => {
      cancelled = true;
    };
  }, [viewMode, filteredPrompts, fetchCoversByIds, coversCache]);

  // 使用右键菜单 hook
  const { showContextMenu } = useContextMenu();

  // 分区配置面板状态
  const [showPartitionConfig, setShowPartitionConfig] = useState(false);
  const [editingPartitionId, setEditingPartitionId] = useState(null);

  // 新建菜单和弹窗状态
  const { renderToBody, clear } = useBodyRender();
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [showCategoryDialog, setShowCategoryDialog] = useState(false);
  const [showPromptDialog, setShowPromptDialog] = useState(false);
  const hoverMenuTimerRef = useRef(null);
  const categoryClickTimerRef = useRef(null);

  // 拖拽分隔条状态
  const [splitPercent, setSplitPercent] = useState(35);
  const [isDragging, setIsDragging] = useState(false);
  const [showSearchPath, setShowSearchPath] = useState(() => Storage.getNodeSearchShowPath());
  const containerRef = useRef(null);
  const draggingRef = useRef(false);

  const handleResizeStart = useCallback((e) => {
    e.preventDefault();
    draggingRef.current = true;
    setIsDragging(true);
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';
  }, []);

  useEffect(() => {
    const handleMouseMove = (e) => {
      if (!draggingRef.current || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const rawPercent = ((e.clientY - rect.top) / rect.height) * 100;
      setSplitPercent(Math.min(70, Math.max(15, rawPercent)));
    };
    const handleMouseUp = () => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      setIsDragging(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (hoverMenuTimerRef.current) clearTimeout(hoverMenuTimerRef.current);
      if (categoryClickTimerRef.current) clearTimeout(categoryClickTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const handleNodeSettingsChange = (event) => {
      if (event.detail && typeof event.detail.showSearchPath === 'boolean') {
        setShowSearchPath(event.detail.showSearchPath);
      } else {
        setShowSearchPath(Storage.getNodeSearchShowPath());
      }
    };
    const handleStorageChange = (event) => {
      if (event.key === 'prompt-gallery-node-search-show-path') {
        setShowSearchPath(Storage.getNodeSearchShowPath());
      }
    };
    window.addEventListener('prompt-gallery-node-settings-change', handleNodeSettingsChange);
    window.addEventListener('storage', handleStorageChange);
    return () => {
      window.removeEventListener('prompt-gallery-node-settings-change', handleNodeSettingsChange);
      window.removeEventListener('storage', handleStorageChange);
    };
  }, []);

  // ============ 新建弹窗处理 ============

  const openCategoryDialog = () => {
    setShowCategoryDialog(true);
  };

  const openPromptDialog = () => {
    setShowPromptDialog(true);
  };

  const openGallerySelector = () => {
    if (typeof window.__openPromptGallerySelector !== 'function') {
      showToast('画廊尚未加载，请刷新页面后重试', 'warning');
      return;
    }
    window.__openPromptGallerySelector({
      initialCategoryId: currentCategory,
      selectedPromptKeys: Array.from(selectedKeys),
      selectedCategoryIds: Array.from(selectedCategories),
      onPromptSelectionChange: setGalleryPromptSelection,
      onCategorySelectionChange: setGalleryCategorySelection,
    });
  };

  // ===== 快速提示词模式：顶部输入框 + 单选 =====
  const writeQuickText = useCallback(
    (value) => {
      quickTextRef.current = value;
      setQuickText(value);
      if (textWidget) textWidget.value = value;
      if (nodeInstance?.inputs) {
        const ti = nodeInstance.inputs.findIndex((i) => i.name === 'prompt_text');
        if (ti >= 0) nodeInstance.inputs[ti].value = value;
      }
      nodeInstance?.graph?.change?.();
      nodeInstance?.setDirtyCanvas?.(true, true);
    },
    [nodeInstance, textWidget],
  );

  // 快速模式：点分类也要按「封面图提示词 > 默认提示词 > 分类内提示词」写入输入框
  const handleCategorySelect = useCallback(
    (catId, shiftKey) => {
      if (!quickMode) {
        toggleCategorySelection(catId, shiftKey);
        return;
      }
      clearSelectionExcept(null);
      toggleCategorySelection(catId, false);
    },
    [quickMode, toggleCategorySelection, clearSelectionExcept],
  );

  useEffect(() => {
    if (!quickMode || selectedCategories.size !== 1) return;
    const catId = Array.from(selectedCategories)[0];
    let cancelled = false;
    (async () => {
      try {
        let text = '';
        try {
          const resp = await fetch(`/prompt_gallery/categories/${catId}/images?limit=10`);
          const imgs = await resp.json();
          const cover = (imgs.images || []).find((i) => i.isCover);
          if (cover?.promptString) text = cover.promptString;
        } catch (e) { /* 分类图片接口不可用则走默认提示词 */ }
        if (!text) {
          const data = await fetchGalleryData(catId);
          if (data.category?.defaultPrompt) text = data.category.defaultPrompt;
          else text = (data.prompts || []).map((p) => p.value).filter(Boolean).join(', ');
        }
        if (!cancelled && text) writeQuickText(text);
      } catch (e) {
        console.error('[PromptQuickPick] 分类取词失败:', e);
      }
    })();
    return () => { cancelled = true; };
  }, [quickMode, selectedCategories, writeQuickText]);

  const handlePromptClick = useCallback(
    (prompt, event) => {
      if (!quickMode) {
        toggleSelection(prompt.categoryId, prompt.value, event?.shiftKey);
        return;
      }
      // 单选：清掉其它已选项，再把当前项写进输入框
      clearSelectionExcept(makePromptKey(prompt.categoryId, prompt.value));
      setGalleryPromptSelection(prompt, true);
    },
    [quickMode, toggleSelection, selectedKeys, selectedPromptsCache, setGalleryPromptSelection, makePromptKey],
  );

  // 外部（工作流载入 / 节点同步）改动 widget 时，输入框跟着刷新
  useEffect(() => {
    if (!quickMode || !textWidget) return;
    const timer = setInterval(() => {
      const value = textWidget.value || '';
      if (value !== quickText) setQuickText(value);
    }, 500);
    return () => clearInterval(timer);
  }, [quickMode, textWidget, quickText]);

  const renderQuickInput = () =>
    h('div', { class: 'prompt-selector-quick-input' }, [
      h('textarea', {
        class: 'prompt-selector-quick-textarea',
        value: quickText,
        placeholder: '直接输入提示词，或点下方图库里的标签自动填入…',
        onInput: (e) => {
          const value = e.target.value;
          writeQuickText(value);
          // 手输内容 = 解除标签绑定
          clearSelectionExcept(null);
        },
      }),
      h('div', { class: 'prompt-selector-quick-hint' }, '拖动下方分隔条可调高度；点标签自动填入'),
    ]);

  // 渲染分区配置面板到 body
  useEffect(() => {
    if (showPartitionConfig) {
      renderToBody(
        h('div', { class: 'prompt-selector-config-overlay' }, [
          h(PartitionConfigPanel, {
            partition: partitionData.partitions.find((p) => p.id === editingPartitionId) || partitionData.partitions[0],
            globalConfig: partitionData.globalConfig,
            categories: categories,
            onChange: (updates) => updatePartition(editingPartitionId, updates),
            onClose: () => setShowPartitionConfig(false),
          }),
        ]),
      );
    }
  }, [showPartitionConfig, editingPartitionId, partitionData]);

  // 统一渲染弹窗到 body（避免多个 effect 互相 clear）
  useEffect(() => {
    if (showCategoryDialog) {
      renderToBody(
        h(CategoryDialog, {
          isOpen: true,
          mode: 'add',
          categories: categories,
          currentCategoryId: currentCategory,
          onClose: () => setShowCategoryDialog(false),
          onSave: async (data) => {
            await addCategory(data);
            setShowCategoryDialog(false);
            handleRefresh();
            showToast('分类创建成功', 'success');
          },
        }),
      );
    } else if (showPromptDialog) {
      renderToBody(
        h(AddPromptDialog, {
          isOpen: true,
          mode: 'add',
          currentCategoryId: currentCategory,
          onClose: () => setShowPromptDialog(false),
          onSave: () => {
            setShowPromptDialog(false);
            handleRefresh();
          },
        }),
      );
    } else if (!showPartitionConfig) {
      clear();
    }
  }, [showCategoryDialog, showPromptDialog, showPartitionConfig, categories, currentCategory]);

  // ============ 子组件渲染函数 ============

  /**
   * 渲染面包屑导航
   */
  const renderBreadcrumb = () => {
    if (breadcrumbPath.length === 0) return null;

    return h(
      'div',
      { class: 'prompt-selector-breadcrumb' },
      h('div', { class: 'prompt-selector-breadcrumb-list' }, [
        // 只显示子分类路径
        breadcrumbPath.map((cat, index) => [
          index > 0 &&
            h(
              'span',
              {
                key: `sep-${index}`,
                class: 'prompt-selector-breadcrumb-separator',
              },
              '/',
            ),
          h(
            'span',
            {
              key: cat.id,
              class: `prompt-selector-breadcrumb-item ${currentCategory === cat.id ? 'active' : ''}`,
              onClick: () => handleCategoryChange(cat.id),
            },
            cat.name,
          ),
        ]),
      ]),
    );
  };

  // 鼠标悬停处理
  const handleMouseEnter = (prompt, event) => {
    showPreview(prompt, event);
  };

  // 鼠标离开处理
  const handleMouseLeave = () => {
    removePreview();
  };

  const handleTogglePinned = async (type, item) => {
    const pinned = !item?.metadata?.pinned;
    try {
      if (type === 'category') {
        await updateCategoryMetadata(item.id, { pinned });
      } else if (type === 'prompt') {
        await updatePromptMetadata(item.categoryId, item.value, { pinned });
      }
      showToast(pinned ? '已置顶' : '已取消置顶', 'success');
      handleRefresh();
    } catch (err) {
      showToast('置顶操作失败: ' + err.message, 'error');
    }
  };

  /**
   * 渲染已选择的Prompt和分类标签列表
   */
  const renderSelectedPrompts = () => {
    return h(PartitionList, {
      partitions: partitionData.partitions,
      itemsByPartition,
      promptWeights: partitionData.promptWeights,
      coversCache,
      onPartitionAction: (action, data) => {
        if (action === 'add') {
          addPartition(data);
        } else if (action === 'delete') {
          deletePartition(data);
        } else if (action === 'config') {
          setEditingPartitionId(data);
          setShowPartitionConfig(true);
        } else if (action === 'toggle') {
          togglePartition(data);
        } else if (action === 'setDefault') {
          setAsDefaultPartition(data);
        }
      },
      onPartitionReorder: reorderPartitions,
      onItemMove: (type, key, fromPartitionId, toPartitionId) => {
        removeItemFromPartition(type, key, fromPartitionId);
        addItemToPartition(type, key, toPartitionId);
      },
      onItemRemove: (type, key, partitionId) => {
        removeItemFromPartition(type, key, partitionId);
      },
      onItemReorder: (partitionId, fromIndex, toIndex) => {
        reorderPartitionItems(partitionId, fromIndex, toIndex);
      },
      onPromptWeightChange: (promptKey, weight) => {
        setPromptWeight(promptKey, weight);
      },
    });
  };

  /**
   * 渲染分类卡片
   */
  const renderCategoryCard = (cat, showPath) => {
    const isSelected = selectedCategories.has(cat.id);
    // 搜索模式下显示父分类路径
    const parentPath =
      showPath && showSearchPath && cat.parentId
        ? buildBreadcrumbPath(cat.parentId, categories)
            .map((c) => c.name)
            .join(' / ')
        : '';

    const handleCategoryClick = (e) => {
      if (categoryClickTimerRef.current) clearTimeout(categoryClickTimerRef.current);
      const shiftKey = e.shiftKey;
      categoryClickTimerRef.current = setTimeout(() => {
        handleCategorySelect(cat.id, shiftKey);
        categoryClickTimerRef.current = null;
      }, 220);
    };

    const handleCategoryDoubleClick = () => {
      if (categoryClickTimerRef.current) {
        clearTimeout(categoryClickTimerRef.current);
        categoryClickTimerRef.current = null;
      }
      handleCategoryChange(cat.id);
    };

    return h(
      'div',
      {
        key: cat.id,
        class: `prompt-selector-category-card ${currentCategory === cat.id ? 'active' : ''} ${isSelected ? 'selected' : ''}`,
        onClick: handleCategoryClick,
        onDblClick: handleCategoryDoubleClick,
        onContextMenu: (e) => {
          e.preventDefault();
          showContextMenu(e, [
            {
              icon: 'bookmark',
              label: cat.metadata?.pinned ? '取消置顶' : '置顶',
              action: () => handleTogglePinned('category', cat),
            },
            {
              icon: 'copy',
              label: '复制文本',
              action: () => {
                navigator.clipboard.writeText(cat.name).then(
                  () => showToast('已复制', 'success'),
                  () => showToast('复制失败', 'error'),
                );
              },
            },
            {
              icon: 'image',
              label: '在画廊中打开',
              action: () => {
                if (window.__openPromptGalleryTo) {
                  window.__openPromptGalleryTo({
                    type: 'category',
                    categoryId: cat.id,
                  });
                }
              },
            },
          ]);
        },
        title: '单击选择分类，双击进入分类',
      },
      [
        cat.coverImagePath
          ? h('span', { class: 'prompt-selector-category-icon prompt-selector-category-cover' },
              h('img', { src: buildImageUrl(cat.coverImagePath), alt: cat.name, loading: 'lazy' }))
          : h('span', { class: 'prompt-selector-category-icon' }, h(Icon, { name: 'folder', size: 16 })),
        h('span', { class: 'prompt-selector-item-content' }, [
          h('span', { class: 'prompt-selector-category-name' }, [
            cat.name,
            cat.metadata?.pinned && h(Icon, { name: 'bookmark', size: 10 }),
          ]),
          parentPath && h('span', { class: 'prompt-selector-item-path' }, parentPath),
        ]),
        h(
          'span',
          {
            class: 'prompt-selector-category-enter',
            onClick: (e) => {
              e.stopPropagation();
              if (categoryClickTimerRef.current) {
                clearTimeout(categoryClickTimerRef.current);
                categoryClickTimerRef.current = null;
              }
              handleCategoryChange(cat.id);
            },
            title: '进入分类',
          },
          h(Icon, { name: 'chevron-right', size: 14 }),
        ),
      ],
    );
  };

  /**
   * 渲染搜索和排序控件（同一行）
   */
  const renderControls = () => {
    return h('div', { class: 'prompt-selector-controls-row' }, [
      h('input', {
        type: 'text',
        class: 'prompt-selector-search',
        placeholder: '搜索Prompt...',
        value: searchQuery,
        onInput: (e) => setSearchQuery(e.target.value),
      }),
      h('div', { class: 'prompt-selector-sort-controls' }, [
        h(
          'select',
          {
            class: 'prompt-selector-sort-select',
            value: sortBy,
            onChange: (e) => setSortBy(e.target.value),
          },
          [
            h('option', { value: 'name' }, '名称'),
            h('option', { value: 'created_at' }, '创建时间'),
          ],
        ),
        h(
          'button',
          {
            class: 'prompt-selector-sort-button',
            onClick: () => setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc'),
          },
          sortOrder === 'asc'
            ? [h(Icon, { name: 'arrow-up', size: 12 }), ' 升序']
            : [h(Icon, { name: 'arrow-down', size: 12 }), ' 降序'],
        ),
        h(
          'button',
          {
            class: 'prompt-selector-refresh-button prompt-selector-gallery-button',
            onClick: openGallerySelector,
            title: '打开画廊选择',
          },
          h(Icon, { name: 'image', size: 14 }),
        ),
        h(
          'button',
          {
            class: 'prompt-selector-refresh-button',
            onClick: toggleViewMode,
            title: viewMode === 'grid' ? '切换为列表视图' : '切换为封面视图（显示封面图）',
          },
          h(Icon, { name: viewMode === 'grid' ? 'clipboard-list' : 'grid-3x3', size: 14 }),
        ),
        // 封面视图下提供列数（封面大小）滑杆，交互与画廊弹窗一致
        viewMode === 'grid' &&
          h('div', { class: 'prompt-selector-cover-size' }, [
            h('span', { class: 'prompt-selector-cover-size-label' }, '◡'),
            h('input', {
              type: 'range',
              min: '0.5',
              max: '1.5',
              step: '0.05',
              value: coverScale,
              title: `封面大小 ${Math.round(coverScale * 100)}%（越小列数越多）`,
              onInput: (e) => handleCoverScaleChange(e.target.value),
            }),
            h('span', { class: 'prompt-selector-cover-size-label' }, '◠'),
          ]),
        h(
          'button',
          {
            class: 'prompt-selector-refresh-button',
            onClick: handleRefresh,
            disabled: refreshing,
            title: '刷新',
          },
          refreshing ? h(Icon, { name: 'loader', size: 14, class: 'spin' }) : h(Icon, { name: 'refresh-cw', size: 14 }),
        ),
        // 新建按钮（hover 展开菜单）
        h(
          'div',
          {
            class: 'prompt-selector-add-wrapper',
            onMouseEnter: () => {
              if (hoverMenuTimerRef.current) clearTimeout(hoverMenuTimerRef.current);
              setShowAddMenu(true);
            },
            onMouseLeave: () => {
              hoverMenuTimerRef.current = setTimeout(() => setShowAddMenu(false), 200);
            },
          },
          [
            h(
              'button',
              {
                class: 'prompt-selector-add-button',
                title: '新建',
              },
              h(Icon, { name: 'plus', size: 14 }),
            ),
            showAddMenu &&
              h('div', { class: 'prompt-selector-add-menu' }, [
                h(
                  'div',
                  {
                    class: 'prompt-selector-add-menu-item',
                    onClick: openCategoryDialog,
                  },
                  [h(Icon, { name: 'folder-plus', size: 14 }), '分类'],
                ),
                h(
                  'div',
                  {
                    class: 'prompt-selector-add-menu-item',
                    onClick: openPromptDialog,
                  },
                  [h(Icon, { name: 'plus', size: 14 }), 'Prompt'],
                ),
              ]),
          ],
        ),
      ]),
    ]);
  };

  /**
   * 渲染单个Prompt项
   */
  const renderPromptItem = (prompt, showCategoryPath) => {
    const key = makePromptKey(prompt.categoryId, prompt.value);
    const isSelected = selectedKeys.has(key);
    const categoryPath = showCategoryPath && showSearchPath ? getCategoryPathName(prompt.categoryId, categories) : '';
    return h(
      'div',
      {
        key: key,
        class: `prompt-selector-item ${isSelected ? 'selected' : ''}`,
        onClick: (e) => handlePromptClick(prompt, e),
        onMouseEnter: (e) => handleMouseEnter(prompt, e),
        onMouseLeave: () => handleMouseLeave(),
        onContextMenu: (e) => {
          e.preventDefault();
          const text = prompt.value;
          showContextMenu(e, [
            {
              icon: 'bookmark',
              label: prompt.metadata?.pinned ? '取消置顶' : '置顶',
              action: () => handleTogglePinned('prompt', prompt),
            },
            {
              icon: 'copy',
              label: '复制文本',
              action: () => {
                navigator.clipboard.writeText(text).then(
                  () => showToast('已复制', 'success'),
                  () => showToast('复制失败', 'error'),
                );
              },
            },
            {
              icon: 'image',
              label: '在画廊中打开',
              action: () => {
                if (window.__openPromptGalleryTo) {
                  window.__openPromptGalleryTo({
                    type: 'prompt',
                    categoryId: prompt.categoryId,
                    promptName: prompt.name,
                  });
                }
              },
            },
          ]);
        },
      },
      [
        h('span', { class: 'prompt-selector-item-content' }, [
          h('span', { class: 'prompt-selector-item-name' }, [
            prompt.metadata?.pinned && h(Icon, { name: 'bookmark', size: 10 }),
            prompt.name || prompt.value,
          ]),
          categoryPath && h('span', { class: 'prompt-selector-item-path' }, categoryPath),
        ]),
      ],
    );
  };

  /**
   * 渲染封面网格中的 Prompt 卡片
   */
  const renderCoverCard = (prompt) => {
    const key = makePromptKey(prompt.categoryId, prompt.value);
    const isSelected = selectedKeys.has(key);
    // 优先用 /data 返回的封面（含显式封面与默认封面），再看批量封面缓存
    const cover = prompt.coverImagePath || coverMap[key];
    const label = prompt.name || prompt.value;
    return h(
      'div',
      {
        key,
        class: `prompt-selector-cover-card ${isSelected ? 'selected' : ''}`,
        title: prompt.value,
        onClick: (e) => handlePromptClick(prompt, e),
        onMouseEnter: (e) => handleMouseEnter(prompt, e),
        onMouseLeave: () => handleMouseLeave(),
        onContextMenu: (e) => {
          e.preventDefault();
          showContextMenu(e, [
            {
              icon: 'copy',
              label: '复制文本',
              action: () => {
                navigator.clipboard.writeText(prompt.value).then(
                  () => showToast('已复制', 'success'),
                  () => showToast('复制失败', 'error'),
                );
              },
            },
            {
              icon: 'image',
              label: '在画廊中打开',
              action: () => {
                if (window.__openPromptGalleryTo) {
                  window.__openPromptGalleryTo({
                    type: 'prompt',
                    categoryId: prompt.categoryId,
                    promptName: prompt.name,
                  });
                }
              },
            },
          ]);
        },
      },
      [
        h(
          'div',
          { class: 'prompt-selector-cover-thumb' },
          cover
            ? h('img', { src: buildImageUrl(cover), alt: label, loading: 'lazy' })
            : h('div', { class: 'prompt-selector-cover-empty' }, (label || '无封面').slice(0, 6)),
        ),
        h('div', { class: 'prompt-selector-cover-name' }, [
          prompt.metadata?.pinned && h(Icon, { name: 'bookmark', size: 10 }),
          label,
        ]),
      ],
    );
  };

  /**
   * 渲染封面网格中的分类卡片（无封面时显示分类名）
   */
  const renderCategoryCoverCard = (cat) => {
    const isSelected = selectedCategories.has(cat.id);
    const handleClick = (e) => {
      if (categoryClickTimerRef.current) clearTimeout(categoryClickTimerRef.current);
      const shiftKey = e.shiftKey;
      categoryClickTimerRef.current = setTimeout(() => {
        handleCategorySelect(cat.id, shiftKey);
        categoryClickTimerRef.current = null;
      }, 220);
    };
    const handleDoubleClick = () => {
      if (categoryClickTimerRef.current) {
        clearTimeout(categoryClickTimerRef.current);
        categoryClickTimerRef.current = null;
      }
      handleCategoryChange(cat.id);
    };
    return h(
      'div',
      {
        key: cat.id,
        class: `prompt-selector-cover-card prompt-selector-cover-category ${isSelected ? 'selected' : ''} ${
          currentCategory === cat.id ? 'active' : ''
        }`,
        title: `${cat.name}（单击选择，双击进入）`,
        onClick: handleClick,
        onDblClick: handleDoubleClick,
      },
      [
        h(
          'div',
          { class: 'prompt-selector-cover-thumb' },
          cat.coverImagePath
            ? h('img', { src: buildImageUrl(cat.coverImagePath), alt: cat.name, loading: 'lazy' })
            : h('div', { class: 'prompt-selector-cover-empty prompt-selector-cover-folder' }, [
                h(Icon, { name: 'folder', size: 22 }),
              ]),
        ),
        h('div', { class: 'prompt-selector-cover-name' }, [
          cat.metadata?.pinned && h(Icon, { name: 'bookmark', size: 10 }),
          cat.name,
        ]),
      ],
    );
  };

  /**
   * 渲染Prompt列表（包含分类和Prompt）- 使用 LazyList 懒加载
   */
  const renderPromptList = () => {
    if (loading) {
      return h('div', { class: 'prompt-selector-list' }, h('div', { class: 'prompt-selector-loading' }, '加载中...'));
    }

    const isSearching = !!searchQuery;

    // 合并为扁平数组（搜索时使用全局过滤结果）
    const listItems = [
      ...[...filteredCategories].sort(comparePinned).map((cat) => ({
        type: 'category',
        data: cat,
      })),
      ...filteredPrompts.map((prompt) => ({
        type: 'prompt',
        data: prompt,
      })),
    ];

    const renderListItem = (item, index) => {
      if (item.type === 'category') return renderCategoryCard(item.data, isSearching);
      return renderPromptItem(item.data, isSearching);
    };

    // 封面视图：网格展示封面缩略图
    if (viewMode === 'grid') {
      return h('div', { class: 'prompt-selector-list' }, [
        h(
          'div',
          {
            class: 'prompt-selector-cover-grid',
            style: `grid-template-columns: repeat(auto-fill, minmax(${Math.round(110 * coverScale)}px, 1fr));`,
          },
          listItems.map((item) =>
            item.type === 'category' ? renderCategoryCoverCard(item.data) : renderCoverCard(item.data),
          ),
        ),
        listItems.length === 0 &&
          h(
            'div',
            { class: 'prompt-selector-empty-prompts' },
            isSearching ? '没有找到匹配结果' : '没有找到Prompt',
          ),
        h(
          'div',
          { class: 'prompt-selector-hint' },
          '封面视图：无封面的项显示名称；单击选择，双击分类进入；悬停可看大图',
        ),
      ]);
    }

    return h('div', { class: 'prompt-selector-list' }, [
      h(LazyList, {
        items: listItems,
        renderItem: renderListItem,
        layout: 'flex',
        className: 'prompt-selector-list-inner',
        emptyMessage: h(
          'div',
          { class: 'prompt-selector-empty-prompts' },
          isSearching ? '没有找到匹配结果' : '没有找到Prompt',
        ),
      }),
      h('div', { class: 'prompt-selector-hint' }, [
        '右键点击可复制文本、在画廊中打开',
        h('br'),
        'Shift+点击可快速选择范围内的标签',
        h('br'),
        '双击分类可以打开分类',
      ]),
    ]);
  };

  // ============ 主渲染 ============

  // 处理全局配置保存
  return h('div', { class: 'prompt-selector-container', ref: containerRef }, [
    // 上半区：原节点是分区列表；快速提示词节点是可拖动调高的输入框
    h(
      'div',
      {
        class: 'prompt-selector-section',
        style: { flex: `${splitPercent} 1 0%` },
      },
      [quickMode ? renderQuickInput() : renderSelectedPrompts()],
    ),

    // 拖拽分隔条
    h('div', {
      class: `prompt-selector-resize-handle${isDragging ? ' active' : ''}`,
      onMouseDown: handleResizeStart,
    }),

    // 浏览区域
    h(
      'div',
      {
        class: 'prompt-selector-section',
        style: { flex: `${100 - splitPercent} 1 0%` },
      },
      [
        // 面包屑导航
        renderBreadcrumb(),

        // 搜索和排序控件（同一行）
        renderControls(),

        // Prompt列表（包含分类和Prompt）
        renderPromptList(),
      ],
    ),
  ]);
}
