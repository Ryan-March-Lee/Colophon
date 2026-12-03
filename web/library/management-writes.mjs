export function createManagementWrites(flushPendingWrites) {
  const active = new Set();
  let exiting = false;

  async function track(operation) {
    if (exiting) throw new Error('正在准备退出，请稍后重试。');
    const task = Promise.resolve().then(operation);
    active.add(task);
    try {
      return await task;
    } finally {
      active.delete(task);
    }
  }

  async function exit(operation) {
    if (exiting) throw new Error('正在准备退出，请稍后重试。');
    exiting = true;
    try {
      const tasks = await Promise.allSettled(active);
      if (tasks.some(task => task.status === 'rejected')) {
        throw new Error('有管理操作失败，请检查后重试。应用未退出。');
      }
      try {
        await flushPendingWrites();
      } catch (error) {
        throw new Error('仍有更改未保存，请重试。应用未退出。', {cause:error});
      }
      return await operation();
    } finally {
      exiting = false;
    }
  }

  return {track, exit, isExiting:() => exiting};
}
