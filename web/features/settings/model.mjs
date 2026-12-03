export function createModelSettings({root, request, escapeHTML:esc, notify:toast, trackWrite, onChange, onSaved}) {
  let ai = Object.freeze({baseUrl:'', model:'', hasKey:false, keyHint:''});
  let busy = false;
  let revision = 0;
  let view = 0;
  const $ = selector => root.querySelector(selector);

  function setBusyControls(section){
    for(const control of section?.querySelectorAll('button, input') || []) control.disabled = busy;
  }

  function renderModelSettings(){
    const section = $('#settings-model');
    if(!section) return;

    const field = (id, value, placeholder, type) =>
      '<input class="textinput" id="' + id + '"' + (type ? ' type="' + type + '"' : '') +
        ' value="' + esc(value ?? '') + '" placeholder="' + esc(placeholder || '') + '">';
    const row = (label, id, value, placeholder, type) => '<div class="mfrow"><label for="' + id + '">' + label + '</label>' +
      field(id, value, placeholder, type) + '</div>';

    section.innerHTML = '<h4>模型配置</h4><p class="settings-sub">OpenAI 兼容接口；Key 只保存在本地书库</p>' +
      '<div class="metaform">' +
        row('接口地址', 'setBaseUrl', ai.baseUrl || 'https://api.openai.com/v1', 'https://api.openai.com/v1') +
        row('模型', 'setModel', ai.model || 'gpt-4o-mini', 'gpt-4o-mini') +
        row('API Key', 'setKey', '', ai.hasKey ? ('已保存' + (ai.keyHint ? ' ' + ai.keyHint : '') + '，留空不改') : 'sk-...', 'password') +
      '</div>' +
      '<p class="setnote">' +
        'Key 只写在本机的 <code>library/library.db</code>，不会出现在页面或日志里。' +
        '提问时只把问题与命中文献的摘录发给这个接口；「抓取元数据」在规则补不全时，会发 PDF 前两页文本，扫描件则发首页图片。整库文件不会上传。' +
        '换成本地模型（Ollama、LM Studio 等）时，把接口地址指向它的 /v1 即可；识图需要模型支持 image_url，纯文本模型只能读有文本层的 PDF。' +
      '</p>' +
      '<div class="metafoot">' +
        (ai.hasKey ? '<button class="btn tiny" data-act="clear-key">清除 Key</button>' : '<span></span>') +
        '<button class="btn primary" data-act="save-settings">保存</button>' +
      '</div>';
    setBusyControls(section);
  }

  function modelPayload(){
    const val = id => $('#' + id).value.trim();
    const payload = { baseUrl: val('setBaseUrl'), model: val('setModel') };
    const key = val('setKey');
    if(key) payload.apiKey = key;
    return payload;
  }

  async function writeSettings(button, clear){
    if(busy) return;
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
