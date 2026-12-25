import { describe, expect, it } from 'vitest';
import { inOneRow } from '../../src/renderer/src/lib/fit';

const row = (widths: number[], room: number, chosen = 0) => [...inOneRow(widths, room, 50, chosen, 10)];

describe('one row of products', () => {
  it('shows all of them if there is room, without a menu', () => {
    expect(row([100, 100, 100], 320)).toEqual([0, 1, 2]);
  });
  it('leaves room for the menu', () => {
    expect(row([100, 100, 100], 319)).toEqual([0, 1]);
    expect(row([100, 100, 100], 269)).toEqual([0]);
  });
  it('always shows the chosen one, in the place of others', () => {
    expect(row([100, 100, 100], 270, 2)).toEqual([0, 2]);
    expect(row([100, 100, 180], 270, 2)).toEqual([2]);
    expect(row([100, 100, 100], 60, 1)).toEqual([1]);
  });
  it('works without a chosen one', () => {
    expect(row([100, 100, 100], 270, -1)).toEqual([0, 1]);
  });
});
