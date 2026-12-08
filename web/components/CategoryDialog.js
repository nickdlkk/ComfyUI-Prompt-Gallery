/**
 * 分类编辑对话框
 */
import { h } from '../lib/preact.mjs';
import { useState, useEffect } from '../lib/hooks.mjs';
import { Dialog, DialogButton } from './Dialog.js';
import { Icon } from '../lib/icons.mjs';

export function CategoryDialog({ isOpen, mode, category, categories, currentCategoryId, onClose, onSave }) {
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState(currentCategoryId || 'root');
  const [defaultPrompt, setDefaultPrompt] = useState('');
  const [coverImagePath, setCoverImagePath] = useState('');
  const [categoryImages, setCategoryImages] = useState([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  // 初始化表单
  useEffect(() => {
    if (isOpen && category && mode === 'edit') {
      setName(category.name);
      setParentId(category.parentId || 'root');
      setDefaultPrompt(category.defaultPrompt || '');
      setCoverImagePath(category.coverImagePath || '');
    } else if (isOpen && mode === 'add') {
      setName('');
      setParentId(currentCategoryId || 'root');
      setDefaultPrompt('');
      setCoverImagePath('');
    }
    setError('');
  }, [isOpen, category, mode, currentCategoryId]);

  // 编辑模式下拉出该分类已归档的图片，供选择封面
  useEffect(() => {
    if (!isOpen || mode !== 'edit' || !category?.id) {
      setCategoryImages([]);
      return;
    }
    let cancelled = false;
    fetch(`/prompt_gallery/categories/${encodeURIComponent(category.id)}/images?limit=200`)
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled) setCategoryImages(data.images || []);
      })
      .catch(() => {
        if (!cancelled) setCategoryImages([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, mode, category?.id]);

  const handleSubmit = async () => {
    setError('');

    if (!name.trim()) {
      setError('分类名称不能为空');
      return;
    }

    setSaving(true);
    try {
      await onSave({
        name: name.trim(),
        // 编辑模式保留分类原有的父级，避免保存时被移动到当前浏览的分类下
        parentId: mode === 'edit' ? parentId : currentCategoryId || 'root',
        defaultPrompt: defaultPrompt.trim(),
        coverImagePath: coverImagePath,
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return h(
    Dialog,
    {
      isOpen,
      onClose,
      title: mode === 'add' ? '添加分类' : '编辑分类',
      titleIcon: h(Icon, { name: 'folder-plus', size: 18 }),
      maxWidth: '480px',
      footer: [
        h(DialogButton, { onClick: onClose }, '取消'),
        h(
          DialogButton,
          {
            variant: 'primary',
            onClick: handleSubmit,
            loading: saving,
          },
          saving ? '保存中...' : '保存',
        ),
      ],
    },
    h('div', { class: 'category-dialog-content' }, [
      error && h('div', { class: 'dialog-error' }, error),

      h('div', { class: 'form-group' }, [
        h('label', {}, '分类名称'),
        h('input', {
          type: 'text',
          value: name,
          onInput: (e) => setName(e.target.value),
          placeholder: '例如: 风景、人物、写实',
        }),
      ]),

      h('div', { class: 'form-group' }, [
        h('label', {}, '默认提示词'),
        h('textarea', {
          rows: 4,
          value: defaultPrompt,
          onInput: (e) => setDefaultPrompt(e.target.value),
          placeholder: '提示词选择器选中该分类时输出：没有封面图则用这段提示词',
        }),
        h(
          'div',
          { class: 'form-hint' },
          '优先级：分类封面图的提示词 > 这里的默认提示词 > 分类内 Prompt 拼接',
        ),
      ]),

      mode === 'edit' &&
        h('div', { class: 'form-group' }, [
          h('label', {}, '分类封面'),
          h(
            'select',
            {
              value: coverImagePath,
              onChange: (e) => setCoverImagePath(e.target.value),
            },
            [
              h('option', { value: '' }, '（不设置封面）'),
              ...categoryImages.map((img) =>
                h(
                  'option',
                  { value: img.imagePath },
                  `${img.imagePath.split('/').pop()}${img.isCover ? '（当前封面）' : ''}`,
                ),
              ),
            ],
          ),
          categoryImages.length === 0 &&
            h('div', { class: 'form-hint' }, '该分类还没有图片；用「保存到画廊」填写此分类名保存图片后即可选择'),
        ]),
    ]),
  );
}
