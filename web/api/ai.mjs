import {ApiError, apiClient} from './client.mjs';

/**
 * Create the AI question and conversation history API. Answers are never
 * retried here: a repeat could bill the model twice or duplicate generation.
 *
 * @param {object} [options]
 * @param {typeof apiClient.request} [options.request]
 */
export function createAiApi({request = apiClient.request} = {}) {
  async function ask(payload) {
    try {
      // The backend already bounds model generation time; do not interrupt a
      // long answer with the JSON client's default 30-second wait timeout.
      return await request('/api/ai/ask', {method:'POST', body:payload, timeoutMs:0});
    } catch (error) {
      if (error instanceof ApiError && error.kind === 'invalid-response') {
        throw new Error('问答服务返回了无效的回答，请重试。', {cause:error});
      }
      if (!(error instanceof ApiError) || error.kind !== 'http') throw error;
      throw new Error(typeof error.data?.detail === 'string'
        ? error.data.detail
        : `请求失败（${error.status}）`, {cause:error});
    }
  }

  async function getConversation(conversationId) {
    try {
      return await request('/api/conversations/' + encodeURIComponent(conversationId));
    } catch (error) {
      // Missing or unavailable history must not prevent a new conversation.
      if (error instanceof ApiError && error.kind === 'http') return null;
      throw error;
    }
  }

  return Object.freeze({ask, getConversation});
}

export const aiApi = createAiApi();
