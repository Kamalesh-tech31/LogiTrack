import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_ROOT = path.resolve(__dirname, "..");

const SCAN_DIRS = ["app", "components", "lib"];
const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);
const RESOLVE_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json"];

function walkSourceFiles(dirPath) {
  const results = [];
  if (!fs.existsSync(dirPath)) return results;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkSourceFiles(fullPath));
    } else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
      results.push(fullPath);
    }
  }
  return results;
}

function isRegexStart(source, slashIdx, lastSigChar) {
  if (lastSigChar === "" || "(=[:,;!&|?{}~^+-*%<>".includes(lastSigChar)) {
    return true;
  }
  const before = source.slice(Math.max(0, slashIdx - 16), slashIdx).trimEnd();
  return /\b(?:return|case|throw|typeof|void|delete|in|of|yield|await|else)$/.test(before);
}

function stripCommentsPreserveLines(source) {
  let out = "";
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inRegex = false;
  let inRegexClass = false;
  let inLineComment = false;
  let inBlockComment = false;
  let lastSigChar = "";

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (inLineComment) {
      if (ch === "\n") {
        inLineComment = false;
        out += "\n";
      }
      i++;
      continue;
    }

    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i += 2;
      } else {
        if (ch === "\n") out += "\n";
        i++;
      }
      continue;
    }

    if (inRegex) {
      out += ch;
      if (ch === "\\") {
        out += next || "";
        i += 2;
        continue;
      }
      if (ch === "[") inRegexClass = true;
      else if (ch === "]" && inRegexClass) inRegexClass = false;
      else if (ch === "/" && !inRegexClass) {
        inRegex = false;
        lastSigChar = "/";
      }
      i++;
      continue;
    }

    if (inSingle || inDouble || inTemplate) {
      out += ch;
      if (ch === "\\") {
        out += next || "";
        i += 2;
        continue;
      }
      if (inSingle && ch === "'") {
        inSingle = false;
        lastSigChar = "'";
      } else if (inDouble && ch === '"') {
        inDouble = false;
        lastSigChar = '"';
      } else if (inTemplate && ch === "`") {
        inTemplate = false;
        lastSigChar = "`";
      }
      i++;
      continue;
    }

    if (ch === "/" && next === "/") {
      inLineComment = true;
      i += 2;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i += 2;
      continue;
    }
    if (ch === "/" && isRegexStart(source, i, lastSigChar)) {
      inRegex = true;
      inRegexClass = false;
      out += ch;
      i++;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === "`") inTemplate = true;
    else if (!/\s/.test(ch)) lastSigChar = ch;

    out += ch;
    i++;
  }

  return out;
}

function resolveImportTarget(fromFile, specifier) {
  const cleanSpec = specifier.split("?")[0].split("#")[0];
  let basePath;
  if (cleanSpec.startsWith("@/")) {
    basePath = path.resolve(FRONTEND_ROOT, cleanSpec.slice(2));
  } else if (cleanSpec.startsWith("./") || cleanSpec.startsWith("../") || cleanSpec === "." || cleanSpec === "..") {
    basePath = path.resolve(path.dirname(fromFile), cleanSpec);
  } else {
    return null;
  }

  if (fs.existsSync(basePath) && fs.statSync(basePath).isFile()) {
    return basePath;
  }
  for (const ext of RESOLVE_EXTENSIONS) {
    const withExt = `${basePath}${ext}`;
    if (fs.existsSync(withExt) && fs.statSync(withExt).isFile()) {
      return withExt;
    }
  }
  if (fs.existsSync(basePath) && fs.statSync(basePath).isDirectory()) {
    for (const ext of RESOLVE_EXTENSIONS) {
      const idx = path.join(basePath, `index${ext}`);
      if (fs.existsSync(idx) && fs.statSync(idx).isFile()) {
        return idx;
      }
    }
  }
  return { missing: cleanSpec };
}

function verifyExactPathSegments(resolvedFile) {
  const rel = path.relative(FRONTEND_ROOT, resolvedFile);
  if (!rel || rel.startsWith("..")) {
    return { ok: true };
  }
  const segments = rel.split(path.sep);
  let currentDir = FRONTEND_ROOT;

  for (const segment of segments) {
    const entries = fs.readdirSync(currentDir);
    if (!entries.includes(segment)) {
      const actualMatch = entries.find(
        (e) => e.toLowerCase() === segment.toLowerCase()
      );
      return {
        ok: false,
        expectedSegment: segment,
        actualSegment: actualMatch || "(missing)",
        dir: path.relative(FRONTEND_ROOT, currentDir) || ".",
      };
    }
    currentDir = path.join(currentDir, segment);
  }
  return { ok: true };
}

function collectSpecifiers(source) {
  const specifiers = [];

  const patterns = [
    /\b(?:import|export)\s+(?:type\s+)?(?:\*\s+as\s+[A-Za-z_$][\w$]*|\{[^}]*\}|[A-Za-z_$][\w$]*(?:\s*,\s*(?:\{[^}]*\}|\*\s+as\s+[A-Za-z_$][\w$]*))?)\s+from\s+(['"])([^'"]+)\1/g,
    /\bimport\s+(['"])([^'"]+)\1/g,
    /\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/g,
    /\brequire\s*\(\s*(['"])([^'"]+)\1\s*\)/g,
  ];

  // Also handle multi-line import/export from clauses by scanning full text and mapping index -> line number
  const cleaned = stripCommentsPreserveLines(source);
  const lineStarts = [0];
  for (let i = 0; i < cleaned.length; i++) {
    if (cleaned[i] === "\n") lineStarts.push(i + 1);
  }
  const lineOfOffset = (offset) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lineStarts[mid] <= offset) lo = mid + 1;
      else hi = mid - 1;
    }
    return hi + 1;
  };

  for (const regex of patterns) {
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(cleaned)) !== null) {
      const specifier = match[2];
      if (
        specifier.startsWith("@/") ||
        specifier.startsWith("./") ||
        specifier.startsWith("../") ||
        specifier === "." ||
        specifier === ".."
      ) {
        specifiers.push({
          specifier,
          line: lineOfOffset(match.index),
        });
      }
    }
  }

  // Deduplicate exact (line, specifier) matches across patterns
  const seen = new Set();
  return specifiers.filter((item) => {
    const key = `${item.line}:${item.specifier}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const files = SCAN_DIRS.flatMap((d) => walkSourceFiles(path.join(FRONTEND_ROOT, d)));
const mismatches = [];
let checkedImports = 0;

for (const filePath of files) {
  const raw = fs.readFileSync(filePath, "utf8");
  const relFile = path.relative(FRONTEND_ROOT, filePath).replace(/\\/g, "/");
  const imports = collectSpecifiers(raw);

  for (const { specifier, line } of imports) {
    checkedImports++;
    const resolved = resolveImportTarget(filePath, specifier);
    if (!resolved) continue;
    if (typeof resolved === "object" && resolved.missing) {
      mismatches.push(
        `${relFile}:${line} - unresolved import "${specifier}"`
      );
      continue;
    }
    const check = verifyExactPathSegments(resolved);
    if (!check.ok) {
      mismatches.push(
        `${relFile}:${line} - case mismatch in import "${specifier}": got "${check.expectedSegment}" in "${check.dir}", on-disk is "${check.actualSegment}"`
      );
    }
  }
}

if (mismatches.length > 0) {
  console.error(`Case-sensitivity check failed (${mismatches.length} issue(s) across ${checkedImports} imports in ${files.length} files):`);
  for (const issue of mismatches) {
    console.error(`  - ${issue}`);
  }
  process.exit(1);
}

console.log(
  `Case-sensitivity check passed: ${checkedImports} imports verified across ${files.length} files (0 mismatches).`
);
