#!/usr/bin/env node
/**
 * Đo độ trễ Firebase theo đúng đường đi lệnh của ứng dụng CoolBox.
 *
 *   node scripts/firebase-latency.cjs simulate [--n 30] [--out DIR]
 *     Không cần tủ. Ghi lệnh vào nút thử devices/coolbox-latency-test (xóa khi xong):
 *       write  – app ghi /commands, máy chủ Firebase xác nhận (giống writeCommand trong src/services/commands.ts)
 *       push   – một client khác đang lắng nghe nhận được lệnh (kênh realtime của SDK)
 *       poll   – "thiết bị giả" đọc REST mỗi 1 s như firmware (CBCLOUD_COMMAND_MS) thấy lệnh mới
 *       loop   – app nhận commands_ack do thiết bị giả gửi lại (trọn vòng, không gồm thời gian xử lý của ESP32)
 *
 *   node scripts/firebase-latency.cjs device [--n 10] [--out DIR]
 *     Cần tủ đang online. Gửi lệnh đặt lại ĐÚNG nhiệt độ mục tiêu hiện tại (không đổi hoạt động của tủ) tới
 *     devices/coolbox-001 và đo: app thấy commands_ack, thời điểm ESP32 áp dụng (đồng hồ NTP của ESP32) và /state mới.
 */
const fs = require('fs');
const path = require('path');
const { performance } = require('perf_hooks');
const { initializeApp, deleteApp } = require('firebase/app');
const { getDatabase, ref, set, onValue, remove, push, get } = require('firebase/database');

const mode = process.argv[2] || 'simulate';
const arg = (name, def) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : def;
};
const cfgText = fs.readFileSync(path.join(__dirname, '..', 'src', 'config', 'firebase.ts'), 'utf8');
const pick = (k) => (cfgText.match(new RegExp(k + ":\\s*'([^']+)'")) || [])[1];
const cfg = { databaseURL: pick('databaseURL'), projectId: pick('projectId') };
const DEVICE = 'coolbox-001';
const TEST = 'coolbox-latency-test';
const N = Number(arg('--n', mode === 'device' ? 10 : 30));
const OUT = arg('--out', path.join(__dirname, '..', 'latency-results'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stats = (xs) => {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const q = (p) => v[Math.min(v.length - 1, Math.floor(p * (v.length - 1) + 0.5))];
  return { n: v.length, min: v[0], median: q(0.5), mean: v.reduce((a, b) => a + b, 0) / v.length, p95: q(0.95), max: v[v.length - 1] };
};
const fmt = (s) => (s ? `n=${s.n} min ${s.min.toFixed(0)} | trung vị ${s.median.toFixed(0)} | TB ${s.mean.toFixed(0)} | p95 ${s.p95.toFixed(0)} | max ${s.max.toFixed(0)} ms` : 'không có mẫu');

function waitConnected(db) {
  const t0 = performance.now();
  return new Promise((resolve) => {
    const off = onValue(ref(db, '.info/connected'), (s) => {
      if (s.val() === true) { off(); resolve(performance.now() - t0); }
    });
  });
}
function save(name, rows, summary) {
  fs.mkdirSync(OUT, { recursive: true });
  const cols = Object.keys(rows[0] || {});
  fs.writeFileSync(path.join(OUT, name + '.csv'), [cols.join(','), ...rows.map((r) => cols.map((c) => r[c] ?? '').join(','))].join('\n') + '\n');
  fs.writeFileSync(path.join(OUT, name + '_summary.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log('Đã lưu', path.join(OUT, name + '.csv'));
}

async function simulate() {
  const base = `devices/${TEST}`;
  const appA = initializeApp(cfg, 'phone');
  const appB = initializeApp(cfg, 'listener');
  const dbA = getDatabase(appA);
  const dbB = getDatabase(appB);
  const connectA = await waitConnected(dbA);
  const connectB = await waitConnected(dbB);
  const pend = {};
  const offRecv = onValue(ref(dbB, base + '/commands'), (s) => {
    const v = s.val();
    if (v && pend[v.id] && !pend[v.id].push) pend[v.id].push = performance.now();
  });
  const offAck = onValue(ref(dbA, base + '/commands_ack'), (s) => {
    const v = s.val();
    if (v && pend[v.id] && !pend[v.id].loop) pend[v.id].loop = performance.now();
  });
  // "thiết bị giả": REST GET mỗi 1 s như firmware, thấy lệnh mới thì PUT commands_ack
  const url = (p) => `${cfg.databaseURL}/${base}/${p}.json`;
  const getMs = [], putMs = [];
  let lastId = null, stop = false;
  const poller = (async () => {
    while (!stop) {
      const next = performance.now() + 1000;
      const g0 = performance.now();
      const res = await fetch(url('commands')).then((r) => r.json()).catch(() => null);
      getMs.push(performance.now() - g0);
      if (res && res.id && res.id !== lastId && pend[res.id]) {
        lastId = res.id;
        pend[res.id].poll = performance.now();
        const p0 = performance.now();
        await fetch(url('commands_ack'), { method: 'PUT', body: JSON.stringify({ id: res.id, status: 'applied', at: Date.now(), timestamp: res.timestamp }) });
        putMs.push(performance.now() - p0);
      }
      await sleep(Math.max(0, next - performance.now()));
    }
  })();
  const rows = [];
  for (let i = 0; i < N; i++) {
    const id = push(ref(dbA, base + '/command_ids')).key;
    const now = Date.now();
    const cmd = { setpoint: 8, id, timestamp: now, expiresAt: now + 60000 };
    const t0 = performance.now();
    pend[id] = { t0 };
    await set(ref(dbA, base + '/commands'), cmd);
    pend[id].write = performance.now();
    const until = performance.now() + 5000;
    while (!pend[id].loop && performance.now() < until) await sleep(20);
    const r = pend[id];
    rows.push({ i: i + 1, write_ms: +(r.write - t0).toFixed(1), push_ms: r.push ? +(r.push - t0).toFixed(1) : '',
      poll_ms: r.poll ? +(r.poll - t0).toFixed(1) : '', loop_ms: r.loop ? +(r.loop - t0).toFixed(1) : '' });
    process.stdout.write(`.${i + 1}`);
    await sleep(300 + Math.random() * 1000); // lệch pha so với chu kỳ đọc 1 s
  }
  stop = true;
  await poller;
  offRecv(); offAck();
  await remove(ref(dbA, base));
  const summary = {
    mode: 'simulate', at: new Date().toISOString(), databaseURL: cfg.databaseURL, firebaseSdk: require('firebase/package.json').version,
    connect_ms: { phone: +connectA.toFixed(0), listener: +connectB.toFixed(0) },
    write: stats(rows.map((r) => r.write_ms)), push: stats(rows.map((r) => r.push_ms)), poll: stats(rows.map((r) => r.poll_ms)),
    loop: stats(rows.map((r) => r.loop_ms)), rest_get: stats(getMs.slice(1)), rest_get_first: +getMs[0].toFixed(0), rest_put: stats(putMs),
  };
  console.log('\nKết nối SDK (lần đầu):', summary.connect_ms);
  for (const k of ['write', 'push', 'poll', 'loop', 'rest_get', 'rest_put']) console.log(k.padEnd(9), fmt(summary[k]));
  save('simulate', rows, summary);
  await deleteApp(appA); await deleteApp(appB);
}

async function device() {
  const app = initializeApp(cfg, 'phone');
  const db = getDatabase(app);
  await waitConnected(db);
  const st = (await get(ref(db, `devices/${DEVICE}/state`))).val();
  if (!st || !st.ts || Date.now() - st.ts > 120000) {
    console.log(`Tủ ${DEVICE} đang offline (trạng thái cuối: ${st && st.ts ? new Date(st.ts).toLocaleString('vi-VN') : 'không có'}). Hãy bật tủ rồi chạy lại.`);
    await deleteApp(app);
    return;
  }
  const target = st.targetTemperature;
  console.log(`Tủ online. Gửi ${N} lệnh đặt lại nhiệt độ mục tiêu = ${target} °C (giá trị đang dùng).`);
  const pend = {};
  let lastState = st.lastUpdate;
  const offAck = onValue(ref(db, `devices/${DEVICE}/commands_ack`), (s) => {
    const v = s.val();
    if (v && pend[v.id] && !pend[v.id].ack) Object.assign(pend[v.id], { ack: performance.now(), status: v.status, at: v.at });
  });
  const offState = onValue(ref(db, `devices/${DEVICE}/state`), (s) => {
    const v = s.val();
    if (!v || v.lastUpdate === lastState) return;
    lastState = v.lastUpdate;
    for (const p of Object.values(pend)) if (p.ack && !p.state) p.state = performance.now();
  });
  const rows = [];
  for (let i = 0; i < N; i++) {
    const id = push(ref(db, `devices/${DEVICE}/command_ids`)).key;
    const now = Date.now();
    const t0 = performance.now();
    pend[id] = { t0, ts: now };
    await set(ref(db, `devices/${DEVICE}/commands`), { setpoint: target, id, timestamp: now, expiresAt: now + 60000 });
    pend[id].write = performance.now();
    const until = performance.now() + 10000;
    while (!pend[id].ack && performance.now() < until) await sleep(20);
    const r = pend[id];
    rows.push({ i: i + 1, write_ms: +(r.write - t0).toFixed(1), ack_seen_ms: r.ack ? +(r.ack - t0).toFixed(1) : '',
      device_apply_ms: r.at ? r.at - r.ts : '', status: r.status || 'timeout' });
    process.stdout.write(`.${i + 1}`);
    await sleep(3000 + Math.random() * 1000);
  }
  offAck(); offState();
  const summary = { mode: 'device', at: new Date().toISOString(), device: DEVICE, target,
    write: stats(rows.map((r) => r.write_ms)), ack_seen: stats(rows.map((r) => r.ack_seen_ms)),
    device_apply: stats(rows.map((r) => r.device_apply_ms)), statuses: rows.map((r) => r.status) };
  console.log('');
  for (const k of ['write', 'device_apply', 'ack_seen']) console.log(k.padEnd(13), fmt(summary[k]));
  save('device', rows, summary);
  await deleteApp(app);
}

(mode === 'device' ? device() : simulate()).then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
