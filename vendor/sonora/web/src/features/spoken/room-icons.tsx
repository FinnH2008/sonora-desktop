import type { ReactNode } from 'react';

function Icon({
  size = 22,
  children,
}: {
  size?: number | undefined;
  children: ReactNode;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

interface Props {
  size?: number;
}

/** Aufgeschlagenes Buch. */
export const OpenBookIcon = ({ size }: Props) => (
  <Icon size={size}>
    <path d="M12 6.4C10.3 5 7.6 4.4 3.8 4.5v13.6c3.8-.1 6.5.6 8.2 2 1.7-1.4 4.4-2.1 8.2-2V4.5c-3.8-.1-6.5.5-8.2 1.9Z" />
    <path d="M12 6.4v13.7" />
  </Icon>
);

/** Buchrücken im Regal, einer lehnt. */
export const ShelfIcon = ({ size }: Props) => (
  <Icon size={size}>
    <path d="M4 5h3.5v14H4zM7.5 7.5H11V19H7.5z" />
    <path d="m13.2 7 3.3-.9 3.4 12.2-3.3.9z" />
  </Icon>
);

export const TableMicIcon = ({ size }: Props) => (
  <Icon size={size}>
    <rect x="9" y="3" width="6" height="10.5" rx="3" />
    <path d="M5.8 11a6.2 6.2 0 0 0 12.4 0M12 17.2V21M8.5 21h7" />
  </Icon>
);

export const MoonIcon = ({ size }: Props) => (
  <Icon size={size}>
    <path d="M19.5 14.2A8 8 0 0 1 9.8 4.5a8 8 0 1 0 9.7 9.7Z" />
  </Icon>
);

export const MetronomeIcon = ({ size }: Props) => (
  <Icon size={size}>
    <path d="M9.3 3.5h5.4L18 20.5H6zM7 15.5h10M12 15.5l5.2-8.8" />
  </Icon>
);

export const ChaptersIcon = ({ size }: Props) => (
  <Icon size={size}>
    <path d="M9 6.5h11M9 12h11M9 17.5h11M4.2 6.5h.6M4.2 12h.6M4.2 17.5h.6" />
  </Icon>
);

/** Ein Lesezeichen; gefüllt, wenn das Buch im Regal steht. */
export const RibbonIcon = ({
  size,
  isFilled = false,
}: Props & { isFilled?: boolean }) => (
  <Icon size={size}>
    <path
      d="M6.5 3.5h11v17L12 16.3l-5.5 4.2z"
      fill={isFilled ? 'currentColor' : 'none'}
    />
  </Icon>
);

export const FolderIcon = ({ size }: Props) => (
  <Icon size={size}>
    <path d="M3.5 6.5a1.5 1.5 0 0 1 1.5-1.5h4l2 2.5h8a1.5 1.5 0 0 1 1.5 1.5v8.5a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5z" />
  </Icon>
);

/** Zum vorigen oder nächsten Kapitel. */
export const ChapterStepIcon = ({
  size = 24,
  isForward,
}: Props & { isForward: boolean }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
    focusable="false"
  >
    <g transform={isForward ? undefined : 'matrix(-1 0 0 1 24 0)'}>
      <path d="M6 6.2c0-1 1.1-1.6 1.9-1.1l8.3 5.8c.7.5.7 1.6 0 2.1l-8.3 5.8c-.8.6-1.9 0-1.9-1z" />
      <rect x="17" y="4.8" width="2.6" height="14.4" rx="1.3" />
    </g>
  </svg>
);

/** Sprung um 30 Sekunden. */
export const SkipIcon = ({
  size = 34,
  isForward,
}: Props & { isForward: boolean }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 34 34"
    fill="none"
    stroke="currentColor"
    strokeWidth={2.1}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <g transform={isForward ? undefined : 'matrix(-1 0 0 1 34 0)'}>
      <path d="M28.3 13.3A12.3 12.3 0 1 1 20.2 5.1" />
      <path d="m18.5 1.8 4 3.9-4.3 3.5" />
    </g>
    <text
      x="17"
      y="21.2"
      textAnchor="middle"
      fontSize="11"
      fontWeight="700"
      fill="currentColor"
      stroke="none"
    >
      30
    </text>
  </svg>
);
