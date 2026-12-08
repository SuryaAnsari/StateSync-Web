const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

test('evaluateFormula evaluates arithmetic expressions safely with variables', async () => {
  const modUrl = pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'formulaParser.js')).href;
  const { evaluateFormula } = await import(modUrl);

  const okRes = evaluateFormula('(revenue - infraCost - supportCost) / revenue * 100', {
    revenue: 412900,
    infraCost: 84200,
    supportCost: 49500,
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.value, 67.62);

  const divZero = evaluateFormula('revenue / 0', { revenue: 100 });
  assert.equal(divZero.ok, false);
  assert.match(divZero.error, /Division by zero/);

  const unknownVar = evaluateFormula('revenue + secretKey', { revenue: 100 });
  assert.equal(unknownVar.ok, false);
  assert.match(unknownVar.error, /Unknown variable/);
});
