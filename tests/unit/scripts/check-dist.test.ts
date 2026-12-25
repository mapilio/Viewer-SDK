import assert from 'node:assert/strict';
import { test } from 'node:test';
import { behindClasses, borrowedThis, catalogueText, idleNullish, lacksReact, stylesheets } from '../../../scripts/check-dist.mjs';

const table = { close: 'Close', next: 'Next photo', count: { other: '{n} photos nearby' }, degrees: 'Turn 90° left' };

test('texts of the string table are found in literals and templates', () => {
  assert.deepEqual(catalogueText('const a="Next photo",b=`${a}: Next photo!`;', table), ['Next photo']);
  assert.deepEqual(catalogueText('f("{n} photos nearby")', table), ['{n} photos nearby']);
});

test('escapes do not hide a text', () => {
  assert.deepEqual(catalogueText('f("Turn 90\\xB0 left")', table), ['Turn 90° left']);
});

test('single words and other texts are accepted', () => {
  assert.deepEqual(catalogueText('export const Close="Close",state="next",line="Next  photo";', table), []);
});

test('stylesheets are found in every form of import', () => {
  const code = 'import"./a.css";import s from"pkg/b.css";export*from"./c.css";require("./d.css");import(`./e.css`);f("./no.css")';
  assert.deepEqual(stylesheets(code), ['./a.css', 'pkg/b.css', './c.css', './d.css', './e.css']);
});

test('a declaration behind a class is found, unless it has a statement of its own', () => {
  assert.deepEqual(behindClasses('import{b as x}from"./b.js";var A=class{},c=x,D=class extends A{};export const E=class{},f=1;'), ['c', 'f']);
  assert.deepEqual(behindClasses('import{b as x}from"./b.js";var c=x,A=class{};var d=x;class E{}export{A,E,c,d};'), []);
});

test('a condition whose value nobody uses is found', () => {
  assert.deepEqual(idleNullish('a??(a=b),c&&(d.e??f());g?void(h??i()):j;for(k??(k=1);l;m??n());'), ['a??(a=b)', 'd.e??f()', 'h??i()', 'k??(k=1)', 'm??n()']);
  assert.deepEqual(idleNullish('const a=b??c,d=()=>e??(e=f());g(h??(h=i)),a||(j=k??l);if(m??n)o();for(let p=q??r;s??t;);export default(u,v??w);'), []);
});

test('a getter that takes this from the function around it is found', () => {
  const around = (part: string): string => `class A{b(){const c=this;const d=c.d;return{${part}}}}`;
  assert.deepEqual(borrowedThis(around('get e(){return c.f},get g(){return[c.h]}')), ['e through c', 'g through c']);
  assert.deepEqual(borrowedThis('class A{b(){const c=()=>this.d,e=()=>1;return{get f(){return c()},get g(){return e()}}}}'), ['f through c']);
  assert.deepEqual(borrowedThis(around('get e(){return d},f(){return c.f},g:()=>c.g')), []);
  assert.deepEqual(borrowedThis('function a(){const b=this;return b.c}function d(b){return{get e(){return b.f}}}'), []);
});

test('only React itself may be missing', () => {
  const error = (name: string): Error => new Error(`Cannot find package '${name}' imported from /app/react.js`);
  assert.equal(lacksReact(error('react')), true);
  assert.equal(lacksReact(new Error("Cannot find module 'react'\nRequire stack:")), true);
  assert.equal(lacksReact(error('react-dom/client')), true);
  assert.equal(lacksReact(error('react-widgets')), false);
  assert.equal(lacksReact(new Error('window is not defined')), false);
});
