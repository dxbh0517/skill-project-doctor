// profile-lib.mjs: zero-dependency helpers shared by the new-project skills.
// Canonical copy: shared/profile-lib.mjs. tools/sync-shared.sh copies it into
// each skill's scripts/ folder; the copies must stay identical.
//
// Exports:
//   parseYaml(text)            YAML subset used by profiles (see below)
//   findProfile(explicit)      { path, source } or null
//   loadProfile(path)          parsed object (throws with a line number on bad YAML)
//   expandHome(p)              "~/x" -> "$HOME/x"
//   fill(template, vars)       "{name}-db" -> "acme-db"; unknown keys are left as-is
//   get(obj, "a.b.c", dflt)    safe nested lookup
//   nameVars(name, extra)      { name, name_snake, ... } for fill()
//
// YAML subset: block maps and sequences by indentation (spaces only), "- " items
// that are scalars, flow collections or block maps, one-line flow collections
// ([a, b], {k: v}), single/double-quoted strings, comments, true/false/null and
// numbers. Not supported: anchors, tags, multi-line strings (| >), multi-line
// flow collections, multiple documents. Unsupported input is an error, never a guess.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export class YamlError extends Error {
  constructor(msg, line) {
    super(line ? `line ${line}: ${msg}` : msg);
    this.line = line;
  }
}

function stripComment(raw) {
  let quote = null;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (quote) {
      if (c === quote) {
        if (quote === "'" && raw[i + 1] === "'") { i++; continue; }
        if (quote === '"' && raw[i - 1] === "\\") continue;
        quote = null;
      }
      continue;
    }
    const prev = i === 0 ? " " : raw[i - 1];
    if ((c === '"' || c === "'") && /[\s:[{,-]/.test(prev)) { quote = c; continue; }
    if (c === "#" && /\s/.test(prev)) return raw.slice(0, i);
  }
  return raw;
}

function toLines(text) {
  const out = [];
  text.split(/\r?\n/).forEach((raw, idx) => {
    const lineNo = idx + 1;
    if (/^\s*\t/.test(raw)) throw new YamlError("tabs are not allowed for indentation", lineNo);
    if (idx === 0 && raw.startsWith("%")) throw new YamlError("directives are not supported", lineNo);
    if (raw.trim() === "---" || raw.trim() === "...") {
      if (out.length) throw new YamlError("multiple documents are not supported", lineNo);
      return;
    }
    const s = stripComment(raw).replace(/\s+$/, "");
    if (!s.trim()) return;
    out.push({ indent: s.length - s.trimStart().length, text: s.trim(), line: lineNo });
  });
  return out;
}

function scalar(s, line) {
  const t = s.trim();
  if (t === "" || t === "~" || t === "null") return null;
  if (t === "true") return true;
  if (t === "false") return false;
  if (/^[|>][+-]?\d*$/.test(t)) throw new YamlError("multi-line strings (| or >) are not supported", line);
  if (/^[&*!]/.test(t)) throw new YamlError("anchors, aliases and tags are not supported", line);
  if (t[0] === '"' || t[0] === "'") {
    const q = t[0];
    if (t.length < 2 || t[t.length - 1] !== q) throw new YamlError(`unterminated string ${t}`, line);
    const body = t.slice(1, -1);
    if (q === "'") return body.replace(/''/g, "'");
    return body.replace(/\\(["\\nt])/g, (_, ch) => ({ n: "\n", t: "\t" })[ch] ?? ch);
  }
  if (/^[-+]?\d+$/.test(t)) return Number(t);
  if (/^[-+]?\d*\.\d+$/.test(t)) return Number(t);
  return t;
}

function parseFlow(src, line) {
  let i = 0;
  const ws = () => { while (i < src.length && /\s/.test(src[i])) i++; };
  const readScalar = (stops) => {
    ws();
    if (src[i] === '"' || src[i] === "'") {
      const q = src[i];
      let j = i + 1;
      while (j < src.length) {
        if (src[j] === q) {
          if (q === "'" && src[j + 1] === "'") { j += 2; continue; }
          if (q === '"' && src[j - 1] === "\\") { j++; continue; }
          break;
        }
        j++;
      }
      if (j >= src.length) throw new YamlError("unterminated string in flow collection", line);
      const tok = src.slice(i, j + 1);
      i = j + 1;
      return scalar(tok, line);
    }
    let j = i;
    while (j < src.length && !stops.includes(src[j])) {
      if (stops.includes(":") && src[j] === ":" && !/[\s,\]}]/.test(src[j + 1] ?? " ")) { j++; continue; }
      j++;
    }
    const tok = src.slice(i, j);
    i = j;
    return scalar(tok, line);
  };
  const value = () => {
    ws();
    if (src[i] === "[") {
      i++;
      const arr = [];
      ws();
      if (src[i] === "]") { i++; return arr; }
      for (;;) {
        arr.push(value());
        ws();
        if (src[i] === ",") { i++; ws(); if (src[i] === "]") { i++; return arr; } continue; }
        if (src[i] === "]") { i++; return arr; }
        throw new YamlError(`expected , or ] in ${src}`, line);
      }
    }
    if (src[i] === "{") {
      i++;
      const obj = {};
      ws();
      if (src[i] === "}") { i++; return obj; }
      for (;;) {
        const k = readScalar([":", ",", "}"]);
        ws();
        if (src[i] !== ":") throw new YamlError(`expected : after key ${k} in ${src}`, line);
        i++;
        obj[String(k)] = value();
        ws();
        if (src[i] === ",") { i++; ws(); if (src[i] === "}") { i++; return obj; } continue; }
        if (src[i] === "}") { i++; return obj; }
        throw new YamlError(`expected , or } in ${src}`, line);
      }
    }
    return readScalar([",", "]", "}"]);
  };
  const v = value();
  ws();
  if (i !== src.length) throw new YamlError(`unexpected text after flow collection: ${src.slice(i)}`, line);
  return v;
}

function inline(rest, line) {
  const t = rest.trim();
  if (t[0] === "[" || t[0] === "{") return parseFlow(t, line);
  return scalar(t, line);
}

// Split "key: value" at the first ": " (or trailing ":") outside quotes.
function splitKey(text, line) {
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === quote) quote = null; continue; }
    if ((c === '"' || c === "'") && i === 0) { quote = c; continue; }
    if (c === ":" && (i === text.length - 1 || text[i + 1] === " ")) {
      const k = scalar(text.slice(0, i), line);
      return [String(k), text.slice(i + 1).trim()];
    }
  }
  return null;
}

export function parseYaml(text) {
  const lines = toLines(String(text));
  let i = 0;

  function node(indent) {
    const l = lines[i];
    if (l.text === "-" || l.text.startsWith("- ")) return seq(l.indent);
    return map(indent);
  }

  function map(indent) {
    const obj = {};
    while (i < lines.length) {
      const l = lines[i];
      if (l.indent < indent) break;
      if (l.indent > indent) throw new YamlError("unexpected indentation", l.line);
      if (l.text === "-" || l.text.startsWith("- ")) break;
      const kv = splitKey(l.text, l.line);
      if (!kv) throw new YamlError(`expected "key: value", got: ${l.text}`, l.line);
      const [k, rest] = kv;
      if (Object.prototype.hasOwnProperty.call(obj, k)) throw new YamlError(`duplicate key ${k}`, l.line);
      i++;
      if (rest !== "") { obj[k] = inline(rest, l.line); continue; }
      const next = lines[i];
      if (next && next.indent > indent) obj[k] = node(next.indent);
      else if (next && next.indent === indent && (next.text === "-" || next.text.startsWith("- "))) obj[k] = seq(indent);
      else obj[k] = null;
    }
    return obj;
  }

  function seq(indent) {
    const arr = [];
    while (i < lines.length) {
      const l = lines[i];
      if (l.indent !== indent || !(l.text === "-" || l.text.startsWith("- "))) {
        if (l.indent > indent) throw new YamlError("unexpected indentation", l.line);
        break;
      }
      const rest = l.text === "-" ? "" : l.text.slice(2).trimStart();
      if (rest === "") {
        i++;
        const next = lines[i];
        arr.push(next && next.indent > indent ? node(next.indent) : null);
        continue;
      }
      if (rest[0] !== "[" && rest[0] !== "{" && rest[0] !== '"' && rest[0] !== "'" && splitKey(rest, l.line)) {
        const col = indent + (l.text.length - rest.length);
        lines[i] = { indent: col, text: rest, line: l.line };
        arr.push(map(col));
        continue;
      }
      arr.push(inline(rest, l.line));
      i++;
    }
    return arr;
  }

  if (!lines.length) return {};
  if (lines[0].indent !== 0) throw new YamlError("document must start at column 0", lines[0].line);
  const out = node(0);
  if (i < lines.length) throw new YamlError("unexpected content", lines[i].line);
  return out;
}

export function expandHome(p) {
  if (typeof p !== "string") return p;
  if (p === "~") return os.homedir();
  if (p.startsWith("~/")) return path.join(os.homedir(), p.slice(2));
  return p;
}

// Lookup order: explicit path, $NEW_PROJECT_PROFILE, $XDG_CONFIG_HOME/new-project/profile.yaml
// (default ~/.config/new-project/profile.yaml).
export function findProfile(explicit) {
  const tries = [];
  if (explicit) tries.push([explicit, "argument"]);
  if (process.env.NEW_PROJECT_PROFILE) tries.push([process.env.NEW_PROJECT_PROFILE, "NEW_PROJECT_PROFILE"]);
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  tries.push([path.join(xdg, "new-project", "profile.yaml"), "default location"]);
  for (const [p, source] of tries) {
    const full = path.resolve(expandHome(p));
    if (fs.existsSync(full)) return { path: full, source };
    if (source === "argument") return null; // an explicit path that does not exist is not silently replaced
  }
  return null;
}

export function loadProfile(p) {
  return parseYaml(fs.readFileSync(p, "utf8"));
}

export function get(obj, dotted, dflt) {
  let cur = obj;
  for (const k of dotted.split(".")) {
    if (cur == null || typeof cur !== "object" || !(k in cur)) return dflt;
    cur = cur[k];
  }
  return cur ?? dflt;
}

export function fill(template, vars) {
  if (typeof template !== "string") return template;
  return template.replace(/\{([a-z_]+)\}/g, (m, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m));
}

export function nameVars(name, extra = {}) {
  const snake = String(name)
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return { name, name_snake: snake, ...extra };
}
