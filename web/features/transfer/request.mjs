export async function transferJSON(request, url, payload){
  const headers = {'X-Colophon-Import':'1'};
  const options = {headers};
  if(payload !== undefined){
    options.method = 'POST';
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(payload);
  }
  const response = await request(url, options);
  const data = await response.json().catch(() => null);
  if(!response.ok || !data){
    throw new Error(typeof data?.detail === 'string' ? data.detail : '请求失败（HTTP ' + response.status + '）');
  }
  return data;
}
