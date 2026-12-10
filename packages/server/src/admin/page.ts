// 管理画面（1 枚の HTML）。ビルドなしで配れるよう、ここに書く。
export const ADMIN_PAGE = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>踊る大鍋亭 ── 宿主の帳場</title>
<style>
  :root { color-scheme: dark; --bg: #1d1712; --card: #2a2119; --line: #4a3b2c; --ink: #ecdcb8; --dim: #a8977a; --gold: #f2c14a; --red: #d9694f; --green: #8fbf6a; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.6 system-ui, "Hiragino Sans", "Noto Sans JP", sans-serif; }
  main { max-width: 980px; margin: 0 auto; padding: 1.5rem 1rem 4rem; }
  h1 { font-size: 1.5rem; color: var(--gold); margin: 0 0 0.2rem; }
  td:first-child, th { white-space: nowrap; }
  h2 { font-size: 1.05rem; margin: 2rem 0 0.6rem; border-bottom: 1px solid var(--line); padding-bottom: 0.3rem; }
  .dim { color: var(--dim); } .small { font-size: 0.85rem; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 0.8rem 1rem; }
  .facts { display: grid; grid-template-columns: max-content 1fr; gap: 0.2rem 1rem; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 0.45rem 0.5rem; border-bottom: 1px solid var(--line); vertical-align: middle; }
  th { color: var(--dim); font-weight: 500; font-size: 0.85rem; }
  button, input { font: inherit; }
  button { background: #3a2e22; color: var(--ink); border: 1px solid var(--line); border-radius: 6px; padding: 0.25rem 0.7rem; cursor: pointer; }
  button:hover { border-color: var(--gold); }
  button.primary { background: var(--gold); color: #2a1c08; border-color: var(--gold); font-weight: 600; }
  button.danger { color: var(--red); }
  input { background: #15100c; color: var(--ink); border: 1px solid var(--line); border-radius: 6px; padding: 0.3rem 0.6rem; }
  .row { display: flex; gap: 0.5rem; flex-wrap: wrap; align-items: center; }
  .tag { display: inline-block; border-radius: 999px; padding: 0 0.6rem; font-size: 0.8rem; border: 1px solid var(--line); }
  .tag.on { color: var(--green); border-color: var(--green); } .tag.off { color: var(--dim); }
  .tag.wait { color: var(--gold); border-color: var(--gold); } .tag.ban { color: var(--red); border-color: var(--red); }
  #invite { margin-top: 0.8rem; border-color: var(--gold); }
  #invite code { display: block; word-break: break-all; background: #15100c; padding: 0.5rem; border-radius: 6px; margin: 0.4rem 0; user-select: all; }
  #error { color: var(--red); min-height: 1.4em; }
  [hidden] { display: none !important; }
</style>
</head>
<body>
<main>
  <h1>踊る大鍋亭 ── 宿主の帳場</h1>
  <p class="dim small">この画面は、この PC の中からしか開けない。友人には見えない。</p>
  <p id="error"></p>

  <div class="card facts" id="facts"></div>

  <h2>招待する</h2>
  <div class="row">
    <input id="name" maxlength="16" placeholder="招く人の名（あとで本人が変えられる）">
    <button class="primary" id="add">入口を作る</button>
  </div>
  <div class="card" id="invite" hidden>
    <strong id="invite-for"></strong>
    <code id="invite-link"></code>
    <div class="row"><button id="copy">写す</button><span class="dim small">この入口は、その人専用。開くだけで入れ、何度でも使える。本人にだけ送ること。</span></div>
  </div>

  <h2>招いた人</h2>
  <table>
    <thead><tr><th>名</th><th>ようす</th><th>冒険者</th><th>いる卓</th><th>最後に来た時</th><th></th></tr></thead>
    <tbody id="guests"></tbody>
  </table>

  <h2>シナリオの棚</h2>
  <p class="dim small">content/scenarios のフォルダを読む。足したり書きかえたりしたら読み直す（卓を立てるときにも読み直される）。</p>
  <div class="row"><button id="reload">棚を読み直す</button><span id="shelf" class="dim small"></span></div>
  <ul id="shelf-errors" class="small"></ul>

  <h2>立っている卓</h2>
  <table>
    <thead><tr><th>合言葉</th><th>ようす</th><th>囲んでいる人</th><th></th></tr></thead>
    <tbody id="rooms"></tbody>
  </table>
</main>
<script>
(() => {
  const $ = (id) => document.getElementById(id);
  // 鍵は URL の # より後ろで受け取り、すぐ URL から消す（履歴やログに残さない）
  const fromHash = new URLSearchParams(location.hash.slice(1)).get('key');
  if (fromHash) { sessionStorage.setItem('admin-key', fromHash); history.replaceState(null, '', location.pathname); }
  const key = sessionStorage.getItem('admin-key') || '';
  const el = (tag, props = {}, kids = []) => {
    const e = Object.assign(document.createElement(tag), props);
    for (const k of [].concat(kids)) e.append(k);
    return e;
  };
  async function call(method, path, body) {
    const res = await fetch(path, { method, headers: { 'x-admin-key': key, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error((data && data.error) || '失敗した (' + res.status + ')');
    return data;
  }
  const run = (fn) => async () => {
    $('error').textContent = '';
    try { await fn(); await refresh(); } catch (e) { $('error').textContent = e.message; }
  };
  const showInvite = (name, link) => {
    $('invite').hidden = false;
    $('invite-for').textContent = name + ' の入口';
    $('invite-link').textContent = link;
  };
  const STATUS = { invited: ['入口を渡した（まだ来ていない）', 'wait'], active: ['入れる', 'off'], banned: ['出入り禁止', 'ban'] };

  function render(s) {
    $('facts').replaceChildren(
      el('span', { className: 'dim', textContent: '友人に伝える入口' }), el('span', { textContent: s.publicUrl || '未設定（.env の PUBLIC_URL。いまの入口は、この PC の中でしか開けない）' }),
      el('span', { className: 'dim', textContent: '自分が遊ぶ入口' }), el('a', { href: s.gameUrl, target: '_blank', rel: 'noreferrer', textContent: s.gameUrl, style: 'color: var(--gold)' }),
      el('span', { className: 'dim', textContent: 'GM（LLM）' }), el('span', { textContent: s.llm ? '届いている（' + s.model + '）' : '届かない（' + s.model + '）。Ollama を確かめること' }),
    );
    $('guests').replaceChildren(...(s.guests.length ? s.guests.map((g) => {
      const [label, cls] = g.online ? ['卓にいる', 'on'] : STATUS[g.status];
      const acts = el('div', { className: 'row' });
      if (g.rooms.length) acts.append(el('button', { textContent: '卓から外す', onclick: run(() => call('POST', '/api/guests/' + g.id + '/kick')) }));
      if (g.link && g.status !== 'banned') {
        // 卓が 1 つだけ立っていれば、その卓へまっすぐ着く入口にする
        const room = s.rooms.length === 1 ? s.rooms[0].code : '';
        const link = room ? g.link.replace('/#invite=', '/?room=' + room + '#invite=') : g.link;
        const b = el('button', { className: 'primary', textContent: room ? '入口を写す（卓 ' + room + ' へ）' : '入口を写す' });
        b.onclick = async () => { await navigator.clipboard.writeText(link); b.textContent = '写した'; };
        acts.append(b);
      }
      acts.append(el('button', { textContent: '入口を作りなおす', onclick: run(async () => {
        if (!confirm(g.name + ' のいまの入口は使えなくなる（人に知られたとき用）。冒険者は引きつがれる。作りなおす？')) return;
        const r = await call('POST', '/api/guests/' + g.id + '/reinvite');
        showInvite(g.name, r.link);
      }) }));
      if (g.status === 'banned') acts.append(el('button', { textContent: '禁止を解く', onclick: run(() => call('POST', '/api/guests/' + g.id + '/unban')) }));
      else acts.append(el('button', { className: 'danger', textContent: '出入り禁止', onclick: run(async () => { if (confirm(g.name + ' を出入り禁止にする？')) await call('POST', '/api/guests/' + g.id + '/ban'); }) }));
      acts.append(el('button', { className: 'danger', textContent: '消す', onclick: run(async () => { if (confirm(g.name + ' を台帳から消す。冒険者 ' + g.characters + ' 人も消え、元に戻せない。消す？')) await call('DELETE', '/api/guests/' + g.id); }) }));
      return el('tr', {}, [
        el('td', { textContent: g.name }),
        el('td', {}, el('span', { className: 'tag ' + cls, textContent: label })),
        el('td', { textContent: g.characters + ' 人' }),
        el('td', { textContent: g.rooms.join('、') || '―' }),
        el('td', { className: 'dim small', textContent: g.lastSeen || '―' }),
        el('td', {}, acts),
      ]);
    }) : [el('tr', {}, el('td', { colSpan: 6, className: 'dim', textContent: 'まだだれも招いていない。自分が遊ぶぶんも、ここで 1 人ぶん入口を作る。' }))]));
    $('rooms').replaceChildren(...(s.rooms.length ? s.rooms.map((r) => el('tr', {}, [
      el('td', { textContent: r.code }),
      el('td', { textContent: r.phase === 'play' ? '冒険中' + (r.title ? '「' + r.title + '」' : '') : '支度中' }),
      el('td', { textContent: r.members.map((m) => m.name + (m.connected ? '' : '（離席）')).join('、') || '―' }),
      el('td', {}, el('button', { className: 'danger', textContent: '卓を畳む', onclick: run(async () => { if (confirm('卓 ' + r.code + ' を畳む？ 冒険は記録から続けられる。')) await call('POST', '/api/rooms/' + r.code + '/close'); }) })),
    ])) : [el('tr', {}, el('td', { colSpan: 4, className: 'dim', textContent: '立っている卓はない。' }))]));
  }
  function renderShelf(s) {
    $('shelf').textContent = s.scenarios.length + ' 本: ' + s.scenarios.map((x) => '「' + x.title + '」').join('');
    $('shelf-errors').replaceChildren(...s.scenarioErrors.map((e) => el('li', { textContent: '読めなかったフォルダ ' + e.folder + ' ― ' + e.reason, style: 'color: #e8a08a' })));
  }
  async function refresh() { const s = await call('GET', '/api/state'); render(s); renderShelf(s); }

  $('add').onclick = run(async () => {
    const name = $('name').value.trim();
    if (!name) throw new Error('招く人の名を入れること');
    const r = await call('POST', '/api/guests', { name });
    $('name').value = '';
    showInvite(name, r.link);
  });
  $('reload').onclick = run(async () => { await call('POST', '/api/scenarios/reload'); });
  $('copy').onclick = () => navigator.clipboard.writeText($('invite-link').textContent);
  const tick = () => refresh().then(() => { if ($('error').textContent.startsWith('帳場')) $('error').textContent = ''; }, (e) => { $('error').textContent = '帳場に届かない: ' + e.message; });
  tick();
  setInterval(tick, 4000);
})();
</script>
</body>
</html>
`;
