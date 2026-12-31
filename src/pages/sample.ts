/** What a test can start with, by the name of an input. The first that fits is used. */
const byName: [RegExp, string][] = [
  [/url|link|website|site|page/, 'https://example.com'],
  [/mail/, 'ada@example.com'],
  [/file|path/, 'notes.txt'],
  [/date|day/, '2027-01-31'],
  [/time/, '09:30'],
  [/city|place|location|town/, 'Sydney'],
  [/country/, 'Australia'],
  [/currency/, 'AUD'],
  [/name|person|who/, 'Ada'],
  [/query|search|question|topic/, 'weather in Sydney'],
];

const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' };

/** Cuts Python at `mark`, but not inside brackets or texts. Stops where a bracket closes. */
function cut(code: string, mark: string): string[] {
  const parts = [''];
  const open: string[] = [];
  for (let i = 0; i < code.length; i++) {
    const one = code[i]!;
    let piece = one;
    if (one === '"' || one === "'") {
      let end = i + 1;
      while (end < code.length && code[end] !== one) end += code[end] === '\\' ? 2 : 1;
      piece = code.slice(i, end + 1);
      i = end;
    } else if (one === '#') {
      const end = code.indexOf('\n', i);
      i = end < 0 ? code.length : end;
      piece = ' ';
    } else if (one in pairs) open.push(pairs[one]!);
    else if (one === ')' || one === ']' || one === '}') {
      if (open.length === 0) break;
      open.pop();
    } else if (one === mark && open.length === 0) {
      parts.push('');
      continue;
    }
    parts[parts.length - 1] += piece;
  }
  return parts.map((part) => part.trim());
}

/** The value of a simple text, number or yes and no in Python. */
function literal(text: string): unknown {
  if (text === 'True') return true;
  if (text === 'False') return false;
  if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  return /^(["'])([^"'\\]*)\1$/.exec(text)?.[2];
}

function valueOf(name: string, type: string): unknown {
  const kind = cut(type, '|').find((one) => one !== 'None') ?? '';
  const [, outer = kind, inner = ''] = /^(?:typing\.)?(\w+)\s*(?:\[(.*)\])?$/s.exec(kind) ?? [];
  const first = cut(inner, ',')[0]!;
  switch (outer) {
    case 'Annotated':
    case 'Optional':
    case 'Union':
      return valueOf(name, first);
    case 'Literal':
      return literal(first) ?? '';
    case 'int':
      return 1;
    case 'float':
      return 1.5;
    case 'bool':
      return true;
    case 'dict':
    case 'Dict':
      return {};
    case 'list':
    case 'List':
      return [valueOf(name, first)];
    default:
      return byName.find(([fits]) => fits.test(name.toLowerCase()))?.[1] ?? 'Some text';
  }
}

/**
 * Inputs to try a tool with, as JSON, made from what its `run` takes. It only reads the code, so
 * nothing runs before the person asks for it.
 */
export function sampleInput(code: string): string {
  const start = [...code.matchAll(/^(?:async[ \t]+)?def[ \t]+run[ \t]*\(/gm)].at(-1);
  const inputs: Record<string, unknown> = {};
  for (const part of start ? cut(code.slice(start.index + start[0].length), ',') : []) {
    const [left = '', standard] = cut(part, '=');
    const [name = '', type = ''] = cut(left, ':');
    if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name)) continue;
    if (standard === undefined) inputs[name] = valueOf(name, type);
    else {
      // One that may be left out is, unless its value is easy to show.
      const value = literal(standard);
      if (value !== undefined) inputs[name] = value;
    }
  }
  return JSON.stringify(inputs, null, 2);
}
