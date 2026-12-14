// game.json → site/config.js (정답·코드는 해시로만 들어감) + site/sw.js (오프라인 캐시 목록)
// 실행: node tools/build.mjs
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const site = join(root, 'site');
const game = JSON.parse(readFileSync(join(root, 'game.json'), 'utf8'));

// app.js 의 norm() 과 반드시 같아야 함
const norm = (s) => String(s).normalize('NFC').replace(/\s+/g, '').toLowerCase();
const sha = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
const H = (kind, value) => sha(`${game.salt}|${kind}|${norm(value)}`);

// ---- 검증 ----
const errors = [];
const places = Object.keys(game.puzzles);
const codes = new Set();
for (const t of game.teams) {
  if (codes.has(norm(t.code))) errors.push(`${t.no}팀: 코드 중복`);
  codes.add(norm(t.code));
  if (t.route.length !== game.items.length + 1)
    errors.push(`${t.no}팀: 루트 길이 ${t.route.length} (아이템 ${game.items.length}개 + 마지막 1개여야 함)`);
  if (new Set(t.route).size !== t.route.length) errors.push(`${t.no}팀: 루트에 중복 장소`);
  for (const p of t.route) if (!game.puzzles[p]) errors.push(`${t.no}팀: 없는 문제 ${p}`);
}
for (const [id, p] of Object.entries(game.puzzles)) {
  if (!existsSync(join(site, p.image))) errors.push(`${id}: 이미지 없음 ${p.image}`);
  if (!p.answers?.length) errors.push(`${id}: 정답 없음`);
}
if (errors.length) {
  console.error('설정 오류:\n- ' + errors.join('\n- '));
  process.exit(1);
}

// ---- config.js ----
const config = {
  title: game.title,
  firebase: { projectId: game.firebase?.projectId || '', apiKey: game.firebase?.apiKey || '' },
  salt: game.salt,
  teamHashes: Object.fromEntries(game.teams.map((t) => [H('team', t.code), t.no])),
  routes: Object.fromEntries(game.teams.map((t) => [t.no, t.route])),
  puzzles: Object.fromEntries(
    places.map((id) => {
      const p = game.puzzles[id];
      return [id, { image: p.image, question: p.question, answerHashes: p.answers.map((a) => H('ans:' + id, a)) }];
    })
  ),
  items: game.items,
  finalMessage: game.finalMessage,
};
writeFileSync(join(site, 'config.js'), '// 자동 생성 파일 — game.json 을 고치고 node tools/build.mjs 실행\nwindow.GAME = ' + JSON.stringify(config, null, 1) + ';\n');

// ---- sw.js (캐시 목록 + 버전) ----
const files = [];
const walk = (d) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (!f.startsWith('.') && f !== 'sw.js') files.push(relative(site, p).split('\\').join('/'));
  }
};
walk(site);
files.sort();
const h = createHash('sha256');
for (const f of files) h.update(f).update(readFileSync(join(site, f)));
const version = h.digest('hex').slice(0, 12);
const tpl = readFileSync(join(root, 'tools', 'sw.template.js'), 'utf8');
writeFileSync(
  join(site, 'sw.js'),
  tpl.replace('__VERSION__', version).replace('__FILES__', JSON.stringify(['./', ...files], null, 1))
);

console.log(`완료: 팀 ${game.teams.length}개, 문제 ${places.length}개, 캐시 파일 ${files.length}개, 버전 ${version}`);
console.log(game.firebase?.projectId && game.firebase?.apiKey ? `Firebase 기록: ${game.firebase.projectId}` : '⚠ game.json 의 firebase 설정이 비어 있음 — 기록은 각 기기에만 저장됩니다');
