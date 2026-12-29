/** Die kleine Röhre: Hier hilft die KI. */
export function AskTube() {
  return (
    <svg viewBox="0 0 20 28" aria-hidden="true" className="cd-ask__tube">
      <circle className="cd-ask__glow" cx="10" cy="14" r="9" />
      <path d="M4 22V9C4 5 8 5 9 3q1-1.6 1-2 0 .4 1 2c1 2 5 2 5 6v13Z" />
      <path className="cd-ask__wire" d="M8 21v-9q2-3 4 0v9" />
      <path d="M3 25h14" />
    </svg>
  );
}
