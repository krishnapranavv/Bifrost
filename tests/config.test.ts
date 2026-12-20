import { expect, it } from 'vitest';
import { parsePort } from '../src/config.js';

it('defaults to port 8080', () => {
  expect(parsePort()).toBe(8080);
});

it('accepts a configured port', () => {
  expect(parsePort('3000')).toBe(3000);
});

it.each(['', '0', '-1', '65536', '3.5', 'abc'])('rejects port %j', value => {
  expect(() => parsePort(value)).toThrow('PORT');
});
