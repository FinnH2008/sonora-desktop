/** Namen, die sich Windows bei der Einrichtung ausdenkt, sagen niemandem etwas. */
const INVENTED = /^(?:DESKTOP|WIN)-[A-Z0-9]+$/i;
const INVENTED_LAPTOP = /^LAPTOP-[A-Z0-9]+$/i;
const MAX_LENGTH = 60;

/** So heißt dieser Rechner in der Geräteauswahl am Handy. */
export function nameDevice(hostName: string, userName: string): string {
  const host = hostName.trim().replace(/\.(?:local|fritz\.box|lan|home)$/i, '');
  const kind = INVENTED_LAPTOP.test(host)
    ? 'Laptop'
    : !host || host === 'localhost' || INVENTED.test(host)
      ? 'PC'
      : null;
  const name = kind
    ? userName.trim()
      ? `${kind} von ${userName.trim()}`
      : kind
    : host;
  return name.slice(0, MAX_LENGTH);
}
