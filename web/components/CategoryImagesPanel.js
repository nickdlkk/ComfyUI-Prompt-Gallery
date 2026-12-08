/**
 * 分类图片面板
 * 按分类展示通过「保存到画廊」写入的图片及其提示词。
 */
import { h } from '../lib/preact.mjs';
import { useEffect, useState } from '../lib/hooks.mjs';
import { buildImageUrl } from '../utils.js';
import { showToast } from './Toast.js';

const IMAGE_LIMIT = 120;

export function CategoryImagesPanel({ categoryId, categoryName }) {
  const [images, setImages] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    if (!categoryId || categoryId === 'root') {
      setImages([]);
      setTotal(0);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetch(`/prompt_gallery/categories/${encodeURIComponent(categoryId)}/images?limit=${IMAGE_LIMIT}`)
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        if (data.error) throw new Error(data.error);
        setImages(data.images || []);
        setTotal(data.total || 0);
      })
      .catch((err) => {
        if (!cancelled) showToast('加载分类图片失败: ' + err.message, 'error');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [categoryId]);

  if (!categoryId || categoryId === 'root') return null;

  const copyPrompt = async (e, promptString) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(promptString || '');
      showToast('已复制提示词', 'success');
    } catch (err) {
      showToast('复制失败: ' + err.message, 'error');
    }
  };

  return h('div', { class: 'category-images-panel' }, [
    h(
      'div',
      {
        class: 'category-images-header',
        onClick: () => setCollapsed((v) => !v),
        title: collapsed ? '展开' : '收起',
      },
      [
        h('span', { class: 'category-images-title' }, `本分类图片（${total}）`),
        loading && h('span', { class: 'category-images-loading' }, '加载中…'),
        h('span', { class: 'category-images-toggle' }, collapsed ? '▸' : '▾'),
      ],
    ),
    !collapsed &&
      images.length > 0 &&
      h(
        'div',
        { class: 'category-images-grid' },
        images.map((img) =>
          h(
            'div',
            {
              class: 'category-image-item' + (img.isCover ? ' is-cover' : ''),
              key: img.imagePath,
              title: img.promptString || '(无提示词)',
              onClick: () => window.open(buildImageUrl(img.imagePath), '_blank'),
            },
            [
              h('img', { src: buildImageUrl(img.imagePath), loading: 'lazy', alt: img.imagePath }),
              img.isCover && h('span', { class: 'category-image-cover-badge' }, '封面'),
              img.promptString &&
                h(
                  'button',
                  {
                    class: 'category-image-copy',
                    title: '复制该图提示词',
                    onClick: (e) => copyPrompt(e, img.promptString),
                  },
                  '复制',
                ),
            ],
          ),
        ),
      ),
    !collapsed &&
      !loading &&
      images.length === 0 &&
      h('div', { class: 'category-images-empty' }, '该分类还没有保存过图片（保存到画廊时填写分类名即可归档）'),
    !collapsed && total > images.length && h('div', { class: 'category-images-more' }, `仅显示最近 ${images.length} 张，共 ${total} 张`),
  ]);
}
