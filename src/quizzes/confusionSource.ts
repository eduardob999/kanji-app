import { buildConfusionIndex, type ConfusionIndex } from '../domain/confusions';
import { loadAllDecks } from '../domain/decks';
import type { KanjiItem, VocabItem } from '../domain/items';
import { NO_LOOKALIKES, loadLookalikes } from '../domain/lookalikes';

let pending: Promise<ConfusionIndex> | null = null;

/**
 * The index behind every comparison, built once a session from the decks and the
 * look-alike list. All of it is precached. Without the list there are still
 * sounds and meanings to compare by, so its absence is not a failure.
 */
export function loadConfusions(): Promise<ConfusionIndex> {
  pending ??= (async () => {
    const [kanji, vocab, looks] = await Promise.all([
      loadAllDecks<KanjiItem>('kanji'),
      loadAllDecks<VocabItem>('vocab'),
      loadLookalikes().catch((error: unknown) => {
        console.warn('[decks] Look-alikes unavailable.', error);
        return null;
      }),
    ]);
    // Not kept without the list, so the next opening tries for it again.
    if (!looks) pending = null;
    return buildConfusionIndex(kanji, vocab, looks ?? NO_LOOKALIKES);
  })().catch((error: unknown) => {
    pending = null;
    throw error;
  });
  return pending;
}
