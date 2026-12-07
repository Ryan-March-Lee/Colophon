// Negative fixture: tests/test_frontend_api_types.py expects these operation-level errors.
import {aiApi} from '../../web/api/ai.mjs';
import {apiClient, buildApiPath} from '../../web/api/client.mjs';
import {itemsApi} from '../../web/api/items.mjs';
import {metadataApi} from '../../web/api/metadata.mjs';

await apiClient.request('/api/not-a-route');
await apiClient.request('/api/items/example/not-a-route');
buildApiPath('/api/items/{item_id}/metadataa', {item_id:'example'});
await itemsApi.patchItem('example', {starred: 'not-a-boolean'});
await metadataApi.saveFields('example', {title: 42});
const answer = await aiApi.ask({question: 'example'});
void answer.notAnAnswerField;
await apiClient.request('/api/ai/ask', {method:'POST', body:{question: 42}});
await apiClient.request('/api/items', {method:'POST', body:{}});
const directAnswer = await apiClient.request('/api/ai/ask', {method:'POST', body:{question:'example'}});
void directAnswer.notAnAnswerField;
