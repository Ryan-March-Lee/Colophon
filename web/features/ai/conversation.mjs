export function createConversation() {
  return {chat:[], busy:false, conversationId:null};
}

export function answerMessage(data, count, includeCitations) {
  let text = String(data.answer || '');
  let cites = includeCitations && Array.isArray(data.citations) ? data.citations : [];
  if (cites.length) {
    const used = [];
    text = text.replace(/\[(\d+)\]/g, (match, digit) => {
      const index = Number(digit) - 1;
      if (index < 0 || index >= cites.length) return match;
      if (!used.includes(index)) used.push(index);
      return '[' + (used.indexOf(index) + 1) + ']';
    });
    if (used.length) cites = used.map(index => cites[index]);
  }
  return {role:'ai', text, cites, n:data.scopeCount || count, model:data.model || ''};
}

export function createAsk({request, getSettings, missingKey}) {
  return async function ask({text, itemIds, session, includeCitations, isCurrent = () => true,
    onChange, onSuccess = () => {}}) {
    if (session.busy || !itemIds.length || !text) return;
    if (!getSettings().hasKey) { missingKey(); return; }
    session.chat.push({role:'user', text}, {role:'ai', pending:true});
    session.busy = true;
    onChange(false);
    try {
      const res = await request('/api/ai/ask', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({question:text, itemIds, conversationId:session.conversationId, includeCitations}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data.detail === 'string' ? data.detail : `请求失败（${res.status}）`);
      if (!isCurrent()) return;
      session.conversationId = data.conversationId || null;
      session.chat.splice(-1, 1, answerMessage(data, itemIds.length, includeCitations));
      onSuccess();
    } catch (error) {
      if (isCurrent()) session.chat.splice(-1, 1, {role:'ai', error:true, text:String(error?.message || error)});
    } finally {
      session.busy = false;
      if (isCurrent()) onChange(true);
    }
  };
}
