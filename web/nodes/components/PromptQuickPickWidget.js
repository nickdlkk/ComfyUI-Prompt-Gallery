/**
 * Prompt Quick Pick Widget
 * 「🎨 快速提示词」节点下方的图库选择区
 *
 * 设计要点：
 * - 顶部提示词由节点原生 multiline widget 提供（可直接打字、随 workflow 保存）
 * - 下方是精简版图库：单分类逐层浏览 + 搜索 + 列表/封面网格，单选
 * - 选中标签 -> 写入提示词 widget（两者同步）；手改提示词 -> 自动解除标签绑定
 */

import { h } from '../../lib/preact.mjs';
import { useState, useMemo, useEffect, useCallback, useRef } from '../../lib/hooks.mjs';
import { fetchGalleryData, fetchCategories, flattenCategories, fetchCovers, buildImageUrl, searchAll, Storage } from '../../utils.js';
import { showToast } from '../../components/Toast.js';

const KEY_SEP = '\u0001';

function promptKey(prompt) {
  return `${prompt.categoryId}${KEY_SEP}${prompt.value}`;
}

export function PromptQuickPickWidget({ nodeInstance, textWidget }) {
  const [categories, setCategories] = useState([]);       // 全量扁平分类（含 root）
  const [tree, setTree] = useState([]);                   // 分类树（用于面包屑）
  const [prompts, setPrompts] = useState([]);
  const [childCategories, setChildCategories] = useState([]);
  const [currentCategory, setCurrentCategory] = useState('root');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selectedKey, setSelectedKey] = useState(null);
  const [coverMap, setCoverMap] = useState({});

  const [viewMode, setViewMode] = useState(() => {
    try {
      return localStorage.getItem('promptGallery.quickPickView') === 'grid' ? 'grid' : 'list';
    } catch (e) {
      return 'grid';
    }
  });

  const [coverScale, setCoverScale] = useState(() => {
    try {
      const saved = parseFloat(localStorage.getItem('promptGallery.selectorCoverSize'));
      if (!isNaN(saved)) return Math.min(1.5, Math.max(0.5, saved));
      return Storage.getCardSize();
    } catch (e) {
      return 1;
    }
  });

  const lastSyncedTextRef = useRef(null);

  // ---- 写回节点 ----
  const writeText = useCallback(
    (text) => {
      lastSyncedTextRef.current = text;
      if (textWidget) textWidget.value = text;
      if (nodeInstance?.inputs) {
        const idx = nodeInstance.inputs.findIndex((i) => i.name === 'prompt_text');
        if (idx >= 0) nodeInstance.inputs[idx].value = text;
      }
      nodeInstance?.graph?.change?.();
      nodeInstance?.setDirtyCanvas?.(true, true);
    },
    [nodeInstance, textWidget],
  );

  // ---- 数据加载 ----
  const loadCategory = useCallback(async (categoryId) => {
    setLoading(true);
    try {
      const data = await fetchGalleryData(categoryId);
      setPrompts(data.prompts || []);
      setChildCategories(data.childCategories || []);
      setCurrentCategory(categoryId);
      setSearchQuery('');
      setSearchResults(null);
    } catch (err) {
      console.error('[PromptQuickPick] 加载分类失败:', err);
      showToast('加载图库失败', 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadCategories = useCallback(async () => {
    try {
      const rootData = await fetchGalleryData('root');
      const treeData = await fetchCategories();
      setTree(treeData || []);
      setCategories([{ id: 'root', name: '根分类', parentId: null }, ...flattenCategories(treeData || [])]);
      setPrompts(rootData.prompts || []);
      setChildCategories(rootData.childCategories || []);
    } catch (err) {
      console.error('[PromptQuickPick] 加载分类树失败:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCategories();
  }, [loadCategories]);

  // ---- 搜索 ----
  useEffect(() => {
    const query = searchQuery.trim();
    if (!query) {
      setSearchResults(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const result = await searchAll(query, 80);
        if (!cancelled) setSearchResults(result.prompts || result.items || []);
      } catch (err) {
        console.error('[PromptQuickPick] 搜索失败:', err);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery]);

  // ---- 封面 ----
  const visiblePrompts = useMemo(
    () => (searchResults ? searchResults : prompts),
    [searchResults, prompts],
  );

  useEffect(() => {
    if (!visiblePrompts.length) return;
    const missing = visiblePrompts
      .filter((p) => !p.coverImagePath)
      .map((p) => `${p.categoryId}:${p.value}`)
      .filter((k) => !(k in coverMap));
    if (!missing.length) return;
    let cancelled = false;
    (async () => {
      try {
        const result = await fetchCovers(missing);
        if (cancelled) return;
        if (result.covers && Object.keys(result.covers).length) {
          setCoverMap((prev) => ({ ...prev, ...result.covers }));
        }
      } catch (err) {
        console.error('[PromptQuickPick] 获取封面失败:', err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [visiblePrompts, coverMap]);

  // ---- 选中同步 ----
  const applyPrompt = useCallback(
    (prompt) => {
      writeText(prompt.value || '');
      setSelectedKey(promptKey(prompt));
      showToast(`已选择：${prompt.name || prompt.value.slice(0, 20)}`, 'success');
    },
    [writeText],
  );

  // 用户手改提示词 -> 解除标签绑定（轮询检测，Textarea widget 没有可靠回调）
  useEffect(() => {
    const timer = setInterval(() => {
      if (!textWidget) return;
      const current = textWidget.value || '';
      if (lastSyncedTextRef.current === null) {
        lastSyncedTextRef.current = current;
        return;
      }
      if (current !== lastSyncedTextRef.current) {
        lastSyncedTextRef.current = current;
        setSelectedKey(null);
      }
    }, 500);
    return () => clearInterval(timer);
  }, [textWidget]);

  const handleCoverScaleChange = (value) => {
    const val = Math.min(1.5, Math.max(0.5, parseFloat(value) || 1));
    setCoverScale(val);
    try {
      localStorage.setItem('promptGallery.selectorCoverSize', String(val));
    } catch (e) {
      /* 忽略 */
    }
  };

  const toggleViewMode = () => {
    const next = viewMode === 'grid' ? 'list' : 'grid';
    setViewMode(next);
    try {
      localStorage.setItem('promptGallery.quickPickView', next);
    } catch (e) {
      /* 忽略 */
    }
  };

  // ---- 面包屑 ----
  const breadcrumb = useMemo(() => {
    const path = [];
    let cursor = currentCategory;
    const seen = new Set();
    while (cursor && cursor !== 'root' && !seen.has(cursor)) {
      seen.add(cursor);
      const cat = categories.find((c) => c.id === cursor);
      if (!cat) break;
      path.unshift(cat);
      cursor = cat.parentId;
    }
    return path;
  }, [categories, currentCategory]);

  const parentId = useMemo(() => {
    if (currentCategory === 'root') return null;
    const cat = categories.find((c) => c.id === currentCategory);
    return cat?.parentId || 'root';
  }, [categories, currentCategory]);

  // ---- 渲染 ----
  const renderList = () => {
    const showCats = !searchResults && childCategories.length > 0;
    return h('div', { class: 'pqp-list' }, [
      showCats &&
        h(
          'div',
          { class: 'pqp-section' },
          childCategories.map((cat) =>
            h(
              'div',
              {
                key: `cat-${cat.id}`,
                class: 'pqp-row pqp-row-cat',
                title: `进入分类：${cat.name}`,
                onDblClick: () => loadCategory(cat.id),
                onClick: () => loadCategory(cat.id),
              },
              [
                h('span', { class: 'pqp-cat-icon' }, '📁'),
                h('span', { class: 'pqp-row-name' }, cat.name),
                cat.defaultPrompt ? h('span', { class: 'pqp-row-hint' }, cat.defaultPrompt.slice(0, 24)) : null,
                h('span', { class: 'pqp-row-count' }, '›'),
              ],
            ),
          ),
        ),
      visiblePrompts.length === 0 && !showCats && !loading
        ? h('div', { class: 'pqp-empty' }, searchResults ? '没有匹配的标签' : '这个分类还没有标签')
        : visiblePrompts.map((prompt) => {
            const key = promptKey(prompt);
            const active = key === selectedKey;
            return h(
              'div',
              {
                key: `p-${key}`,
                class: `pqp-row pqp-row-prompt${active ? ' pqp-row-active' : ''}`,
                title: prompt.value,
                onClick: () => applyPrompt(prompt),
              },
              [
                h('span', { class: 'pqp-check' }, active ? '✓' : ''),
                h('span', { class: 'pqp-row-name' }, prompt.name || prompt.value),
                searchResults
                  ? h('span', { class: 'pqp-row-hint' }, prompt.categoryName || prompt.categoryId || '')
                  : null,
              ],
            );
          }),
    ]);
  };

  const renderGrid = () => {
    const showCats = !searchResults && childCategories.length > 0;
    const gridStyle = `grid-template-columns: repeat(auto-fill, minmax(${Math.round(96 * coverScale)}px, 1fr));`;
    return h('div', { class: 'pqp-grid-wrap' }, [
      h(
        'div',
        { class: 'prompt-selector-cover-grid', style: gridStyle },
        [
          ...(showCats
            ? childCategories.map((cat) => {
                const cover = cat.coverImagePath ? buildImageUrl(cat.coverImagePath) : '';
                return h(
                  'div',
                  {
                    key: `cat-${cat.id}`,
                    class: 'prompt-selector-cover-card prompt-selector-cover-card-category',
                    title: `进入分类：${cat.name}`,
                    onClick: () => loadCategory(cat.id),
                  },
                  [
                    cover
                      ? h('img', { class: 'prompt-selector-cover-thumb', src: cover, loading: 'lazy' })
                      : h('div', { class: 'prompt-selector-cover-empty' }, '📁'),
                    h('div', { class: 'prompt-selector-cover-name' }, cat.name),
                  ],
                );
              })
            : []),
          ...visiblePrompts.map((prompt) => {
            const key = promptKey(prompt);
            const active = key === selectedKey;
            const coverPath = prompt.coverImagePath || coverMap[`${prompt.categoryId}:${prompt.value}`];
            const cover = coverPath ? buildImageUrl(coverPath) : '';
            return h(
              'div',
              {
                key: `p-${key}`,
                class: `prompt-selector-cover-card${active ? ' selected' : ''}`,
                title: prompt.value,
                onClick: () => applyPrompt(prompt),
              },
              [
                cover
                  ? h('img', { class: 'prompt-selector-cover-thumb', src: cover, loading: 'lazy' })
                  : h('div', { class: 'prompt-selector-cover-empty' }, (prompt.name || prompt.value).slice(0, 12)),
                h('div', { class: 'prompt-selector-cover-name' }, prompt.name || prompt.value),
              ],
            );
          }),
        ],
      ),
      visiblePrompts.length === 0 && !showCats && !loading
        ? h('div', { class: 'pqp-empty' }, searchResults ? '没有匹配的标签' : '这个分类还没有标签')
        : null,
    ]);
  };

  return h('div', { class: 'pqp-root' }, [
    // 工具条
    h('div', { class: 'pqp-toolbar' }, [
      h('button', {
        class: 'pqp-btn',
        title: '返回上级分类',
        disabled: currentCategory === 'root' || !!searchResults,
        onClick: () => loadCategory(parentId || 'root'),
      }, '←'),
      h('input', {
        class: 'pqp-search',
        type: 'text',
        placeholder: '搜索标签…',
        value: searchQuery,
        onInput: (e) => setSearchQuery(e.target.value),
      }),
      h('button', {
        class: 'pqp-btn',
        title: viewMode === 'grid' ? '切换为列表视图' : '切换为封面视图',
        onClick: toggleViewMode,
      }, viewMode === 'grid' ? '☰' : '▦'),
      viewMode === 'grid'
        ? h('input', {
            class: 'pqp-range',
            type: 'range',
            min: '0.5',
            max: '1.5',
            step: '0.05',
            value: coverScale,
            title: `封面大小 ${Math.round(coverScale * 100)}%`,
            onInput: (e) => handleCoverScaleChange(e.target.value),
          })
        : null,
      h('button', {
        class: 'pqp-btn',
        title: '刷新图库',
        onClick: async () => {
          await loadCategories();
          await loadCategory(currentCategory);
        },
      }, '⟳'),
    ]),

    // 面包屑 / 当前绑定
    h('div', { class: 'pqp-crumbs' }, [
      h('span', {
        class: `pqp-crumb${currentCategory === 'root' && !searchResults ? ' active' : ''}`,
        onClick: () => loadCategory('root'),
      }, '全部'),
      ...breadcrumb.map((cat) =>
        h('span', {
          key: `crumb-${cat.id}`,
          class: `pqp-crumb${cat.id === currentCategory ? ' active' : ''}`,
          onClick: () => loadCategory(cat.id),
        }, ` / ${cat.name}`),
      ),
      selectedKey
        ? h('span', { class: 'pqp-badge' }, '已绑定标签')
        : (textWidget?.value || '').trim()
          ? h('span', { class: 'pqp-badge pqp-badge-custom' }, '自定义内容')
          : null,
    ]),

    // 内容
    h('div', { class: 'pqp-content' }, [
      loading
        ? h('div', { class: 'pqp-empty' }, '加载中…')
        : viewMode === 'grid'
          ? renderGrid()
          : renderList(),
    ]),
  ]);
}
