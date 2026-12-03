export function createMetadataWrites(track) {
  const busy = new Set();
  return {
    isBusy:id => busy.has(id),
    async run(ids, operation) {
      if (ids.some(id => busy.has(id))) throw new Error('这些文献正在更新元数据，请稍后重试。');
      for (const id of ids) busy.add(id);
      try {
        return await track(operation);
      } finally {
        for (const id of ids) busy.delete(id);
      }
    },
  };
}
