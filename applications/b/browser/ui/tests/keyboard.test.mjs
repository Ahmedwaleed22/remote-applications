import assert from 'node:assert/strict';
import test from 'node:test';
import { keysymFor, textChange } from '../scripts/keyboardInput.js';

test('typing, deleting and autocorrect become the right edits', () => {
  assert.deepEqual(textChange('___', '___a'), { removed: 0, added: ['a'] });
  assert.deepEqual(textChange('___ab', '___a'), { removed: 1, added: [] });
  assert.deepEqual(textChange('___teh', '___the '), { removed: 2, added: ['h', 'e', ' '] }, 'autocorrect rewrites the word');
  assert.deepEqual(textChange('___', '___👍'), { removed: 0, added: ['👍'] }, 'emoji are one character');
});

test('characters map to X keysyms', () => {
  assert.equal(keysymFor('a'), 0x61);
  assert.equal(keysymFor('A'), 0x41);
  assert.equal(keysymFor('é'), 0xe9, 'Latin-1 keysyms equal their code point');
  assert.equal(keysymFor('ب'), 0x01000628, 'other scripts use the Unicode keysym range');
  assert.equal(keysymFor('👍'), 0x0101f44d);
  assert.equal(keysymFor('\n'), 0xff0d, 'a new line is Return');
  assert.equal(keysymFor('\u0007'), 0, 'control characters are not typed');
});
