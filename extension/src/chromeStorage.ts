import type { SupportedStorage } from '@supabase/supabase-js';
import { makeClient } from '../../shared/db';

/** Session storage shared by the popup and the background worker. */
export const chromeStorage: SupportedStorage = {
  getItem: async (k) => ((await chrome.storage.local.get(k))[k] as string | undefined) ?? null,
  setItem: async (k, v) => chrome.storage.local.set({ [k]: v }),
  removeItem: async (k) => chrome.storage.local.remove(k),
};

export const makeExtClient = () => makeClient(chromeStorage);
