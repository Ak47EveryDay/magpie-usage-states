import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

// What magpie reads of the package before it shows the page (its
// internal/plugin/page.go), and what the page is allowed to do: said
// here, so a change that breaks either is caught without a window.
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (file) => readFileSync(join(ROOT, file), "utf8");
const PKG = JSON.parse(read("package.json"));
const MAGPIE = PKG.magpie;

const files = (rel) => readdirSync(join(ROOT, rel)).flatMap((name) => {
  const path = rel ? `${rel}/${name}` : name;
  return statSync(join(ROOT, path)).isDirectory() ? (/^(\.git|node_modules|\.sandbox)$/.test(name) ? [] : files(path)) : [path];
});

test("the package, as magpie reads it", () => {
  assert.match(PKG.name, /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/, "an npm name, as magpie's list and GitHub's search take it");
  assert.equal(PKG.type, "module");
  assert.ok(existsSync(join(ROOT, PKG.main)), "main is committed: a repository is installed as it stands");
  assert.equal(typeof MAGPIE.page?.file, "string");
  assert.ok(existsSync(join(ROOT, MAGPIE.page.file)), "the page's HTML");
  assert.ok(existsSync(join(ROOT, MAGPIE.page.icon)), "the page's icon, beside its HTML");
  assert.equal(MAGPIE.page.replaces, undefined, "it takes no built-in page's place");
  // a page with a module of its own is listed as a page only by its keyword (scripts/tagged-kind.mjs)
  assert.ok(PKG.keywords.includes("magpie-page"), "keyword magpie-page: listed as a Page on GitHub");
  assert.ok(PKG.keywords.includes("magpie-plugin"));
  assert.deepEqual(MAGPIE.permissions, [], "the page reads nothing through the bridge");
  assert.deepEqual(Object.keys(MAGPIE.page.titles), ["en", "zh", "zh-TW"], "named in the window's languages");
  for (const lang of ["en", "zh"]) {
    assert.ok(MAGPIE.summary[lang].trim() && !MAGPIE.summary[lang].includes("\n") && Buffer.byteLength(MAGPIE.summary[lang]) <= 300, `${lang} summary: one line, 300 bytes at most`);
  }
  assert.match(PKG.engines.magpie, /^>=0\.1\.1996$/, "page services (magpie.page.service) came in 0.1.1996");
});

test("the service's port: declared once in the package, and the page's default is the same", () => {
  const { port, option } = MAGPIE.page.service;
  assert.equal(MAGPIE.options[option], port, "the option that moves it starts at the declared port, as the community's port check reads it");
  const DEFAULT_PORT = (() => { vm.runInThisContext(read("page/where.js"), { filename: "where.js" }); return globalThis.UsageStatesBoot.DEFAULT_PORT; })();
  assert.equal(DEFAULT_PORT, port);
  assert.ok(port > 1024 && port < 65536 && port !== 3425 && port !== 3430, "not magpie's own ports");
});

test("what is packed is what runs: main, the service, the page and its files", () => {
  const shipped = (path) => PKG.files.some((g) => path === g || path.startsWith(g.replace(/\/$/, "") + "/"));
  for (const path of [PKG.main.replace(/^\.\//, ""), "README.md", "LICENSE", ...["lib", "page", "ui"].flatMap((d) => files(d))]) {
    assert.ok(shipped(path), `${path} is in files`);
  }
  assert.ok(!PKG.files.some((g) => g.replace(/\/$/, "") === "test"), "the tests aren't shipped");
});

test("the page's HTML: scripts are files, and the window's bridge is loaded first", () => {
  const scripts = (html) => [...html.matchAll(/<script\b([^>]*)>/gi)].map(([, attrs]) => (/\bsrc="([^"]*)"/.exec(attrs) || [])[1]);
  for (const file of [MAGPIE.page.file, "ui/index.html"]) {
    const html = read(file);
    const all = [...html.matchAll(/<script\b([^>]*)>/gi)].map(([m]) => m);
    const srcs = scripts(html);
    assert.equal(srcs.length, all.length, `${file}: every script is a file (the page's policy allows no inline one)`);
    for (const src of srcs) assert.ok(src !== undefined && (src.startsWith("_magpie/") || existsSync(join(ROOT, file, "..", src))), `${file}: ${src} is there`);
    assert.doesNotMatch(html, /\son[a-z]+=/i, `${file}: no handler written in the markup`);
  }
  const srcs = scripts(read(MAGPIE.page.file));
  assert.equal(srcs[0], "_magpie/bridge.js", "served beside every page");
  assert.equal(srcs[1], "where.js", "before the script that uses it");
  assert.equal(read("ui/index.html").split("<!--__KEY__-->").length, 2, "one place for the service to put the page's key");
  assert.deepEqual(scripts(read("ui/index.html")), ["model.js", "app.js"], "the model before the page");
});

test("the page reaches no network of its own: only the service's one route, and puts nothing in as markup", () => {
  for (const file of ["page/boot.js", "page/where.js", "ui/app.js", "ui/model.js"]) {
    const source = read(file);
    for (const [, , url] of source.matchAll(/\bfetch\(\s*(["'`])([^"'`]*)\1/g)) {
      assert.equal(file, "ui/app.js");
      assert.match(url, /^api\/state/, `${file}: the service's own route, by a relative address`);
    }
    assert.doesNotMatch(source, /\b(innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval|new Function)\b/, `${file}: text only`);
    for (const [, host] of source.matchAll(/https?:\/\/([\w.-]+)/g)) assert.equal(host, "127.0.0.1", `${file}: no address but this computer's`);
    assert.doesNotMatch(source, /\bWebSocket\b|\bEventSource\b|sendBeacon|localStorage|sessionStorage|document\.cookie/, `${file}: no other way out`);
  }
});

test("the service asks the network for Zhipu's usage API alone, and magpie's gateway on this computer", () => {
  const sources = ["index.mjs", ...files("lib")].map((f) => [f, read(f)]);
  const addresses = sources.flatMap(([file, source]) => [...source.matchAll(/https?:\/\/([\w.-]+)(?::\d+)?/g)].map(([, host]) => [file, host]));
  for (const [file, host] of addresses) {
    if (host === "127.0.0.1") continue; // magpie's gateway, on this computer
    assert.equal(file, "lib/zhipu.mjs", `${file} names ${host}: only the usage API's file may name another computer`);
    assert.ok(host === "open.bigmodel.cn" || host === "api.z.ai", `${file}: ${host}`);
  }
});

test("nothing of anyone's own is in the repository", () => {
  const suspects = [
    ["a Zhipu organization", /\borg-[0-9A-Za-z]{20,}\b/],
    ["a Zhipu project", /\bproj_[0-9A-Za-z]{20,}\b/],
    ["a Zhipu key", /\b[0-9a-f]{32}\.[A-Za-z0-9]{12,}\b/],
    ["a home folder", /\/(?:home|Users)\/[A-Za-z0-9._-]+/],
    ["an e-mail address", /\b[\w.+-]+@([\w-]+\.)+[A-Za-z]{2,}\b/],
  ];
  for (const file of files("")) {
    const source = read(file);
    for (const [what, pattern] of suspects) {
      const hit = source.match(pattern);
      assert.ok(!hit || (what === "an e-mail address" && /^[\w.+-]+@example\.(test|com)$/.test(hit[0]) && file.startsWith("test/")),
        `${file}: ${what} (${hit?.[0]})`);
    }
  }
});
