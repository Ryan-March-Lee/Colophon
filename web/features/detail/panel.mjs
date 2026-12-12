import {fieldLabel} from '../metadata/fields.mjs';
import * as Retrieval from '../../retrieval.mjs';

export function createDetailPanel({library, overlay, escapeHTML:esc, icon, hooks}) {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const panel = $('#detail');
  let selectedId = null;
  let returnSelector = null;
  let scrollToTop = false;

  function renderDetail(){
    const el = panel;
    const p = library.getPaper(selectedId);
    el.hidden = !p;
    syncDetailListLayout();
    hooks.onVisibilityChange();
    if(el.hidden){
      el.innerHTML = '';
      return;
    }
    const prevScroll = $('#dhead') ? $('#dhead').scrollTop : 0;

    const readerAction = hooks.readerAction();
    const abstract = p.abstract.trim();
    const missingCount = (p.missing || []).length;
    const status = Retrieval.labelState(p);
    const statusLabel = {review:'待补全', untagged:'未打标', tagged:'已打标'}[status];
    const reviewActions = status === 'review' ? '<div class="detail-review-actions">' +
      '<button class="btn primary" data-act="fetch-meta" data-id="' + esc(p.id) + '">抓取元数据</button>' +
      '<button class="btn" data-act="edit-meta" data-id="' + esc(p.id) + '" aria-haspopup="dialog">手动补全</button></div>' : '';
    const identifiers = [p.doi ? 'DOI: ' + p.doi : '', p.arxivId ? 'arXiv: ' + p.arxivId : ''].filter(Boolean);

    el.innerHTML = '<div class="dtopbar">' +
        '<span class="dtopbar-title">文献详情</span>' +
        '<button class="btn icon detail-close" data-act="close-detail" aria-label="关闭详情" title="关闭详情">' +
          icon('<path d="m18 6-12 12M6 6l12 12"/>') + '</button>' +
      '</div><div class="dhead" id="dhead">' +
        '<h2 class="detail-title">' + esc(p.title) + '</h2>' +
        '<p class="detail-byline">' + esc([p.year, p.authors?.join('、'), p.venue].filter(Boolean).join(' · ')) + '</p>' +
        '<div class="detail-actions"><button class="btn primary" data-act="' + readerAction + '" data-id="' + esc(p.id) + '">' + (p.hasFile ? '打开 PDF' : '补 PDF') + '</button>' +
          '<button class="btn" data-act="copy-cite" data-id="' + esc(p.id) + '">复制引用</button>' +
          '<button class="btn delete-paper-action delete-paper-trigger" data-act="delete-paper" data-id="' + esc(p.id) + '" aria-haspopup="dialog">删除文献</button></div>' +
        '<section class="detail-abstract"><h3 class="slabel">摘要</h3>' +
        (abstract ? '<p class="dabs">' + esc(abstract) + '</p>' :
          '<p class="dabs-miss">暂无摘要</p>') + '</section>' +
         '<section class="dmeta" aria-label="元数据">' +
           '<div class="dmeta-head"><h3 class="slabel">元数据 <span class="detail-state ' + status + '">' + statusLabel + '</span></h3>' +
             '<details class="dmeta-menu"><summary title="元数据操作" aria-label="元数据操作">' +
               '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">' +
               '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg></summary>' +
               '<div class="dmeta-menu-actions">' +
                 '<button data-act="edit-meta" data-id="' + esc(p.id) + '" aria-haspopup="dialog">修改元数据</button>' +
                 '<button data-act="refresh-meta" data-id="' + esc(p.id) + '" aria-haspopup="dialog">重新抓取元数据</button>' +
               '</div></details></div>' +
           '<div class="dmeta-info">' +
             (missingCount ? '<p class="dmeta-missing">缺：' + (p.missing || []).map(field => esc(fieldLabel(field))).join(' · ') + '</p>' : '') +
              reviewActions +
             identifiers.map(value => '<p>' + esc(value) + '</p>').join('') +
           '</div>' +
        '</section>' +
        '<section class="dnote">' +
          '<h3 class="slabel">我的笔记 <span class="hint">打开 PDF 后编辑</span></h3>' +
          (p.note ? '<p class="dnote-text">' + esc(p.note) + '</p>' : '<p class="dabs-miss">暂无笔记</p>') +
        '</section>' +
      '</div>';

    el.scrollTop = 0;

    const dh = $('#dhead');
    if(dh){
      if(scrollToTop) dh.scrollTop = 0;
      else dh.scrollTop = prevScroll;
    }
    scrollToTop = false;
  }

  function selectPaper(id){
    if(!library.getPaper(id)) return;
    selectedId = id;
    returnSelector = '[data-act="select"][data-id="' + CSS.escape(id) + '"]';
    scrollToTop = true;
    updateDetailSelection();
    renderDetail();
    $('#detail .detail-close')?.focus({preventScroll:true});
  }

  function updateDetailSelection(){
    for(const button of $$('#papers [data-act="select"]')){
      const current = button.dataset.id === selectedId;
      button.setAttribute('aria-expanded',String(current));
      button.closest('.paper').classList.toggle('on',current);
    }
  }

  function reset(){
    selectedId = null;
    returnSelector = null;
    scrollToTop = false;
  }

  function closeDetail(){
    const returnTo = returnSelector && $(returnSelector);
    reset();
    updateDetailSelection();
    renderDetail();
    if(returnTo && !returnTo.disabled) returnTo.focus({preventScroll:true});
    else hooks.focusWorkspaceTitle();
  }

  function syncDetailListLayout(remeasure = false){
    const list = $('#papers');
    const column = list.closest('.listcol');
    const wasCompact = column.classList.contains('detail-list-compact');
    const compact = selectedId !== null && !overlay.matches;
    if(compact === wasCompact && (!compact || !remeasure)) return;

    const scroll = list.scrollTop;
    const rows = $$('.paper',list);
    column.classList.remove('detail-list-compact');
    for(const row of rows){
      row.style.removeProperty('--paper-height');
      row.style.removeProperty('--paper-title-lines');
    }
    if(compact){
      // Keep the full-width row heights and title line counts when the detail panel takes space.
      const sizes = rows.map(row => {
        const title = $('.ptitle button span',row);
        const lineHeight = parseFloat(getComputedStyle(title).lineHeight);
        return [row.getBoundingClientRect().height, Math.max(1, Math.round(title.getBoundingClientRect().height / lineHeight))];
      });
      rows.forEach((row,index) => {
        const [height, lines] = sizes[index];
        row.style.setProperty('--paper-height',height + 'px');
        row.style.setProperty('--paper-title-lines',lines);
      });
      column.classList.add('detail-list-compact');
    }
    list.scrollTop = scroll;
  }

  let detailLayoutFrame = 0;
  function scheduleDetailListLayout(){
    if(selectedId === null || detailLayoutFrame) return;
    detailLayoutFrame = requestAnimationFrame(() => {
      detailLayoutFrame = 0;
      syncDetailListLayout(true);
    });
  }
  $('#papers').addEventListener('toggle', event => {
    if(event.target.matches('.paper-meta-more')) scheduleDetailListLayout();
  },true);
  window.addEventListener('resize',scheduleDetailListLayout);
  overlay.addEventListener('change',scheduleDetailListLayout);

  function copyCitation(p){
    const year = p.tags.year?.[0] || 'n.d.';
    const authors = p.authors?.length ? p.authors.join(', ') : '佚名';
    const venue = p.venue ? p.venue + ', ' : '';
    const text = authors + '. ' + p.title + '. ' + venue + year + '.';
    if(navigator.clipboard?.writeText){
      navigator.clipboard.writeText(text).then(() => hooks.notify('引用已复制'), () => hooks.notify('复制失败，可手动选择'));
    }else hooks.notify('当前浏览器不支持自动复制');
  }

  const openMenu = () => $('.dmeta-menu[open]', panel);
  document.addEventListener('click', event => {
    const menu = openMenu();
    if(menu && !menu.contains(event.target)) menu.open = false;
  }, true);

  $('#app').addEventListener('click', event => {
    const button = event.target.closest('[data-act]');
    const row = event.target.closest('#papers .paper');
    if(!button){
      if(row && !event.target.closest('a, input, select, textarea, label, summary, button')) selectPaper(row.dataset.id);
      return;
    }
    if(!row && !panel.contains(button)) return;
    const act = button.dataset.act;
    const paper = library.getPaper(button.dataset.id);
    if(act === 'close-detail') closeDetail();
    else if(act === 'select') selectPaper(button.dataset.id);
    else if(act === 'copy-cite' && paper) copyCitation(paper);
    else if(act === 'delete-paper' && paper) hooks.confirmDelete(paper, button);
    else if((act === 'open-pdf' || act === 'tag-paper') && paper) hooks.openReader(paper.id, button, act === 'tag-paper');
    else if(panel.contains(button) && act === 'fetch-meta' && paper) hooks.fetchMetadata(paper.id, button);
    else if(panel.contains(button) && act === 'edit-meta' && paper){
      openMenu()?.removeAttribute('open');
      hooks.editMetadata(paper.id);
    }else if(panel.contains(button) && act === 'refresh-meta' && paper){
      openMenu()?.removeAttribute('open');
      hooks.refreshMetadata(paper.id);
    }else return;
    event.stopPropagation();
  });

  return Object.freeze({
    render:renderDetail, select:selectPaper, close:closeDetail, reset, measure:syncDetailListLayout,
    selectedId:() => selectedId,
    isOpen:() => selectedId !== null,
    scrollToTop() { scrollToTop = true; },
    reconcile(papers) {
      if(selectedId === null || papers.some(paper => paper.id === selectedId)) return false;
      const wasFocused = panel.contains(document.activeElement);
      reset();
      return wasFocused;
    },
    closeMetadataMenu() {
      const menu = openMenu();
      if(!menu) return false;
      menu.open = false;
      $('summary', menu).focus();
      return true;
    },
    focusMetadataAction(itemId) {
      if(selectedId === itemId){
        const action = $('.detail-review-actions [data-act="fetch-meta"]', panel) || $('.dmeta-menu summary', panel);
        action?.focus({preventScroll:true});
      }else hooks.focusWorkspaceTitle();
    },
  });
}
