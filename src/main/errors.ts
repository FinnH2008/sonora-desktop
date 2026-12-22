/** Ein Fehler mit einem Satz, den die Oberfläche so zeigen darf. */
export class DesktopError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'DesktopError';
  }
}

/** Der Server ist nicht zu erreichen oder die App soll ihn nicht fragen. */
export class OfflineError extends DesktopError {
  constructor() {
    super(
      'OFFLINE',
      'Dafür braucht die App die Verbindung zu deinem Server.',
      503,
    );
    this.name = 'OfflineError';
  }
}

export function isDiskFull(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOSPC';
}
