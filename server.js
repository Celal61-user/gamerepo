// Bukalemun Avı - oda sunucusu. Çalıştır: npm i && node server.js
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');
const srv = http.createServer((q, r) => fs.readFile(path.join(__dirname, 'index.html'), (e, d) => {
  r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); r.end(d || 'index.html yok');
}));
const wss = new WebSocketServer({ server: srv });
const rooms = new Map(), byCid = new Map(); let uid = 1, rid = 1;
const send = (w, o) => w.readyState === 1 && w.send(JSON.stringify(o));
const bc = (r, o) => r.players.forEach(p => send(p.ws, o));
const list = () => [...rooms.values()].map(r => ({ id: r.id, name: r.name, map: r.map, n: r.players.size, max: r.max, pw: !!r.pw, st: r.phase }));
const pushList = () => { const l = list(); wss.clients.forEach(c => !c.room && send(c, { t: 'list', l })); };
const R = (a) => (Math.random() - .5) * a;

function join(ws, r, nick) {
  const p = { id: ws.id, ws, nick, x: R(10), z: R(10), ry: 0, prop: -1, role: 'hider', alive: true };
  r.players.set(ws.id, p); ws.room = r; ws.p = p;
  send(ws, { t: 'joined', id: ws.id, map: r.map, name: r.name });
  pushList();
}
function leave(ws) {
  const r = ws.room; if (!r) return;
  r.players.delete(ws.id); ws.room = null; ws.p = null;
  if (!r.players.size) rooms.delete(r.id);
  else { if (r.host === ws.id) r.host = [...r.players.keys()][0]; if (r.phase !== 'lobby') check(r); }
  pushList();
}
function finish(r, w) {
  r.phase = 'lobby';
  r.players.forEach(p => { p.role = 'hider'; p.alive = true; p.prop = -1; });
  bc(r, { t: 'end', w }); pushList();
}
function check(r) {
  const ps = [...r.players.values()];
  if (!ps.some(p => p.role === 'hunter')) return finish(r, 'hiders');
  if (!ps.some(p => p.role === 'hider' && p.alive)) return finish(r, 'hunter');
}
function start(r) {
  const ps = [...r.players.values()]; if (ps.length < 2) return;
  const h = ps[Math.floor(Math.random() * ps.length)];
  r.hp = 100; r.phase = 'hide'; r.end = Date.now() + 20000;
  ps.forEach(p => {
    p.role = p === h ? 'hunter' : 'hider'; p.alive = true; p.prop = -1;
    p.x = p === h ? 0 : R(44); p.z = p === h ? 0 : R(44);
    send(p.ws, { t: 'spawn', x: p.x, z: p.z });
  });
  pushList();
}
wss.on('connection', ws => {
  ws.id = uid++; ws.room = null;
  send(ws, { t: 'list', l: list() });
  ws.on('message', m => {
    let d; try { d = JSON.parse(m); } catch { return; }
    const nick = String(d.nick || 'Oyuncu').slice(0, 12);
    ws.nick = nick;
    if (d.t === 'hello') { ws.cid = String(d.cid || '').toUpperCase().slice(0, 8); if (ws.cid) byCid.set(ws.cid, ws); return; }
    if (d.t === 'friends') {
      const l = []; (Array.isArray(d.ids) ? d.ids : []).slice(0, 50).forEach(c => {
        const w = byCid.get(String(c)), r = w && w.room;
        l.push(w && w.readyState === 1 ? { c, n: w.nick, on: 1, rid: r ? r.id : 0, rn: r ? r.name : '', pw: r ? !!r.pw : false, st: r ? r.phase : '' } : { c, on: 0 });
      }); return send(ws, { t: 'fr', l });
    }
    if (d.t === 'addfr') {
      const w = byCid.get(String(d.c || '').toUpperCase());
      if (!w || w === ws) return send(ws, { t: 'err', m: 'Kod bulunamadı (arkadaşın çevrimiçi olmalı)' });
      return send(ws, { t: 'fradd', c: w.cid, n: w.nick });
    }
    if (d.t === 'chat') {
      const m = String(d.m || '').trim().slice(0, 120);
      if (!m || Date.now() - (ws.lc || 0) < 700) return; ws.lc = Date.now();
      const o = { t: 'chat', n: nick, m };
      if (ws.room) bc(ws.room, o); else wss.clients.forEach(c => !c.room && send(c, o));
      return;
    }
    if (d.t === 'create' && !ws.room) {
      const r = { id: rid++, name: String(d.name || 'Oda').slice(0, 20), map: d.map | 0, pw: String(d.pw || '').slice(0, 16),
        max: Math.min(10, Math.max(2, d.max | 0 || 6)), host: ws.id, players: new Map(), phase: 'lobby', end: 0, hp: 100, cd: 0 };
      rooms.set(r.id, r); join(ws, r, nick);
    } else if (d.t === 'join' && !ws.room) {
      const r = rooms.get(d.id);
      if (!r) return send(ws, { t: 'err', m: 'Oda bulunamadı' });
      if (r.pw && r.pw !== d.pw) return send(ws, { t: 'err', m: 'Şifre yanlış' });
      if (r.players.size >= r.max) return send(ws, { t: 'err', m: 'Oda dolu' });
      if (r.phase !== 'lobby') return send(ws, { t: 'err', m: 'Oyun sürüyor, bitmesini bekle' });
      join(ws, r, nick);
    } else if (d.t === 'leave') leave(ws);
    else if (ws.room) {
      const r = ws.room, p = ws.p;
      if (d.t === 'start' && r.host === ws.id && r.phase === 'lobby') start(r);
      else if (d.t === 'pos' && p.alive && !(p.role === 'hunter' && r.phase === 'hide')) {
        p.x = Math.max(-48, Math.min(48, +d.x || 0)); p.z = Math.max(-48, Math.min(48, +d.z || 0)); p.ry = +d.ry || 0; p.y = Math.max(0, Math.min(4, +d.y || 0)); p.c = d.c ? 1 : 0;
        p.prop = p.role === 'hider' && d.prop >= -1 && d.prop < 64 ? d.prop | 0 : -1;
      } else if (d.t === 'shoot' && r.phase === 'hunt' && p.role === 'hunter' && Date.now() > r.cd) {
        r.cd = Date.now() + 600;
        const fx = Math.sin(p.ry), fz = Math.cos(p.ry); let best = null, bd = 40;
        r.players.forEach(v => {
          if (v.role !== 'hider' || !v.alive) return;
          const dx = v.x - p.x, dz = v.z - p.z, al = dx * fx + dz * fz, pe = Math.abs(dx * fz - dz * fx);
          if (al > 0 && al < bd && pe < 1.1) { best = v; bd = al; }
        });
        bc(r, { t: 'shot', x: p.x, z: p.z, ry: p.ry, hit: !!best });
        if (best) { best.alive = false; bc(r, { t: 'kill', n: best.nick }); check(r); }
        else { r.hp -= 10; if (r.hp <= 0) finish(r, 'hiders'); }
      }
    }
  });
  ws.on('close', () => { if (ws.cid && byCid.get(ws.cid) === ws) byCid.delete(ws.cid); leave(ws); });
});
setInterval(() => rooms.forEach(r => {
  const now = Date.now();
  if (r.phase === 'hide' && now > r.end) { r.phase = 'hunt'; r.end = now + 150000; bc(r, { t: 'go' }); }
  else if (r.phase === 'hunt' && now > r.end) finish(r, 'hiders');
  bc(r, { t: 'snap', ph: r.phase, rem: Math.max(0, Math.ceil((r.end - now) / 1000)), host: r.host, hp: r.hp,
    ps: [...r.players.values()].map(p => [p.id, p.nick, +p.x.toFixed(2), +p.z.toFixed(2), +p.ry.toFixed(2), p.prop, p.role, p.alive ? 1 : 0, +(p.y || 0).toFixed(2), p.c || 0]) });
}), 100);
srv.listen(process.env.PORT || 3000, () => console.log('Sunucu hazır: http://localhost:' + (process.env.PORT || 3000)));
