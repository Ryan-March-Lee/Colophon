import {ApiError, apiClient} from './client.mjs';

const AI_SETTINGS_PATH = '/api/settings/ai';

/**
 * Create the model settings API. API keys only travel in the save request body
 * to the local library; they are never stored, logged or returned to the UI.
 *
 * @param {object} [options]
 * @param {typeof apiClient.request} [options.request]
 */
export function createSettingsApi({request = apiClient.request} = {}) {
  async function getAISettings() {
    try {
      return await request(AI_SETTINGS_PATH, {cache:'no-store'});
    } catch (error) {
      // Offline startup keeps the existing defaults in the settings panel.
      if (error instanceof ApiError && error.kind === 'http') return null;
      throw error;
    }
  }

  async function saveAISettings(payload) {
    try {
      return await request(AI_SETTINGS_PATH, {method:'PUT', body:payload});
    } catch (error) {
      // Do not surface request details that might contain a submitted API key.
      throw new Error('保存失败，请重试', {cause:error});
    }
  }

  return Object.freeze({getAISettings, saveAISettings});
}

export const settingsApi = createSettingsApi();
