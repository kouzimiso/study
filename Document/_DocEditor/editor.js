// Docs Editor(editor.html を Edge・Chrome で開く。サーバーも Node も要らない)。
//   左 = 全部の Docs の目次(Category > 詳細 Docs)。Category の追加・名前・並べ替え・削除、詳細 Docs の登録・削除。直すとすぐ index.html の中の目次の設定に保存
//   右 = 詳細 Docs(1 つのファイル)。名前と内容を直して保存
// ブラウザがフォルダを直接読み書きする(File System Access API)。中身の正本は各 Docs の .md。目次の並び順と名前は index.html の中(doc-index)に持つ。
// 見る画面はフォルダの index.html 1 つ(目次とレイアウトは HTML、中身は .md から組み立てる)。保存のたびに作り直す。
(function () {
  "use strict";
  var R = window.DocRender;
  var $ = function (id) { return document.getElementById(id); };
  var VIEW_FILE = "index.html";   // 見る画面。目次の設定(並び順・Category の名前)もこの中に持つ

  var state = {
    index: null,
    titles: {},           // 詳細 Docs のファイル → 名前(ファイルの頭の title)
    page: null,           // 開いている詳細 Docs のファイル
    meta: {},             // 開いている Docs の頭の項目(名前以外も消さずに残す)
    metas: {},            // ファイル → 頭の項目(目次の状態の印・絞り込みに使う)
    filter: "",           // 状態で絞る(空 = すべて)
    dirty: false, view: false,
    files: [], mermaid: "", blobs: {}, listNames: {}, missing: {}
  };

  // -------------------------------------------------------------------
  // フォルダの読み書き(選んだフォルダの中だけ)
  // -------------------------------------------------------------------
  var fsys = {
    root: null,
    parts: function (p) {
      var n = R.normPath(p);
      if (!n || n.indexOf("..") === 0) throw new Error("フォルダの外は扱えない: " + p);
      return n.split("/");
    },
    dir: async function (parts, create) {
      var d = fsys.root;
      for (var i = 0; i < parts.length; i++) d = await d.getDirectoryHandle(parts[i], { create: !!create });
      return d;
    },
    file: async function (p, create) {
      var ps = fsys.parts(p), name = ps.pop();
      return (await fsys.dir(ps, create)).getFileHandle(name, { create: !!create });
    },
    read: async function (p) {
      try { return (await (await (await fsys.file(p)).getFile()).text()).replace(/^﻿/, ""); }
      catch (e) { if (e.name === "NotFoundError" || e.name === "TypeMismatchError") return null; throw e; }
    },
    blob: async function (p) { try { return await (await fsys.file(p)).getFile(); } catch (e) { return null; } },
    write: async function (p, text) {
      var w = await (await fsys.file(p, true)).createWritable();   // 書き終わるまで元のファイルは変わらない
      await w.write(text); await w.close();
    },
    remove: async function (p) {
      var ps = fsys.parts(p), name = ps.pop();
      try { await (await fsys.dir(ps)).removeEntry(name); } catch (e) { if (e.name !== "NotFoundError") throw e; }
    },
    list: async function () {
      var out = [];
      async function walk(d, rel) {
        for await (var e of d.values()) {
          if (e.name.charAt(0) === ".") continue;
          var r = rel ? rel + "/" + e.name : e.name;
          if (e.kind === "directory") await walk(e, r); else out.push(r);
        }
      }
      await walk(fsys.root, "");
      return out.sort();
    }
  };

  // EditDocs.bat から開いたとき(doc_serve.ps1 が bat のある所を開いて待っている): 読み書きはその HTTP の API で
  async function httpOk(r) { if (!r.ok) throw new Error(await r.text()); return r; }
  function fileUrl(p) { return "/api/file?p=" + encodeURIComponent(fsys.parts(p).join("/")); }
  var httpFs = {
    read: async function (p) { var r = await fetch(fileUrl(p)); if (r.status === 404) return null; return (await (await httpOk(r)).text()).replace(/^\uFEFF/, ""); },
    blob: async function (p) { var r = await fetch(fileUrl(p)); return r.ok ? r.blob() : null; },
    write: async function (p, text) { await httpOk(await fetch(fileUrl(p), { method: "PUT", body: text })); },
    remove: async function (p) { await httpOk(await fetch(fileUrl(p), { method: "DELETE" })); },
    list: async function () { return ((await (await httpOk(await fetch("/api/list"))).json()).files || []).sort(); }
  };

  // 前回のフォルダを覚える(ブラウザの中の IndexedDB)
  var memo = {
    db: function () {
      return new Promise(function (ok, ng) {
        var q = indexedDB.open("DocEditor", 1);
        q.onupgradeneeded = function () { q.result.createObjectStore("h"); };
        q.onsuccess = function () { ok(q.result); }; q.onerror = function () { ng(q.error); };
      });
    },
    put: function (h) { return memo.db().then(function (db) { return new Promise(function (ok) { var t = db.transaction("h", "readwrite"); t.objectStore("h").put(h, "last"); t.oncomplete = ok; t.onerror = ok; }); }).catch(function () {}); },
    get: function () { return memo.db().then(function (db) { return new Promise(function (ok) { var q = db.transaction("h").objectStore("h").get("last"); q.onsuccess = function () { ok(q.result || null); }; q.onerror = function () { ok(null); }; }); }).catch(function () { return null; }); }
  };

  function status(msg, bad) { var s = $("status"); s.textContent = msg; s.style.color = bad ? "#c0392b" : "#444"; }
  function fail(e) { status("うまくいかなかった: " + (e && e.message || e), true); }

  async function openFolder(h) {
    if (h.http) Object.assign(fsys, httpFs);   // bat から開いた: 許可は要らない
    else if (h.queryPermission && (await h.queryPermission({ mode: "readwrite" })) !== "granted" &&
        (await h.requestPermission({ mode: "readwrite" })) !== "granted") { status("書き込みが許可されなかった", true); return; }
    fsys.root = h;
    if (!h.http) memo.put(h);
    var t = R.indexMdFromHtml(await fsys.read(VIEW_FILE));
    var parsed = t ? R.parseIndexMd(t) : { index: { title: h.name || "Docs", intro: "", kinds: [] }, names: {} };
    state.index = parsed.index; state.listNames = parsed.names; state.titles = {}; state.missing = {};
    state.page = null; state.dirty = false; state.blobs = {};
    document.body.classList.add("opened");
    await loadFiles();
    var sync = syncWithFolders();
    await loadTitles();
    showDoc(false); renderTree();
    if (!t || sync) await saveIndex(sync || "目次を作った");
    status("フォルダ: " + h.name + (sync ? "(" + sync + ")" : "") +
      (state.mermaid ? "" : "　/ 流れ図はネットから Mermaid を読んで絵にする(ネット無しで使うなら vendor/mermaid.min.js を置く)"));
  }
  async function pickFolder() {
    if (!window.showDirectoryPicker) { status("このブラウザではフォルダを直接直せない。Edge か Chrome で開く(読むだけなら index.html をどのブラウザでも)", true); return; }
    try { await openFolder(await window.showDirectoryPicker({ id: "docEditor", mode: "readwrite" })); }
    catch (e) { if (e.name !== "AbortError") fail(e); }
  }
  async function loadFiles() {
    state.files = await fsys.list();
    if (!state.mermaid && state.files.indexOf("vendor/mermaid.min.js") >= 0) state.mermaid = (await fsys.read("vendor/mermaid.min.js")) || "";
  }
  // 目次をフォルダの作りに合わせる(書いていない資料・フォルダは後ろに名前順。無くなった資料は外す)。変わったら説明を返す
  function syncWithFolders() {
    var r = R.syncIndex(state.index, state.files);
    state.index = r.index;
    if (!r.added.length && !r.removed.length) return "";
    return "目次をフォルダに合わせた: 足した " + r.added.length + "・外した " + r.removed.length;
  }
  async function loadTitles() {
    var pages = []; R.eachDoc(state.index, function (p) { pages.push(p); });
    for (var i = 0; i < pages.length; i++) {
      var t = await fsys.read(pages[i]);
      state.missing[pages[i]] = t == null;
      state.metas[pages[i]] = t != null ? R.parseFrontMatter(t).meta : {};
      state.titles[pages[i]] = state.metas[pages[i]].title || state.listNames[pages[i]] || "";
    }
    fillStatusFilter();
  }
  // 状態の絞り込み: 今ある状態だけ並べる(状態を持つ Page が無ければ出さない)
  function fillStatusFilter() {
    var all = Object.keys(state.metas), groups = R.statusGroups(all, state.metas), sel = $("statusFilter");
    sel.innerHTML = ""; sel.style.display = groups.length ? "" : "none";
    sel.appendChild(el("option", { value: "" }, "すべての状態"));
    groups.forEach(function (g) { sel.appendChild(el("option", { value: g.status }, g.status + " " + g.pages.length)); });
    var stale = all.filter(function (p) { return R.isStale(state.metas[p]); }).length;
    if (stale) sel.appendChild(el("option", { value: "stale" }, "止まっている? " + stale));
    if (state.filter && !Array.prototype.some.call(sel.options, function (o) { return o.value === state.filter; })) state.filter = "";
    sel.value = state.filter;
  }
  function filtered(page) {
    var m = state.metas[page] || {};
    return !state.filter || (state.filter === "stale" ? R.isStale(m) : m["状態"] === state.filter);
  }

  // -------------------------------------------------------------------
  // 目次の保存(直すたびにすぐ。Docs の名前もファイルの title から書き直す)と、見る画面 index.html の作り直し
  // -------------------------------------------------------------------
  async function saveIndex(msg) {
    await buildViewer();   // 目次の設定は index.html の中に入る
    renderTree();
    status((msg || "目次を保存した") + "(index.html を作り直した)");
  }
  // index.html = 目次とレイアウトの HTML に、各 Docs の .md の中身を組み立てて入れた 1 ファイル(ダブルクリックで見られる)
  async function buildViewer() {
    var docs = {}, pages = [];
    R.eachDoc(state.index, function (p) { pages.push(p); });
    for (var i = 0; i < pages.length; i++) { var t = await fsys.read(pages[i]); if (t != null) docs[pages[i]] = t; }
    await fsys.write("index.html", R.buildViewerHtml(state.index, docs));
  }

  // -------------------------------------------------------------------
  // 左: 目次
  // -------------------------------------------------------------------
  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    for (var k in (attrs || {})) { if (k === "class") e.className = attrs[k]; else if (k.slice(0, 2) === "on") e[k] = attrs[k]; else e.setAttribute(k, attrs[k]); }
    if (text != null) e.textContent = text;
    return e;
  }
  function mini(label, title, fn) { var b = el("button", { "class": "mini", title: title }, label); b.onclick = function (ev) { ev.stopPropagation(); fn(); }; return b; }
  function moveIn(arr, i, d) { var j = i + d; if (j < 0 || j >= arr.length) return false; var t = arr[i]; arr[i] = arr[j]; arr[j] = t; return true; }
  function act(fn) { return function () { Promise.resolve().then(fn).catch(fail); }; }

  function renderTree() {
    $("idxTitle").textContent = state.index.title || "Docs";
    var tree = $("tree"); tree.innerHTML = "";
    (function kinds(list, box) {
      list.forEach(function (k, i) {
        k.docs = k.docs || []; k.kinds = k.kinds || [];
        var kd = el("div", { "class": "kind" });
        var row = el("div", { "class": "row" });
        row.appendChild(el("span", { "class": "t" }, k.name));
        var ops = el("span", { "class": "ops" });
        ops.appendChild(mini("+ Page", "この Category に Page を登録する(新しく作る・目次に無いファイルを選ぶ)", act(function () { return addDoc(k); })));
        ops.appendChild(mini("+ Category", "この下に Category を足す", act(function () {
          var v = prompt("「" + k.name + "」の下に足す Category の名前", ""); if (!v || !v.trim()) return;
          k.kinds.push({ name: v.trim(), docs: [], kinds: [] }); return saveIndex("Category を足した: " + v.trim());
        })));
        ops.appendChild(mini("名前", "Category の名前を変える", act(function () {
          var v = prompt("Category の名前", k.name); if (!v || !v.trim() || v.trim() === k.name) return;
          k.name = v.trim(); return saveIndex("Category の名前を変えた");
        })));
        ops.appendChild(mini("↑", "上へ", act(function () { if (moveIn(list, i, -1)) return saveIndex("並べ替えた"); })));
        ops.appendChild(mini("↓", "下へ", act(function () { if (moveIn(list, i, 1)) return saveIndex("並べ替えた"); })));
        ops.appendChild(mini("削除", "Category を消す(中の Page のファイルは残り、フォルダの Category の後ろへ並び直す)", act(function () {
          var n = 0; R.eachDoc({ kinds: [k] }, function () { n++; });
          if (!confirm("Category「" + k.name + "」を消しますか？" + (n ? "\n中の Page " + n + " 件のファイルは残り、フォルダの Category の後ろへ名前順で並び直します。" : ""))) return;
          var inside = false; R.eachDoc({ kinds: [k] }, function (p) { if (p === state.page) inside = true; });
          if (inside) showDoc(false);
          list.splice(i, 1); syncWithFolders(); return saveIndex("Category を消した: " + k.name);
        })));
        row.appendChild(ops);
        kd.appendChild(row);
        var dd = el("div", { "class": "docs" });
        k.docs.forEach(function (page, di) {
          if (!filtered(page)) return;
          var r = el("div", { "class": "row" + (page === state.page ? " sel" : "") });
          var t = el("span", { "class": "t", title: page }, R.docName(page, state.titles) + (state.missing[page] ? "(ファイルが無い)" : ""));
          t.onclick = function () { openDoc(page).catch(fail); };
          r.appendChild(t);
          var pm = state.metas[page] || {};
          if (pm["状態"]) r.appendChild(el("span", { "class": "st " + pm["状態"] + (R.isStale(pm) ? " stale" : ""), title: (pm["次"] ? "次: " + pm["次"] + "\n" : "") + (pm["更新"] ? "更新: " + pm["更新"] : "") }, R.isStale(pm) ? pm["状態"] + "・止まっている?" : pm["状態"]));
          var o = el("span", { "class": "ops" });
          o.appendChild(mini("↑", "上へ", act(function () { if (moveIn(k.docs, di, -1)) return saveIndex("並べ替えた"); })));
          o.appendChild(mini("↓", "下へ", act(function () { if (moveIn(k.docs, di, 1)) return saveIndex("並べ替えた"); })));
          o.appendChild(mini("削除", "この Page のファイルを消す", function () { delDoc(k, di); }));
          r.appendChild(o);
          dd.appendChild(r);
        });
        if (!k.docs.length && !k.kinds.length) dd.appendChild(el("div", { "class": "empty-kind" }, "(Page なし)"));
        kd.appendChild(dd);
        kinds(k.kinds, kd);
        box.appendChild(kd);
      });
    })(state.index.kinds, tree);
  }

  function dialog(title, build, buttons) {
    var box = $("dlgBox"); box.innerHTML = "";
    box.appendChild(el("h3", null, title));
    build(box);
    var btns = el("div", { "class": "btns" });
    (buttons || []).forEach(function (b) { btns.appendChild(el("button", { "class": b.main ? "main" : "", onclick: function () { close(); b.fn(); } }, b.label)); });
    btns.appendChild(el("button", { onclick: close }, buttons ? "やめる" : "閉じる"));
    box.appendChild(btns);
    $("dlg").style.display = "flex";
    function close() { $("dlg").style.display = "none"; }
    var first = box.querySelector("input"); if (first) setTimeout(function () { first.focus(); }, 0);
  }

  function folderOf(k) {   // 新しい Docs を置くフォルダ = 一番上の Category の folder(無ければ Category の名前)
    var top = null;
    state.index.kinds.forEach(function (t) { (function f(x) { if (x === k) top = t; (x.kinds || []).forEach(f); })(t); });
    top = top || k;
    return (top.folder || top.name || "Docs").replace(/[\\/:*?"<>|]+/g, "_").replace(/\s+/g, "");
  }
  function addDoc(k) {
    if (!confirmLeave()) return;
    var used = {}; R.eachDoc(state.index, function (p) { used[p] = true; });
    var free = state.files.filter(function (f) { return /\.md$/i.test(f) && !used[f] && !/^vendor\//.test(f); });
    var input;
    dialog("「" + k.name + "」に Page を登録", function (box) {
      box.appendChild(el("div", null, "新しく作る Page の名前:"));
      input = el("input", { type: "text", placeholder: "例 複数 PC で分け合う" });
      input.onkeydown = function (ev) { if (ev.key === "Enter") { $("dlg").style.display = "none"; create(); } };
      box.appendChild(input);
      box.appendChild(el("p", { "class": "hint" }, "ファイルは " + folderOf(k) + "/<名前>.md に作る(中身は章立てのひな形)。"));
      if (free.length) {
        box.appendChild(el("div", { style: "margin-top:12px" }, "または、目次に無いファイルを登録:"));
        var ul = el("ul");
        free.forEach(function (f) {
          var a = el("a", { href: "#" }, f), li = el("li");
          a.onclick = function (ev) { ev.preventDefault(); $("dlg").style.display = "none"; register(f).catch(fail); };
          li.appendChild(a); ul.appendChild(li);
        });
        box.appendChild(ul);
      }
    }, [{ label: "作る", main: true, fn: function () { create(); } }]);
    function create() {
      var name = (input.value || "").trim(); if (!name) return;
      var page = folderOf(k) + "/" + name.replace(/[\\/:*?"<>|]+/g, "_").replace(/\s+/g, "") + ".md";
      (async function () {
        if (state.files.indexOf(page) >= 0) { if (!confirm(page + " はもうある。それを登録しますか？")) return; }
        else await fsys.write(page, R.pageTemplate(name));
        await register(page);
      })().catch(fail);
    }
    async function register(page) {
      k.docs.push(page);
      await loadFiles();
      var t = await fsys.read(page); state.missing[page] = t == null; state.titles[page] = (t != null && R.parseFrontMatter(t).meta.title) || state.listNames[page] || "";
      await saveIndex("Page を登録した: " + R.docName(page, state.titles));
      await openDoc(page, true);
    }
  }
  function delDoc(k, di) {
    var page = k.docs[di], name = R.docName(page, state.titles);
    // 目次はフォルダから作るので、目次から外すだけではできない(次に開くと戻る)。消すか、"_" で始まるフォルダへ移す
    dialog("Page「" + name + "」を消す", function (box) {
      box.appendChild(el("p", null, "ファイル: " + page));
      box.appendChild(el("p", { "class": "hint" }, "目次はフォルダから作るので、目次に出さないときはファイルを消す(git で管理していれば戻せる)。残したいときは \"_\" で始まるフォルダ(例 _old)へ VS Code などで移す。"));
    }, [
      { label: "ファイルを消す", fn: act(function () { if (confirm(page + " を消します。よいですか？")) return removeDoc(); }) }
    ]);
    async function removeDoc() {
      k.docs.splice(di, 1);
      if (page === state.page) { state.dirty = false; showDoc(false); }
      await fsys.remove(page);
      await loadFiles();
      syncWithFolders();
      await saveIndex("Page を消した: " + name);
    }
  }

  // -------------------------------------------------------------------
  // 右: 詳細 Docs(名前と内容)
  // -------------------------------------------------------------------
  function confirmLeave() { return !state.dirty || confirm("Page の直しを保存していません。捨てますか？"); }
  function showDoc(on) {
    ["docHead", "body", "tools", "preview"].forEach(function (id) { $(id).style.display = "none"; });
    $("welcome").style.display = on ? "none" : "";
    if (!on) { state.page = null; state.dirty = false; markDirty(); renderTreeSafe(); return; }
    $("docHead").style.display = "flex";
    setView(state.view);
  }
  function renderTreeSafe() { if (state.index) renderTree(); }
  function setView(v) {
    state.view = v;
    $("tabEdit").classList.toggle("on", !v); $("tabView").classList.toggle("on", v);
    $("body").style.display = v ? "none" : ""; $("tools").style.display = v ? "none" : "flex";
    $("preview").style.display = v ? "" : "none";
    if (v) preview();
  }
  function markDirty() { $("btnSave").classList.toggle("dirty", state.dirty); }

  async function openDoc(page, force) {
    if (!force && page !== state.page && !confirmLeave()) return;
    var text = await fsys.read(page);
    if (text == null) { status("ファイルが無い: " + page + "(目次から外すか、ファイルを戻す)", true); return; }
    var fm = R.parseFrontMatter(text);
    state.page = page; state.meta = fm.meta; state.dirty = false;
    $("docName").value = fm.meta.title || "";
    showMeta(fm.meta);
    $("body").value = fm.body;
    $("docPath").textContent = R.kindPathOf(state.index, page).join(" ＞ ");
    $("docPath").title = page;
    showDoc(true); markDirty(); renderTree();
    status("開いた: " + page);
  }
  // 頭の項目の欄(状態・話題・次・正本・期限。更新は見るだけ)
  var META_KEYS = ["話題", "次", "正本", "期限"];
  function showMeta(meta) {
    var sel = $("mStatus"), cur = meta["状態"] || "";
    sel.innerHTML = "";
    [""].concat(R.STATUS_ORDER, cur && R.STATUS_ORDER.indexOf(cur) < 0 ? [cur] : []).forEach(function (v) { sel.appendChild(el("option", { value: v }, v || "(無し)")); });
    sel.value = cur;
    META_KEYS.forEach(function (k) { $("m" + k).value = meta[k] || ""; });
    $("m更新").textContent = meta["更新"] ? "更新 " + meta["更新"] : "";
  }
  function readMeta(meta) {   // 欄の値を頭の項目へ。空は消す。状態のある Page は 更新 を今日にする
    var out = Object.assign({}, meta), v = $("mStatus").value;
    if (v) out["状態"] = v; else delete out["状態"];
    META_KEYS.forEach(function (k) { var x = $("m" + k).value.trim(); if (x) out[k] = x; else delete out[k]; });
    if (out["状態"] || out["更新"]) { var d = new Date(); out["更新"] = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
    return out;
  }
  async function saveDoc() {
    if (!state.page) return;
    var meta = Object.assign(readMeta(state.meta), { title: $("docName").value.trim() });
    var keys = ["title", "状態", "話題", "正本", "次", "期限", "更新"];   // 頭の項目の並び(残りは後ろ)
    await fsys.write(state.page, R.joinFrontMatter(meta, $("body").value, keys));
    state.meta = meta; state.metas[state.page] = meta; state.titles[state.page] = meta.title; state.dirty = false; markDirty();
    showMeta(meta); fillStatusFilter();
    await loadFiles();
    await buildViewer();   // 目次の中の名前もそろえる
    renderTree();
    status("保存した: " + state.page + "(index.html も作り直した)");
  }
  function onEdit() { if (!state.dirty) { state.dirty = true; markDirty(); } }

  var timer = null;
  function preview() { clearTimeout(timer); timer = setTimeout(function () { previewNow().catch(fail); }, 150); }
  async function blobUrl(p) {
    if (state.blobs[p] !== undefined) return state.blobs[p];
    var b = await fsys.blob(p);
    return (state.blobs[p] = b ? URL.createObjectURL(b) : "");
  }
  async function previewNow() {
    if (!state.page) return;
    var dir = R.dirOf(state.page), body = $("body").value, urls = {}, re = /!\[[^\]]*\]\(([^)\s]+)/g, m;
    while ((m = re.exec(body))) { var j = R.joinPath(dir, m[1]); if (j.indexOf("../") !== 0) urls[m[1]] = await blobUrl(j); }
    var head = "<style>" + R.CSS + "\nmain{margin-left:0 !important;padding:16px 24px 40px}</style>" +
      (state.mermaid ? "<script>" + state.mermaid + "</scr" + "ipt>" : '<script src="' + R.MERMAID_CDN + '"></scr' + "ipt>") +   // vendor に無ければ CDN
      "<script>if(window.mermaid)mermaid.initialize({startOnLoad:true});</scr" + "ipt>" + '<base target="_blank">';
    var main = R.pageMain({ title: $("docName").value }, body, { fallbackTitle: state.page, kindPath: R.kindPathOf(state.index, state.page),
      mdLink: function (p) { return "about:blank#" + p; }, assetLink: function (p) { return urls[p] || p; } });
    $("preview").srcdoc = R.pageDocument("見た目", "", "", main, head);
  }

  // 書く手助け
  var SNIPPETS = {
    h2: "## 見出し",
    table: "| 項目 | 意味 | 例 |\n|---|---|---|\n|  |  |  |",
    note: "::: note ひとことで:\n{sel}\n:::",
    flow: "```mermaid\nflowchart LR\n  A[始め] --> B{条件}\n  B -->|はい| C[動く]\n  B -->|いいえ| D[止める]\n```",
    seq: "```mermaid\nsequenceDiagram\n  participant A as PC A\n  participant B as PC B\n  A->>B: 読む\n  B-->>A: 進み具合\n```"
  };
  function insert(text) {
    var ta = $("body"), s = ta.selectionStart, e = ta.selectionEnd;
    var before = ta.value.slice(0, s), sel = ta.value.slice(s, e);
    var nl = before && !/\n\n$/.test(before) ? (/\n$/.test(before) ? "\n" : "\n\n") : "";
    ta.setRangeText(nl + text.replace("{sel}", sel) + "\n", s, e, "end");
    ta.focus(); onEdit();
  }
  function pickFile(filter, title, fn) {
    var list = state.files.filter(filter);
    dialog(title, function (box) {
      if (!list.length) box.appendChild(el("p", null, "候補がありません(フォルダに置いてから選ぶ)。"));
      var ul = el("ul");
      list.forEach(function (f) {
        var li = el("li"), a = el("a", { href: "#" }, f);
        a.onclick = function (ev) { ev.preventDefault(); $("dlg").style.display = "none"; fn(f); };
        li.appendChild(a); ul.appendChild(li);
      });
      box.appendChild(ul);
    });
  }
  function onTool(kind) {
    if (SNIPPETS[kind]) return insert(SNIPPETS[kind]);
    if (kind === "img") return pickFile(function (f) { return /\.(svg|png|jpe?g|gif)$/i.test(f); }, "絵を選ぶ(draw.io の .drawio.svg もそのまま出る)",
      function (f) { insert("![" + f.replace(/^.*\//, "").replace(/\.(drawio\.)?\w+$/, "") + "](" + R.relPath(state.page, f) + ")\n図: 説明"); });
    if (kind === "link") {
      var docs = []; R.eachDoc(state.index, function (p) { if (p !== state.page) docs.push(p); });
      return pickFile(function (f) { return docs.indexOf(f) >= 0; }, "リンクする Page を選ぶ",
        function (f) { insert("[" + R.docName(f, state.titles) + "](" + R.relPath(state.page, f) + ")"); });
    }
  }

  // 点検で流れ図を確かめるため、この画面にも Mermaid を読む(vendor があればそれ、無ければ CDN)。読めなければ null
  function loadMermaid() {
    if (window.mermaid) return Promise.resolve(window.mermaid);
    return new Promise(function (ok) {
      var s = document.createElement("script");
      if (state.mermaid) s.textContent = state.mermaid; else s.src = R.MERMAID_CDN;
      s.onload = function () { ok(window.mermaid || null); }; s.onerror = function () { ok(null); };
      document.head.appendChild(s);
      if (state.mermaid) ok(window.mermaid || null);
    }).then(function (m) { if (m) m.initialize({ startOnLoad: false }); return m; });
  }

  async function check() {
    var has = {}; state.files.forEach(function (f) { has[f] = true; });
    var mm = await loadMermaid(), charts = 0;
    var problems = R.checkIndex(state.index, function (p) { return !!has[R.normPath(p)]; }), outside = 0;
    var mds = state.files.filter(function (f) { return /\.md$/i.test(f); });
    for (var i = 0; i < mds.length; i++) {
      var f = mds[i], raw = (await fsys.read(f)) || "", fm, fre = /^```mermaid[^\n]*\n([\s\S]*?)^```/gm;
      while (mm && (fm = fre.exec(raw))) {   // 流れ図が描けるか(書き方の誤り)
        charts++;
        try { await mm.parse(fm[1]); }
        catch (e) { problems.push({ kind: "流れ図の誤り", where: f, page: raw.slice(0, fm.index).split("\n").length + " 行目: " + String(e && e.message || e).split("\n")[0].slice(0, 120) }); }
      }
      var t = raw.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, ""), re = /!?\[[^\]]*\]\(([^)\s]+)/g, m;
      while ((m = re.exec(t))) {
        var href = m[1].split("#")[0];
        if (!href || /^[a-z]+:/i.test(href) || href.charAt(0) === "/") continue;
        var j = R.joinPath(R.dirOf(f), decodeURI(href));
        if (j.indexOf("../") === 0) { outside++; continue; }
        if (!has[j]) problems.push({ kind: "リンク切れ", where: f, page: href });
      }
    }
    var used = {}; R.eachDoc(state.index, function (p) { used[p] = true; });
    var free = mds.filter(function (f) { return !used[f] && !/^vendor\//.test(f); });
    dialog(problems.length ? "点検: " + problems.length + " 件の NG" : "点検: OK", function (box) {
      var ul = el("ul");
      problems.forEach(function (p) { ul.appendChild(el("li", null, p.kind + ": " + p.where + (p.page ? " (" + p.page + ")" : ""))); });
      box.appendChild(ul);
      if (free.length) box.appendChild(el("p", { "class": "hint" }, "目次に無いファイル " + free.length + " 件: " + free.join("、") + "(Category の「+ Page」で登録できる)"));
      if (outside) box.appendChild(el("p", { "class": "hint" }, "フォルダの外へのリンク " + outside + " 件はここでは確かめられない。"));
      box.appendChild(el("p", { "class": "hint" }, mm ? "流れ図 " + charts + " 個を Mermaid で読んで確かめた。" : "Mermaid を読めなかったので流れ図は確かめていない(ネットか vendor/mermaid.min.js が要る)。"));
      box.appendChild(el("p", { "class": "hint" }, "資料に書いたファイル名・関数名がコードに今もあるかは、RunToolsAI の DocCheck で確かめる。"));
    });
  }

  // -------------------------------------------------------------------
  // 始め
  // -------------------------------------------------------------------
  $("btnPick").onclick = pickFolder;
  $("btnCheck").onclick = function () { check().catch(fail); };
  $("btnBuild").onclick = function () {   // .md を VS Code などで直したあとに押す
    (state.dirty ? saveDoc() : Promise.resolve()).then(loadFiles).then(function () { state.syncMsg = syncWithFolders(); }).then(loadTitles)
      .then(function () { return saveIndex(state.syncMsg || "フォルダと資料を読み直した"); }).catch(fail);
  };
  $("btnAddKind").onclick = act(function () {
    var v = prompt("Category の名前", ""); if (!v || !v.trim()) return;
    state.index.kinds.push({ name: v.trim(), docs: [], kinds: [] }); return saveIndex("Category を足した: " + v.trim());
  });
  $("btnRenameAll").onclick = act(function () {
    var v = prompt("Docs 全体の名前", state.index.title || ""); if (!v || !v.trim()) return;
    state.index.title = v.trim(); return saveIndex("名前を変えた");
  });
  $("btnSave").onclick = function () { saveDoc().catch(fail); };
  $("tabEdit").onclick = function () { setView(false); };
  $("tabView").onclick = function () { setView(true); };
  $("docName").oninput = onEdit;
  ["mStatus", "m話題", "m次", "m正本", "m期限"].forEach(function (id) { $(id).oninput = onEdit; $(id).onchange = onEdit; });
  $("statusFilter").onchange = function () { state.filter = this.value; renderTree(); };
  $("body").oninput = onEdit;
  $("body").onkeydown = function (ev) {
    if (ev.key === "Tab") { ev.preventDefault(); this.setRangeText("  ", this.selectionStart, this.selectionEnd, "end"); onEdit(); }
  };
  Array.prototype.forEach.call(document.querySelectorAll("#tools [data-ins]"), function (b) { b.onclick = function () { onTool(b.getAttribute("data-ins")); }; });
  document.addEventListener("keydown", function (ev) {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === "s") { ev.preventDefault(); if (state.page && state.dirty) saveDoc().catch(fail); }
  });
  window.addEventListener("beforeunload", function (ev) { if (state.dirty) { ev.preventDefault(); ev.returnValue = ""; } });
  if (/^https?:$/.test(location.protocol)) {   // EditDocs.bat から開いた: bat のある所をすぐ開く
    document.body.classList.add("served");
    fetch("/api/info").then(function (r) { return r.json(); }).then(function (info) {
      return openFolder({ http: true, name: info.name });
    }).catch(fail);
  }
  memo.get().then(function (h) {
    if (document.body.classList.contains("served")) return;
    if (!h) return;
    var b = $("btnLast");
    b.textContent = "前回のフォルダ「" + h.name + "」"; b.style.display = "";
    b.onclick = function () { openFolder(h).catch(fail); };
  });
  if (!document.body.classList.contains("served")) status(window.showDirectoryPicker ? "「フォルダを開く」で Docs のフォルダ(index.html のある所)を選ぶ"
    : "このブラウザではフォルダを直接直せない。Edge か Chrome で開く(読むだけなら index.html をどのブラウザでも)", !window.showDirectoryPicker);
  window.DocEditorTest = { openFolder: openFolder, state: state, fsys: fsys };   // 確かめ用
})();
