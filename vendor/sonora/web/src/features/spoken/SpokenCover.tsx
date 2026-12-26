import { useState } from 'react';
import { clothFor } from './cloth.js';

/** Breiter als so gilt ein Bild als quadratisch wie eine CD-Hülle. */
const TALL_BELOW = 0.86;

/**
 * Umschlag eines Buchs oder Bild eines Podcasts. Die meisten Hörbücher haben
 * quadratische Bilder: Sie sitzen dann oben auf dem Leineneinband, statt an
 * den Seiten abgeschnitten zu werden. Ohne Bild steht der Titel geprägt da.
 */
export function SpokenCover({
  src,
  title,
  author,
  isSquare = false,
  isEager = false,
}: {
  src: string | null;
  title: string;
  author?: string | null | undefined;
  isSquare?: boolean;
  isEager?: boolean;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [isTall, setIsTall] = useState(false);
  const { base, foil } = clothFor(title);
  const shape = isSquare ? 'kk-cover kk-cover--square' : 'kk-cover';
  if (src && src !== failedSrc) {
    return (
      <span
        className={shape}
        style={{ background: base, color: foil }}
        data-tall={isTall || undefined}
      >
        <img
          src={src}
          alt=""
          loading={isEager ? 'eager' : 'lazy'}
          decoding="async"
          draggable={false}
          onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
            setIsTall(naturalWidth / naturalHeight < TALL_BELOW);
          }}
          onError={() => {
            setFailedSrc(src);
          }}
        />
        {isSquare || isTall ? null : (
          <span className="kk-cover__band">{author ?? title}</span>
        )}
      </span>
    );
  }
  return (
    <span
      className={`${shape} kk-cover--cloth`}
      style={{ background: base, color: foil }}
    >
      <span className="kk-cover__title">{title}</span>
      {author ? <span className="kk-cover__author">{author}</span> : null}
    </span>
  );
}
