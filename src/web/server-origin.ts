let origin = '';

export function setServerOrigin(value: string): void {
  origin = value;
}

/** Ersetzt `utils/server-origin`: Andere Geräte brauchen den Server, nicht die App. */
export function serverOrigin(): string {
  return origin;
}
