export function createPdfImport({browser, requestJSON, notify, refreshLibrary, onImported}){
  function open(anchor){
    const submission = {busy:false, message:''};
    return browser.open(anchor, {
      kind:'pdf',
      status:() => submission,
      onNavigate:() => { submission.message = ''; },
      onSelect:paths => run({paths}, submission),
      onFolder:folder => run({folder}, submission),
    });
  }

  async function run(payload, submission){
    submission.busy = true;
    submission.message = '';
    browser.render();
    let data;
    try{
      data = await requestJSON('/api/import/paths', payload);
    }catch(error){
      submission.message = '导入失败：' + error.message;
    }finally{
      submission.busy = false;
    }
    if(!data){
      browser.render();
      return;
    }

    const parts = [];
    if(data.imported) parts.push(data.imported + ' 篇已入库，可在「文献整理」中处理');
    if(data.attached) parts.push(data.attached + ' 篇已补上 PDF');
    if(data.duplicates) parts.push(data.duplicates + ' 篇重复跳过');
    if(data.errors.length) parts.push(data.errors.length + ' 项失败');
    const summary = parts.join(' · ') || '没有找到可导入的 PDF';
    if(!data.imported && !data.attached && !data.duplicates){
      submission.message = summary + (data.errors[0]?.reason ? '：' + data.errors[0].reason : '');
      browser.render();
      return;
    }

    browser.close();
    if(data.imported || data.attached) await refreshLibrary();
    const shown = data.imported && onImported?.(data);
    if(!shown){
      notify(summary);
    }else if(data.errors.length || data.attached || data.duplicates){
      const extra = [];
      if(data.attached) extra.push(data.attached + ' 篇已补上 PDF');
      if(data.duplicates) extra.push(data.duplicates + ' 篇重复跳过');
      if(data.errors.length) extra.push(data.errors.length + ' 项导入失败' + (data.errors[0]?.reason ? '：' + data.errors[0].reason : ''));
      notify(extra.join(' · '));
    }
  }

  return {open};
}
