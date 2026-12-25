import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pageTable } from '../../../src/shared/registry.ts';

const source = new URL('../../../src/shared/registry.ts', import.meta.url);
const load = (copy: string): Promise<{ pageTable: typeof pageTable }> => import(`${source.href}?copy=${copy}`);

test('two copies on one page find the same table', async () => {
  const [first, second] = await Promise.all([load('a'), load('b')]);
  assert.notEqual(first.pageTable, second.pageTable);
  const page = {};
  let created = 0;
  const create = () => ({ made: ++created });
  const table = first.pageTable('sample', 1, create, page);
  assert.equal(second.pageTable('sample', 1, create, page), table);
  assert.equal(created, 1);
});

test('another version, another name and another page have tables of their own', () => {
  const page = {};
  const create = () => ({ value: 0 });
  const table = pageTable('sample', 1, create, page);
  assert.notEqual(pageTable('sample', 2, create, page), table);
  assert.notEqual(pageTable('other', 1, create, page), table);
  assert.notEqual(pageTable('sample', 1, create, {}), table);
  assert.equal(pageTable('sample', 1, create, page), table);
});

test('values change, members do not', () => {
  const table: Record<string, number> = pageTable('sample', 1, () => ({ value: 0 }), {});
  table.value = 5;
  assert.equal(table.value, 5);
  assert.throws(() => {
    table.extra = 1;
  }, TypeError);
  assert.throws(() => {
    delete table.value;
  }, TypeError);
});

test('the table stays out of sight and cannot be replaced', () => {
  const page: Record<symbol, unknown> = {};
  const table = pageTable('sample', 1, () => ({ value: 0 }), page);
  const key = Symbol.for('mapilio.viewer.sample.v1');
  assert.equal(page[key], table);
  assert.equal(Object.prototype.propertyIsEnumerable.call(page, key), false);
  assert.throws(() => {
    page[key] = {};
  }, TypeError);
});

test('the global object is the default', () => {
  const table = pageTable('registry-test', 1, () => ({ value: 0 }));
  assert.equal(Reflect.get(globalThis, Symbol.for('mapilio.viewer.registry-test.v1')), table);
});
