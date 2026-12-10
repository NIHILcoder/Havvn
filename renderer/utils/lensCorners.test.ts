import { describe, expect, it } from 'vitest';
import { lensCorners } from './lensCorners';

function style(tl: string, tr = tl, br = tl, bl = tl) {
  return {
    borderTopLeftRadius: tl, borderTopRightRadius: tr,
    borderBottomRightRadius: br, borderBottomLeftRadius: bl,
  } as CSSStyleDeclaration;
}

describe('lens corners', () => {
  it('resolves percentage radii against the matching axis', () => {
    expect(lensCorners(style('50%'), 140, 50)).toEqual(Array(4).fill([70, 25]));
  });

  it('shrinks all corners together when any two radii overlap', () => {
    expect(lensCorners(style('90px 20px', '110px 40px', '0px', '30px 10px'), 100, 100))
      .toEqual([[45, 10], [55, 20], [0, 0], [15, 5]]);
  });

  it('treats a corner with either axis zero as square', () => {
    expect(lensCorners(style('0px 30px'), 56, 38)).toEqual(Array(4).fill([0, 0]));
  });
});
