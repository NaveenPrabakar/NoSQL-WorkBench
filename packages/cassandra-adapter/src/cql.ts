import { types } from "cassandra-driver";
import { quoteCqlIdentifier, type CassandraTableSchema } from "@nosql-studio/shared-types";

type Token = { kind: "word" | "name" | "literal" | "symbol"; text: string };

// Ordered: comments and quoted text first, so nothing inside them is read as a keyword.
const LEXEMES: [Token["kind"] | "skip", RegExp][] = [
  ["skip", /\s+|--[^\r\n]*|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//y],
  ["literal", /'(?:''|[^'])*'|\$\$[\s\S]*?\$\$/y],
  ["name", /"(?:""|[^"])*"/y],
  ["word", /[A-Za-z0-9_]+/y],
  ["symbol", /[^'"]/y],
];

function tokenize(statement: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  while (at < statement.length) {
    if (statement.startsWith("/*", at) && statement.indexOf("*/", at + 2) < 0) throw new Error("The statement has an unterminated comment.");
    const found = LEXEMES.some(([kind, pattern]) => {
      pattern.lastIndex = at;
      const match = pattern.exec(statement);
      if (!match) return false;
      at = pattern.lastIndex;
      if (kind !== "skip") tokens.push({ kind, text: match[0] });
      return true;
    });
    if (!found) throw new Error("The statement has an unterminated string or quoted name.");
  }
  return tokens;
}

const isWord = (token: Token | undefined, word: string) => token?.kind === "word" && token.text.toLowerCase() === word;

/** The name a token refers to: unquoted names fold to lower case. */
const nameOf = (token: Token | undefined) =>
  token?.kind === "name" ? token.text.slice(1, -1).replaceAll('""', '"') : token?.kind === "word" ? token.text.toLowerCase() : undefined;

/** Accepts one SELECT against the open table and returns it without a trailing semicolon. */
export function checkSelect(statement: string, keyspace: string, table: string): string {
  const tokens = tokenize(statement);
  if (!isWord(tokens[0], "select")) throw new Error("Only SELECT statements can be run here.");
  const end = tokens.findIndex((token) => token.text === ";");
  if (end >= 0 && end !== tokens.length - 1) throw new Error("Run one statement at a time.");
  if (tokens.some((token) => token.text === "?")) throw new Error("Bind markers (?) are not supported. Write the values into the statement.");
  if (tokens.some((token, i) => isWord(token, "allow") && isWord(tokens[i + 1], "filtering"))) {
    throw new Error("ALLOW FILTERING is not supported: it can scan the whole cluster. Restrict the partition key instead.");
  }
  const from = tokens.findIndex((token) => isWord(token, "from"));
  if (from < 0 || nameOf(tokens[from + 1]) !== keyspace || tokens[from + 2]?.text !== "." || nameOf(tokens[from + 3]) !== table) {
    throw new Error(`This tab can only query ${quoteCqlIdentifier(keyspace)}.${quoteCqlIdentifier(table)}. Include the keyspace name.`);
  }
  // Comments are dropped by the server; only the semicolon has to go.
  if (end < 0) return statement;
  const last = statement.lastIndexOf(";");
  return statement.slice(0, last) + statement.slice(last + 1);
}

function integer(text: string, min: bigint, max: bigint): string {
  if (!/^-?\d+$/.test(text) || BigInt(text) < min || BigInt(text) > max) throw new Error(`Expected a whole number from ${min} to ${max}.`);
  return text;
}

function matching(text: string, pattern: RegExp, expected: string): string {
  if (!pattern.test(text)) throw new Error(`Expected ${expected}.`);
  return text;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUMBER = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/;

const CONVERTERS: Record<string, (text: string) => unknown> = {
  text: (text) => text,
  varchar: (text) => text,
  ascii: (text) => text,
  tinyint: (text) => Number(integer(text, -128n, 127n)),
  smallint: (text) => Number(integer(text, -32768n, 32767n)),
  int: (text) => Number(integer(text, -2147483648n, 2147483647n)),
  bigint: (text) => types.Long.fromString(integer(text, -9223372036854775808n, 9223372036854775807n)),
  varint: (text) => types.Integer.fromString(matching(text, /^-?\d+$/, "a whole number")),
  decimal: (text) => types.BigDecimal.fromString(matching(text, /^-?\d+(\.\d+)?$/, "a decimal number")),
  float: (text) => Number(matching(text, NUMBER, "a number")),
  double: (text) => Number(matching(text, NUMBER, "a number")),
  boolean: (text) => matching(text.toLowerCase(), /^(true|false)$/, "true or false") === "true",
  uuid: (text) => types.Uuid.fromString(matching(text, UUID, "a UUID")),
  timeuuid: (text) => types.TimeUuid.fromString(matching(text, UUID, "a time UUID")),
  inet: (text) => types.InetAddress.fromString(text),
  date: (text) => types.LocalDate.fromString(matching(text, /^\d{4}-\d{2}-\d{2}$/, "a date as YYYY-MM-DD")),
  time: (text) => types.LocalTime.fromString(matching(text, /^\d{2}:\d{2}:\d{2}(\.\d{1,9})?$/, "a time as HH:MM:SS")),
  timestamp: (text) => {
    // Without an offset the value would depend on this machine's time zone.
    const date = new Date(matching(text, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/, "a timestamp such as 2026-01-31T13:00:00Z"));
    if (Number.isNaN(date.getTime())) throw new Error("Expected a valid timestamp.");
    return date;
  },
};

/** A SELECT for one partition, or for the first rows of the table when no key values are given. */
export function browseStatement(schema: CassandraTableSchema, partitionKey: Record<string, string> = {}): { query: string; params: unknown[] } {
  const select = `SELECT * FROM ${quoteCqlIdentifier(schema.keyspace)}.${quoteCqlIdentifier(schema.table)}`;
  const given = Object.keys(partitionKey);
  if (!given.length) return { query: select, params: [] };
  const columns = schema.columns.filter((column) => column.kind === "partition-key");
  const names = columns.map((column) => column.name);
  if (given.length !== names.length || !names.every((name) => Object.hasOwn(partitionKey, name))) {
    throw new Error(`Enter every partition key column (${names.join(", ")}), or leave them all blank.`);
  }
  const params = columns.map(({ name, type }) => {
    const convert = CONVERTERS[type];
    if (!convert) throw new Error(`Partition key "${name}" has type ${type}, which this form does not support. Use the CQL tab.`);
    try {
      return convert(partitionKey[name]);
    } catch (error) {
      throw new Error(`Partition key "${name}": ${error instanceof Error ? error.message : "invalid value"}`);
    }
  });
  return { query: `${select} WHERE ${names.map((name) => `${quoteCqlIdentifier(name)} = ?`).join(" AND ")}`, params };
}
