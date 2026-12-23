const SHAPES = {
  play: 'M6 3.8v12.4a.8.8 0 0 0 1.2.7l10-6.2a.8.8 0 0 0 0-1.4l-10-6.2A.8.8 0 0 0 6 3.8Z',
  pause:
    'M5.5 3.5h2.4a.8.8 0 0 1 .8.8v11.4a.8.8 0 0 1-.8.8H5.5a.8.8 0 0 1-.8-.8V4.3a.8.8 0 0 1 .8-.8Zm6.6 0h2.4a.8.8 0 0 1 .8.8v11.4a.8.8 0 0 1-.8.8h-2.4a.8.8 0 0 1-.8-.8V4.3a.8.8 0 0 1 .8-.8Z',
  next: 'M3 5v10a.7.7 0 0 0 1.1.6L10 11.4V15a.7.7 0 0 0 1.1.6l7-5a.7.7 0 0 0 0-1.2l-7-5A.7.7 0 0 0 10 5v3.6L4.1 4.4A.7.7 0 0 0 3 5Z',
  previous:
    'M17 5v10a.7.7 0 0 1-1.1.6L10 11.4V15a.7.7 0 0 1-1.1.6l-7-5a.7.7 0 0 1 0-1.2l7-5A.7.7 0 0 1 10 5v3.6l5.9-4.2A.7.7 0 0 1 17 5Z',
} as const;

export function Glyph({
  name,
  size = 20,
}: {
  name: keyof typeof SHAPES;
  size?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d={SHAPES[name]} />
    </svg>
  );
}

/** Ein großes Fenster, das zu einem kleinen wird, oder umgekehrt. */
export function ResizeGlyph({ grows = false }: { grows?: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {grows ? (
        <path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" />
      ) : (
        <>
          <path d="M7 12.5H3.5a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1V6" />
          <circle cx="11.5" cy="11" r="2.6" />
        </>
      )}
    </svg>
  );
}
