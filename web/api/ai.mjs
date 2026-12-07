import {ApiError, apiClient, buildApiPath} from './client.mjs';
/** @typedef {import('./generated/schema.d.ts').AIAskOut} AIAskOut */
/** @typedef {import('./generated/schema.d.ts').AskIn} AskIn */
/** @typedef {import('./generated/schema.d.ts').ConversationOut} ConversationOut */

/**
 * Create the AI question and conversation history API. Answers are never
 * retried here: a repeat could bill the model twice or duplicate generation.
 *
 * @param {object} [options]
 * @param {typeof apiClient.request} [options.request]
 */
export function createAiApi({request = apiClient.request} = {}) {
  /**
   * @param {AskIn} payload
   * @returns {Promise<AIAskOut>}
   */
  async function ask(payload) {
    try {
      // The backend already bounds model generation time; do not interrupt a
      // long answer with the JSON client's default 30-second wait timeout.
      const answer = await request('/api/ai/ask', {method:'POST', body:payload, timeoutMs:0});
      return answer;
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

  /**
   * @param {string} conversationId
   * @returns {Promise<ConversationOut | null>}
   */
  async function getConversation(conversationId) {
    try {
      const path = buildApiPath('/api/conversations/{conversation_id}', {conversation_id:conversationId});
      const conversation = await request(path);
      return conversation;
    } catch (error) {
      // Missing or unavailable history must not prevent a new conversation.
      if (error instanceof ApiError && error.kind === 'http') return null;
      throw error;
    }
  }

  return Object.freeze({ask, getConversation});
}

export const aiApi = createAiApi();
