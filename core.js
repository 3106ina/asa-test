// 朝の英単語テスト：受験者用・管理者用で共通の処理
// - 単語データ（words.js）の読み込み、答えの判定、ヒント
// - 覚え具合の計算、出題の選び方、範囲の自動拡大
// - 記録用リポジトリ（GitHub・非公開）との読み書き
(function () {
  "use strict";
  const DATA_REPO = "3106ina/asa-test-data";
  const API = "https://api.github.com/repos/" + DATA_REPO + "/contents/";
  const LIST_ID = window.LIST_ID || "default";
  const BASE_CFG = Object.assign({ start: 1, end: 100, newCount: 7, reviewCount: 3, hint: "first-len", autoExpand: true, expandStep: 50, tries: 1, prize: 100, pass: 10 }, window.SETTINGS || {});
  delete BASE_CFG.version;

  const WORDS = (Array.isArray(window.WORDS) ? window.WORDS : [])
    .filter(w => w && Number.isFinite(Number(w.no)) && w.en)
    .map(w => ({ no: Number(w.no), en: String(w.en), ja: String(w.ja || "") }))
    .sort((a, b) => a.no - b.no);
  const byNo = new Map(WORDS.map(w => [w.no, w]));

  // ---------- small helpers ----------
  const pad = (n, w) => String(n).padStart(w, "0");
  function todayStr(d) { d = d || new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1, 2) + "-" + pad(d.getDate(), 2); }
  function jaDate(s) { const [y, m, d] = s.split("-").map(Number); const dt = new Date(y, m - 1, d); return m + "月" + d + "日（" + "日月火水木金土"[dt.getDay()] + "）"; }
  function daysBetween(a, b) { const p = s => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); }; return Math.round((p(b) - p(a)) / 86400000); }
  function rng(seedStr) { let h1 = 1779033703 ^ seedStr.length; for (let i = 0; i < seedStr.length; i++) { h1 = Math.imul(h1 ^ seedStr.charCodeAt(i), 3432918353); h1 = (h1 << 13) | (h1 >>> 19); } let a = h1 >>> 0; return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function shuffle(arr, r) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === "class") e.className = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else if (k === "text") e.textContent = v;
      else e.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat()) { if (c == null || c === false) continue; e.append(c.nodeType ? c : document.createTextNode(String(c))); }
    return e;
  }

  // ---------- answers ----------
  function norm(s) { return String(s || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/[〜～]/g, "~").replace(/\s+/g, " ").replace(/[.。]+$/, "").trim(); }
  function accepted(en) {
    const out = new Set();
    for (const alt of String(en).split("/")) { out.add(norm(alt.replace(/\([^)]*\)/g, " "))); out.add(norm(alt.replace(/[()]/g, ""))); }
    out.delete(""); return out;
  }
  function isCorrect(en, answer) { return accepted(en).has(norm(answer)); }
  function hintText(en, mode) {
    const w = norm(String(en).split("/")[0].replace(/\([^)]*\)/g, " "));
    if (mode === "none" || !w) return "";
    const letters = w.replace(/[^a-z]/g, "").length;
    if (mode === "first") return w[0] + " …";
    let first = true;
    const shown = w.split(" ").map(word => word.split("").map(ch => { if (/[a-z]/.test(ch)) { const t = first ? ch : "_"; first = false; return t; } return ch; }).join(" ")).join("   ");
    return shown + "（" + letters + "文字）";
  }

  // ---------- learning state ----------
  // result: {d: date, k: "daily"|"practice", f: finishedAt ISO, s: score, t: total, i: [[no, ok 1/0, answer, "n"|"r"]]}
  function buildStats(results) {
    const m = new Map();
    const rs = results.slice().sort((a, b) => String(a.f).localeCompare(String(b.f)));
    for (const r of rs) for (const it of (r.i || [])) {
      const no = it[0], ok = !!it[1];
      let s = m.get(no);
      if (!s) { s = { asked: 0, wrong: 0, streak: 0, last: null, lastOk: false, everWrong: false }; m.set(no, s); }
      s.asked++;
      if (ok) s.streak++; else { s.wrong++; s.streak = 0; s.everWrong = true; }
      s.last = r.d; s.lastOk = ok;
    }
    return m;
  }
  function mastered(s) { return !!s && (s.streak >= 3 || (!s.everWrong && s.streak >= 2)); }
  function interval(s) { if (!s.lastOk) return 1; if (!s.everWrong) return 7; return [1, 3, 7, 14][Math.min(s.streak, 3)]; }
  function isDue(s, today) { return !!s && !mastered(s) && s.last && daysBetween(s.last, today) >= interval(s); }

  function pickQuestions(cfg, results, seed) {
    const c = cfg, today = todayStr(), st = buildStats(results), r = rng(seed);
    const limit = c.newCount + c.reviewCount;
    const taken = new Set(), picked = [];
    const take = (w, type) => { if (picked.length >= limit || taken.has(w.no)) return; taken.add(w.no); picked.push({ no: w.no, en: w.en, ja: w.ja, type }); };
    const inRange = WORDS.filter(w => w.no >= c.start && w.no <= c.end);
    const before = WORDS.filter(w => w.no < c.start);
    const fresh = inRange.filter(w => !st.get(w.no));
    const learning = inRange.filter(w => { const s = st.get(w.no); return s && !mastered(s); })
      .sort((a, b) => { const x = st.get(a.no), y = st.get(b.no); return (x.lastOk - y.lastOk) || (x.streak - y.streak) || String(x.last).localeCompare(String(y.last)) || (a.no - b.no); });
    let n = 0;
    for (const w of fresh) { if (n >= c.newCount) break; take(w, "range"); n++; }
    for (const w of learning) { if (n >= c.newCount) break; if (!taken.has(w.no)) { take(w, "range"); n++; } }
    const due = WORDS.filter(w => !taken.has(w.no) && isDue(st.get(w.no), today))
      .sort((a, b) => { const x = st.get(a.no), y = st.get(b.no); return (x.lastOk - y.lastOk) || (y.wrong - x.wrong) || String(x.last).localeCompare(String(y.last)); });
    for (const w of due) take(w, "review");
    for (const w of learning) take(w, "review");
    const asked = WORDS.filter(w => st.get(w.no) && !taken.has(w.no) && w.no <= c.end).sort((a, b) => String(st.get(a.no).last).localeCompare(String(st.get(b.no).last)));
    for (const w of asked) take(w, "review");
    for (const w of shuffle(before.filter(w => !st.get(w.no)), r)) take(w, "review");
    for (const w of fresh) take(w, "range");
    for (const w of shuffle(inRange, r)) take(w, "range");
    if (!picked.length) for (const w of shuffle(WORDS, r)) take(w, "review");
    return shuffle(picked, r);
  }

  function expandCheck(cfg, results) {
    const c = cfg, st = buildStats(results);
    const inRange = WORDS.filter(w => w.no >= c.start && w.no <= c.end);
    if (!inRange.length) return { ready: false, blocked: false, ratio: 0 };
    const allAsked = inRange.every(w => st.get(w.no));
    const ratio = inRange.filter(w => mastered(st.get(w.no))).length / inRange.length;
    const maxNo = WORDS.length ? WORDS[WORDS.length - 1].no : 0;
    // 「広げどき」の判定（範囲は管理者が広げる。ここでは知らせるだけ）
    const ready = allAsked && ratio >= 0.8;
    return { ready: ready && maxNo > c.end, blocked: ready && maxNo <= c.end, ratio, newEnd: Math.min(c.end + (c.expandStep || 50), maxNo) };
  }

  // ---------- GitHub data repo ----------
  function b64encode(str) { const bytes = new TextEncoder().encode(str); let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(bin); }
  function b64decode(b64) { const bin = atob(String(b64).replace(/\s/g, "")); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); return new TextDecoder().decode(bytes); }

  function makeRepo(token) {
    async function call(method, path, body) {
      const res = await fetch(API + path + (method === "GET" ? (path.includes("?") ? "&" : "?") + "t=" + Date.now() : ""), {
        method, cache: "no-store",
        headers: { "Authorization": "Bearer " + token, "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined
      });
      if (res.status === 404) return { status: 404, data: null };
      let data = null; try { data = await res.json(); } catch (e) {}
      if (!res.ok) { const err = new Error((data && data.message) || ("HTTP " + res.status)); err.status = res.status; throw err; }
      return { status: res.status, data };
    }
    async function readJson(path) {
      const r = await call("GET", path);
      if (!r.data) return { json: null, sha: null };
      return { json: JSON.parse(b64decode(r.data.content || "") || "null"), sha: r.data.sha };
    }
    async function writeJson(path, json, sha, message) {
      const body = { message: message || "update " + path, content: b64encode(JSON.stringify(json, null, 1) + "\n") };
      if (sha) body.sha = sha;
      const r = await call("PUT", path, body);
      return r.data && r.data.content ? r.data.content.sha : null;
    }
    async function list(path) { const r = await call("GET", path); return Array.isArray(r.data) ? r.data : []; }
    return {
      async getConfig() { return readJson("config.json"); },
      // expectedUpdatedAt を渡すと、読み込んだあとにほかの画面で設定が変わっていたら保存しない（古い画面での上書きを防ぐ）
      async saveConfig(cfg, message, expectedUpdatedAt) {
        for (let attempt = 0; attempt < 2; attempt++) {
          const cur = await readJson("config.json");
          if (expectedUpdatedAt !== undefined && cur.json && cur.json.updatedAt !== expectedUpdatedAt) {
            const err = new Error("ほかの画面や端末で設定が変わっていました。最新の設定を読み込み直したので、確かめてからもう一度保存してください。");
            err.stale = true; throw err;
          }
          try { return await writeJson("config.json", cfg, cur.sha, message || "設定を変更"); }
          catch (e) { if (e.status !== 409 && e.status !== 422) throw e; }
        }
        throw new Error("設定の保存がほかの変更とぶつかりました。もう一度保存してください。");
      },
      async getAllResults() {
        const files = (await list("results/" + LIST_ID)).filter(f => /\.json$/.test(f.name));
        const all = [];
        for (const f of files) { const { json } = await readJson("results/" + LIST_ID + "/" + f.name); if (json && Array.isArray(json.results)) all.push(...json.results); }
        return all;
      },
      // add results (deduped by finishedAt) into their month files
      async addResults(results) {
        const byMonth = {};
        for (const r of results) (byMonth[String(r.d).slice(0, 7)] = byMonth[String(r.d).slice(0, 7)] || []).push(r);
        for (const month in byMonth) {
          const path = "results/" + LIST_ID + "/" + month + ".json";
          let done = false;
          for (let attempt = 0; attempt < 3 && !done; attempt++) {
            const cur = await readJson(path);
            const existing = (cur.json && Array.isArray(cur.json.results)) ? cur.json.results : [];
            const seen = new Set(existing.map(r => r.f));
            const add = byMonth[month].filter(r => !seen.has(r.f)).map(r => { const c = Object.assign({}, r); delete c.u; return c; });
            if (!add.length) { done = true; break; }
            const merged = existing.concat(add).sort((a, b) => String(a.f).localeCompare(String(b.f)));
            try { await writeJson(path, { list: LIST_ID, results: merged }, cur.sha, add.map(r => r.d + " " + r.s + "/" + r.t).join(", ")); done = true; }
            catch (e) { if (e.status !== 409 && e.status !== 422) throw e; }
          }
          if (!done) throw new Error("記録の保存がぶつかりました。");
        }
      },
      async check() { const r = await call("GET", "config.json"); return !!r.data; },
      // つなげなかったときの原因調べ：リポジトリ自体が見えるか（見えるなら Contents 権限がない）
      async diagnose() {
        try {
          const res = await fetch("https://api.github.com/repos/" + DATA_REPO + "?t=" + Date.now(), { cache: "no-store", headers: { "Authorization": "Bearer " + token, "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" } });
          if (res.status === 401) return "合鍵が正しくありません。コピーボタンで合鍵全体をコピーし直して、貼り付けてください。";
          if (res.status === 200) return "合鍵は「asa-test-data」を見られますが、中身を読み書きする権限がありません。GitHub の合鍵の画面で「Permissions」に「Contents」を追加し、「Read and write」にして保存してください。";
          if (res.status === 404) return "合鍵の対象に「asa-test-data」が入っていません。GitHub の合鍵の画面で「Repository access」を確かめて保存してください。";
          return "GitHub から予期しない返事がありました（" + res.status + "）。";
        } catch (e) { return "通信できませんでした。"; }
      }
    };
  }

  function errorText(e) {
    if (!e) return "";
    if (e.status === 401) return "合鍵が正しくないか、期限が切れています。";
    if (e.status === 403) return "合鍵に書き込みの権限がないか、回数の上限に達しました。";
    if (e.status === 404) return "記録の置き場所が見つかりません。合鍵の対象リポジトリを確かめてください。";
    if (e instanceof TypeError) return "通信できませんでした。";
    return String(e.message || e);
  }

  function safeGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function safeSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function safeDel(k) { try { localStorage.removeItem(k); } catch (e) {} }

  // ---------- 100円チャレンジ：稼いだ金額 ----------
  // 1日に何回チャレンジしても、もらえるのは1日1回（合格ライン以上の点を取った日）。月ごとに数え直す。
  // 記録には、受けたときの金額（y）と合格ライン（g）を残す。古い記録は今の設定で数える。
  function passLine(cfg, total) { const p = Number(cfg.pass); return Math.min(total, p > 0 ? p : total); }
  function dayResults(results, cfg) {
    const m = new Map();
    for (const r of results) {
      if (r.k !== "daily") continue;
      const e = m.get(r.d) || { best: null, earned: 0, n: 0 };
      e.n++;
      if (!e.best || r.s / r.t > e.best.s / e.best.t) e.best = r;
      const line = r.g != null ? r.g : passLine(cfg, r.t), y = r.y != null ? Number(r.y) : (Number(cfg.prize) || 0);
      if (r.s >= line) e.earned = Math.max(e.earned, y);
      m.set(r.d, e);
    }
    return m;
  }
  const ymOf = d => String(d).slice(0, 7);
  function monthEarnings(results, cfg, ym) {
    let total = 0, days = 0, took = 0;
    for (const [d, e] of dayResults(results, cfg)) if (ymOf(d) === ym) { took++; if (e.earned) { total += e.earned; days++; } }
    return { total, days, took };
  }
  const yen = n => Number(n || 0).toLocaleString("ja-JP") + "円";

  window.Asa = {
    LIST_ID, BASE_CFG, WORDS, byNo, DATA_REPO,
    pad, todayStr, jaDate, daysBetween, h,
    norm, accepted, isCorrect, hintText, shuffle,
    buildStats, mastered, isDue, pickQuestions, expandCheck,
    makeRepo, errorText, safeGet, safeSet, safeDel,
    passLine, dayResults, monthEarnings, ymOf, yen
  };
})();
