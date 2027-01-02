// 資料の組み立て(ブラウザと Node.js の両方で使う)。
//   人が書くのは各資料の Markdown と、index.html の中の目次の設定(doc-index)だけ。見る画面 index.html は、ここで 1 ファイルに組み立てる。
//
// 目次の設定(index.html の <script type="text/markdown" id="doc-index"> の中)の形:
//   # 資料全体の名前
//   (説明の段落)
//   ## Category <!-- folder: その Category が受け持つフォルダ -->
//   ### 下の Category(何段でも)
//   - [名前](フォルダ/ファイル.md)
// 資料の名前は 1 か所だけ: 資料の頭の title(--- で挟む)。無い前からの資料は最初の「# 名前」の行。
//   ---
//   title: 名前
//   ---
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
    // node doc_render.js <資料のフォルダ>: index.html の中の目次の設定を読み、フォルダに合わせて index.html を作り直す(直す画面の「作り直す」と同じ。Node が無くても画面でできる)
    if (typeof require === "function" && require.main === module) (function (R) {
      var fs = require("fs"), path = require("path"), root = process.argv[2] || ".";
      if (process.argv.indexOf("--list") > 0) return listCli(R, fs, path, root, process.argv.slice(process.argv.indexOf("--list") + 1));
      var files = fs.readdirSync(root, { recursive: true }).map(function (f) { return String(f).replace(/\\/g, "/"); });
      var hp = path.join(root, "index.html"), text = fs.existsSync(hp) ? R.indexMdFromHtml(fs.readFileSync(hp, "utf8")) : "";
      var parsed = text ? R.parseIndexMd(text) : { index: { title: path.basename(path.resolve(root)), intro: "", kinds: [] }, names: {} };
      var r = R.syncIndex(parsed.index, files), docs = {}, titles = {};
      R.eachDoc(r.index, function (p) { docs[p] = fs.readFileSync(path.join(root, p), "utf8"); titles[p] = R.parseFrontMatter(docs[p]).meta.title || parsed.names[p] || ""; });
      var md = R.indexToMd(r.index, titles);
      fs.writeFileSync(hp, R.buildViewerHtml(r.index, docs));
      console.log("資料 " + Object.keys(docs).length + "・足した " + r.added.length + "・外した " + r.removed.length + (md.replace(/\n+$/, "") !== text.replace(/\n+$/, "") ? "・目次の設定が変わった" : ""));
    // node doc_render.js <フォルダ> --list [項目=値 ...]
    //   .md をその場で読んで、頭の項目の「状態」ごとに 名前・次・正本・期限・更新 を出す(ファイルには書かない = 古くならない)。
    //   項目=値 で絞る(例 状態=進行中 話題=PlanList。値は , 区切りでどれか)。
    //   印: [止まっている?] = 進行中・採用で 30 日更新なし / [更新が古い? 日付] = 中身を直した最後のコミット(20 本以上の一括は除く)が 更新 より後
    function listCli(R, fs, path, root, args) {
      var cp = require("child_process"), today = new Date();
      var filters = args.filter(function (a) { return a.indexOf("=") > 0; }).map(function (a) { var i = a.indexOf("="); return [a.slice(0, i), a.slice(i + 1).split(",")]; });
      var pages = R.docFiles(fs.readdirSync(root, { recursive: true }).map(function (f) { return String(f).replace(/\\/g, "/"); })).sort(), metas = {};
      pages.forEach(function (p) { metas[p] = R.parseFrontMatter(fs.readFileSync(path.join(root, p), "utf8")).meta; });
      pages = pages.filter(function (p) { return filters.every(function (f) { return f[1].indexOf(String(metas[p][f[0]] || "")) >= 0; }); });
      // 中身を直した最後の日: 一度に 20 本以上を変えたコミット(名前の付け替え・参照の一括置換)は数えない。未コミットの変更も数えない
      var lastEdit = {}, log = "";
      try { log = cp.execFileSync("git", ["-c", "core.quotepath=false", "log", "--format=@%cs", "--name-only", "--", "."], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 28 }); } catch (e) { }
      log.split("\n@").forEach(function (c) {
        var ls = c.replace(/^@/, "").split("\n").filter(Boolean), d = ls.shift();
        if (!d || ls.length >= 20) return;
        ls.forEach(function (f) { var b = path.basename(f); if (!lastEdit[b] || lastEdit[b] < d) lastEdit[b] = d; });
      });
      R.statusGroups(pages, metas).forEach(function (g) {
        console.log("## " + g.status + "(" + g.pages.length + ")");
        g.pages.forEach(function (p) {
          var m = metas[p], up = String(m["更新"] || ""), marks = [];
          if (R.isStale(m, today)) marks.push("止まっている?");
          var gd = lastEdit[path.basename(p)] || "";
          if (gd && up && gd > up) marks.push("更新が古い? " + gd);
          console.log("- " + p + (m.title ? " … " + m.title : "") + (marks.length ? "  [" + marks.join("] [") + "]" : ""));
          ["話題", "次", "正本", "期限", "更新"].forEach(function (k) { if (m[k]) console.log("    " + k + ": " + m[k]); });
        });
      });
    }
    })(module.exports);
  }
  else root.DocRender = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // ---------------------------------------------------------------------
  // 頭の項目
  // ---------------------------------------------------------------------
  function parseFrontMatter(text) {
    var s = String(text || "").replace(/^﻿/, "").replace(/\r\n/g, "\n");
    var meta = {}, body = s;
    var m = /^---\n([\s\S]*?)\n---\n?/.exec(s);
    if (m) {
      body = s.slice(m[0].length).replace(/^\n+/, "");
      m[1].split("\n").forEach(function (line) {
        var i = line.indexOf(":");
        if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
      });
    }
    if (!meta.title) {   // 頭の項目が無い前からの資料: 最初の「# 名前」を名前にする(書くときも # の行に戻す)
      var h = /^# +(.+?)[ \t]*(\n|$)/.exec(body.replace(/^(\s*\n)+/, ""));
      if (h) { meta.title = h[1]; meta._h1 = "1"; body = body.replace(/^(\s*\n)+/, "").slice(h[0].length).replace(/^\n+/, ""); }
    }
    return { meta: meta, body: body };
  }

  // 頭の項目と本文から Markdown の文字に戻す(並びは keys の順、残りは後ろ)
  function joinFrontMatter(meta, body, keys) {
    if (meta && meta._h1) {   // 前からの資料は「# 名前」の形のまま書く
      var rest = Object.assign({}, meta); delete rest._h1; delete rest.title;
      return joinFrontMatter(rest, "# " + meta.title + "\n\n" + String(body || "").replace(/^\n+/, ""), keys);
    }
    var order = (keys || []).filter(function (k) { return k in (meta || {}); });
    Object.keys(meta || {}).forEach(function (k) { if (order.indexOf(k) < 0) order.push(k); });
    var lines = order.filter(function (k) { return String(meta[k] || "").trim() !== ""; })
      .map(function (k) { return k + ": " + String(meta[k]).replace(/\n/g, " "); });
    var b = String(body || "").replace(/\r\n/g, "\n").replace(/^\n+/, "");
    return (lines.length ? "---\n" + lines.join("\n") + "\n---\n\n" : "") + b.replace(/\s*$/, "\n");
  }

  // ---------------------------------------------------------------------
  // Markdown → HTML(よく使う書き方だけ。外のライブラリは使わない)
  // ---------------------------------------------------------------------
  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function inline(s, ctx) {
    var codes = [];
    s = String(s).replace(/`([^`]+)`/g, function (_m, c) { codes.push(c); return "\u0000" + (codes.length - 1) + "\u0000"; });
    s = esc(s);
    // 画像 ![説明](道 "題")
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g, function (_m, alt, src, title) {
      return '<img src="' + link(src, ctx) + '" alt="' + alt + '"' + (title ? ' title="' + title + '"' : "") + ">";
    });
    // リンク [文字](道)
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (_m, t, href) { return '<a href="' + link(href, ctx) + '">' + t + "</a>"; });
    s = s.replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
    s = s.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<i>$2</i>");
    s = s.replace(/  $/, "<br>");
    s = s.replace(/\u0000(\d+)\u0000/g, function (_m, i) { return "<code>" + esc(codes[+i]) + "</code>"; });
    return s;
  }

  // ページの中のリンク: .md を見る形(.html か ?p=)に直す
  function link(href, ctx) {
    var h = String(href).replace(/&amp;/g, "&");
    if (/^[a-z]+:|^#|^\//i.test(h)) return esc(h);
    var m = /^([^#]*?\.md)(#.*)?$/i.exec(h);
    if (m && ctx && ctx.mdLink) return esc(ctx.mdLink(m[1]) + (m[2] || ""));
    if (ctx && ctx.assetLink) return esc(ctx.assetLink(h));   // 絵・ほかのファイル(見る画面ではフォルダの道に直す)
    return esc(h);
  }

  function splitRow(line) {
    var t = line.trim().replace(/^\|/, "").replace(/\|$/, "");
    var cells = [], cur = "", inCode = false;
    for (var i = 0; i < t.length; i++) {
      var c = t[i];
      if (c === "`") inCode = !inCode;
      if (c === "\\" && t[i + 1] === "|") { cur += "|"; i++; continue; }
      if (c === "|" && !inCode) { cells.push(cur.trim()); cur = ""; continue; }
      cur += c;
    }
    cells.push(cur.trim());
    return cells;
  }

  function markdownToHtml(md, ctx) {
    ctx = ctx || {};
    var lines = String(md || "").replace(/\r\n/g, "\n").split("\n");
    var out = [], i = 0, headings = [];
    function isBlockStart(l) {
      return /^(#{1,6})\s/.test(l) || /^```/.test(l) || /^\s*([-*+]|\d+\.)\s+/.test(l) || /^>/.test(l) ||
        /^\|/.test(l) || /^(-{3,}|\*{3,})\s*$/.test(l) || /^:::/.test(l);
    }
    while (i < lines.length) {
      var l = lines[i];
      if (/^\s*$/.test(l)) { i++; continue; }
      var h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l);
      if (h) {
        var lv = h[1].length, text = h[2], id = ((ctx && ctx.idPrefix) || "") + "h" + (headings.length + 1);
        headings.push({ level: lv, text: text, id: id });
        out.push("<h" + lv + ' id="' + id + '">' + inline(text, ctx) + "</h" + lv + ">");
        i++; continue;
      }
      var f = /^```\s*([\w-]*)/.exec(l);
      if (f) {
        var lang = f[1], buf = [];
        i++;
        while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
        i++;
        if (lang === "mermaid") out.push('<pre class="mermaid">' + esc(buf.join("\n")) + "</pre>");
        else out.push("<pre><code" + (lang ? ' class="lang-' + esc(lang) + '"' : "") + ">" + esc(buf.join("\n")) + "</code></pre>");
        continue;
      }
      // 囲み ::: note / ::: alert … :::
      var box = /^:::\s*(\w+)?\s*(.*)$/.exec(l);
      if (box) {
        var kind = box[1] || "note", head = box[2], inner = [];
        i++;
        while (i < lines.length && !/^:::\s*$/.test(lines[i])) inner.push(lines[i++]);
        i++;
        out.push('<div class="' + esc(kind) + '">' + (head ? "<b>" + inline(head, ctx) + "</b> " : "") +
          markdownToHtml(inner.join("\n"), ctx).replace(/^<p>([\s\S]*)<\/p>$/, "$1") + "</div>");
        continue;
      }
      if (/^(-{3,}|\*{3,})\s*$/.test(l)) { out.push("<hr>"); i++; continue; }
      if (/^>/.test(l)) {
        var q = [];
        while (i < lines.length && /^>/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ""));
        out.push('<div class="note">' + markdownToHtml(q.join("\n"), ctx) + "</div>");
        continue;
      }
      if (/^\|/.test(l) && i + 1 < lines.length && /^\|?\s*:?-{2,}/.test(lines[i + 1])) {
        var head2 = splitRow(l), rows = [];
        i += 2;
        while (i < lines.length && /^\|/.test(lines[i])) rows.push(splitRow(lines[i++]));
        out.push("<table><tr>" + head2.map(function (c) { return "<th>" + inline(c, ctx) + "</th>"; }).join("") + "</tr>" +
          rows.map(function (r) { return "<tr>" + r.map(function (c) { return "<td>" + inline(c, ctx) + "</td>"; }).join("") + "</tr>"; }).join("") +
          "</table>");
        continue;
      }
      var li = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(l);
      if (li) { var r = list(lines, i, ctx); out.push(r.html); i = r.next; continue; }
      // 図: 1 行だけの画像は figure にし、次の行が「図: …」なら説明にする
      var img = /^!\[([^\]]*)\]\(([^)]+)\)\s*$/.exec(l);
      if (img) {
        var cap = "";
        if (i + 1 < lines.length && /^図[:：]/.test(lines[i + 1])) { cap = lines[i + 1].replace(/^図[:：]\s*/, ""); i++; }
        out.push("<figure>" + inline(l, ctx) + (cap ? "<figcaption>" + inline(cap, ctx) + "</figcaption>" : "") + "</figure>");
        i++; continue;
      }
      var p = [l];
      i++;
      while (i < lines.length && !/^\s*$/.test(lines[i]) && !isBlockStart(lines[i])) p.push(lines[i++]);
      out.push("<p>" + p.map(function (x) { return inline(x, ctx); }).join("\n") + "</p>");
    }
    if (ctx.headings) ctx.headings.push.apply(ctx.headings, headings);
    return out.join("\n");
  }

  function list(lines, start, ctx) {
    var base = /^(\s*)/.exec(lines[start])[1].length;
    var ordered = /^\s*\d+\./.test(lines[start]);
    var items = [], i = start;
    while (i < lines.length) {
      var m = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(lines[i]);
      if (m && m[1].length === base) { items.push({ text: [m[3]], sub: [] }); i++; continue; }
      if (m && m[1].length > base) { items[items.length - 1].sub.push(lines[i]); i++; continue; }
      if (!m && /^\s+\S/.test(lines[i]) && items.length) {
        var cur = items[items.length - 1];
        (cur.sub.length ? cur.sub : cur.text).push(cur.sub.length ? lines[i] : lines[i].trim());
        i++; continue;
      }
      break;
    }
    var tag = ordered ? "ol" : "ul";
    var html = "<" + tag + ">" + items.map(function (it) {
      var subHtml = "";
      if (it.sub.length) {
        var indent = /^(\s*)/.exec(it.sub[0])[1].length;
        subHtml = list(it.sub.map(function (x) { return x.slice(Math.min(indent, /^(\s*)/.exec(x)[1].length)); }), 0, ctx).html;
      }
      return "<li>" + it.text.map(function (t) { return inline(t, ctx); }).join("\n") + subHtml + "</li>";
    }).join("") + "</" + tag + ">";
    return { html: html, next: i };
  }

  // ---------------------------------------------------------------------
  // 目次(全部の Docs の体系)
  //   目次 = {"title": 資料全体の名前, "intro": 説明, "kinds": [Category, …]}(目次の設定を読んだもの)
  //   Category = {"name": Category の名前, "folder": 置き場所, "docs": [資料のファイル, …], "kinds": [下の Category, …]}
  //   詳細 Docs の名前は、そのファイルの頭の title(名前は 1 か所だけに書く)
  // ---------------------------------------------------------------------
  // fn(ファイル, Category の名前の並び, Category, その Category の docs の何番目か)
  function eachDoc(index, fn) {
    (function walk(kinds, path) {
      (kinds || []).forEach(function (k) {
        var here = path.concat([k.name]);
        (k.docs || []).forEach(function (page, i) { fn(page, here, k, i); });
        walk(k.kinds, here);
      });
    })(index && index.kinds, []);
  }
  function kindPathOf(index, page) { var r = null; eachDoc(index, function (p, path) { if (p === page && !r) r = path; }); return r || []; }
  function docName(page, titles) { var t = titles && titles[page]; return t || String(page).replace(/^.*\//, "").replace(/\.md$/i, ""); }

  // ---------------------------------------------------------------------
  // 目次の設定(Markdown) ⇄ 目次
  //   # Docs 全体の名前
  //   (説明の段落 = intro)
  //   ## Category <!-- folder: 共通 -->      … ## が一番上の Category、### がその下、#### …
  //   - [Docs の名前](共通/xxx.md)        … その Category の Docs(名前は表示用。正しい名前はファイルの title)
  // ---------------------------------------------------------------------
  function parseIndexMd(text) {
    var index = { title: "", intro: "", kinds: [] }, stack = [], intro = [], seenKind = false, names = {};
    String(text || "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n").forEach(function (line) {
      var h = /^(#{1,6})\s+(.*?)\s*$/.exec(line);
      if (h && h[1].length === 1 && !index.title && !seenKind) { index.title = h[2]; return; }
      if (h && h[1].length >= 2) {
        seenKind = true;
        var lv = h[1].length - 2, name = h[2], folder = null;
        var c = /<!--\s*folder:\s*(.*?)\s*-->/.exec(name);
        if (c) { folder = c[1]; name = name.replace(c[0], "").trim(); }
        var k = { name: name, docs: [], kinds: [] }; if (folder) k.folder = folder;
        stack.length = Math.min(stack.length, lv);
        (stack.length ? stack[stack.length - 1].kinds : index.kinds).push(k);
        stack.push(k);
        return;
      }
      var d = /^\s*[-*]\s+\[([^\]]*)\]\(([^)\s]+)\)/.exec(line);
      if (d && stack.length) {
        var href = d[2]; try { href = decodeURIComponent(href); } catch (e) { /* そのまま */ }
        stack[stack.length - 1].docs.push(href);
        names[href] = d[1];   // 目次に書いてある名前(ファイルが無いときの名前に使う)
        return;
      }
      if (!seenKind) intro.push(line);
    });
    index.intro = intro.join("\n").trim();
    return { index: index, names: names };
  }
  function indexToMd(index, titles) {
    var out = ["# " + (index.title || "Docs"), ""];
    if (index.intro) out.push(index.intro, "");
    (function walk(kinds, lv) {
      (kinds || []).forEach(function (k) {
        out.push(new Array(lv + 3).join("#") + " " + k.name + (k.folder ? " <!-- folder: " + k.folder + " -->" : ""), "");
        if ((k.docs || []).length) {   // リンクの道は人が読めるよう日本語のまま(空白と括弧だけ符号にする)
          (k.docs || []).forEach(function (p) { out.push("- [" + docName(p, titles).replace(/[\[\]]/g, "") + "](" + String(p).replace(/[ ()]/g, function (c) { return encodeURIComponent(c); }) + ")"); });
          out.push("");
        }
        walk(k.kinds, lv + 1);
      });
    })(index.kinds, 0);
    return out.join("\n").replace(/\n+$/, "") + "\n";
  }

  // ---------------------------------------------------------------------
  // 目次をフォルダの作りに合わせる。フォルダ = Category、.md = 資料。
  //   目次の設定は「並び順と名前」: 書いてある Category・資料はその順、書いていないものは後ろに名前順で足す。
  //   files = 資料のフォルダからの道の並び(全部のファイルで良い)。一番上の .md と
  //   "." "_" で始まるフォルダ・vendor は資料にしない。ファイルが無くなった資料は目次から外す。
  //   Category の folder: その Category が受け持つフォルダ(一番上は "PlanList"、下は "PlanList/sub")。
  //   folder の無い Category(### 説明 など)は、親のフォルダの中の並べ方のまとまり。
  // 戻り: {index(新しい目次), added: [足した資料], removed: [外した資料]}
  // ---------------------------------------------------------------------
  var SKIP_DIR = /^(\.|_)|^vendor$|^node_modules$/;
  function docFiles(files) {
    return (files || []).map(normPath).filter(function (f) {
      if (!/\.md$/i.test(f)) return false;   // 一番上の .md は「（一番上）」の Category に入る
      return f.split("/").slice(0, -1).every(function (d) { return !SKIP_DIR.test(d); });
    });
  }
  function byName(a, b) { return String(a).localeCompare(String(b), "ja"); }
  function syncIndex(index, files) {
    var have = {}; docFiles(files).forEach(function (f) { have[f] = true; });
    var out = JSON.parse(JSON.stringify(index || { title: "", intro: "", kinds: [] }));
    out.kinds = out.kinds || [];
    var listed = {}, removed = [], owner = {};   // owner[フォルダ] = Category
    (function walk(kinds, folder) {
      kinds.forEach(function (k) {
        var f = k.folder ? normPath(k.folder) : folder;
        if (k.folder) owner[f] = k;
        k.docs = (k.docs || []).filter(function (p) {
          p = normPath(p);
          if (!have[p]) { removed.push(p); return false; }
          if (listed[p]) return false;   // 同じ資料を 2 か所に書いていたら先の方だけ
          listed[p] = true; return true;
        });
        k.kinds = k.kinds || [];
        walk(k.kinds, f);
      });
    })(out.kinds, null);
    function kindFor(folder) {   // そのフォルダを受け持つ Category(無ければ作る。親のフォルダの Category の後ろに)
      if (owner[folder]) return owner[folder];
      if (folder === "") {   // 一番上(フォルダに入っていない .md)
        var top = { name: "（一番上）", folder: ".", docs: [], kinds: [] };
        out.kinds.unshift(top); owner[""] = top; return top;
      }
      var i = folder.lastIndexOf("/"), name = folder.slice(i + 1);
      var k = { name: name, folder: folder, docs: [], kinds: [] };
      (i < 0 ? out.kinds : kindFor(folder.slice(0, i)).kinds).push(k);
      owner[folder] = k; return k;
    }
    var added = Object.keys(have).filter(function (p) { return !listed[p]; }).sort(function (a, b) {
      var da = dirOf(a), db = dirOf(b);
      return da === db ? byName(a.slice(da.length), b.slice(db.length)) : byName(da, db);
    });
    // 書いていないフォルダの Category は、名前順で後ろに並ぶよう先に作っておく
    Object.keys(added.reduce(function (m, p) { m[dirOf(p).replace(/\/$/, "")] = 1; return m; }, {})).sort(byName).forEach(kindFor);
    added.forEach(function (p) {
      var k = kindFor(dirOf(p).replace(/\/$/, ""));
      var groups = (k.kinds || []).filter(function (c) { return !c.folder; });
      if (groups.length) {   // 並べ方のまとまりがある Category では、一番後ろの「その他」へ
        var other = groups.filter(function (c) { return c.name === "その他"; })[0];
        if (!other) { other = { name: "その他", docs: [], kinds: [] }; k.kinds.push(other); }
        other.docs.push(p);
      } else k.docs.push(p);
    });
    (function prune(kinds) {   // 中身が無くなった Category は外す
      for (var i = kinds.length - 1; i >= 0; i--) {
        prune(kinds[i].kinds || []);
        if (!(kinds[i].docs || []).length && !(kinds[i].kinds || []).length) kinds.splice(i, 1);
      }
    })(out.kinds);
    return { index: out, added: added, removed: removed };
  }

  // 左の目次の HTML。opt: {titles: {ファイル: 名前}, now: 今のファイル, pageHref(ファイル), home}
  function navHtml(index, opt) {
    opt = opt || {};
    var now = opt.now || "";
    var h = ['<nav id="nav"><p class="title"><a href="' + esc(opt.home || "index.html") + '">' + esc(index.title || "Docs") + "</a></p>"];
    function docs(k) {
      return (k.docs || []).map(function (page) {
        return '<li><a href="' + esc(opt.pageHref ? opt.pageHref(page) : page) + '"' + (page === now ? ' class="now"' : "") + ">" + esc(docName(page, opt.titles)) + "</a></li>";
      }).join("");
    }
    function hasNow(k) { return (k.docs || []).indexOf(now) >= 0 || (k.kinds || []).some(hasNow); }
    function sub(k) {   // 2 段目から下は開け閉めできる
      return "<details" + (hasNow(k) || !now ? " open" : "") + "><summary>" + esc(k.name) + "</summary><ul>" + docs(k) +
        (k.kinds || []).map(function (c) { return "<li>" + sub(c) + "</li>"; }).join("") + "</ul></details>";
    }
    (index.kinds || []).forEach(function (k) {
      h.push("<h2>" + esc(k.name) + "</h2>");
      if ((k.docs || []).length) h.push("<ul>" + docs(k) + "</ul>");
      (k.kinds || []).forEach(function (c) { h.push(sub(c)); });
    });
    h.push("</nav>");
    return h.join("");
  }

  // 詳細 Docs の本体(名前・本文)。ctx.kindPath があれば名前の上に Category を出す
  var META_SHOW = ["区分", "基準", "確認", "状態", "話題", "期限", "次", "正本", "更新"];
  function pageMain(meta, body, ctx) {
    ctx = ctx || {};
    var heads = [];
    var bodyHtml = markdownToHtml(body, { mdLink: ctx.mdLink, assetLink: ctx.assetLink, headings: heads, idPrefix: ctx.idPrefix });
    var sub = META_SHOW.filter(function (k) { return meta[k]; })
      .map(function (k) { return esc(k) + ": " + inline(meta[k], ctx); }).join("　／　");
    var toc = heads.filter(function (x) { return x.level === 2; });
    return "<main>" + (ctx.kindPath && ctx.kindPath.length ? '<p class="sub">' + ctx.kindPath.map(esc).join(" ＞ ") + "</p>" : "") +
      "<h1>" + esc(meta.title || ctx.fallbackTitle || "") + "</h1>" +
      (sub ? '<p class="sub">' + sub + "</p>" : "") +
      (toc.length > 2 ? '<div class="pagetoc">' + toc.map(function (x) { return '<a href="#' + x.id + '">' + esc(x.text) + "</a>"; }).join("") + "</div>" : "") +
      bodyHtml + "</main>";
  }

  // 入口(全部の Docs の一覧)。metas = {ファイル: 頭の項目}
  // 頭の項目に「状態」がある Page を、状態ごとの表にする(提案・作業中の資料の見張り)。
  // 状態の並び: STATUS_ORDER の順、無い値はその後ろ。各表は 期限 → 更新の新しい順。
  // 進行中・採用で 更新 が STALE_DAYS 日より前なら「止まっている?」と出す。
  var STATUS_ORDER = ["進行中", "採用", "案", "常設", "済", "見送り"], STALE_DAYS = 30;
  // 状態ごとにまとめる(表と CLI の --list で共通)。pages = Page の列、metas = {Page: 頭の項目}
  // → [{status, pages(期限 → 更新の新しい順)}]。状態の無い Page は入れない
  function statusGroups(pages, metas) {
    var by = {};
    pages.forEach(function (page) {
      var m = (metas || {})[page] || {}; if (!m["状態"]) return;
      (by[m["状態"]] = by[m["状態"]] || []).push(page);
    });
    var keys = STATUS_ORDER.filter(function (k) { return by[k]; }).concat(Object.keys(by).filter(function (k) { return STATUS_ORDER.indexOf(k) < 0; }).sort(byName));
    return keys.map(function (k) {
      return { status: k, pages: by[k].slice().sort(function (a, b) {
        var ma = metas[a], mb = metas[b], da = ma["期限"] || "9999", db = mb["期限"] || "9999";
        return da !== db ? (da < db ? -1 : 1) : String(mb["更新"] || "").localeCompare(String(ma["更新"] || ""));
      }) };
    });
  }
  // 進行中・採用のまま 更新 が STALE_DAYS 日より前か
  function isStale(meta, today) {
    var d = Date.parse(String((meta || {})["更新"] || ""));
    return (meta["状態"] === "進行中" || meta["状態"] === "採用") && !isNaN(d) && ((today || new Date()) - d) / 864e5 > STALE_DAYS;
  }
  function statusTables(index, metas, titles, ctx) {
    var all = [], today = new Date(); eachDoc(index, function (p) { all.push(p); });
    var groups = statusGroups(all, metas), n = groups.reduce(function (a, g) { return a + g.pages.length; }, 0);
    if (!n) return "";
    var h = ["<h2>状態ごと（" + n + "）</h2>", '<p class="sub">' + groups.map(function (g) { return esc(g.status) + " " + g.pages.length; }).join("　／　") + "</p>"];
    groups.forEach(function (g) {
      var k = g.status, pages = g.pages;
      h.push("<h3>" + esc(k) + "（" + pages.length + "）</h3><table><tr><th>名前</th><th>話題</th><th>次</th><th>期限</th><th>更新</th></tr>");
      pages.forEach(function (p) {
        var m = metas[p], up = String(m["更新"] || "");
        var stale = isStale(m, today);
        h.push('<tr><td><a href="' + esc(ctx.pageHref ? ctx.pageHref(p) : p) + '">' + esc(docName(p, titles)) + "</a></td><td>" + esc(m["話題"] || "") +
          "</td><td>" + inline(m["次"] || "", ctx) + "</td><td>" + esc(m["期限"] || "") + "</td><td>" + esc(up) + (stale ? ' <span class="stale">止まっている?</span>' : "") + "</td></tr>");
      });
      h.push("</table>");
    });
    return h.join("");
  }
  function indexMain(index, metas, ctx) {
    ctx = ctx || {};
    var titles = {}; Object.keys(metas || {}).forEach(function (p) { titles[p] = metas[p].title; });
    var rows = [];
    eachDoc(index, function (page, path) {
      rows.push("<tr><td>" + esc(path.join(" ＞ ")) + '</td><td><a href="' + esc(ctx.pageHref ? ctx.pageHref(page) : page) + '">' + esc(docName(page, titles)) + "</a></td></tr>");
    });
    return "<main><h1>" + esc(index.title || "Docs") + "</h1>" +
      (index.sub ? '<p class="sub">' + esc(index.sub) + "</p>" : "") +
      (index.intro ? markdownToHtml(index.intro, ctx) : "") +
      statusTables(index, metas, titles, ctx) +
      "<h2>Page の一覧（" + rows.length + "）</h2>" +
      (rows.length ? "<table><tr><th>Category</th><th>名前</th></tr>" + rows.join("") + "</table>" : "<p>まだありません。</p>") +
      "</main>";
  }

  function pageDocument(title, css, nav, main, extraHead) {
    return "<!DOCTYPE html>\n<html lang=\"ja\">\n<head>\n<meta charset=\"utf-8\">\n<title>" + esc(title) + "</title>\n" +
      '<link rel="stylesheet" href="' + esc(css) + '">\n' + (extraHead || "") + "</head>\n<body>\n" + nav + "\n" + main + "\n</body>\n</html>\n";
  }

  // 新しい詳細 Docs のひな形
  function pageTemplate(title) {
    return joinFrontMatter({ title: title },
      [
        "::: note ひとことで:",
        "（2 行で）",
        ":::",
        "",
        "## 1. 何のための機能か",
        "",
        "## 2. 設定と画面",
        "",
        "| 設定 | 意味 | 値の例 |",
        "|---|---|---|",
        "|  |  |  |",
        "",
        "## 3. 動き",
        "",
        "```mermaid",
        "flowchart LR",
        "  A[始め] --> B{条件} -->|はい| C[動く]",
        "  B -->|いいえ| D[止める]",
        "```",
        "",
        "## 4. 設定の考え方・注意",
        "",
        "## 5. 場合ごとの違い",
        "",
        "## 6. 根拠",
        "",
        "## 7. 確認の状況",
        ""
      ].join("\n"), ["title"]);
  }

  // 目次の点検: ファイルが無い・同じファイルが 2 か所・Category の名前が無い
  function checkIndex(index, exists) {
    var seen = {}, problems = [];
    (function walk(kinds, path) {
      (kinds || []).forEach(function (k) { if (!k.name) problems.push({ kind: "Category の名前が無い", where: path.join(" ＞ ") || "(一番上)" }); walk(k.kinds, path.concat([k.name || "?"])); });
    })(index && index.kinds, []);
    eachDoc(index, function (page, path) {
      var where = path.join(" ＞ ");
      if (seen[page]) problems.push({ kind: "同じ Page が 2 か所", where: where, page: page });
      seen[page] = true;
      if (exists && !exists(page)) problems.push({ kind: "ファイルが無い", where: where, page: page });
    });
    return problems;
  }

  // ---------------------------------------------------------------------
  // 道の計算
  // ---------------------------------------------------------------------
  function normPath(p) {
    var out = [];
    String(p).replace(/\\/g, "/").split("/").forEach(function (x) { if (x === "..") { if (out.length && out[out.length - 1] !== "..") out.pop(); else out.push(".."); } else if (x && x !== ".") out.push(x); });
    return out.join("/");
  }
  function dirOf(p) { var i = String(p).lastIndexOf("/"); return i < 0 ? "" : p.slice(0, i); }
  function joinPath(dir, p) { return normPath(dir ? dir + "/" + p : p); }
  // fromFile(フォルダからの道)のある所から toFile への相対
  function relPath(fromFile, toFile) {
    var a = dirOf(normPath(fromFile)).split("/").filter(Boolean), b = normPath(toFile).split("/");
    var i = 0; while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
    return new Array(a.length - i + 1).join("../") + b.slice(i).join("/");
  }
  // ---------------------------------------------------------------------
  // 見る画面 = Docs のフォルダの index.html 1 つ(ダブルクリックで開く。どのブラウザでも・サーバー不要)
  //   目次とレイアウトは HTML、中身は各 Docs の .md を組み立てて入れる(.md が正本。index.html は .md から作り直す)
  //   絵(図/*.svg など)と vendor/mermaid.min.js は index.html から相対で読む
  // docs = {ファイル: .md の中身}
  // ---------------------------------------------------------------------
  // ---------------------------------------------------------------------
  // 目次の設定は index.html の中の <script type="text/markdown" id="doc-index"> に入れる(目次.md は持たない)。
  //   中身は Markdown のまま(# 全体の名前 / 説明の段落 / ## Category <!-- folder: X --> / - [名前](道.md))。人が直してよい。
  //   "</script" だけは "<\/script" にしてしまう(読むときに戻す)。
  // ---------------------------------------------------------------------
  var INDEX_ID = "doc-index";
  function indexBlock(md) {
    return '<script type="text/markdown" id="' + INDEX_ID + '">\n' + String(md).replace(/<\/(script)/gi, "<\\/$1").replace(/\n+$/, "") + "\n</script>";
  }
  // index.html から目次の設定(Markdown)を取り出す。無ければ ""
  function indexMdFromHtml(html) {
    var m = new RegExp('<script type="text/markdown" id="' + INDEX_ID + '">\\n?([\\s\\S]*?)</script>').exec(String(html || ""));
    return m ? m[1].replace(/<\\\/(script)/gi, "</$1") : "";
  }
  // 人が読めるよう、ブロックの終わりで改行する(<pre> の中は見た目が変わるので触らない)
  var BLOCK_END = /(<\/(?:p|h[1-6]|ul|ol|li|table|thead|tbody|tr|figure|div|details|summary|section|blockquote|nav)>|<hr>|<br>)(?!\n)/g;
  function breakLines(html) {
    return String(html).split(/(<pre[\s\S]*?<\/pre>)/).map(function (part, i) {
      return i % 2 ? part : part.replace(BLOCK_END, "$1\n").replace(/(<\/a>)(?=<a )/g, "$1\n").replace(/(<(?:ul|ol|table|thead|tbody|tr|details|nav)(?:\s[^>]*)?>)(?!\n)/g, "$1\n");
    }).join("").replace(/\n{2,}/g, "\n");
  }
  // 流れ図(Mermaid)の読み込み先。フォルダの vendor/mermaid.min.js があればそれ(ネット無しで動く)、無ければ CDN から読む。
  // どちらも読めないときは図の元の文字のまま出る。版は 11 系に固定(大きな書き方の変更を避ける)
  var MERMAID_CDN = "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.min.js";
  // 全文検索(見る画面だけ。ネット無しで動く)。左上の欄に語を入れると、語をすべて含む章を「Page › 章」で出す。
  // 空白で区切った語はすべて含む物(AND)。Esc で消す。/ キーで欄へ。
  var SEARCH_JS = [
    "(function(){",
    "var box=document.getElementById('doc-search');if(!box)return;",
    "var res=document.getElementById('search-results'),items=null,timer=0;",
    "function build(){items=[];[].slice.call(document.querySelectorAll('main>section[data-page]')).forEach(function(sec){",
    " var page=sec.getAttribute('data-page');if(!page)return;var h1=sec.querySelector('h1'),title=h1?h1.textContent:page;",
    " var cur={page:page,title:title,head:'',id:'',text:[]};items.push(cur);",
    " [].slice.call(sec.children).forEach(function(el){",
    "  if(/^H[2-6]$/.test(el.tagName)){cur={page:page,title:title,head:el.textContent,id:el.id,text:[]};items.push(cur);return;}",
    "  if(el.tagName==='H1'||el.classList.contains('pagetoc')||el.classList.contains('sub'))return;",
    "  if(el.matches('pre.mermaid'))return;",
    "  cur.text.push(el.textContent);});});",
    " items.forEach(function(it){it.body=it.text.join(' ').replace(/\\s+/g,' ');it.low=(it.title+' '+it.head+' '+it.body).toLowerCase();});}",
    "function esc(s){return s.replace(/[&<>\"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;'}[c];});}",
    "function mark(s,terms){var h=esc(s);terms.forEach(function(t){if(!t)return;var re=new RegExp(esc(t).replace(/[.*+?^${}()|[\\]\\\\]/g,'\\\\$&'),'gi');h=h.replace(re,function(m){return '<mark>'+m+'</mark>';});});return h;}",
    "function snip(body,t){var i=body.toLowerCase().indexOf(t);if(i<0)return body.slice(0,120);var a=Math.max(0,i-50);return (a?'…':'')+body.slice(a,i+90)+'…';}",
    "function run(){var q=box.value.trim();if(!q){res.hidden=true;window.dispatchEvent(new HashChangeEvent('hashchange'));return;}",
    " if(!items)build();var terms=q.toLowerCase().split(/\\s+/);",
    " var hits=items.filter(function(it){return terms.every(function(t){return it.low.indexOf(t)>=0;});});",
    " hits.forEach(function(it){var s=0;terms.forEach(function(t){if(it.title.toLowerCase().indexOf(t)>=0)s+=3;if(it.head.toLowerCase().indexOf(t)>=0)s+=2;});it.score=s;});",
    " hits.sort(function(a,b){return b.score-a.score;});",
    " var pages={};hits.forEach(function(h){pages[h.page]=1;});",
    " var out=['<h1>検索: '+esc(q)+'</h1><p class=\"sub\">'+hits.length+' か所('+Object.keys(pages).length+' Page)'+(hits.length>200?'・先頭 200 件を表示':'')+'</p><ol class=\"hits\">'];",
    " hits.slice(0,200).forEach(function(h){var href=h.id?'#'+h.id:'#/'+h.page;",
    "  out.push('<li><a href=\"'+esc(href)+'\">'+mark(h.title,terms)+(h.head?' › '+mark(h.head,terms):'')+'</a><div class=\"snip\">'+mark(snip(h.body,terms[0]),terms)+'</div></li>');});",
    " out.push('</ol>');res.innerHTML=out.join('');",
    " [].slice.call(document.querySelectorAll('main>section[data-page]')).forEach(function(s){s.hidden=true;});res.hidden=false;window.scrollTo(0,0);}",
    "box.addEventListener('input',function(){clearTimeout(timer);timer=setTimeout(run,150);});",
    "box.addEventListener('keydown',function(e){if(e.key==='Escape'){box.value='';run();}});",
    "res.addEventListener('click',function(e){if(e.target.closest('a')){res.hidden=true;setTimeout(function(){window.dispatchEvent(new HashChangeEvent('hashchange'));},0);}});",
    "window.addEventListener('hashchange',function(){res.hidden=true;});",
    "document.addEventListener('keydown',function(e){if(e.key==='/'&&document.activeElement!==box&&!/INPUT|TEXTAREA/.test(document.activeElement.tagName)){e.preventDefault();box.focus();}});",
    "})();"
  ].join("\n");
  // ---------------------------------------------------------------------
  // 読み上げ(見る画面 index.html に入れる。ブラウザの Web Speech API だけで動く)
  //   表の見出し、または行の左端が 日本語・English・中文・한국어 のとき、そのセルに ▶ を付ける。
  //   見出しは 2 つ以上そろった表だけ(日本語だけの説明の表には付けない)。対象の表が無い資料では何も出ない。
  // ---------------------------------------------------------------------
  function speechViewer() {
    var LANGS = { "日本語": "ja-JP", "English": "en-US", "中文": "zh-CN", "한국어": "ko-KR" };
    var synth = window.speechSynthesis, cells = [], queue = [], run = 0, keep = null;
    if (!synth || !window.SpeechSynthesisUtterance) return;
    [].slice.call(document.querySelectorAll("main table")).forEach(function (table) {
      var rows = [].slice.call(table.rows), text = function (c) { return c ? c.textContent.trim() : ""; };
      if (!rows.length) return;
      var head = [].slice.call(rows[0].cells).map(function (c) { return LANGS[text(c)]; });
      var byHead = head.filter(Boolean).length > 1;
      // 文字表: 左上のマスが言語名で、ほかの見出しがみな 1〜2 字（例: 左上「한국어」、見出し ㅏ ㅑ ㅓ …）の表は、表の中の字（左の列を除く）を全部その言語で読む
      var grid = !byHead && head[0] && rows[0].cells.length > 2 && [].slice.call(rows[0].cells, 1).every(function (c) { return text(c).length <= 2; }) ? head[0] : null;
      rows.slice(1).forEach(function (r) {
        if (byHead) head.forEach(function (lang, i) { if (lang) add(r.cells[i], lang); });
        else if (grid) [].slice.call(r.cells, 1).forEach(function (c) { add(c, grid); });
        else if (LANGS[text(r.cells[0])] && text(rows[0].cells[0]) === "言語") add(r.cells[1], LANGS[text(r.cells[0])]);
      });
    });
    if (!cells.length) return;

    function add(cell, lang) {
      var s = cell ? cell.textContent.replace(/[(（][^)）]*[)）]/g, "").replace(/[〜~…]/g, " ").trim() : "";
      if (!/[0-9A-Za-z\u3040-\u30ff\u3400-\u9fff\uac00-\ud7a3]/.test(s)) return;
      var b = document.createElement("button"), item = { cell: cell, lang: lang, text: s };
      b.type = "button"; b.className = "say"; b.title = "読み上げる"; b.setAttribute("aria-label", "読み上げる: " + s);
      b.onclick = function () { start([item]); };
      cell.insertBefore(b, cell.firstChild); cells.push(item);
    }
    function voice(lang) {
      var vs = synth.getVoices().filter(function (v) { return v.lang.replace("_", "-").toLowerCase().indexOf(lang.slice(0, 2)) === 0; });
      return vs.filter(function (v) { return v.lang.replace("_", "-") === lang; })[0] || vs[0];
    }
    function unmark() { cells.forEach(function (c) { c.cell.classList.remove("saying"); }); }
    function stop() { run++; queue = []; synth.cancel(); unmark(); }
    function start(items) { stop(); msg.textContent = ""; queue = items.slice(); next(run); }
    function next(id) {
      unmark();
      var it = queue.shift(); if (!it || id !== run) return;
      var v = voice(it.lang);
      if (!v && synth.getVoices().length) { msg.textContent = "この端末に " + it.lang + " の声が無い。Edge で開くか、OS に声を足す(StartStudy.bat があれば それで開く)"; next(id); return; }
      var u = keep = new SpeechSynthesisUtterance(it.text);   // keep: 読み終わる前に片づけられると onend が来ないため持っておく
      u.lang = it.lang; if (v) u.voice = v; u.rate = +rate.value;
      var began = false; u.onstart = function () { began = true; };
      u.onend = function () {   // 始まらずに終わった = 音は出ていない
        if (id !== run) return;
        if (!began) { msg.textContent = "声が始まらなかった。もう一度押すか、index.html を Edge で開く"; stop(); return; }
        next(id);
      };
      u.onerror = function (e) { if (id !== run) return; msg.textContent = "読み上げられない: " + e.error; stop(); };
      it.cell.classList.add("saying"); it.cell.scrollIntoView({ block: "nearest" });
      synth.speak(u);
    }
    var bar = document.createElement("div"); bar.id = "speech-bar"; bar.setAttribute("role", "group"); bar.setAttribute("aria-label", "読み上げ");
    bar.innerHTML = '<button type="button">続けて聞く</button><button type="button">止める</button>' +
      '<label>言語 <select><option value="">全部</option></select></label>' +
      '<label>速さ <input type="range" min="0.6" max="1.2" step="0.1" value="0.9"></label><span role="status"></span>';
    var btn = bar.querySelectorAll("button"), pick = bar.querySelector("select"), rate = bar.querySelector("input"), msg = bar.querySelector("span");
    Object.keys(LANGS).forEach(function (k) { var o = document.createElement("option"); o.value = LANGS[k]; o.textContent = k; pick.appendChild(o); });
    function shown() { return cells.filter(function (c) { return !c.cell.closest("section").hidden; }); }
    btn[0].onclick = function () { start(shown().filter(function (c) { return !pick.value || c.lang === pick.value; })); };
    btn[1].onclick = stop;
    function page() { stop(); msg.textContent = ""; bar.hidden = !shown().length; }
    document.body.appendChild(bar); window.addEventListener("hashchange", page); window.addEventListener("pagehide", stop);
    synth.getVoices(); page();
  }
  // スマホ: 目次は上の「目次」ボタンで開け閉めする(見る画面 index.html に入れる)
  function phoneNav() {
    var nav = document.getElementById("nav"), b = document.createElement("button");
    if (!nav) return;
    b.id = "nav-open"; b.type = "button"; b.textContent = "目次"; b.setAttribute("aria-controls", "nav");
    function set(on) { document.body.classList.toggle("nav-on", on); b.setAttribute("aria-expanded", on); b.textContent = on ? "閉じる" : "目次"; }
    b.onclick = function () { set(!document.body.classList.contains("nav-on")); };
    window.addEventListener("hashchange", function () { set(false); });
    nav.addEventListener("click", function (e) { if (e.target.closest("a")) set(false); });
    document.body.insertBefore(b, document.body.firstChild); set(false);
    [].slice.call(document.querySelectorAll("main table")).forEach(function (t) {   // 6 列以上の表は、スマホでは 1 行を 1 枚のカードにする
      if (!t.rows.length || t.rows[0].cells.length < 6) return;
      t.classList.add("wide");
      [].slice.call(t.rows, 1).forEach(function (r) { [].slice.call(r.cells).forEach(function (c, i) { c.setAttribute("data-h", t.rows[0].cells[i] ? t.rows[0].cells[i].textContent : ""); }); });
    });
  }
  var PHONE_CSS = "\n/* 列の多い表 */\ntable.wide { display: block; max-width: 100%; overflow-x: auto; }\ntable.wide td, table.wide th { word-break: keep-all; }\ntable.wide td:last-child { min-width: 11em; word-break: normal; }\n/* スマホ */\n#nav-open { display: none; }\n@media screen and (max-width: 760px) {\n  #nav-open { display: block; position: fixed; z-index: 3; top: 8px; right: 10px; min-height: 40px; padding: 0 16px; border: 1px solid #9db3d1; border-radius: 8px; background: #1d3f72; color: #fff; font-size: 1em; }\n  #nav { display: none; width: 100%; z-index: 2; padding-top: 56px; }\n  .nav-on #nav { display: block; }\n  main { margin-left: 0; padding: 56px 14px 110px; }\n  main table { display: block; max-width: 100%; overflow-x: auto; }\n  main th, main td { padding: 6px 8px; }\n  .say { width: 34px; height: 34px; }\n  table.wide, table.wide tbody { display: block; }\n  table.wide tr { display: block; margin: 0 0 12px; border: 1px solid #b8c4d6; border-radius: 8px; }\n  table.wide tr:first-child { display: none; }\n  table.wide td { display: block; border: 0; min-width: 0; padding: 4px 10px 4px 88px; position: relative; min-height: 34px; }\n  table.wide td::before { content: attr(data-h); position: absolute; left: 10px; color: #5a6b84; font-size: 0.85em; }\n  #speech-bar { left: 8px; right: 8px; bottom: 8px; max-width: none; }\n  #speech-bar button { min-height: 36px; }\n}\n";
  var SPEECH_CSS = "\n/* 読み上げ */\n.say { border: 1px solid #9db3d1; background: #fff; color: #1d3f72; border-radius: 50%; width: 24px; height: 24px; padding: 0; margin-right: 7px; cursor: pointer; font-size: 11px; line-height: 1; }\n.say::before { content: \"\\25B6\"; }\n.say:hover, .say:focus-visible { background: #dfe9f7; }\ntd.saying { background: #fff3c4; }\n#speech-bar { position: fixed; right: 16px; bottom: 14px; display: flex; flex-wrap: wrap; gap: 10px; align-items: center; max-width: calc(100vw - 32px); background: #fff; border: 1px solid #9db3d1; border-radius: 8px; padding: 8px 12px; box-shadow: 0 2px 8px rgba(0,0,0,.18); font-size: 0.9em; }\n#speech-bar[hidden] { display: none; }\n#speech-bar input { width: 90px; vertical-align: middle; }\n#speech-bar span:empty { display: none; }\n@media print { .say, #speech-bar { display: none; } }\n";

  function buildViewerHtml(index, docs, opt) {
    opt = opt || {};
    var titles = {}, metas = {};
    Object.keys(docs).forEach(function (p) { metas[p] = parseFrontMatter(docs[p]).meta; titles[p] = metas[p].title; });
    var href = function (p) { return "#/" + p; };
    var nav = navHtml(index, { now: "", home: "#/", pageHref: href, titles: titles });
    nav = nav.replace("</p>", '</p><input id="doc-search" type="search" placeholder="検索(/ キー・Esc で消す)" autocomplete="off">');
    var secs = ['<section id="search-results" hidden></section>', '<section data-page="">' + indexMain(index, metas, { pageHref: href }).replace(/^<main>|<\/main>$/g, "") + "</section>"];
    var n = 0;
    eachDoc(index, function (page) {
      if (docs[page] == null) return;
      var dir = dirOf(page), fm = parseFrontMatter(docs[page]), pre = "p" + (++n) + "-";
      var inner = pageMain(fm.meta, fm.body, { fallbackTitle: page, kindPath: kindPathOf(index, page), idPrefix: pre,
        mdLink: function (p) { var j = joinPath(dir, p); return j.indexOf("../") === 0 ? j : href(j); },
        assetLink: function (p) { return joinPath(dir, p); } });
      secs.push('<section data-page="' + esc(page) + '" hidden>' + inner.replace(/^<main>|<\/main>$/g, "") + "</section>");
    });
    var script = [
      "(function(){",
      "var secs=[].slice.call(document.querySelectorAll('main>section[data-page]')),links=[].slice.call(document.querySelectorAll('#nav a'));",
      "function find(p){for(var i=0;i<secs.length;i++)if(secs[i].getAttribute('data-page')===p)return secs[i];return null;}",
      "function show(){var h=decodeURIComponent(location.hash.slice(1)),sec=null,anchor=null;",
      " if(h.charAt(0)==='/'||h===''){sec=find(h.slice(1))||secs[0];}",
      " else{anchor=document.getElementById(h);sec=anchor?anchor.closest('section'):secs[0];}",
      " secs.forEach(function(s){s.hidden=s!==sec;});",
      " var p=sec.getAttribute('data-page');",
      " links.forEach(function(a){var on=decodeURIComponent(a.getAttribute('href'))==='#/'+p&&p!=='';a.classList.toggle('now',on);if(on){var d=a.closest('details');if(d)d.open=true;}});",
      " document.title=(p?sec.querySelector('h1').textContent+' - ':'')+" + JSON.stringify(index.title || "Docs") + ";",
      " draw(sec);",
      " if(anchor)anchor.scrollIntoView();else window.scrollTo(0,0);}",
      "function draw(sec){if(window.mermaid&&sec&&!sec.dataset.drawn){sec.dataset.drawn=1;try{mermaid.run({nodes:sec.querySelectorAll('pre.mermaid')});}catch(e){}}}",
      "window.addEventListener('hashchange',show);show();",
      "// 流れ図: vendor/mermaid.min.js → 無ければ CDN の順に読む(図がある資料だけ)",
      "if(document.querySelector('pre.mermaid'))(function load(srcs){if(!srcs.length)return;var s=document.createElement('script');s.src=srcs[0];",
      " s.onload=function(){mermaid.initialize({startOnLoad:false});draw(secs.filter(function(x){return !x.hidden;})[0]);};",
      " s.onerror=function(){s.remove();load(srcs.slice(1));};document.head.appendChild(s);})(['vendor/mermaid.min.js'," + JSON.stringify(MERMAID_CDN) + "]);",
      "})();",
      SEARCH_JS,
      "(" + phoneNav.toString() + ")();",
      "(" + speechViewer.toString() + ")();"
    ].join("\n");
    var head = "<style>\n" + CSS + SPEECH_CSS + PHONE_CSS + "\n</style>\n";
    return "<!DOCTYPE html>\n<html lang=\"ja\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n" +
      "<title>" + esc(index.title || "Docs") + "</title>\n" +
      "<!--\n" +
      "  ===== 目次の設定(すぐ下の doc-index。人が直してよい) =====\n" +
      "  # の行 = Docs 全体の名前、その下の段落 = 表紙の説明。\n" +
      "  ## の行 = Category(### ・#### で下の段)。行の後ろの folder: X の注記は、その Category が受け持つフォルダ。\n" +
      "  - [名前](フォルダ/ファイル.md) = Page。上から書いた順に並ぶ。\n" +
      "  書いていない .md はフォルダの Category の後ろに名前順で足し、無くなった .md は外す(作り直すとき)。\n" +
      "  ここを直したら「EditDocs.bat」で開くか node Document/_DocEditor/doc_render.js Document で作り直す。\n" +
      "  これより下(見た目と中身)は作り直すたびに書き換わる。中身を直すのは各 .md。\n" +
      "-->\n" +
      indexBlock(indexToMd(index, titles)) + "\n" +
      head + "</head>\n<body>\n" + breakLines(nav) + "\n<main>\n" + breakLines(secs.join("\n")) + "\n</main>\n<script>\n" + script + "\n</script>\n</body>\n</html>\n";
  }

  // 見た目(見る画面 index.html に入れる)
  var CSS = "/* Docs の見た目(左に目次、右に説明) */\n* { box-sizing: border-box; }\nhtml, body { margin: 0; height: 100%; }\nbody { font-family: \"Yu Gothic UI\", \"Meiryo\", sans-serif; color: #222; line-height: 1.7; }\n\n#nav { position: fixed; left: 0; top: 0; bottom: 0; width: 300px; overflow-y: auto; background: #f4f6f9; border-right: 1px solid #c9d2df; padding: 14px 12px 40px; font-size: 0.92em; }\n#nav .title { font-weight: bold; font-size: 1.15em; margin: 0 0 10px; }\n#nav .title a { color: #1d3f72; text-decoration: none; }\n#nav h2 { font-size: 1em; background: #2b5797; color: #fff; padding: 3px 8px; margin: 18px 0 6px; border-radius: 3px; }\n#nav details { margin: 2px 0; }\n#nav summary { cursor: pointer; font-weight: bold; padding: 2px 0; }\n#nav ul { list-style: none; margin: 0 0 4px; padding-left: 16px; }\n#nav li { padding: 1px 0; }\n#nav a { color: #1a55a5; text-decoration: none; display: block; padding: 1px 6px; border-radius: 3px; }\n#nav a:hover { background: #e2eaf6; }\n#nav a.now { background: #2b5797; color: #fff; }\n#nav .yet { color: #999; padding: 1px 6px; display: block; }\n#nav .legend { color: #777; font-size: 0.9em; margin-top: 20px; border-top: 1px solid #c9d2df; padding-top: 8px; }\n\nmain { margin-left: 300px; padding: 20px 32px 60px; max-width: 1040px; }\nh1 { font-size: 1.5em; border-bottom: 3px solid #2b5797; padding-bottom: 6px; margin-top: 0; }\nmain h2 { font-size: 1.2em; background: #eef3fa; border-left: 6px solid #2b5797; padding: 4px 10px; margin-top: 36px; }\nh3 { font-size: 1.05em; margin-top: 22px; }\n.sub { color: #555; }\n.alert { border: 2px solid #c0392b; background: #fdecea; padding: 10px 14px; border-radius: 6px; }\n.note { border: 1px solid #b7c7e0; background: #f6f9fd; padding: 8px 12px; border-radius: 6px; }\ntable { border-collapse: collapse; margin: 8px 0; width: 100%; }\nth, td { border: 1px solid #bbb; padding: 4px 8px; text-align: left; vertical-align: top; }\nth { background: #f0f0f0; }\ncode { font-family: Consolas, monospace; background: #f3f3f3; padding: 0 3px; border-radius: 3px; }\nfigure { margin: 12px 0 20px; }\nfigcaption { font-size: 0.9em; color: #555; margin-top: 4px; }\nsvg { max-width: 100%; height: auto; }\nsvg text { font-family: \"Yu Gothic UI\", \"Meiryo\", sans-serif; }\n\n@media print {\n  #nav { display: none; }\n  main { margin-left: 0; padding: 0; max-width: none; }\n  main h2 { break-after: avoid; }\n  figure { break-inside: avoid; }\n}\n\n/* 足した物: ページの中の目次・Mermaid・コード */\n.pagetoc { margin: 6px 0 14px; font-size: 0.92em; }\n.pagetoc a { display: inline-block; margin: 0 10px 4px 0; color: #1a55a5; text-decoration: none; border-bottom: 1px dotted #1a55a5; }\npre { background: #f6f6f6; border: 1px solid #ddd; padding: 8px 10px; overflow-x: auto; border-radius: 4px; }\npre code { background: none; padding: 0; }\npre.mermaid { background: #fff; border: 1px dashed #b7c7e0; text-align: center; }\nmain img { max-width: 100%; }\n\n/* 検索 */\n#doc-search { width: 100%; padding: 5px 8px; margin: 0 0 8px; border: 1px solid #9fb0c8; border-radius: 4px; font: inherit; }\nol.hits { padding-left: 1.4em; }\nol.hits li { margin: 0 0 10px; }\nol.hits .snip { color: #555; font-size: 0.92em; }\nmark { background: #ffe58a; padding: 0 1px; }\n.stale { color: #c0392b; font-size: 0.85em; }\n";

  return {
    CSS: CSS, normPath: normPath, dirOf: dirOf, joinPath: joinPath, relPath: relPath,
    buildViewerHtml: buildViewerHtml,
    parseFrontMatter: parseFrontMatter, joinFrontMatter: joinFrontMatter, markdownToHtml: markdownToHtml,
    navHtml: navHtml, pageMain: pageMain, indexMain: indexMain, pageDocument: pageDocument,
    pageTemplate: pageTemplate, parseIndexMd: parseIndexMd, indexToMd: indexToMd, eachDoc: eachDoc, kindPathOf: kindPathOf, docName: docName, checkIndex: checkIndex, esc: esc, MERMAID_CDN: MERMAID_CDN, syncIndex: syncIndex, docFiles: docFiles, indexMdFromHtml: indexMdFromHtml, INDEX_ID: INDEX_ID,
    statusGroups: statusGroups, isStale: isStale, STATUS_ORDER: STATUS_ORDER
  };
});
