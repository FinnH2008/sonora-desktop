import type { DiscRequest } from '../../vendor/sonora/web/src/utils/burn-disc.js';
import { callDesktop } from '../shared/desktop-client.js';
import { draftDisc } from '../shared/disc.js';

export type { DiscRequest };

/** Öffnet den Brenntisch im Rahmen der App. */
export const burnDisc = ({ title, subtitle, tracks }: DiscRequest): void => {
  void callDesktop('cds/show', { plan: draftDisc(title, subtitle, tracks) });
};
