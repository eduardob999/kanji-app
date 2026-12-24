import { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { subscribeItemNotes, type ItemNotes } from '../storage/itemNotes';
import { isPreview, previewNote } from '../preview/fixtures';

const NONE: ItemNotes = new Map();

/** The note on an item, or an empty string. Live, and one small document for all of them. */
export function useItemNotes(user: User): (itemId: string) => string {
  const [notes, setNotes] = useState<ItemNotes>(NONE);
  const previewing = import.meta.env.DEV && isPreview();

  useEffect(() => {
    if (previewing) return;
    setNotes(NONE);
    return subscribeItemNotes(user.uid, setNotes);
  }, [previewing, user.uid]);

  return useCallback(
    (itemId) => (previewing ? previewNote(itemId) : (notes.get(itemId) ?? '')),
    [notes, previewing],
  );
}
