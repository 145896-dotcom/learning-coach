// 限定范围的比较表达式解析器与求值器。
// 只解释、不执行：没有任何 eval / new Function / vm，学生输入永远不会被当作代码运行。

export class ExpressionError extends Error {
  constructor(code, message, position = -1) {
    super(message);
    this.name = 'ExpressionError';
    this.code = code;
    this.position = position;
  }
}

export const ALLOWED_OPERATORS = ['>=', '<=', '==', '!=', '>', '<', '='];
export const ALLOWED_CONNECTORS = ['and', 'or', 'not', '&&', '||', '!'];

const KEYWORDS = new Set(['and', 'or', 'not']);
const SYMBOLS = ['>=', '<=', '==', '!=', '&&', '||', '>', '<', '=', '(', ')', '!', '-'];
const MAX_SOURCE = 200;
const MAX_DEPTH = 20;

function tokenize(source) {
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i += 1; continue; }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      let value = '';
      while (j < source.length && source[j] !== quote) {
        if (source[j] === '\\' && j + 1 < source.length) { value += source[j + 1]; j += 2; continue; }
        value += source[j];
        j += 1;
      }
      if (j >= source.length) throw new ExpressionError('unterminated_string', `第 ${i + 1} 个字符起的引号没有闭合`, i);
      tokens.push({ type: 'string', value, pos: i });
      i = j + 1;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(source[i + 1] || ''))) {
      const m = /^(?:\d+(?:\.\d+)?|\.\d+)/.exec(source.slice(i));
      tokens.push({ type: 'number', value: Number(m[0]), pos: i });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(i));
      const word = m[0];
      const lower = word.toLowerCase();
      tokens.push(KEYWORDS.has(lower) ? { type: 'keyword', value: lower, pos: i } : { type: 'ident', value: word, pos: i });
      i += word.length;
      continue;
    }
    const symbol = SYMBOLS.find((s) => source.startsWith(s, i));
    if (symbol) {
      tokens.push({ type: 'op', value: symbol, pos: i });
      i += symbol.length;
      continue;
    }
    throw new ExpressionError('unexpected_char', `第 ${i + 1} 个字符“${ch}”不在允许范围内；可用：数字、字段名、引号字符串、${ALLOWED_OPERATORS.join(' ')}、and or not 与括号`, i);
  }
  tokens.push({ type: 'eof', value: '', pos: source.length });
  return tokens;
}

class Parser {
  constructor(tokens, source) {
    this.tokens = tokens;
    this.index = 0;
    this.depth = 0;
    this.source = source;
    this.fields = new Set();
    this.operators = new Set();
    this.warnings = [];
    this.comparisons = 0;
  }

  peek(offset = 0) { return this.tokens[this.index + offset]; }

  next() { const t = this.tokens[this.index]; this.index += 1; return t; }

  isKeyword(word) { const t = this.peek(); return t.type === 'keyword' && t.value === word; }

  isOp(symbol) { const t = this.peek(); return t.type === 'op' && t.value === symbol; }

  expectOp(symbol, message) {
    if (!this.isOp(symbol)) {
      const t = this.peek();
      throw new ExpressionError('unexpected_token', message || `这里应当是“${symbol}”，实际读到“${t.value || '结尾'}”`, t.pos);
    }
    return this.next();
  }

  parse() {
    const node = this.parseOr();
    const t = this.peek();
    if (t.type !== 'eof') {
      throw new ExpressionError('trailing_token', `条件在“${t.value}”之后多出了内容`, t.pos);
    }
    if (this.comparisons === 0) {
      throw new ExpressionError('no_comparison', '请写一个比较条件，例如 score >= 60；只写字段名或数字无法判断', 0);
    }
    return node;
  }

  enter() {
    this.depth += 1;
    if (this.depth > MAX_DEPTH) throw new ExpressionError('too_deep', `括号嵌套超过 ${MAX_DEPTH} 层`, this.peek().pos);
  }

  leave() { this.depth -= 1; }

  parseOr() {
    let left = this.parseAnd();
    while (this.isKeyword('or') || this.isOp('||')) {
      const op = this.next();
      this.operators.add(op.value);
      const right = this.parseAnd();
      left = { type: 'or', left, right };
    }
    return left;
  }

  parseAnd() {
    let left = this.parseNot();
    while (this.isKeyword('and') || this.isOp('&&')) {
      const op = this.next();
      this.operators.add(op.value);
      const right = this.parseNot();
      left = { type: 'and', left, right };
    }
    return left;
  }

  parseNot() {
    if (this.isKeyword('not') || this.isOp('!')) {
      const op = this.next();
      if (this.isOp('=')) throw new ExpressionError('suggestion', '“!=”是不等号；单独一个“!”是取反。请检查这里', op.pos);
      this.operators.add(op.value);
      return { type: 'not', operand: this.parseNot() };
    }
    return this.parsePrimary();
  }

  parsePrimary() {
    if (this.isOp('(')) {
      const open = this.next();
      this.enter();
      const node = this.parseOr();
      if (!this.isOp(')')) {
        const t = this.peek();
        throw new ExpressionError('unclosed_paren', `第 ${open.pos + 1} 个字符的左括号没有闭合`, t.pos);
      }
      this.next();
      this.leave();
      return node;
    }
    return this.parseComparison();
  }

  parseComparison() {
    const left = this.parseOperand();
    const t = this.peek();
    if (t.type !== 'op' || !ALLOWED_OPERATORS.includes(t.value)) {
      throw new ExpressionError('missing_operator', `“${describeNode(left)}”后面缺少比较符；可用 ${ALLOWED_OPERATORS.join(' ')}`, t.pos);
    }
    const opToken = this.next();
    if (opToken.value === '=') {
      this.warnings.push('你用了单个等号“=”。本练习按“等于”理解；多数编程语言里 “=” 是赋值，比较要用 “==”。');
    }
    if (opToken.value === '==') {
      this.warnings.push('你用了“==”。在 Python 里合法；若题目用 JavaScript 风格，两种写法都可以。');
    }
    this.operators.add(opToken.value);
    const right = this.parseOperand();
    const after = this.peek();
    if (after.type === 'op' && ALLOWED_OPERATORS.includes(after.value)) {
      throw new ExpressionError('chained_comparison', '不支持 a < b < c 这种连续比较；请拆成两个条件并用 and 连接', after.pos);
    }
    this.comparisons += 1;
    return { type: 'compare', op: opToken.value, left, right };
  }

  parseOperand() {
    const t = this.next();
    if (t.type === 'number') return { type: 'literal', value: t.value, valueType: 'number' };
    if (t.type === 'string') return { type: 'literal', value: t.value, valueType: 'string' };
    if (t.type === 'ident') {
      this.fields.add(t.value);
      return { type: 'field', name: t.value };
    }
    if (t.type === 'op' && t.value === '-') {
      const inner = this.parseOperand();
      if (inner.type !== 'literal' || inner.valueType !== 'number') {
        throw new ExpressionError('bad_negation', '负号只能用于数字字面量', t.pos);
      }
      return { type: 'literal', value: -inner.value, valueType: 'number' };
    }
    if (t.type === 'op' && t.value === '(') {
      throw new ExpressionError('paren_operand', '这里不能直接用括号包住一个值；括号只用来组合条件', t.pos);
    }
    throw new ExpressionError('unexpected_token', `这里需要一个字段名、数字或字符串，实际读到“${t.value || '结尾'}”`, t.pos);
  }
}

function describeNode(node) {
  if (node.type === 'field') return node.name;
  if (node.type === 'literal') return String(node.value);
  return '条件';
}

function walk(node, visit) {
  visit(node);
  if (node.left) walk(node.left, visit);
  if (node.right) walk(node.right, visit);
  if (node.operand) walk(node.operand, visit);
}

function lookup(row, name, allowedFields) {
  if (!row || typeof row !== 'object') {
    throw new ExpressionError('bad_row', '没有可用的数据行');
  }
  if (Object.prototype.hasOwnProperty.call(row, name)) return row[name];
  const lower = name.toLowerCase();
  for (const key of Object.keys(row)) {
    if (key.toLowerCase() === lower) return row[key];
  }
  const available = allowedFields && allowedFields.length ? allowedFields : Object.keys(row);
  throw new ExpressionError('unknown_field', `数据里没有字段“${name}”；这一步的数据只有：${available.join('、')}`);
}

function evaluateOperand(node, row, allowedFields) {
  if (node.type === 'literal') return { value: node.value, type: node.valueType };
  if (node.type === 'field') {
    const raw = lookup(row, node.name, allowedFields);
    if (typeof raw === 'number' && Number.isFinite(raw)) return { value: raw, type: 'number' };
    if (typeof raw === 'string') return { value: raw, type: 'string' };
    if (typeof raw === 'boolean') return { value: raw ? 1 : 0, type: 'number' };
    throw new ExpressionError('unsupported_value', `字段“${node.name}”的值不是数字或文字，无法比较`);
  }
  throw new ExpressionError('bad_operand', '表达式含有无法求值的部分');
}

function compareValues(left, right, op) {
  if (left.type === 'number' && right.type === 'number') {
    switch (op) {
      case '>': return left.value > right.value;
      case '>=': return left.value >= right.value;
      case '<': return left.value < right.value;
      case '<=': return left.value <= right.value;
      case '=':
      case '==': return left.value === right.value;
      case '!=': return left.value !== right.value;
      default: throw new ExpressionError('bad_operator', `不支持的比较符“${op}”`);
    }
  }
  if (left.type === 'string' && right.type === 'string') {
    if (op === '=' || op === '==') return left.value === right.value;
    if (op === '!=') return left.value !== right.value;
    throw new ExpressionError('string_order', '文字只能判断相等或不相等，不能用大于、小于比较');
  }
  throw new ExpressionError('type_mismatch', `两侧类型不一致：左边是${left.type === 'number' ? '数字' : '文字'}，右边是${right.type === 'number' ? '数字' : '文字'}`);
}

export function parseCondition(source, options = {}) {
  const text = typeof source === 'string' ? source : '';
  if (text.trim() === '') throw new ExpressionError('empty', '请先写下一个比较条件，例如 score >= 60');
  if (text.length > MAX_SOURCE) throw new ExpressionError('too_long', `条件超过 ${MAX_SOURCE} 个字符，请只保留核心判断`);
  const parser = new Parser(tokenize(text), text);
  const ast = parser.parse();
  const allowedFields = options.allowedFields;

  if (allowedFields && allowedFields.length > 0) {
    for (const field of parser.fields) {
      const known = allowedFields.some((f) => f.toLowerCase() === field.toLowerCase());
      if (!known) {
        throw new ExpressionError('unknown_field', `这一步只提供字段：${allowedFields.join('、')}；“${field}”不在其中`);
      }
    }
  }

  const evaluate = (row) => {
    const run = (node) => {
      switch (node.type) {
        case 'and': return run(node.left) && run(node.right);
        case 'or': return run(node.left) || run(node.right);
        case 'not': return !run(node.operand);
        case 'compare': {
          const left = evaluateOperand(node.left, row, allowedFields);
          const right = evaluateOperand(node.right, row, allowedFields);
          return compareValues(left, right, node.op);
        }
        default: throw new ExpressionError('bad_node', '表达式结构不完整');
      }
    };
    const result = run(ast);
    return Boolean(result);
  };

  return {
    source: text,
    ast,
    fields: [...parser.fields],
    operators: [...parser.operators],
    warnings: parser.warnings,
    evaluate,
    describe() {
      const bits = [];
      walk(ast, (node) => { if (node.type === 'compare') bits.push(`${describeNode(node.left)} ${node.op} ${describeNode(node.right)}`); });
      return bits.join(' 且 ');
    },
  };
}

export function runCases(program, cases, options = {}) {
  const results = [];
  for (const testCase of cases) {
    const label = testCase.label || `用例 ${results.length + 1}`;
    try {
      const actual = program.evaluate(testCase.row ?? testCase);
      const expected = Boolean(testCase.expected);
      results.push({ label, actual, expected, matched: actual === expected, row: testCase.row ?? testCase, note: testCase.note || '' });
    } catch (error) {
      results.push({
        label,
        actual: null,
        expected: Boolean(testCase.expected),
        matched: false,
        error: error instanceof ExpressionError ? error.message : String(error && error.message ? error.message : error),
        row: testCase.row ?? testCase,
        note: testCase.note || '',
      });
    }
  }
  const failed = results.filter((r) => !r.matched);
  return {
    results,
    passed: failed.length === 0,
    failed,
    total: results.length,
    error: failed.length && failed[0].error ? failed[0].error : null,
    strict: options.strict !== false,
  };
}