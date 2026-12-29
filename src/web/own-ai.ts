import { callDesktop } from '../shared/desktop-client.js';

/** Klappt die Einstellungen der App auf, dort stehen die Modelle. */
export const chooseAi = (): void => {
  void callDesktop('ai/show');
};
