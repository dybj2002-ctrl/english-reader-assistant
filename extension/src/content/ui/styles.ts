// Shadow DOM 内样式（页面 CSS 无法穿透，扩展样式不污染页面）
// 设计语言对齐 ChatGPT/Codex 客户端：白底、细边框、大圆角、黑色主按钮、克制阴影
export const SHADOW_CSS = `
/* 注意：卡片挂在 Shadow DOM 里，:root 在 shadow tree 内不匹配任何元素，
   CSS 变量必须定义在 :host 上，否则全部 var() 失效 → 卡片透明裸奔 */
:host {
  all: initial;
  --er-fg: #0d0d0d; --er-fg-2: #5d5d5d; --er-fg-3: #8f8f8f;
  --er-bg: #ffffff; --er-bg-2: #f7f7f8; --er-bg-3: #f4f4f4;
  --er-border: #ececec; --er-border-2: #e5e5e5;
}
* { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", ui-sans-serif, "PingFang SC", "Microsoft YaHei", sans-serif; }
.er-card, .er-panel, .er-actionbar, .er-toast, .er-fab {
  color: var(--er-fg); font-size: 14px; line-height: 1.6;
}
.er-card { background: var(--er-bg); border-radius: 16px; box-shadow: 0 12px 32px rgba(0,0,0,.10), 0 2px 8px rgba(0,0,0,.05); width: 340px; max-width: calc(100vw - 24px); overflow: hidden; border: 1px solid var(--er-border); }
.er-card-head { padding: 16px 18px 10px; background: var(--er-bg); border-bottom: 1px solid var(--er-border); }
.er-lemma { font-size: 20px; font-weight: 600; letter-spacing: .1px; color: var(--er-fg); }
.er-phonetic { color: var(--er-fg-3); font-size: 13px; margin-left: 8px; }
.er-badges { display: flex; gap: 6px; margin-top: 8px; flex-wrap: wrap; }
.er-badge { font-size: 11px; padding: 2px 9px; border-radius: 999px; background: var(--er-bg-3); color: var(--er-fg-2); font-weight: 500; }
.er-badge.warn { background: #fceaea; color: #b3261e; }
.er-badge.lib { background: #e8f3ec; color: #1a7f37; }
.er-body { padding: 12px 18px; }
.er-meaning { font-size: 15px; font-weight: 600; color: var(--er-fg); margin-bottom: 4px; }
.er-sub { color: var(--er-fg-3); font-size: 12px; }
.er-example { margin-top: 10px; padding: 10px 12px; background: var(--er-bg-2); border: 1px solid var(--er-border); border-radius: 10px; font-size: 13px; color: #3d3d3d; }
.er-actions { display: flex; gap: 8px; padding: 12px 18px 16px; flex-wrap: wrap; border-top: 1px solid var(--er-border); }
.er-btn { cursor: pointer; border: none; background: var(--er-bg-3); color: var(--er-fg); padding: 6px 14px; border-radius: 999px; font-size: 13px; font-weight: 500; transition: background .15s ease; }
.er-btn:hover { background: #e6e6e6; }
.er-btn.primary { background: var(--er-fg); color: #fff; }
.er-btn.primary:hover { background: #2f2f2f; }
.er-btn:disabled { opacity: .5; cursor: default; }
.er-actionbar { display: flex; gap: 2px; background: var(--er-bg); padding: 4px; border-radius: 12px; border: 1px solid var(--er-border); box-shadow: 0 8px 24px rgba(0,0,0,.10); }
.er-actionbar button { border: none; background: transparent; color: var(--er-fg); padding: 6px 12px; border-radius: 8px; font-size: 13px; cursor: pointer; white-space: nowrap; }
.er-actionbar button:hover { background: var(--er-bg-3); }
.er-toast { position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%); background: var(--er-fg); color: #fff; padding: 10px 18px; border-radius: 12px; font-size: 13px; box-shadow: 0 8px 24px rgba(0,0,0,.18); z-index: 2147483647; max-width: 80vw; }
.er-toast.warn { background: #b3261e; }
.er-panel { background: var(--er-bg); border: 1px solid var(--er-border); border-radius: 12px; padding: 10px 14px; margin: 8px 0; box-shadow: 0 4px 14px rgba(0,0,0,.05); font-size: 14px; }
.er-panel .zh { color: var(--er-fg); font-weight: 500; }
.er-panel .en { color: var(--er-fg-3); font-size: 12px; margin-bottom: 4px; }
.er-panel .err { color: #b91c1c; font-size: 13px; }
.er-panel .meta { display: flex; gap: 8px; margin-top: 6px; align-items: center; flex-wrap: wrap; }
.er-panel .meta button { font-size: 12px; }
.er-struct { margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--er-border-2); font-size: 13px; }
.er-struct .label { font-weight: 700; color: var(--er-fg); margin-right: 4px; }
.er-struct ul { margin: 4px 0 6px; padding-left: 18px; }
.er-struct li { margin: 2px 0; color: #3d3d3d; }
.er-fab { position: fixed; right: 18px; bottom: 18px; z-index: 2147483640; display: flex; flex-direction: column; gap: 8px; align-items: flex-end; }
.er-fab button { cursor: pointer; border: 1px solid var(--er-border-2); background: var(--er-bg); color: var(--er-fg); padding: 7px 16px; border-radius: 999px; font-size: 13px; font-weight: 600; box-shadow: 0 4px 14px rgba(0,0,0,.08); transition: background .15s ease; }
.er-fab button:hover { background: var(--er-bg-3); }
.er-fab button.ghost { background: var(--er-bg); color: var(--er-fg-2); }
.er-fab button:disabled { opacity: .55; cursor: default; }
.er-sent-btn { display: inline-block; vertical-align: super; font-size: 10px; line-height: 14px; padding: 0 7px; margin-left: 3px; border-radius: 999px; background: var(--er-bg); color: var(--er-fg-3); border: 1px solid var(--er-border-2); cursor: pointer; font-weight: 700; }
.er-spinner { display: inline-block; width: 12px; height: 12px; border: 2px solid var(--er-border-2); border-top-color: var(--er-fg); border-radius: 50%; animation: er-spin .7s linear infinite; vertical-align: -2px; margin-right: 6px; }
@keyframes er-spin { to { transform: rotate(360deg); } }
`;
