export function createMetadataBatch({isOnline, getPapers, request, notify:toast, refreshPapers, onProgress}) {
  let progress = null;

  async function fetchAllMissing(){
    if(progress) return;
    if(!isOnline()){ toast('未连接本地服务，无法抓取元数据'); return; }
    const ids = getPapers().map(paper => paper.id);
    if(!ids.length) return;
    const batch = progress = {done:0, total:ids.length};
    onProgress();
    let completed = 0;
    let attempted = 0;
    let summary;
    try{
      for(const id of ids){
        const res = await request('/api/import/queue/fetch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({itemId:id, limit:1})
        });
        if(!res.ok) throw new Error('http ' + res.status);
        const data = await res.json();
        completed += data.completed ?? data.results.filter(result => result.complete).length;
        attempted += data.total;
        batch.done++;
        onProgress();
      }
      summary = '已补全 <b>' + completed + '</b> / ' + attempted + ' 篇' +
        (batch.total > attempted ? '，跳过 ' + (batch.total - attempted) + ' 篇' : '') +
        (attempted > completed ? '，其余仍待补全' : '');
    }catch(err){
      summary = '批量抓取中断，已处理 ' + batch.done + '/' + batch.total + ' 篇，请稍后再试';
    }finally{
      try{ await refreshPapers(); }
      finally{ progress = null; onProgress(); }
    }
    toast(summary);
  }

  return {run:fetchAllMissing, progress:() => progress ? {...progress} : null};
}
