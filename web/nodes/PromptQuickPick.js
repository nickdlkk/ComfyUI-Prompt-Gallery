/**
 * Prompt Quick Pick Node
 * 「🎨 快速提示词」节点：顶部原生提示词输入框 + 下方图库选择区
 *
 * 与 PromptsSelector 的关系：独立节点，不含分区，只做单选 + 输入框同步
 */

import { app } from '../../../scripts/app.js';
import { $el } from '../../../scripts/ui.js';
import { h, render } from '../lib/preact.mjs';
import { useState, useEffect, useMemo } from '../lib/hooks.mjs';

if (!self.preactCore) self.preactCore = { h, render, createElement: h };
if (!self.preactHooks) self.preactHooks = { useState, useEffect, useMemo };

app.registerExtension({
  name: 'PromptGallery.PromptQuickPick',

  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name !== 'PromptQuickPick') return;

    const onNodeCreated = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () {
      onNodeCreated?.apply(this, arguments);

      this.setSize([440, 680]);

      const nodeInstance = this;
      const textWidget = this.widgets?.find((w) => w.name === 'prompt_text');

      // 提示词输入框：多行文本，给一个固定可见高度
      if (textWidget) {
        textWidget.options = textWidget.options || {};
        textWidget.options.multiline = true;
        const originalCompute = textWidget.computeSize?.bind(textWidget);
        textWidget.computeSize = (width) => {
          const size = originalCompute ? originalCompute(width) : [width, 24];
          return [size[0], Math.max(size[1], 80)];
        };
        textWidget.inputEl?.setAttribute?.('rows', '4');
      }

      const container = $el('div.pqp-container', {
        style: {
          width: '100%',
          height: '100%',
          minHeight: '360px',
          background: '#1e1e1e',
          borderRadius: '8px',
          padding: '8px',
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        },
      });

      container.innerHTML = '<div class="pqp-empty">Loading prompt picker…</div>';

      const domWidget = this.addDOMWidget('prompt_quick_pick_widget', 'div', container, {
        onDraw: () => {},
      });
      if (domWidget) {
        domWidget.computeSize = (width) => [width, 380];
        domWidget.serialize = false;
      }

      setTimeout(async () => {
        try {
          const { PromptQuickPickWidget } = await import('./components/PromptQuickPickWidget.js');
          render(h(PromptQuickPickWidget, { nodeInstance, textWidget }), container);
        } catch (error) {
          console.error('[PromptQuickPick] Failed to load widget:', error);
          container.innerHTML =
            '<div class="pqp-empty" style="color:#ff4444;">加载失败，请刷新页面重试</div>';
        }
      }, 100);
    };
  },
});
