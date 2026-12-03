export function createModelSettings({root, request, escapeHTML:esc, notify:toast, trackWrite, onChange, onSaved}) {
  let ai = Object.freeze({baseUrl:'', model:'', hasKey:false, keyHint:''});
  let busy = false;
  let revision = 0;
  let view = 0;
  const $ = selector => root.querySelector(selector);

  function setBusyControls(section){
    for(const control of section?.querySelectorAll('button, input, select') || []) control.disabled = busy;
  }

  function renderModelSettings(){
    const section = $('#settings-model');
    if(!section) return;

    const field = (id, value, placeholder, type) =>
      '<input class="textinput" id="' + id + '"' + (type ? ' type="' + type + '"' : '') +
        ' value="' + esc(value ?? '') + '" placeholder="' + esc(placeholder || '') + '">';
    const row = (label, id, value, placeholder, type) => '<div class="mfrow"><label for="' + id + '">' + label + '</label>' +
      field(id, value, placeholder, type) + '</div>';

    const pdfOptions = [['auto', '自动'], ['pdf', '优先发送 PDF'], ['text', '仅发送文本']];
    section.innerHTML = '<h4>模型配置</h4><p class="settings-sub">OpenAI 兼容接口或 Gemini API；Key 保存在本地书库</p>' +
      '<div class="metaform">' +
        row('接口地址', 'setBaseUrl', ai.baseUrl || 'https://api.openai.com/v1', 'https://api.openai.com/v1') +
        row('模型', 'setModel', ai.model || 'gpt-4o-mini', 'gpt-4o-mini') +
        row('API Key', 'setKey', '', ai.hasKey ? ('已保存' + (ai.keyHint ? ' ' + ai.keyHint : '') + '，留空不改') : 'sk-...', 'password') +
        '<div class="mfrow"><label for="setContextTokens">上下文 (token)</label><input class="textinput" id="setContextTokens"' +
          ' type="number" min="2048" max="10000000" step="1" placeholder="自动" value="' + esc(ai.contextTokens ?? '') + '"></div>' +
        '<div class="mfrow"><label for="setPdfMode">论文输入</label><select class="textinput" id="setPdfMode">' +
          pdfOptions.map(([value, label]) => '<option value="' + value + '"' +
            (value === (ai.pdfMode || 'auto') ? ' selected' : '') + '>' + label + '</option>').join('') + '</select></div>' +
      '</div>' +
      '<p class="setnote">' +
        'Key 只写在本机的 <code>library/library.db</code>，不会出现在页面或日志里。' +
        '问答会向该接口发送当前范围的论文内容，可能包含整个 PDF；私人笔记不发送。' +
        '自动模式在已知支持的官方接口上优先发送 PDF，其他接口默认发送文本。自定义接口可填写模型实际支持的上下文长度。' +
        '「抓取元数据」在规则补不全时，会发 PDF 前两页文本，扫描件则发首页图片。' +
      '</p>' +
      '<div class="metafoot">' +
        (ai.hasKey ? '<button class="btn tiny" data-act="clear-key">清除 Key</button>' : '<span></span>') +
        '<button class="btn primary" data-act="save-settings">保存</button>' +
      '</div>';
    setBusyControls(section);
  }

  function modelPayload(){
    const val = id => $('#' + id).value.trim();
    const payload = { baseUrl: val('setBaseUrl'), model: val('setModel'),
      contextTokens: Number(val('setContextTokens')), pdfMode: val('setPdfMode') };
    const key = val('setKey');
    if(key) payload.apiKey = key;
    return payload;
  }

  async function writeSettings(button, clear){
    if(busy) return;
    if(!clear && !$('#setContextTokens').reportValidity()) return;
    const payload = clear ? {clearKey:true} : modelPayload();
    const section = button.closest('section');
    const originalView = view;
    busy = true;
    ++revision;
    setBusyControls(section);
    try{
      ai = Object.freeze(await trackWrite(async () => {
        const res = await request('/api/settings/ai', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if(!res.ok) throw new Error('http ' + res.status);
        return res.json();
      }));
      onChange();
      const visible = originalView === view && section.isConnected && !section.hidden;
      if(visible && !clear) onSaved();
      if($('#settings-model')){
        renderModelSettings();
      }
      toast(clear ? '已清除模型 Key' : ai.hasKey ? '模型配置已保存' : '已保存，但还没有填 Key');
    }catch(err){
      toast(clear ? '操作失败，请重试' : '保存失败，请重试');
    }finally{
      busy = false;
      setBusyControls($('#settings-model'));
      if(originalView === view && section.isConnected && !section.hidden){
        (clear && !ai.hasKey ? $('#setKey') : button)?.focus({preventScroll:true});
      }
    }
  }

  async function loadAISettings(){
    const sequence = ++revision;
    try{
      const res = await request('/api/settings/ai', { cache: 'no-store' });
      if(!res.ok) return;
      const settings = await res.json();
      if(sequence === revision && !busy) ai = Object.freeze(settings);
    }catch(err){
      /* 离线时保留默认值，界面会提示配置 */
    }
  }

  root.addEventListener('click', event => {
    const button = event.target.closest('#settings-model [data-act]');
    if(button?.dataset.act === 'save-settings') writeSettings(button, false);
    if(button?.dataset.act === 'clear-key') writeSettings(button, true);
  });

  return {getSettings:() => ai, load:loadAISettings,
    leave:() => { ++view; },
    show:section => { if(!section.hasChildNodes()) renderModelSettings(); }};
}
