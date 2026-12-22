import type { SpeakerView } from '../../shared/state.js';
import type { ServiceRecord } from './mdns.js';

type SpeakerLook = SpeakerView['look'];

export interface SpeakerDevice {
  id: string;
  name: string;
  look: SpeakerLook;
  address: string;
  /** Klassisches AirPlay ohne Kopplung. */
  raop: { port: number; needsAuthSetup: boolean } | null;
  /** AirPlay 2 mit Kopplung ohne Code. */
  airplay2: { port: number } | null;
  needsPassword: boolean;
}

/** Bit 48: Das Gerät koppelt sich für eine Sitzung, ohne nach einem Code zu fragen. */
const TRANSIENT_PAIRING = 48n;
const PASSWORD_FLAG = 0x80;

function readFeatures(value = ''): bigint {
  const [low = '0', high = '0'] = value.split(',');
  try {
    return BigInt(low.trim() || 0) | (BigInt(high.trim() || 0) << 32n);
  } catch {
    return 0n;
  }
}

function chooseLook(name: string, model: string): SpeakerLook {
  const text = `${name} ${model}`.toLowerCase();
  if (/audioaccessory|homepod|sonos/.test(text)) return 'sonos-speaker';
  if (/devialet|phantom/.test(text)) return 'devialet-phantom';
  if (/teufel|radio/.test(text)) return 'teufel-radio';
  if (/yamaha|onkyo|pioneer|receiver|avr/.test(text)) return 'yamaha-avr';
  if (/denon|heos|marantz/.test(text)) return 'denon-heos';
  if (/appletv|tv|wiim|linkplay|bridge/.test(text)) return 'wiim-streamer';
  return 'generic-hifi';
}

/**
 * Viele Geräte melden sich doppelt, einmal je Protokoll. Die Kennung ist beide
 * Male dieselbe und führt sie zusammen.
 */
export function mergeService(
  devices: Map<string, SpeakerDevice>,
  { name, address, port, txt }: ServiceRecord,
): SpeakerDevice | null {
  const raop = /^([0-9A-F]{12})@(.*)\._raop\._tcp\.local$/is.exec(name);
  const airplay = /^(.*)\._airplay\._tcp\.local$/s.exec(name);
  const id = raop
    ? raop[1]?.toUpperCase()
    : txt.deviceid?.replaceAll(':', '').toUpperCase();
  const label = raop?.[2] ?? airplay?.[1];
  if (!id || !label) return null;
  const known = devices.get(id);
  const flags = Number(txt.flags ?? txt.sf ?? 0) || 0;
  const encryptions = (txt.et ?? '0').split(',');
  const device: SpeakerDevice = {
    id,
    name: label,
    look:
      known && known.look !== 'generic-hifi'
        ? known.look
        : chooseLook(label, txt.model ?? txt.am ?? ''),
    address,
    raop: raop
      ? encryptions.includes('0')
        ? { port, needsAuthSetup: encryptions.includes('4') }
        : null
      : (known?.raop ?? null),
    airplay2: airplay
      ? (readFeatures(txt.features) >> TRANSIENT_PAIRING) & 1n
        ? { port }
        : null
      : (known?.airplay2 ?? null),
    needsPassword:
      (known?.needsPassword ?? false) ||
      txt.pw === 'true' ||
      (flags & PASSWORD_FLAG) !== 0,
  };
  devices.set(id, device);
  return device;
}
