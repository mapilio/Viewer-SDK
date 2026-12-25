import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as types from '../../../src/types/index.ts';

const folder = new URL('../../../src/types/', import.meta.url);
const files = readdirSync(folder).filter((name) => name.endsWith('.ts'));
const read = (name: string): string => readFileSync(new URL(name, folder), 'utf8');

test('the types have no runtime part', () => {
  assert.deepEqual(Object.keys(types), []);
});

test('the index covers every file except the React types', () => {
  const listed = [...read('index.ts').matchAll(/from '\.\/([^']+)'/g)].map((match) => match[1]);
  assert.deepEqual(listed, files.filter((name) => name !== 'index.ts' && name !== 'react.ts').sort());
});

test('only the React types import react', () => {
  const users = files.filter((name) => /from 'react'/.test(read(name)));
  assert.deepEqual(users, ['react.ts']);
});
