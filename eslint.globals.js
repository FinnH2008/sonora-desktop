/** Namen, die Node von sich aus kennt; spart ein eigenes Paket dafür. */
export default Object.fromEntries(
  [
    'console',
    'process',
    'Buffer',
    'URL',
    'fetch',
    'clearTimeout',
    'setTimeout',
    'document',
    'window',
    'navigator',
  ].map((name) => [name, 'readonly']),
);
