import { describe, expect, it } from 'vitest';
import { insideNexo, linkInside } from './inside';

const at = (search: string, framed: boolean) => {
  const w = { location: { search } } as unknown as Window;
  (w as unknown as { parent: unknown }).parent = framed ? {} : w;
  return insideNexo(w);
};

describe('Kanjiba inside Nexo', () => {
  it('needs both the frame and the flag', () => {
    expect(at('?in=nexo', true)).toBe(true);
    expect(at('?in=nexo', false)).toBe(false);
    expect(at('?from=nexo', true)).toBe(false);
  });
  it('keeps its own links and sends the rest to the whole window', () => {
    const here = 'https://x.dev/kanji-app/?in=nexo#/study.practice';
    expect(linkInside('#/words.browse?q=a', here)).toBe('stay');
    expect(linkInside('/jlpt-app/?from=nexo#/today', here)).toBe('leave');
    expect(linkInside('https://x.dev/nexo-app/', here)).toBe('leave');
  });
});
