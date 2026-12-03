const SETTINGS_SECTIONS = [
  {id:'appearance', label:'外观设置', icon:'<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8m-4-4v4"/>'},
  {id:'workspace', label:'工作区', icon:'<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>'},
  {id:'tags', label:'标签设置', icon:'<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.43 2.43 0 0 0 3.42 0l6.58-6.58a2.43 2.43 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>'},
  {id:'model', label:'模型配置', icon:'<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 2v2m6-2v2M9 20v2m6-2v2M2 9h2m-2 6h2m16-6h2m-2 6h2"/>'},
  {id:'update', label:'关于与更新', icon:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>'},
];
export const settingsIcon = inner => '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + '</svg>';

export function createSettingsPanel({dialog, storage, sections, canClose, canOpen, captureFocusReturn, beforeSwitch}) {
  const root = dialog.root;
  const document = root.ownerDocument;
  const $ = (selector, element = root) => element.querySelector(selector);
  const $$ = (selector, element = root) => [...element.querySelectorAll(selector)];
  let current = 'appearance';
  let returnFocus;
  const panel = {render:renderSettingsModal, close:closeSettings};

  function openSettings(section = 'appearance', opener = document.activeElement){
    if(!canOpen()) return;
    returnFocus = captureFocusReturn(opener);
    selectSettingsSection(section);
    $('.settings-nav [aria-current="true"]')?.focus();
  }

  function closeSettings(){
    if(!dialog.isOpen(panel) || !canClose()) return;
    beforeSwitch();
    dialog.close(panel);
    returnFocus?.();
    returnFocus = undefined;
  }

  function selectSettingsSection(section){
    if(!canClose()) return;
    beforeSwitch();
    current = SETTINGS_SECTIONS.some(entry => entry.id === section) ? section : 'appearance';
    dialog.open(panel);
    $('.settings-content').scrollTop = 0;
  }

  function renderSettingsModal(){
    const modal = root;
    if(!$('.settings-card', modal)){
      const themeOption = (value, label, icon) => '<label class="theme-option"><input type="radio" name="theme" value="' + value + '"' +
        (document.documentElement.dataset.theme === value ? ' checked' : '') + '><span>' + settingsIcon(icon) + label + '</span></label>';
      modal.innerHTML = '<div class="modal-card settings-card" role="dialog" aria-modal="true" aria-labelledby="settingsTitle">' +
        '<header class="mhead"><h3 id="settingsTitle">通用设置</h3>' +
          '<button class="btn icon" data-act="close-settings" title="关闭" aria-label="关闭通用设置">' +
            settingsIcon('<path d="m18 6-12 12M6 6l12 12"/>') + '</button>' +
        '</header>' +
        '<div class="settings-layout"><nav class="settings-nav" aria-label="设置分类">' +
          SETTINGS_SECTIONS.map(({id, label, icon}) => '<button data-act="settings-section" data-section="' + id +
            '" aria-controls="settings-' + id + '">' + settingsIcon(icon) + label + '</button>').join('') +
        '</nav><div class="settings-content">' +
          '<section id="settings-appearance" hidden><h4>外观设置</h4><fieldset class="settings-field"><legend>主题</legend><div class="theme-options">' +
            themeOption('light', '日间', '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42m0-14.14-1.42 1.42m-11.3 11.3-1.42 1.42"/>') +
            themeOption('dark', '夜间', '<path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6.5 6.5 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/>') +
          '</div></fieldset></section><section id="settings-workspace" hidden></section><section id="settings-tags" hidden></section><section id="settings-model" hidden></section><section id="settings-update" hidden></section>' +
        '</div></div></div>';
    }
    $$('.settings-nav button', modal).forEach(function(button){
      const active = button.dataset.section === current;
      button.setAttribute('aria-current', active ? 'true' : 'false');
      document.getElementById(button.getAttribute('aria-controls')).hidden = !active;
    });
    sections[current]?.($('#settings-' + current));
  }

  document.addEventListener('click', event => {
    const button = event.target.closest('[data-act="open-settings"]');
    if(button) openSettings(button.dataset.section, button);
  });
  root.addEventListener('click', event => {
    const button = event.target.closest('[data-act]');
    if(!button || !dialog.isOpen(panel)) return;
    if(button.dataset.act === 'settings-section') selectSettingsSection(button.dataset.section);
    if(button.dataset.act === 'close-settings') closeSettings();
  });
  root.addEventListener('change', event => {
    if(!event.target.matches('#settings-appearance input[name="theme"]')) return;
    const theme = event.target.value;
    document.documentElement.dataset.theme = theme;
    storage.setItem('colophon:theme', theme);
  });

  return {open:openSettings, close:closeSettings, returnToTags:() => selectSettingsSection('tags')};
}
