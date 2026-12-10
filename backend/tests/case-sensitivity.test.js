const fs = require("fs");
const path = require("path");

const BACKEND_ROOT = path.resolve(__dirname, "..");
const SCAN_DIRS = [
  path.join(BACKEND_ROOT, "src"),
  path.join(BACKEND_ROOT, "tests"),
];
const RESOLVE_EXTENSIONS = [".js", ".json"];

function walkJsFiles(dirPath) {
  const results = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkJsFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".js")) {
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

function resolveCandidateFile(basePath) {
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
  return null;
}

function verifyExactPathSegments(resolvedFile) {
  const rel = path.relative(BACKEND_ROOT, resolvedFile);
  if (!rel || rel.startsWith("..")) {
    return { ok: true };
  }
  const segments = rel.split(path.sep);
  let currentDir = BACKEND_ROOT;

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
        dir: path.relative(BACKEND_ROOT, currentDir) || ".",
      };
    }
    currentDir = path.join(currentDir, segment);
  }
  return { ok: true };
}

describe("Backend Case-Sensitivity Guard (Linux Deploy Safety)", () => {
  it("matches exact on-disk casing for every relative require() in backend/src and backend/tests", () => {
    const files = SCAN_DIRS.flatMap((dir) => walkJsFiles(dir));
    const failures = [];
    let checkedCount = 0;

    const requireRegex = /\brequire\s*\(\s*(['"])(\.[^'"]+)\1\s*\)/g;

    for (const filePath of files) {
      const raw = fs.readFileSync(filePath, "utf8");
      const cleaned = stripCommentsPreserveLines(raw);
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

      requireRegex.lastIndex = 0;
      let match;
      while ((match = requireRegex.exec(cleaned)) !== null) {
        const specifier = match[2];
        const lineNo = lineOfOffset(match.index);
        checkedCount++;
        const targetBase = path.resolve(path.dirname(filePath), specifier);
        const resolved = resolveCandidateFile(targetBase);
        const relFile = path.relative(BACKEND_ROOT, filePath);

        if (!resolved) {
          failures.push(
            `${relFile}:${lineNo} - unresolved require("${specifier}")`
          );
          continue;
        }

        const check = verifyExactPathSegments(resolved);
        if (!check.ok) {
          failures.push(
            `${relFile}:${lineNo} - case mismatch in require("${specifier}"): got "${check.expectedSegment}" in "${check.dir}", on-disk is "${check.actualSegment}"`
          );
        }
      }
    }

    expect(checkedCount).toBeGreaterThan(0);
    expect(failures).toEqual([]);
  });
});
