/**
 * Prompt Quick Pick Node
 * 「🎨 快速提示词」节点：完全复用 PromptSelectorWidget 的样式与功能，
 * 只把上半区的“分区列表”换成可拖动调高的提示词输入框；下半区与原「Prompt选择」一致。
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

      this.setSize([470, 700]);

      const nodeInstance = this;
      const textWidget = this.widgets?.find((w) => w.name === 'prompt_text');

      // 输入框画在复用的 PromptSelectorWidget 上半区，原生 widget 只存值
      if (textWidget) {
        textWidget.computeSize = () => [0, -4];
        textWidget.draw = () => {};
        textWidget.type = 'hidden';
      }

      const container = $el('div.prompt-selector-widget', {
        style: {
          width: '100%',
          minHeight: '260px',
          height: '100%',
          background: '#1e1e1e',
          borderRadius: '8px',
          padding: '12px',
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
          overflow: 'hidden',
        },
      });

      container.innerHTML = '<div class="prompt-selector-loading">Loading quick prompt picker…</div>';

      this.addDOMWidget('prompt_quick_pick_widget', 'div', container, {
        onDraw: () => {},
      });

      setTimeout(async () => {
        try {
          // 直接复用原 Prompt选择节点的组件，不另写一套
          const { PromptSelectorWidget } = await import('./components/PromptSelectorWidget.js');
          render(
            h(PromptSelectorWidget, {
              nodeInstance,
              selectedInput: null,
              metadataInput: null,
              quickMode: true,
              textWidget,
            }),
            container,
          );
        } catch (error) {
          console.error('[PromptQuickPick] Failed to load widget:', error);
          container.innerHTML =
            '<div class="prompt-selector-loading" style="color:#ff4444;">加载失败，请刷新页面重试</div>';
        }
      }, 100);
    };
  },
});
