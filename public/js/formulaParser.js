/**
 * Safe recursive-descent arithmetic evaluator supporting +, -, *, /, parentheses,
 * numeric literals, and variable identifiers (no eval / Function).
 */
export function evaluateFormula(expression, variables = {}) {
  if (!expression || typeof expression !== 'string') {
    return { ok: false, value: 0, error: 'Empty expression' };
  }

  const tokens = [];
  let i = 0;

  while (i < expression.length) {
    const ch = expression[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    if ('+-*/()'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }

    if (/[0-9.]/.test(ch)) {
      let numStr = '';
      while (i < expression.length && /[0-9.]/.test(expression[i])) {
        numStr += expression[i];
        i += 1;
      }
      const num = Number(numStr);
      if (Number.isNaN(num)) {
        return { ok: false, value: 0, error: `Invalid number "${numStr}"` };
      }
      tokens.push({ type: 'num', value: num });
      continue;
    }

    if (/[a-zA-Z_]/.test(ch)) {
      let ident = '';
      while (i < expression.length && /[a-zA-Z0-9_]/.test(expression[i])) {
        ident += expression[i];
        i += 1;
      }
      if (!Object.prototype.hasOwnProperty.call(variables, ident)) {
        return { ok: false, value: 0, error: `Unknown variable "${ident}"` };
      }
      tokens.push({ type: 'num', value: Number(variables[ident]) || 0 });
      continue;
    }

    return { ok: false, value: 0, error: `Unexpected character "${ch}"` };
  }

  let pos = 0;
  function peek() {
    return tokens[pos];
  }
  function consume() {
    const tok = tokens[pos];
    pos += 1;
    return tok;
  }

  function parseExpression() {
    let left = parseTerm();
    while (peek() && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm() {
    let left = parseFactor();
    while (peek() && (peek().value === '*' || peek().value === '/')) {
      const op = consume().value;
      const right = parseFactor();
      if (op === '/') {
        if (right === 0) throw new Error('Division by zero');
        left /= right;
      } else {
        left *= right;
      }
    }
    return left;
  }

  function parseFactor() {
    const tok = peek();
    if (!tok) throw new Error('Unexpected end of expression');

    if (tok.type === 'op' && tok.value === '-') {
      consume();
      return -parseFactor();
    }
    if (tok.type === 'op' && tok.value === '+') {
      consume();
      return parseFactor();
    }
    if (tok.type === 'op' && tok.value === '(') {
      consume();
      const val = parseExpression();
      if (!peek() || peek().value !== ')') {
        throw new Error('Missing closing parenthesis');
      }
      consume();
      return val;
    }
    if (tok.type === 'num') {
      consume();
      return tok.value;
    }
    throw new Error(`Unexpected token "${tok.value}"`);
  }

  try {
    if (tokens.length === 0) return { ok: false, value: 0, error: 'Empty expression' };
    const result = parseExpression();
    if (pos < tokens.length) {
      return { ok: false, value: 0, error: 'Unexpected trailing tokens' };
    }
    if (!Number.isFinite(result)) {
      return { ok: false, value: 0, error: 'Result is not finite' };
    }
    return { ok: true, value: Math.round(result * 100) / 100, error: null };
  } catch (err) {
    return { ok: false, value: 0, error: err.message };
  }
}
