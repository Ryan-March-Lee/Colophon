export function createDeletePaperDialog({dialog, library, escapeHTML:esc, notify, trackWrite, onDeleted, focusWorkspaceTitle}) {
  const {root} = dialog;
  const document = root.ownerDocument;
  let view;
  const panel = {render, close:cancel};

  function open(paper, opener) {
    if (dialog.isOpen()) return;
    view = {paper, opener, busy:false, message:''};
    dialog.open(panel);
  }

  function render() {
    const {paper, busy, message} = view;
    const focusedId = root.contains(document.activeElement) ? document.activeElement.id : '';
    const disabled = busy ? ' disabled' : '';
    const impact = paper.hasFile
      ? '将删除这条文献及书库中的 PDF 副本。此操作无法撤销，导入前的原文件不受影响。'
      : '将删除这条文献。此操作无法撤销。';
    root.innerHTML = '<div class="modal-card delete-paper-card" role="alertdialog" tabindex="-1" aria-modal="true" aria-labelledby="deletePaperTitle" aria-describedby="deletePaperImpact">' +
      '<div class="mhead"><div><h3 id="deletePaperTitle">删除文献「' + esc(paper.title || '未命名') + '」？</h3>' +
      '<p id="deletePaperImpact">' + impact + '</p></div></div>' +
      (message ? '<p class="delete-paper-error" role="alert">' + esc(message) + '</p>' : '') +
      '<div class="metafoot"><button class="btn" id="deletePaperCancel" data-act="dialog-cancel"' + disabled + '>取消</button>' +
      '<button class="btn primary delete-paper-confirm" id="deletePaperConfirm" data-act="dialog-confirm"' + disabled + '>' +
      (busy ? '删除中…' : '删除文献') + '</button></div></div>';
    const target = busy ? root.firstElementChild :
      (document.getElementById(focusedId) || document.getElementById('deletePaperCancel'));
    target.focus({preventScroll:true});
  }

  function cancel() {
    if (view.busy) return;
    const {paper, opener} = view;
    dialog.close(panel);
    view = null;
    const selector = '.delete-paper-trigger[data-id="' + CSS.escape(paper.id) + '"]';
    const trigger = [opener, ...document.querySelectorAll('#detail ' + selector + ', #papers ' + selector)]
      .find(button => button?.isConnected && !button.disabled && button.getClientRects().length &&
        document.defaultView.getComputedStyle(button).visibility === 'visible' && !button.closest('[inert]'));
    if (trigger) trigger.focus({preventScroll:true});
    else focusWorkspaceTitle();
  }

  async function confirm() {
    const {paper} = view;
    view.busy = true;
    view.message = '';
    render();
    let result;
    try {
      result = await trackWrite(() => library.deletePaper(paper.id));
    } catch (error) {
      view.busy = false;
      view.message = error.message;
      render();
      return;
    }
    dialog.close(panel);
    view = null;
    onDeleted(paper.id);
    focusWorkspaceTitle();
    if (result.filesDeleted) notify('已删除文献及 PDF 副本');
    else notify(result.ok ? '已删除文献' : '这篇文献已不存在');
  }

  root.addEventListener('click', event => {
    if (!dialog.isOpen(panel) || view.busy) return;
    const action = event.target.closest('button[data-act]')?.dataset.act;
    if (action === 'dialog-confirm') confirm();
    if (action === 'dialog-cancel') cancel();
  });

  return {open};
}
