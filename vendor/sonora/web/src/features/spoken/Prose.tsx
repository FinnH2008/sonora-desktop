import { useState } from 'react';

const LONG = 320;

/** Beschreibung; lange klappen auf Wunsch auf. */
export function Prose({ text }: { text: string }) {
  const [isOpen, setIsOpen] = useState(false);
  const isLong = text.length > LONG;
  return (
    <>
      <p className={`kk-prose ${isLong && !isOpen ? 'line-clamp-5' : ''}`}>
        {text}
      </p>
      {isLong ? (
        <button
          type="button"
          aria-expanded={isOpen}
          className="kk-link st-focus"
          onClick={() => {
            setIsOpen((open) => !open);
          }}
        >
          {isOpen ? 'Weniger' : 'Weiterlesen'}
        </button>
      ) : null}
    </>
  );
}
