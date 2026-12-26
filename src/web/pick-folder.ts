import { callDesktop } from '../shared/desktop-client.js';

/** Der Ordnerdialog von Windows; `null`, wenn er abgebrochen wurde. */
export const pickFolder = async (): Promise<string | null> => {
  const { path } = await callDesktop<{ path: string | null }>('folders/pick');
  return path;
};
