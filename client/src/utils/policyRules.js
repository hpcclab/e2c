import { RULE_VARIABLES } from "./policyRuleVariables.js";

export const POLICY_RULE_MAX_LENGTH = 4000;
const MAX_TOKENS = 500;
const MAX_CONDITION_DEPTH = 24;
const KEYWORDS = new Set([
  "if", "then", "else", "minimize", "maximize", "and", "or", "not",
  "true", "false", "null",
]);
const VARIABLE_TYPES = new Map(
  RULE_VARIABLES.map(({ name, type }) => [name, type]),
);
const COMPARISONS = new Set(["==", "!=", "<", "<=", ">", ">="]);

function syntaxError(source, offset, message) {
  const lines = source.slice(0, offset).split(/\r\n|\r|\n/);
  const line = lines.length;
  const column = lines.at(-1).length + 1;
  return new SyntaxError(`Line ${line}, column ${column}: ${message}`);
}

function tokenize(source) {
  const tokenPattern = /\s+|(?:[A-Za-z_][A-Za-z_0-9]*)|(?:-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)|(?:"(?:[^"\\\r\n]|\\.)*")|(?:==|!=|<=|>=|[<>()])/y;
  const tokens = [];
  let offset = 0;
  while (offset < source.length) {
    tokenPattern.lastIndex = offset;
    const match = tokenPattern.exec(source);
    if (!match) {
      const message = source[offset] === '"'
        ? "Expected a complete double-quoted string."
        : `Unexpected character ${JSON.stringify(source[offset])}.`;
      throw syntaxError(source, offset, message);
    }
    const [raw] = match;
    if (!/\s/.test(raw[0])) {
      if (tokens.length >= MAX_TOKENS) {
        throw syntaxError(source, offset, "This policy has too many terms.");
      }
      let type = raw;
      let value = raw;
      if (/^[A-Za-z_]/.test(raw)) {
        const lower = raw.toLowerCase();
        type = KEYWORDS.has(lower) ? lower : "variable";
      } else if (/^[-.\d]/.test(raw)) {
        type = "number";
        value = Number(raw);
        if (!Number.isFinite(value)) {
          throw syntaxError(source, offset, "The number must be finite.");
        }
      } else if (raw.startsWith('"')) {
        type = "string";
        try {
          value = JSON.parse(raw);
        } catch {
          throw syntaxError(source, offset, "Invalid double-quoted string.");
        }
      }
      tokens.push({ type, value, offset });
    }
    offset = tokenPattern.lastIndex;
  }
  tokens.push({ type: "end", value: "", offset: source.length });
  return tokens;
}

function readVariable(variables, name, type) {
  const value = Object.hasOwn(variables, name) ? variables[name] : null;
  if (typeof value !== type) return null;
  return type === "number" && !Number.isFinite(value) ? null : value;
}

const compareNumbers = {
  "<": (left, right) => left < right,
  "<=": (left, right) => left <= right,
  ">": (left, right) => left > right,
  ">=": (left, right) => left >= right,
};

export function compilePolicyRules(source) {
  if (typeof source !== "string" || !source.trim()) {
    throw new SyntaxError("Line 1, column 1: Enter an if statement or a ranking rule.");
  }
  if (source.length > POLICY_RULE_MAX_LENGTH) {
    throw new SyntaxError(`Line 1, column 1: Use at most ${POLICY_RULE_MAX_LENGTH} characters.`);
  }
  const tokens = tokenize(source);
  let position = 0;

  const peek = () => tokens[position];
  const accept = (type) => {
    if (peek().type !== type) return null;
    return tokens[position++];
  };
  const expect = (type, message) => {
    const token = accept(type);
    if (!token) throw syntaxError(source, peek().offset, message);
    return token;
  };
  const variable = (token) => {
    const type = VARIABLE_TYPES.get(token.value);
    if (!type) {
      throw syntaxError(source, token.offset, `Unknown variable "${token.value}".`);
    }
    return { type, read: (data) => readVariable(data, token.value, type) };
  };

  function parseOperand() {
    const token = peek();
    position += 1;
    switch (token.type) {
      case "variable":
        return variable(token);
      case "number":
      case "string":
        return { type: token.type, read: () => token.value };
      case "true":
      case "false":
        return { type: "boolean", read: () => token.type === "true" };
      case "null":
        return { type: "null", read: () => null };
      default:
        throw syntaxError(source, token.offset, "Expected a variable or a value.");
    }
  }

  function parseComparison() {
    const firstToken = peek();
    const left = parseOperand();
    const operator = peek();
    if (!COMPARISONS.has(operator.type)) {
      if (left.type !== "boolean") {
        throw syntaxError(source, firstToken.offset, "Use a comparison or a boolean variable here.");
      }
      return (data) => left.read(data) === true;
    }
    position += 1;
    const right = parseOperand();
    if (operator.type === "==" || operator.type === "!=") {
      if (left.type !== right.type && left.type !== "null" && right.type !== "null") {
        throw syntaxError(source, operator.offset, "Compare values of the same type.");
      }
      return operator.type === "=="
        ? (data) => left.read(data) === right.read(data)
        : (data) => left.read(data) !== right.read(data);
    }
    if (left.type !== "number" || right.type !== "number") {
      throw syntaxError(source, operator.offset, "Ordering comparisons require numbers.");
    }
    const compare = compareNumbers[operator.type];
    return (data) => {
      const first = left.read(data);
      const second = right.read(data);
      return first !== null && second !== null && compare(first, second);
    };
  }

  function parseConditionTerm(depth) {
    if (depth > MAX_CONDITION_DEPTH) {
      throw syntaxError(source, peek().offset, "This condition is nested too deeply.");
    }
    if (accept("not")) {
      const condition = parseConditionTerm(depth + 1);
      return (data) => !condition(data);
    }
    if (accept("(")) {
      const condition = parseOr(depth + 1);
      expect(")", 'Expected ")" to close the condition.');
      return condition;
    }
    return parseComparison();
  }

  function parseAnd(depth) {
    const terms = [parseConditionTerm(depth)];
    while (accept("and")) terms.push(parseConditionTerm(depth));
    return terms.length === 1 ? terms[0] : (data) => terms.every((term) => term(data));
  }

  function parseOr(depth = 0) {
    const terms = [parseAnd(depth)];
    while (accept("or")) terms.push(parseAnd(depth));
    return terms.length === 1 ? terms[0] : (data) => terms.some((term) => term(data));
  }

  function parseRanking() {
    const direction = accept("minimize") ?? accept("maximize");
    if (!direction) {
      throw syntaxError(source, peek().offset, 'Expected "minimize" or "maximize".');
    }
    const token = expect("variable", "Expected a numeric variable to rank machines.");
    const metric = variable(token);
    if (metric.type !== "number") {
      throw syntaxError(source, token.offset, `"${token.value}" is not a numeric ranking variable.`);
    }
    return { readScore: metric.read, direction: direction.type === "minimize" ? 1 : -1 };
  }

  const branches = [];
  while (accept("if")) {
    const condition = parseOr();
    expect("then", 'Expected "then" after the condition.');
    branches.push({ condition, ...parseRanking() });
    expect("else", 'Add "else" with a fallback ranking.');
  }
  branches.push({ condition: null, ...parseRanking() });
  expect("end", "Unexpected text after the final ranking.");

  return (variables) => {
    const priority = branches.findIndex(
      ({ condition }) => condition === null || condition(variables),
    );
    const { readScore, direction } = branches[priority];
    const score = readScore(variables);
    return { priority, score: score === null ? Infinity : direction * score };
  };
}
