export function createTransferDialog(modal, refresh, {onRefreshed} = {}) {
  const document = modal.root.ownerDocument;

  function restoreFocus(anchor) {
    if (anchor?.isConnected) anchor.focus({preventScroll:true});
    if (document.activeElement === anchor) return;
    const action = anchor?.dataset.act === 'export-share' ? 'export-share' : 'import';
    document.querySelector('header [data-act="' + action + '"]')?.focus({preventScroll:true});
  }

  return {
    dialog:{
      root:modal.root, isOpen:modal.isOpen, open:modal.open,
      close(panel, anchor) {
        if (!modal.isOpen(panel)) return;
        modal.close(panel);
        restoreFocus(anchor);
      },
    },
    async refreshLibrary() {
      const anchor = document.activeElement;
      const focusWasOnImport = anchor?.matches('#papers [data-act="import"]');
      await refresh({committed:true});
      onRefreshed?.();
      if (focusWasOnImport && !anchor.isConnected && !modal.isOpen() && document.activeElement === document.body) {
        restoreFocus(anchor);
      }
    },
  };
}
