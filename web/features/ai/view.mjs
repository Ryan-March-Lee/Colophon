export function launcherHTML(action, panelId, open, scope) {
  return '<button class="multi-ai-trigger" data-act="' + action + '" aria-expanded="' + open + '" aria-controls="' + panelId + '">' +
    '<svg width="17" height="17" viewBox="0 0 20 20" fill="none" aria-hidden="true">' +
    '<path d="M10 2.3 11.9 8l5.8 2-5.8 2L10 17.7 8 12l-5.8-2L8 8l2-5.7Z" fill="currentColor"/>' +
    '</svg><span>问AI</span><span class="multi-ai-count">· ' + scope + '</span></button>';
}

export function panelHeading(title, scope, closeAction, closeLabel, esc) {
  return '<div class="multi-ai-head"><div><strong>' + title + '</strong><small>' + esc(scope) + '</small></div>' +
    '<button class="btn icon" data-act="' + closeAction + '" aria-label="' + closeLabel + '" title="关闭问答">×</button></div>';
}

export function syncPanel(launcher, panel, open) {
  panel.classList.toggle('open', open);
  panel.setAttribute('aria-hidden', String(!open));
  panel.inert = !open;
  launcher.inert = open;
}

function citationInfo(cite) {
  const page = Number(cite?.page);
  return {id:cite?.itemId || cite || '', page:Number.isSafeInteger(page) && page > 0 ? page : 0};
}

function coverageLabel(message) {
  const coverage = message.coverage;
  if (!coverage) return '范围 ' + (message.n || 0) + ' 篇';
  const counts = [
    ['pdf', '篇 PDF'], ['text', '篇全文文本'],
    ['partial', '篇部分页'], ['abstract', '篇仅摘要'],
  ].filter(([key]) => coverage[key] > 0).map(([key, label]) => coverage[key] + ' ' + label);
  if (coverage.mode === 'batched') counts.push('分 ' + coverage.batchCount + ' 批阅读');
  if (coverage.mode === 'retrieved') counts.push('按关键词定位');
  if (coverage.unavailable > 0) counts.push(coverage.unavailable + ' 篇未纳入');
  if (coverage.pdfFallback) counts.push('接口拒收 PDF，已改发文本');
  return '已发送 ' + coverage.readCount + '/' + message.n + ' 篇 · ' + counts.join(' · ');
}

function messageHTML(message, getPaper, esc) {
  if (message.role === 'user') return '<div class="msg user"><div class="bubble">' + esc(message.text) + '</div></div>';
  if (message.pending) return '<div class="msg ai"><div class="typing"><i></i><i></i><i></i></div></div>';
  if (message.error) return '<div class="msg ai"><div class="aimeta">AI · 出错</div><div class="aitext aierr">' +
    esc(message.text) + '</div></div>';
  const cites = Array.isArray(message.cites) ? message.cites : [];
  let answer = esc(message.text || '').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  if (cites.length) answer = answer.replace(/\[(\d+)\]/g, (match, digit) => {
    const cite = cites[Number(digit) - 1];
    if (!cite) return match;
    const {id, page} = citationInfo(cite);
    return '<button class="cite" data-act="cite" data-id="' + esc(id) + '" data-page="' + page + '">[' + digit + ']</button>';
  });
  const links = cites.map((cite, index) => {
    const {id, page} = citationInfo(cite);
    const title = cite?.title || getPaper(id)?.title || id;
    return '<button data-act="cite" data-id="' + esc(id) + '" data-page="' + page + '" title="' +
      (page ? '打开第 ' + page + ' 页' : '打开这条文献') + '"><b>' + (index + 1) + '</b><span class="ct">' + esc(title) +
      '</span>' + (page ? '<span class="cp">p.' + page + '</span>' : '') + '</button>';
  }).join('');
  return '<div class="msg ai"><div class="aimeta">AI · ' + esc(coverageLabel(message)) +
    (cites.length ? ' · ' + cites.length + ' 条引用' : '') + (message.model ? ' · ' + esc(message.model) : '') +
    '</div><div class="aitext">' + answer.replace(/\n/g, '<br>') + '</div>' +
    (links ? '<div class="cites">' + links + '</div>' : '') + '</div>';
}

export function chatHTML({readerMode = false, session:{chat, busy}, total, settings, getPaper, esc}) {
  const inputId = readerMode ? 'readerAiInput' : 'chatInput';
  const formId = readerMode ? 'readerAiChatForm' : 'chatForm';
  const messagesId = readerMode ? 'readerAiMsgs' : 'msgs';
  const clearAction = readerMode ? 'reader-ai-clear' : 'clear-chat';
  const quickAction = readerMode ? 'reader-ai-quick' : 'quick';
  const empty = readerMode ? '范围已锁定在当前文献。<br>可以直接询问方法、结论或局限。' :
    '范围已锁定在当前文献列表。<br>问它们的差异、共识或时间线。';
  const messages = chat.length ? chat.map(message => messageHTML(message, getPaper, esc)).join('') :
    '<div class="chatempty"><div class="ce-ic">✦</div><p>' + empty + '</p></div>';
  const prompts = readerMode ? ['这篇文献解决了什么问题？', '总结方法与主要结论', '它的局限性是什么？'] :
    ['这几篇的方法有什么差异？', '按时间梳理这个方向', '总结共同结论', '哪些结论互相矛盾？'];
  const scope = readerMode ? '<b>只读当前文献</b>' : '<b>只读当前列表的 ' + total + ' 篇</b>' +
    '<span>优先读取全文，引用可定位原文</span>';
  const clear = chat.length && !busy ? '<button class="linkbtn" data-act="' + clearAction + '">清空</button>' : '';
  const scopeBar = '<div class="scopebar"><span class="lockic">' +
    '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
    '<rect x="3" y="7" width="10" height="7" rx="1.8" stroke="currentColor" stroke-width="1.3"/>' +
    '<path d="M5.5 7V5.4a2.5 2.5 0 0 1 5 0V7" stroke="currentColor" stroke-width="1.3"/></svg>' +
    '</span><div class="scope-txt">' + scope + '</div><div class="scope-acts">' + clear + '</div></div>';
  const disabled = total && !busy ? '' : ' disabled';
  const composer = settings.hasKey ? '<form class="composer" id="' + formId + '">' +
    '<input id="' + inputId + '" aria-label="' + (readerMode ? '单篇文献问题' : '多文献问题') + '" placeholder="' +
    (readerMode ? '在这篇文献里提问…' : '只在这 ' + total + ' 篇里提问…') + '" autocomplete="off"' + disabled + '>' +
    '<button class="btn primary" type="submit"' + disabled + '>' + (busy ? '回答中…' : '发送') + '</button></form>' :
    '<div class="nokey"><div><b>还没有配置模型</b><span>自带 OpenAI 兼容 Key，配置后才能提问。</span></div>' +
    '<button class="btn tiny primary" data-act="open-settings" data-section="model" aria-haspopup="dialog">配置模型</button></div>';
  const quick = chat.length ? '' : '<div class="quick">' + prompts.map(question =>
    '<button data-act="' + quickAction + '" data-q="' + esc(question) + '">' + esc(question) + '</button>').join('') + '</div>';
  return '<div class="dbody chat"><div class="chat-top">' + scopeBar + '</div><div class="msgs" id="' + messagesId + '">' +
    messages + '</div><div class="composer-wrap">' + quick + composer + '<p class="footnote">' +
    (settings.hasKey ? '模型：' + esc(settings.model || '—') + ' · ' : '') +
    '当前范围的论文内容会发送到你配置的模型服务；书库笔记不发送。</p></div></div>';
}
