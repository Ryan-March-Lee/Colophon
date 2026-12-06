export function createModal(root, {workspace, reader, notice}) {
  let active = null;
  let workspaceLocked = false;
  const nested = () => root.querySelector('dialog[open]:modal');

  function syncUnderlay() {
    for (const element of workspace) element.inert = workspaceLocked || Boolean(active) || !reader.hidden;
    reader.inert = notice.inert = workspaceLocked || Boolean(active);
  }

  function lockWorkspace(locked) {
    workspaceLocked = locked;
    syncUnderlay();
  }

  function render() {
    if (!nested()) active?.render?.();
  }

  function dismiss() {
    if (!nested()) active?.close();
  }

  root.addEventListener('click', event => {
    if (event.target === root) dismiss();
  });

  return {
    root, render, dismiss, nested, syncUnderlay, lockWorkspace,
    isOpen:panel => panel === undefined ? active !== null : active === panel,
    open(panel) {
      if (active !== panel) root.replaceChildren();
      active = panel;
      root.classList.add('open');
      syncUnderlay();
      render();
    },
    close(panel) {
      if (active !== panel || nested()) return;
      active = null;
      root.classList.remove('open');
      root.replaceChildren();
      syncUnderlay();
    },
  };
}
