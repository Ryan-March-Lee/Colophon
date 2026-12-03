import {createConversation} from './conversation.mjs';
import {chatHTML, launcherHTML, panelHeading, syncPanel} from './view.mjs';

const STORAGE_KEY = 'colophon:conv';
const scopeKey = ids => ids.slice().sort().join(',');
const createListSession = () => ({...createConversation(), draft:''});

export function createListQuestions({document, request, ask, storage, getSettings, getPaper, getResults,
  escapeHTML:esc, notify, beforeOpen, onCitation, canFocus}) {
  const launcher = document.querySelector('#multiAiLauncher');
  const panel = document.querySelector('#multiAiPanel');
  const underlay = ['#papers', '#searchHeader', '#organizeHeader'].map(selector => document.querySelector(selector));
  let open = false;
  let itemIds = [];
  let key;
  let session = createListSession();

  function render({bottom = false, focus = false} = {}) {
    const total = itemIds.length;
    if (!total) open = false;
    launcher.innerHTML = total ? launcherHTML('multi-ai-open', panel.id, open, total + ' 篇') : '';
    syncPanel(launcher, panel, open);
    for (const element of underlay) element.inert = open;
    if (!total) { panel.replaceChildren(); return; }
    const input = panel.querySelector('#chatInput');
    const previousFocus = input && document.activeElement === input;
    const previousScroll = panel.querySelector('#msgs')?.scrollTop || 0;
    panel.innerHTML = panelHeading('多文献问答', '当前列表 · ' + total + ' 篇文献', 'multi-ai-close', '关闭多文献问答', esc) +
      chatHTML({session, total, settings:getSettings(), getPaper, esc});
    const composer = panel.querySelector('#chatInput');
    if (composer) composer.value = session.draft;
    const messages = panel.querySelector('#msgs');
    messages.scrollTop = bottom ? messages.scrollHeight : previousScroll;
    if (open && (focus || previousFocus) && canFocus()) focusComposer();
  }

  function focusComposer() {
    const target = panel.querySelector('#chatInput:not(:disabled), .nokey [data-act="open-settings"]') ||
      panel.querySelector('[data-act="multi-ai-close"]');
    target?.focus({preventScroll:true});
  }

  function syncScope(papers) {
    itemIds = papers.map(paper => paper.id);
    const next = scopeKey(itemIds);
    if (key !== undefined && key !== next) {
      if (session.chat.length || session.busy) {
        storage.removeItem(STORAGE_KEY);
        notify('范围变了，已开始新对话');
      }
      // Session identity is the scope version, even if the user later returns to the same IDs.
      session = createListSession();
    }
    key = next;
  }

  function close(restoreFocus = true) {
    if (!open) return;
    open = false;
    render();
    if (restoreFocus) launcher.querySelector('button')?.focus({preventScroll:true});
  }

  function send(text) {
    const owner = session;
    const requestKey = key;
    return ask({text, itemIds:itemIds.slice(), session:owner, includeCitations:true,
      isCurrent:() => owner === session && requestKey === scopeKey(getResults().map(paper => paper.id)),
      onChange(complete) {
        if (!complete) owner.draft = '';
        render({bottom:true, focus:complete});
      },
      onSuccess:() => storage.setItem(STORAGE_KEY, JSON.stringify({id:owner.conversationId, ids:requestKey})),
    });
  }

  async function restore() {
    try {
      syncScope(getResults());
      const saved = JSON.parse(storage.getItem(STORAGE_KEY) || 'null');
      if (!saved?.id || saved.ids !== key) return;
      const owner = session;
      const res = await request('/api/conversations/' + encodeURIComponent(saved.id));
      if (!res.ok) return;
      const data = await res.json();
      if (owner !== session || owner.chat.length || owner.busy || saved.ids !== scopeKey(getResults().map(paper => paper.id))) return;
      const messages = (data.messages || []).filter(message => message.role !== 'system');
      if (!messages.length) return;
      owner.conversationId = saved.id;
      owner.chat = messages.map(message => message.role === 'assistant' ? {
        role:'ai', text:message.content, cites:message.citations || [],
        n:message.coverage?.scopeCount ?? data.scope?.count ?? 0, coverage:message.coverage, model:message.model || '',
      } : {role:'user', text:message.content});
    } catch (error) { /* Unavailable history does not prevent starting a conversation. */ }
  }

  launcher.addEventListener('click', event => {
    if (!event.target.closest('[data-act="multi-ai-open"]') || !itemIds.length) return;
    beforeOpen();
    open = true;
    render({focus:true});
  });
  panel.addEventListener('click', event => {
    const button = event.target.closest('[data-act]');
    if (!open) return;
    switch (button?.dataset.act) {
      case 'multi-ai-close': close(); break;
      case 'quick': send(button.dataset.q); break;
      case 'clear-chat':
        if (session.busy) break;
        session = createListSession();
        storage.removeItem(STORAGE_KEY);
        render();
        break;
      case 'cite':
        close();
        onCitation(button.dataset.id, Number(button.dataset.page));
        break;
    }
  });
  panel.addEventListener('input', event => {
    if (open && event.target.id === 'chatInput') session.draft = event.target.value;
  });
  panel.addEventListener('submit', event => {
    if (event.target.id !== 'chatForm') return;
    event.preventDefault();
    if (open) send(panel.querySelector('#chatInput').value.trim());
  });

  return {syncScope, render, restore, close, focus:focusComposer, isOpen:() => open};
}
