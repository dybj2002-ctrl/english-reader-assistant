import fs from 'node:fs';
import { sha256Hex, normalizeSentence } from '../packages/shared/dist/index.js';

const cases = [
  ['N1', '  Hello   World.  ', 'hello world.'],
  ['N2', '“Don’t” — it’s fine.', `"don't" - it's fine.`],
  ['N3', 'ＡＢＣ１２３！', 'abc123!'],
  ['N4', 'The U.S. economy grew.\n\nNext line.', 'the u.s. economy grew. next line.'],
  ['N5', 'Em—dash–test', 'em-dash-test'],
  ['N6', 'Café société', 'café société'],
  ['N7', 'A\u3000B', 'a b'],
];
const out = { cases: cases.map(([id, input, normalized]) => ({ id, input, normalized, sha256: sha256Hex(normalizeSentence(input)) })) };
fs.writeFileSync('tests/fixtures/normalize-cases.json', JSON.stringify(out, null, 2) + '\n');
console.log(out.cases.map((c) => [c.id, c.normalized]));