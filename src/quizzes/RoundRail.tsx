/**
 * How far through the round, along the top edge of the card.
 *
 * Out of the flow on purpose: the prompt is fitted to whatever height the
 * keyboard leaves it, and a rail that took a row would take it from the word
 * being asked. The header's pills stand down with the keyboard up, so this is
 * also the only count on screen while typing.
 *
 * A miss is taller as well as red, so the two results do not differ by hue
 * alone.
 */
export function RoundRail({ results, total }: { results: readonly boolean[]; total: number }) {
  const right = results.filter(Boolean).length;
  const missed = results.length - right;
  return (
    <div
      className="rail"
      role="img"
      aria-label={`${right} right, ${missed} missed, ${total - results.length} to go`}
      style={{ gap: total > 100 ? 0 : total > 40 ? 1 : 2 }}
    >
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          className={`rail__step${
            i < results.length ? (results[i] ? ' rail__step--right' : ' rail__step--missed') : ''
          }`}
        />
      ))}
    </div>
  );
}
