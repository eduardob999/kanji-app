import { describe, expect, it } from 'vitest';
import { EMPTY_SNAPSHOT, isKnown } from './reviewState';

describe('isKnown', () => {
  const some = new Map([['recognition', new Map()]]) as never;
  it('does not take an empty phone for an account that never studied', () => {
    expect(isKnown(EMPTY_SNAPSHOT)).toBe(false);
    expect(isKnown({ ...EMPTY_SNAPSHOT, live: true })).toBe(false);
  });
  it('believes the server when it says there is nothing, and anything stored here', () => {
    expect(isKnown({ ...EMPTY_SNAPSHOT, live: true, fromCache: false })).toBe(true);
    expect(isKnown({ ...EMPTY_SNAPSHOT, byMode: some })).toBe(true);
  });
});
