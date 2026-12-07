import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ApiError, createApiClient} from '../web/api/client.mjs';
import {createAiApi} from '../web/api/ai.mjs';

const response = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers:{'Content-Type':'application/json'},
});

function wireApi(body = {}, status = 200) {
  const calls = [];
  const client = createApiClient({fetchImpl:async (...args) => {
    calls.push(args);
    return response(body, status);
  }});
  return {api:createAiApi({request:client.request}), calls};
}

test('ask preserves the endpoint, payload and disables only the client wait timeout', async () => {
  const result = {answer:'Answer', conversationId:'conv', citations:[], coverage:{readCount:1}, model:'fixture'};
  const {api, calls} = wireApi(result);
  const payload = {question:'Question?', itemIds:['a', 'b'], conversationId:null, includeCitations:true};

  assert.deepEqual(await api.ask(payload), result);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], '/api/ai/ask');
  assert.equal(calls[0][1].method, 'POST');
  assert.equal(calls[0][1].body, JSON.stringify(payload));
  assert.equal(calls[0][1].headers.get('Content-Type'), 'application/json');
  assert.equal(calls[0][1].timeoutMs, undefined);
});

test('ask maps server detail and uses the existing fallback for other HTTP failures', async () => {
  for (const [status, data, message] of [
    [400, {detail:'还没有配置模型 Key'}, '还没有配置模型 Key'],
    [502, {detail:'模型服务不可用'}, '模型服务不可用'],
    [503, {}, '请求失败（503）'],
  ]) {
    const api = createAiApi({request:async () => { throw new ApiError('HTTP ' + status, {kind:'http', status, data}); }});
    await assert.rejects(api.ask({}), error => {
      assert.equal(error.message, message);
      assert.ok(error.cause instanceof ApiError);
      assert.ok(!JSON.stringify(error).includes('apiKey'));
      return true;
    });
  }
});

test('ask reports malformed success data without losing the last valid conversation', async () => {
  const client = createApiClient({fetchImpl:async () => new Response('<html>not JSON</html>')});
  const api = createAiApi({request:client.request});

  await assert.rejects(api.ask({}), error => {
    assert.equal(error.message, '问答服务返回了无效的回答，请重试。');
    assert.equal(error.cause.kind, 'invalid-response');
    return true;
  });
});

test('ask never retries a failed model request', async () => {
  let calls = 0;
  const client = createApiClient({fetchImpl:async () => {
    calls += 1;
    return response({detail:'Model failed'}, 502);
  }});
  const api = createAiApi({request:client.request});

  await assert.rejects(api.ask({question:'Expensive question'}));
  assert.equal(calls, 1);
});

test('conversation history is encoded and returned unchanged', async () => {
  const history = {id:'conv/one', scope:{count:2}, messages:[{role:'assistant', content:'Answer'}]};
  const {api, calls} = wireApi(history);

  assert.deepEqual(await api.getConversation('conv/one'), history);
  assert.equal(calls[0][0], '/api/conversations/conv%2Fone');
  assert.equal(calls[0][1].method, 'GET');
});

test('conversation HTTP failures are optional history, while transport failures remain distinguishable', async () => {
  for (const status of [404, 503]) {
    const {api} = wireApi({detail:'Unavailable'}, status);
    assert.equal(await api.getConversation('missing'), null);
  }

  const cause = new ApiError('网络请求失败', {kind:'network'});
  const offline = createAiApi({request:async () => { throw cause; }});
  await assert.rejects(offline.getConversation('conv'), error => error === cause);
});
