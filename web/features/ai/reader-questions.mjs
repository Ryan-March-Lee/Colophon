import {createConversation} from './conversation.mjs';
import {chatHTML, launcherHTML, panelHeading, syncPanel} from './view.mjs';

export function createReaderQuestions({root, ask, getPaper, getSettings, escapeHTML:esc, showSidebar, canFocus}) {
  const document = root.ownerDocument;
  const launcher = root.querySelector('#readerAiLauncher');
  const panel = root.querySelector('#readerAiPanel');
  const tags = root.querySelector('.reader-tags-pane');
  const sessions = new Map();
  let open = false;

  function sessionFor(id) {
    if (!sessions.has(id)) sessions.set(id, createConversation());
    return sessions.get(id);
  }

  function focus() {
    if (!open || !canFocus()) return;
    const target = panel.querySelector('#readerAiInput:not(:disabled), .nokey [data-act="open-settings"]') ||
      panel.querySelector('[data-act="reader-ai-close"]');
    (target || panel).focus({preventScroll:true});
  }

  function render({bottom = false, focusInput = false} = {}) {
    const paper = getPaper();
    if (!paper) open = false;
    launcher.innerHTML = paper ? launcherHTML('reader-ai-open', panel.id, open, '1 篇') : '';
    syncPanel(launcher, panel, open);
    tags.inert = open;
    if (!paper) { panel.replaceChildren(); return; }
    if (!open) return;

    const draft = panel.querySelector('#readerAiInput')?.value || '';
    const hadFocus = panel.contains(document.activeElement);
    const previousScroll = panel.querySelector('#readerAiMsgs')?.scrollTop || 0;
    panel.innerHTML = panelHeading('单篇问答', paper.title || '未命名', 'reader-ai-close', '关闭单篇问答', esc) +
      chatHTML({readerMode:true, session:sessionFor(paper.id), total:1, settings:getSettings(), getPaper, esc});
    const messages = panel.querySelector('#readerAiMsgs');
    messages.scrollTop = bottom ? messages.scrollHeight : previousScroll;
    const input = panel.querySelector('#readerAiInput');
    if (input) input.value = draft;
    if (focusInput || hadFocus) focus();
  }

  function show() {
    if (!getPaper()) return;
    showSidebar();
    open = true;
    render({bottom:true, focusInput:true});
  }

  function close(restoreFocus = true) {
    if (!open) return;
    open = false;
    if (panel.contains(document.activeElement)) document.activeElement.blur();
    render();
    if (restoreFocus) launcher.querySelector('button')?.focus({preventScroll:true});
  }

  function itemChanged() {
    panel.replaceChildren();
    render();
  }

  function send(text) {
    const paper = getPaper();
    if (!paper || !open) return;
    return ask({text, itemIds:[paper.id], session:sessionFor(paper.id), includeCitations:false,
      // The response belongs to this paper even when its panel is closed.
      onChange(complete) {
        if (!open || getPaper()?.id !== paper.id) return;
        const input = panel.querySelector('#readerAiInput');
        if (!complete && input) input.value = '';
        render({bottom:true, focusInput:complete});
      },
    });
  }

  launcher.addEventListener('click', event => {
    if (event.target.closest('[data-act="reader-ai-open"]')) show();
  });
  panel.addEventListener('click', event => {
    const button = event.target.closest('[data-act]');
    switch (button?.dataset.act) {
      case 'reader-ai-close': close(); break;
      case 'reader-ai-quick': send(button.dataset.q); break;
      case 'reader-ai-clear': {
        const paper = getPaper();
        if (!paper || sessionFor(paper.id).busy) break;
        sessions.delete(paper.id);
        render({focusInput:true});
        break;
      }
    }
  });
  panel.addEventListener('submit', event => {
    if (event.target.id !== 'readerAiChatForm') return;
    event.preventDefault();
    send(panel.querySelector('#readerAiInput').value.trim());
  });

  function handleKey(event) {
    if (!open) return false;
    if (event.key === 'Escape') {
      if (!event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        close();
      }
      return true;
    }
    return panel.contains(event.target);
  }

  return {render, focus, show, close, itemChanged, handleKey, isOpen:() => open};
}
