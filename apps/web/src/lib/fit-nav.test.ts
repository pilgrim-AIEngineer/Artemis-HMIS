import { describe, expect, it } from 'vitest';
import { fitNav } from './fit-nav';

// Ten links of 80 px; gap 4 px; "More" is 70 px.
const ten = Array.from({ length: 10 }, () => 80);

describe('fitNav: the main menu on one line', () => {
  it('shows every link when they all fit, with no room kept for "More"', () => {
    expect(fitNav([80, 80, 80], 70, 248, -1)).toEqual([0, 1, 2]); // 240 + 2 gaps = 248
  });

  it('keeps the first links and leaves room for "More" when they do not fit', () => {
    // 70 (More) + 5 × 84 = 490 ≤ 500; a sixth would need 574.
    expect(fitNav(ten, 70, 500, -1)).toEqual([0, 1, 2, 3, 4]);
  });

  it('keeps the current page visible even when it is last in the menu', () => {
    expect(fitNav(ten, 70, 500, 9)).toEqual([0, 1, 2, 3, 9]);
  });

  it('always shows at least one link, however narrow', () => {
    expect(fitNav(ten, 70, 50, -1)).toEqual([0]);
    expect(fitNav(ten, 70, 50, 6)).toEqual([6]);
  });

  it('a current page that already fits changes nothing', () => {
    expect(fitNav(ten, 70, 500, 2)).toEqual([0, 1, 2, 3, 4]);
  });
});
