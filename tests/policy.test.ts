import { expect, it } from 'vitest';
import { ceilings, parsePolicy } from '../src/policy/fixture.js';

it('requires a specific permission for the CSV fixture', () => {
  expect(parsePolicy({ default: 'deny' })?.allowsCsv).toBe(false);
  expect(parsePolicy({ default: 'deny', fixture: 'csv' })).toEqual({ allowsCsv: true, limits: ceilings });
});

it('rejects missing defaults, unknown rules and unsupported actions', () => {
  for (const value of [null, [], {}, { fixture: 'csv' }, { default: 'allow' },
    { default: 'deny', fixture: 'shell' }, { default: 'deny', network: true }]) {
    expect(parsePolicy(value)).toBeUndefined();
  }
});

it('rejects malformed or excessive limits and preserves the host defaults', () => {
  const parse = (limits: unknown) => parsePolicy({ default: 'deny', fixture: 'csv', limits });
  for (const value of [null, [], { unknown: 1 }, { processes: '1' }, { memoryMiB: 1.1 }]) {
    expect(parse(value)).toBeUndefined();
  }
  for (const [key, max] of Object.entries(ceilings)) {
    for (const n of [-1, 0, max + 1]) expect(parse({ [key]: n })).toBeUndefined();
    expect(parse({ [key]: max - 1 })?.limits).toEqual({ ...ceilings, [key]: max - 1 });
  }
});
