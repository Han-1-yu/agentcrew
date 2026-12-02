/**
 * 元素构造原语。
 * h()/s() 用「属性 + 子节点」描述结构，杜绝字符串拼 HTML（XSS 面收窄到 0）。
 */
const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => [...(root || document).querySelectorAll(sel)];

function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.setAttribute('style', v);
    else if (k.startsWith('data-')) el.setAttribute(k, v);
    // aria-* 必须反射成属性：`el['aria-label'] = …` 这种连字符属性名只是在对象
    // 上挂了个 expando（Chromium 实测 getAttribute 为 null），屏幕阅读器和
    // [aria-xxx] 选择器都看不见它。
    else if (k.startsWith('aria-')) el.setAttribute(k, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el[k] = v;
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
  return el;
}
const SVG_NS = 'http://www.w3.org/2000/svg';
function s(tag, attrs, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const c of children.flat()) {
    if (c == null) continue;
    el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
  return el;
}

export {
  $,
  $$,
  SVG_NS,
  h,
  s,
};
