/**
 * PDF 翻译阅读器：加载 PDF → 提取每页文本 → 调用 SW 翻译 → 双语对照显示
 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const { t } = globalThis.AI_TR_I18N;
  let uiLang = 'auto';

  const tr = (key, vars) => t(uiLang, key, vars);

  const pdfUrl = new URLSearchParams(location.search).get('url');
  const state = { pdf: null, translating: false, showOriginal: true };

  function setStatus(text, ok = false) {
    const el = $('status');
    el.textContent = text || '';
    el.className = 'status' + (ok ? ' ok' : '');
  }

  function applyI18n() {
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = tr(el.dataset.i18n);
    });
  }

  /* ---------------- 加载设置与 PDF ---------------- */

  async function init() {
    try {
      const { settings } = await chrome.storage.sync.get('settings');
      uiLang = settings?.uiLang || 'auto';
    } catch { /* 默认 */ }
    applyI18n();

    if (!pdfUrl) {
      setStatus(tr('pdf_no_url'));
      return;
    }
    $('fileName').textContent = decodeURIComponent(pdfUrl.split('/').pop() || 'PDF');
    $('fileName').title = pdfUrl;

    pdfjsLib.GlobalWorkerOptions.workerSrc = '../lib/pdfjs/pdf.worker.min.js';
    setStatus(tr('pdf_loading'));
    try {
      state.pdf = await pdfjsLib.getDocument({ url: pdfUrl }).promise;
    } catch (e) {
      setStatus(tr('pdf_load_failed', { msg: e.message }));
      return;
    }
    $('pageInfo').textContent = tr('pdf_pages', { n: state.pdf.numPages });
    setStatus('');
    await renderAllPages();
  }

  /* ---------------- 文本提取 ---------------- */

  /** 提取单页文本：按 y 坐标聚行，再按段落合并 */
  async function extractPageText(pageNum) {
    const page = await state.pdf.getPage(pageNum);
    const tc = await page.getTextContent();
    if (!tc.items.length) return '';

    // 按 y 坐标分行（容差 3px 内视为同行）
    const lines = [];
    let curY = null;
    let cur = [];
    for (const item of tc.items) {
      const y = item.transform[5];
      if (curY === null || Math.abs(y - curY) > 3) {
        if (cur.length) lines.push(cur.join(''));
        cur = [];
        curY = y;
      }
      cur.push(item.str);
    }
    if (cur.length) lines.push(cur.join(''));

    return lines.map((s) => s.trim()).filter(Boolean).join('\n');
  }

  /** 把整页文本切成翻译块（每块 ≤1200 字符） */
  function splitBlocks(text, maxLen = 1200) {
    const blocks = [];
    const lines = text.split('\n');
    let cur = '';
    for (const line of lines) {
      if (cur.length + line.length + 1 > maxLen && cur) {
        blocks.push(cur);
        cur = '';
      }
      cur += (cur ? '\n' : '') + line;
    }
    if (cur) blocks.push(cur);
    return blocks;
  }

  /* ---------------- 渲染 ---------------- */

  async function renderAllPages() {
    const content = $('content');
    content.innerHTML = '';
    for (let n = 1; n <= state.pdf.numPages; n++) {
      const card = document.createElement('section');
      card.className = 'page-card';
      card.innerHTML = `
        <div class="page-num">${tr('pdf_page_num', { n })}</div>
        <details class="original-block" open>
          <summary>${tr('pdf_original')}</summary>
          <div class="original-text" id="orig-${n}"></div>
        </details>
        <div class="translated-text" id="trans-${n}" data-placeholder="${tr('pdf_waiting')}"></div>`;
      content.appendChild(card);

      const text = await extractPageText(n);
      $('orig-' + n).textContent = text || tr('pdf_no_text');
    }
  }

  /* ---------------- 翻译 ---------------- */

  async function translateAll() {
    if (state.translating || !state.pdf) return;
    state.translating = true;
    $('btnTranslateAll').disabled = true;

    try {
      for (let n = 1; n <= state.pdf.numPages; n++) {
        const text = $('orig-' + n).textContent;
        if (!text || text === tr('pdf_no_text')) continue;
        const target = $('trans-' + n);
        target.textContent = tr('panel_loading');

        const blocks = splitBlocks(text);
        const translatedParts = [];
        for (const block of blocks) {
          const resp = await chrome.runtime.sendMessage({ type: 'TRANSLATE_BATCH', texts: [block] }).catch((e) => ({ ok: false, error: e.message }));
          if (resp?.ok) translatedParts.push(resp.translations[0]);
          else translatedParts.push(tr('translate_failed', { msg: resp?.error || '' }));
        }
        target.textContent = translatedParts.join('\n\n');
        setStatus(tr('pdf_progress', { done: n, total: state.pdf.numPages }), true);
      }
      setStatus(tr('pdf_done'), true);
    } finally {
      state.translating = false;
      $('btnTranslateAll').disabled = false;
    }
  }

  $('btnTranslateAll').addEventListener('click', translateAll);
  $('btnToggleOriginal').addEventListener('click', () => {
    state.showOriginal = !state.showOriginal;
    document.querySelectorAll('.original-block').forEach((d) => { d.open = state.showOriginal; });
  });

  init();
})();
