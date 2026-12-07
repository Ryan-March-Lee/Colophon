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
  return {role:'ai', text, cites, n:data.scopeCount || count, coverage:data.coverage, model:data.model || ''};
}

export function createAsk({ai, getSettings, missingKey}) {
  return async function ask({text, itemIds, session, includeCitations, isCurrent = () => true,
    onChange, onSuccess = () => {}}) {
    if (session.busy || !itemIds.length || !text) return;
    if (!getSettings().hasKey) { missingKey(); return; }
    const pending = {role:'ai', pending:true};
    session.chat.push({role:'user', text}, pending);
    session.busy = true;
    let reply, conversationId;
    try {
      onChange(false);
      const data = await ai.ask({
        question:text, itemIds, conversationId:session.conversationId, includeCitations,
      });
      if (typeof data?.answer !== 'string' || !data.answer.trim() ||
          typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
        throw new Error('问答服务返回了无效的回答，请重试。');
      }
      reply = answerMessage(data, itemIds.length, includeCitations);
      conversationId = data.conversationId;
    } catch (error) {
      reply = {role:'ai', error:true, text:String(error?.message || error)};
    }
    session.busy = false;
    const index = session.chat.indexOf(pending);
    if (index < 0) return;
    if (!isCurrent()) {
      session.chat.splice(index - 1, 2);
      return;
    }
    session.chat[index] = reply;
    if (conversationId) {
      session.conversationId = conversationId;
      onSuccess();
    }
    onChange(true);
  };
}
