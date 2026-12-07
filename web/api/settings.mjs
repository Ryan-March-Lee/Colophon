import {ApiError, apiClient} from './client.mjs';
/** @typedef {import('./generated/schema.d.ts').AISettingsIn} AISettingsIn */
/** @typedef {import('./generated/schema.d.ts').AISettingsOut} AISettingsOut */

const AI_SETTINGS_PATH = '/api/settings/ai';

/**
 * Create the model settings API. API keys only travel in the save request body
 * to the local library; they are never stored, logged or returned to the UI.
 *
 * @param {object} [options]
 * @param {typeof apiClient.request} [options.request]
 */
export function createSettingsApi({request = apiClient.request} = {}) {
  /** @returns {Promise<AISettingsOut | null>} */
  async function getAISettings() {
    try {
      const settings = await request(AI_SETTINGS_PATH, {cache:'no-store'});
      return settings;
    } catch (error) {
      // Offline startup keeps the existing defaults in the settings panel.
      if (error instanceof ApiError && error.kind === 'http') return null;
      throw error;
    }
  }

  /**
   * @param {AISettingsIn} payload
   * @returns {Promise<AISettingsOut>}
   */
  async function saveAISettings(payload) {
    try {
      const settings = await request(AI_SETTINGS_PATH, {method:'PUT', body:payload});
      return settings;
    } catch (error) {
      // Do not surface request details that might contain a submitted API key.
      throw new Error('保存失败，请重试', {cause:error});
    }
  }

  return Object.freeze({getAISettings, saveAISettings});
}

export const settingsApi = createSettingsApi();
