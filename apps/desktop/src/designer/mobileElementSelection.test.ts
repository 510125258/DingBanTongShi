import { describe, expect, it } from 'vitest';

import {
  findMobileNodeAtPoint,
  parseMobileBounds,
  type MobileNode,
} from './mobileElementSelection';

const nodes: MobileNode[] = [
  {
    key: 'root',
    text: '',
    resourceId: 'com.example:id/root',
    contentDesc: '',
    className: 'android.widget.FrameLayout',
    bounds: '[0,0][1080,2400]',
  },
  {
    key: 'list',
    text: '',
    resourceId: 'com.example:id/list',
    contentDesc: '',
    className: 'android.widget.ListView',
    bounds: '[0,200][1080,1200]',
  },
  {
    key: 'row',
    text: '订单 A-1',
    resourceId: '',
    contentDesc: '',
    className: 'android.widget.TextView',
    bounds: '[40,300][800,400]',
  },
];

describe('mobile element screenshot selection', () => {
  it('parses Android bounds strings', () => {
    expect(parseMobileBounds('[10,20][110,80]')).toEqual({
      left: 10,
      top: 20,
      right: 110,
      bottom: 80,
    });
    expect(parseMobileBounds('not bounds')).toBeNull();
  });

  it('selects the smallest node under the point', () => {
    expect(findMobileNodeAtPoint(nodes, 400, 350)?.key).toBe('row');
    expect(findMobileNodeAtPoint(nodes, 400, 500)?.key).toBe('list');
    expect(findMobileNodeAtPoint(nodes, 400, 1500)?.key).toBe('root');
    expect(findMobileNodeAtPoint(nodes, 1200, 350)).toBeUndefined();
  });
});
