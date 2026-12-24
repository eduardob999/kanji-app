import { expect, it } from 'vitest';
import { FIT_VERSION, toAdaptiveModel } from './modelState';

it('reads a fit saved before versions existed as the first way of fitting, so it is made again', () => {
  const read = (extra: object) => toAdaptiveModel({ model: { kanji: { weights: [1, 2], reviews: 900, ...extra } } }).models.kanji;
  expect(read({})?.version).toBe(1);
  expect(read({ version: FIT_VERSION })?.version).toBe(FIT_VERSION);
  expect(FIT_VERSION).toBeGreaterThan(1);
});
