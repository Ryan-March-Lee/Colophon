import assert from 'node:assert/strict';
import test from 'node:test';
import {createAsk, createConversation} from '../web/features/ai/conversation.mjs';
import {createAiApi} from '../web/api/ai.mjs';
import {createApiClient} from '../web/api/client.mjs';

test('malformed success responses preserve the last valid conversation in both modes', async () => {
  for (const includeCitations of [true, false]) {
    const replies = [
      Response.json({answer:'First answer', conversationId:'known'}),
      new Response('<html>not JSON</html>'),
      Response.json({answer:'', conversationId:'wrong'}),
      Response.json({answer:'Missing conversation ID'}),
      Response.json({answer:'Retry answer', conversationId:'known'}),
    ];
    const requests = [];
    const saved = [];
    const client = createApiClient({fetchImpl:async (url, options) => {
      assert.equal(url, '/api/ai/ask');
      requests.push(JSON.parse(options.body));
      return replies.shift();
    }});
    const ask = createAsk({getSettings:() => ({hasKey:true}), ai:createAiApi({request:client.request})});
    const session = createConversation();
    const itemIds = includeCitations ? ['a', 'b'] : ['a'];
    for (let index = 0; index < 5; index++) {
      await ask({text:'Question', itemIds, session, includeCitations, onChange() {},
        onSuccess:() => saved.push(session.conversationId)});
      assert.equal(session.busy, false);
      assert.equal(session.conversationId, 'known');
    }
    assert.deepEqual(requests.map(request => request.conversationId), [null, 'known', 'known', 'known', 'known']);
    assert.ok(requests.every(request => request.includeCitations === includeCitations));
    assert.deepEqual(saved, ['known', 'known']);
    const answers = session.chat.filter(message => message.role === 'ai');
    assert.equal(answers[0].text, 'First answer');
    assert.equal(answers.at(-1).text, 'Retry answer');
    for (const error of answers.slice(1, -1)) {
      assert.equal(error.error, true);
      assert.match(error.text, /无效的回答/);
    }
  }
});

test('an invalidated request removes only its own pending turn without updating the UI or storage', async () => {
  let resolveRequest;
  const ask = createAsk({getSettings:() => ({hasKey:true}), ai:{ask:() => new Promise(resolve => { resolveRequest = resolve; })}});
  const session = createConversation();
  const history = {role:'ai', text:'Earlier answer'};
  session.chat.push(history);
  session.conversationId = 'previous';
  let current = true;
  const changes = [];
  const request = ask({text:'Old scope', itemIds:['a'], session, includeCitations:true,
    isCurrent:() => current, onChange:complete => changes.push(complete),
    onSuccess:() => assert.fail('Stale response was persisted')});
  assert.equal(session.chat.at(-1).pending, true);
  current = false;
  resolveRequest({answer:'Stale answer', conversationId:'stale'});
  await request;
  assert.deepEqual(session.chat, [history]);
  assert.deepEqual(changes, [false]);
  assert.equal(session.conversationId, 'previous');
  assert.equal(session.busy, false);
});
