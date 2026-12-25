/**
 * Fault-tolerant parser for Antigravity `annotations/<id>.pbtxt` protobuf-text files.
 *
 * Extracts top-level `title` and `last_user_view_time` without ever throwing on
 * malformed, truncated, or unexpected input.
 */

export interface AnnotationData {
  title: string | null;
  lastUserViewMs: number | null;
}

const TITLE_FIELDS = ["title"] as const;
const VIEW_TIME_FIELDS = ["last_user_view_time", "lastUserViewTime"] as const;
const MAX_DATE_MS = 8_640_000_000_000_000;
const WORD_CHAR_RE = /[A-Za-z0-9_]/;

interface DecodedString {
  value: string;
  end: number;
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && WORD_CHAR_RE.test(ch);
}

/**
 * Decodes a single- or double-quoted protobuf-text string literal starting at `start`.
 * Supports standard escapes, `\uXXXX`, `\UXXXXXXXX`, and UTF-8 byte sequences
 * encoded via octal (`\ooo`) or hex (`\xHH`) escapes.
 */
function decodeEscapedString(source: string, start: number): DecodedString | null {
  const quote = source[start];
  if (quote !== '"' && quote !== "'") {
    return null;
  }

  let out = "";
  const pendingBytes: number[] = [];
  let index = start + 1;

  const flushBytes = (): void => {
    if (pendingBytes.length > 0) {
      out += Buffer.from(pendingBytes).toString("utf8");
      pendingBytes.length = 0;
    }
  };

  while (index < source.length) {
    const ch = source[index];

    if (ch === "\\") {
      const next = source[index + 1];
      if (next === undefined) {
        return null;
      }

      switch (next) {
        case '"':
        case "'":
        case "\\":
        case "?":
          flushBytes();
          out += next;
          index += 2;
          break;
        case "n":
          flushBytes();
          out += "\n";
          index += 2;
          break;
        case "t":
          flushBytes();
          out += "\t";
          index += 2;
          break;
        case "r":
          flushBytes();
          out += "\r";
          index += 2;
          break;
        case "b":
          flushBytes();
          out += "\b";
          index += 2;
          break;
        case "f":
          flushBytes();
          out += "\f";
          index += 2;
          break;
        case "v":
          flushBytes();
          out += "\v";
          index += 2;
          break;
        case "a":
          flushBytes();
          out += "\x07";
          index += 2;
          break;
        case "u": {
          flushBytes();
          const hex = source.slice(index + 2, index + 6);
          if (/^[0-9a-fA-F]{4}$/.test(hex)) {
            out += String.fromCharCode(Number.parseInt(hex, 16));
            index += 6;
          } else {
            out += next;
            index += 2;
          }
          break;
        }
        case "U": {
          flushBytes();
          const hex = source.slice(index + 2, index + 10);
          if (/^[0-9a-fA-F]{8}$/.test(hex)) {
            const cp = Number.parseInt(hex, 16);
            if (cp >= 0 && cp <= 0x10ffff) {
              out += String.fromCodePoint(cp);
              index += 10;
              break;
            }
          }
          out += next;
          index += 2;
          break;
        }
        case "x": {
          const match = /^[0-9a-fA-F]{1,2}/.exec(source.slice(index + 2, index + 4));
          if (match) {
            pendingBytes.push(Number.parseInt(match[0], 16) & 0xff);
            index += 2 + match[0].length;
          } else {
            flushBytes();
            out += next;
            index += 2;
          }
          break;
        }
        default: {
          if (/[0-7]/.test(next)) {
            const match = /^[0-7]{1,3}/.exec(source.slice(index + 1, index + 4));
            if (match) {
              pendingBytes.push(Number.parseInt(match[0], 8) & 0xff);
              index += 1 + match[0].length;
              break;
            }
          }
          flushBytes();
          out += next;
          index += 2;
          break;
        }
      }
      continue;
    }

    if (ch === quote) {
      flushBytes();
      return { value: out, end: index + 1 };
    }

    flushBytes();
    out += ch;
    index += 1;
  }

  return null;
}

/**
 * Decodes one or more adjacent quoted protobuf-text string literals starting at `start`.
 */
function decodeAdjacentStrings(source: string, start: number): DecodedString | null {
  const first = decodeEscapedString(source, start);
  if (!first) {
    return null;
  }

  let value = first.value;
  let cursor = first.end;

  while (cursor < source.length) {
    let probe = cursor;
    while (probe < source.length) {
      const ch = source[probe];
      if (ch === "#") {
        const nl = source.indexOf("\n", probe);
        if (nl < 0) {
          probe = source.length;
          break;
        }
        probe = nl + 1;
      } else if (/\s/.test(ch ?? "")) {
        probe += 1;
      } else {
        break;
      }
    }

    if (source[probe] !== '"' && source[probe] !== "'") {
      break;
    }

    const next = decodeEscapedString(source, probe);
    if (!next) {
      break;
    }
    value += next.value;
    cursor = next.end;
  }

  return { value, end: cursor };
}

function skipWhitespaceAndComments(source: string, index: number): number {
  let cursor = index;
  while (cursor < source.length) {
    const ch = source[cursor];
    if (ch === "#") {
      const nl = source.indexOf("\n", cursor);
      if (nl < 0) {
        return source.length;
      }
      cursor = nl + 1;
    } else if (/\s/.test(ch ?? "")) {
      cursor += 1;
    } else {
      break;
    }
  }
  return cursor;
}

function findMatchingCloser(source: string, openIndex: number): number {
  const openChar = source[openIndex];
  const closeChar = openChar === "{" ? "}" : openChar === "<" ? ">" : null;
  if (!closeChar) {
    return -1;
  }

  let depth = 0;
  let index = openIndex;

  while (index < source.length) {
    const ch = source[index];

    if (ch === "#") {
      const nl = source.indexOf("\n", index);
      if (nl < 0) {
        return -1;
      }
      index = nl + 1;
      continue;
    }

    if (ch === '"' || ch === "'") {
      const decoded = decodeEscapedString(source, index);
      if (!decoded) {
        return -1;
      }
      index = decoded.end;
      continue;
    }

    if (ch === openChar) {
      depth += 1;
    } else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }

    index += 1;
  }

  return -1;
}

function findTopLevelStringField(
  source: string,
  names: readonly string[],
): string | null {
  let depth = 0;
  let index = 0;

  while (index < source.length) {
    const ch = source[index];

    if (ch === "#") {
      const nl = source.indexOf("\n", index);
      if (nl < 0) {
        break;
      }
      index = nl + 1;
      continue;
    }

    if (ch === '"' || ch === "'") {
      const decoded = decodeEscapedString(source, index);
      if (!decoded) {
        break;
      }
      index = decoded.end;
      continue;
    }

    if (ch === "{" || ch === "<") {
      depth += 1;
      index += 1;
      continue;
    }

    if (ch === "}" || ch === ">") {
      if (depth > 0) {
        depth -= 1;
      }
      index += 1;
      continue;
    }

    if (depth === 0 && isWordChar(ch) && !isWordChar(source[index - 1])) {
      for (const name of names) {
        if (!source.startsWith(name, index)) {
          continue;
        }
        let cursor = index + name.length;
        if (isWordChar(source[cursor])) {
          continue;
        }
        cursor = skipWhitespaceAndComments(source, cursor);
        if (source[cursor] !== ":" && source[cursor] !== "=") {
          continue;
        }
        cursor = skipWhitespaceAndComments(source, cursor + 1);
        if (source[cursor] !== '"' && source[cursor] !== "'") {
          continue;
        }
        const decoded = decodeAdjacentStrings(source, cursor);
        return decoded ? decoded.value : null;
      }
    }

    index += 1;
  }

  return null;
}

function isValidEpochMs(ms: number): boolean {
  return Number.isFinite(ms) && ms >= 0 && ms <= MAX_DATE_MS;
}

function findIntegerField(block: string, fieldName: string): number | null {
  const pattern = new RegExp(`(?:^|[\\s{<,;])${fieldName}\\s*[:=]\\s*(-?\\d+)(?![\\w.])`);
  const match = pattern.exec(block);
  if (!match || match[1] === undefined) {
    return null;
  }
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

function stripBlockComments(block: string): string {
  return block.replace(/#[^\n]*/g, "");
}

function parseTimestampBlock(block: string): number | null {
  const cleaned = stripBlockComments(block);
  const seconds = findIntegerField(cleaned, "seconds");
  if (seconds === null) {
    return null;
  }
  const nanos = findIntegerField(cleaned, "nanos") ?? 0;
  const clampedNanos = Math.max(0, Math.min(999_999_999, nanos));
  const millis = seconds * 1000 + Math.floor(clampedNanos / 1_000_000);
  return isValidEpochMs(millis) ? millis : null;
}

function parseScalarTimestamp(rawToken: string): number | null {
  if (!/^-?\d+(?:\.\d+)?$/.test(rawToken)) {
    return null;
  }
  const num = Number(rawToken);
  if (!Number.isFinite(num) || num < 0) {
    return null;
  }
  const millis =
    num >= 1e9 && num < 1e11 ? Math.floor(num * 1000) : Math.floor(num);
  return isValidEpochMs(millis) ? millis : null;
}

function findTopLevelTimestampMs(
  source: string,
  names: readonly string[],
): number | null {
  let depth = 0;
  let index = 0;

  while (index < source.length) {
    const ch = source[index];

    if (ch === "#") {
      const nl = source.indexOf("\n", index);
      if (nl < 0) {
        break;
      }
      index = nl + 1;
      continue;
    }

    if (ch === '"' || ch === "'") {
      const decoded = decodeEscapedString(source, index);
      if (!decoded) {
        break;
      }
      index = decoded.end;
      continue;
    }

    if (ch === "{" || ch === "<") {
      depth += 1;
      index += 1;
      continue;
    }

    if (ch === "}" || ch === ">") {
      if (depth > 0) {
        depth -= 1;
      }
      index += 1;
      continue;
    }

    if (depth === 0 && isWordChar(ch) && !isWordChar(source[index - 1])) {
      for (const name of names) {
        if (!source.startsWith(name, index)) {
          continue;
        }
        let cursor = index + name.length;
        if (isWordChar(source[cursor])) {
          continue;
        }
        cursor = skipWhitespaceAndComments(source, cursor);

        // Optional ':' or '=' separator before message block, required for scalar/string
        const hasSep = source[cursor] === ":" || source[cursor] === "=";
        if (hasSep) {
          cursor = skipWhitespaceAndComments(source, cursor + 1);
        }

        const nextCh = source[cursor];
        if (nextCh === "{" || nextCh === "<") {
          const closeIndex = findMatchingCloser(source, cursor);
          if (closeIndex < 0) {
            return null;
          }
          const block = source.slice(cursor + 1, closeIndex);
          const parsed = parseTimestampBlock(block);
          if (parsed !== null) {
            return parsed;
          }
          index = closeIndex;
          break;
        }

        if (hasSep && (nextCh === '"' || nextCh === "'")) {
          const decoded = decodeAdjacentStrings(source, cursor);
          if (decoded) {
            const parsedIso = Date.parse(decoded.value.trim());
            if (isValidEpochMs(parsedIso)) {
              return parsedIso;
            }
          }
          break;
        }

        if (hasSep) {
          const numMatch = /^-?\d+(?:\.\d+)?/.exec(source.slice(cursor, cursor + 32));
          if (numMatch) {
            const parsedScalar = parseScalarTimestamp(numMatch[0]);
            if (parsedScalar !== null) {
              return parsedScalar;
            }
          }
        }
      }
    }

    index += 1;
  }

  return null;
}

/**
 * Parses an Antigravity `annotations/<id>.pbtxt` file.
 * Never throws on malformed input.
 */
export function parseAnnotationPbtxt(source: string): AnnotationData {
  if (typeof source !== "string" || source.length === 0) {
    return { title: null, lastUserViewMs: null };
  }

  try {
    const title = findTopLevelStringField(source, TITLE_FIELDS);
    const lastUserViewMs = findTopLevelTimestampMs(source, VIEW_TIME_FIELDS);
    return { title, lastUserViewMs };
  } catch {
    return { title: null, lastUserViewMs: null };
  }
}
