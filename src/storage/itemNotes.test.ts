import { describe, expect, it, vi } from 'vitest';

vi.mock('../firebase', () => ({ db: {} }));
const { toItemNotes } = await import('./itemNotes');

describe('memory notes as stored', () => {
  it('reads a document that is not there as no notes', () => {
    expect(toItemNotes(undefined).size).toBe(0);
    expect(toItemNotes({ notes: 'nonsense' }).size).toBe(0);
  });

  it('keeps the text of each item and drops what is not text', () => {
    const notes = toItemNotes({ notes: { '弾く|ひく': 'a bow', x: '', y: 3 } });
    expect([...notes]).toEqual([['弾く|ひく', 'a bow']]);
  });
});
