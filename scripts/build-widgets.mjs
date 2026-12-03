import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SRC_DIR = path.join(ROOT, 'widgets-src');
const OUT_DIR = path.join(ROOT, 'lib/widgets');
const WIDGET_PY = path.join(ROOT, 'skills/telegram-widget/scripts/widget.py');

const SOFT_MAX_ZLIB = 3800;
const HARD_MAX_ZLIB = 4096;

function minifyWidgetHtml(rawHtml) {
  let out = rawHtml
    // Strip HTML comments
    .replace(/<!--[\s\S]*?-->/g, '');

  // Safely minify <style>...</style> blocks (strip CSS comments and redundant whitespace)
  out = out.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (full, css) => {
    const minCss = css
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\s+/g, ' ')
      .replace(/\s*([{}:;,>+~])\s*/g, '$1')
      .replace(/;}/g, '}')
      .trim();
    return `<style>${minCss}</style>`;
  });

  // Safely collapse inter-tag whitespace and trim line indentation outside <script>/<style>
  const parts = out.split(/(<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>)/gi);
  out = parts.map((part) => {
    if (/^<(script|style)\b/i.test(part)) {
      if (/^<script\b/i.test(part)) {
        return part.replace(/^<script\b([^>]*)>([\s\S]*?)<\/script>$/i, (_, attrs, js) => {
          const cleanJs = js
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => line.length > 0 && !line.startsWith('//'))
            .join('\n');
          return `<script${attrs}>${cleanJs}</script>`;
        });
      }
      return part;
    }
    return part
      .replace(/>\s+</g, '><')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }).join('');

  return out.trim();
}

function validateWithWidgetPy(html, label) {
  let stdout;
  try {
    stdout = execFileSync('python3', ['-B', WIDGET_PY, 'check', '-'], {
      input: html,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (err) {
    const output = err.stdout || err.stderr || err.message;
    throw new Error(`widget.py check failed for ${label}:\n${output}`);
  }
  const report = JSON.parse(stdout);
  if (!report.ok) {
    throw new Error(`widget.py check refused ${label}:\n${stdout}`);
  }
  if (Array.isArray(report.warnings) && report.warnings.length > 0) {
    console.warn(`[build-widgets] warnings for ${label}:`, JSON.stringify(report.warnings));
  }
  return report;
}

function main() {
  if (!fs.existsSync(SRC_DIR)) {
    throw new Error(`Missing source directory: ${SRC_DIR}`);
  }
  const allFiles = fs.readdirSync(SRC_DIR).filter((f) => f.endsWith('.html')).sort();
  if (allFiles.length === 0) {
    throw new Error(`No .html files found in ${SRC_DIR}`);
  }

  const cliArgs = process.argv.slice(2).filter(Boolean);
  let files = allFiles;
  if (cliArgs.length > 0) {
    const requested = [...new Set(cliArgs.map((arg) => {
      const base = path.basename(arg);
      return base.endsWith('.html') ? base : `${base}.html`;
    }))];
    for (const reqFile of requested) {
      if (!allFiles.includes(reqFile)) {
        throw new Error(`Widget source not found in ${SRC_DIR}: ${reqFile}`);
      }
    }
    files = allFiles.filter((f) => requested.includes(f));
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });

  for (const file of files) {
    const name = file.slice(0, -'.html'.length);
    const srcPath = path.join(SRC_DIR, file);
    const rawHtml = fs.readFileSync(srcPath, 'utf8');
    const minHtml = minifyWidgetHtml(rawHtml);

    const rawBytes = Buffer.byteLength(minHtml, 'utf8');
    const zlibBytes = zlib.deflateSync(Buffer.from(minHtml, 'utf8'), { level: 9 }).length;

    const report = validateWithWidgetPy(minHtml, file);

    const pyZlibBytes = report.stats?.compressed_bytes ?? zlibBytes;
    if (zlibBytes > HARD_MAX_ZLIB || pyZlibBytes > HARD_MAX_ZLIB) {
      throw new Error(
        `${file} exceeds hard limit ${HARD_MAX_ZLIB}B zlib (node=${zlibBytes}B, py=${pyZlibBytes}B)`,
      );
    }
    if (zlibBytes > SOFT_MAX_ZLIB || pyZlibBytes > SOFT_MAX_ZLIB) {
      console.warn(
        `[build-widgets] WARN ${file} exceeds soft target ${SOFT_MAX_ZLIB}B zlib (node=${zlibBytes}B, py=${pyZlibBytes}B)`,
      );
    }

    const outPath = path.join(OUT_DIR, `${name}.js`);
    const moduleCode = [
      `// Generated from widgets-src/${file} by scripts/build-widgets.mjs — do not edit by hand`,
      `export const HTML = ${JSON.stringify(minHtml)};`,
      `export const ZLIB_BYTES = ${zlibBytes};`,
      '',
    ].join('\n');

    fs.writeFileSync(outPath, moduleCode, 'utf8');
    console.log(
      `[build-widgets] ${file} -> lib/widgets/${name}.js (raw=${rawBytes}B, zlib=${zlibBytes}B)`,
    );
  }
}

main();
