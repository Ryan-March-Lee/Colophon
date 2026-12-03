export function createLibrarySync({library, notice, notify, onRefresh, restoreFocus}) {
  let revision = 0;
  let needsCommittedRefresh = false;

  async function refresh({committed = false} = {}) {
    if (!library.isOnline()) return false;
    if (committed) needsCommittedRefresh = true;
    const sequence = ++revision;
    let synced = false;
    try {
      await library.refreshPapers();
      synced = await library.refreshGroups();
    } catch (error) {
      // Keep the confirmed write and let the user retry just the read.
    }
    onRefresh();
    if (sequence === revision) {
      if (synced) {
        needsCommittedRefresh = false;
        notice.hidden = true;
      } else if (needsCommittedRefresh) notice.hidden = false;
      else notify('读取书库失败，界面可能不是最新');
    }
    return sequence === revision && synced;
  }

  const button = notice.querySelector('[data-act="retry-library-sync"]');
  button.addEventListener('click', async () => {
    const document = button.ownerDocument;
    const hadFocus = document.activeElement === button;
    button.disabled = true;
    const pending = refresh();
    const sequence = revision;
    try {
      if (await pending && sequence === revision) {
        if (hadFocus && document.activeElement === document.body) restoreFocus();
        notify('书库已刷新');
      }
    } finally {
      button.disabled = false;
      if (sequence === revision && hadFocus && document.activeElement === document.body && !button.closest('[hidden], [inert]')) {
        button.focus({preventScroll:true});
      }
    }
  });
  return {refresh};
}
