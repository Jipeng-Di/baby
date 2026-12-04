// App Store screenshots: seeds a throwaway family, captures six screens per language from a running
// production build, and frames each one under a headline at 1320 x 2868 (iPhone 6.9").
//
// Usage: next build --webpack && next start -p 3124, then
//   node --env-file=.env.local scripts/store-shots.mjs [port]
// Output: screens/appstore/{en,zh}-N-name.png (git-ignored). The test accounts are deleted afterwards.
import {mkdirSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {createClient} from '@supabase/supabase-js';
import {chromium} from 'playwright';

const base = `http://localhost:${process.argv[2] ?? '3124'}`;
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY, {auth: {persistSession: false}});
const password = 'Units-Test-9f2a1c';
const out = resolve('screens/appstore');
const raw = join(tmpdir(), `feedbook-shots-${Date.now()}`);
mkdirSync(out, {recursive: true});
mkdirSync(raw, {recursive: true});

const copy = {
  en: {
    family: 'The Rivera family',
    baby: 'Mia',
    me: 'Sam',
    partner: 'Alex',
    prefs: {'app-language': 'en', 'volume-unit': 'oz', 'growth-unit': 'us', 'health-region': 'us'},
    moments: [
      [118, 'first', 'First bath', 'Cried, then loved it.'],
      [80, 'milestone', 'First real smile', 'During the morning feed.'],
      [62, 'checkup', '2-month checkup', 'Growing well.'],
      [20, 'first', 'Rolled over', 'Tummy to back on the play mat.'],
      [3, 'vaccine', '4-month vaccines', null],
    ],
    shots: [
      ['today', 'Log a feed in one tap', 'Feeds, diapers and sleep on one screen'],
      ['records', 'Every day at a glance', 'By week, month or day, with a 24-hour rhythm'],
      ['trends', 'Spot the trends', 'Feeding, sleep and diapers over 7 or 30 days'],
      ['growth', 'WHO growth charts', 'Weight, length and head percentiles'],
      ['timeline', 'Know what comes next', 'Milestones, vaccines and checkups by age'],
      ['family', 'Shared with your family', 'Invite with a code, stay in sync'],
    ],
  },
  zh: {
    family: '米米的家',
    baby: '米米',
    me: '妈妈',
    partner: '爸爸',
    prefs: {'app-language': 'zh', 'volume-unit': 'ml', 'growth-unit': 'metric', 'health-region': 'cn'},
    moments: [
      [118, 'first', '第一次洗澡', '先哭后笑。'],
      [80, 'milestone', '第一次对人笑', '早上喂奶的时候。'],
      [62, 'checkup', '2 月龄体检', '长得很好。'],
      [20, 'first', '第一次翻身', '在爬行垫上从趴到躺。'],
      [3, 'vaccine', '4 月龄疫苗', null],
    ],
    shots: [
      ['today', '一键记录每顿奶', '喂奶、尿布、睡眠，一屏看清'],
      ['records', '每一天，一目了然', '按周、月、日查看，附 24 小时作息'],
      ['trends', '趋势一看便知', '7 天、30 天的喂奶、睡眠和尿布'],
      ['growth', '世卫组织生长曲线', '体重、身长、头围百分位'],
      ['timeline', '下一步，心里有数', '按月龄的里程碑、疫苗和体检'],
      ['family', '全家实时共享', '一个编码邀请家人，记录实时同步'],
    ],
  },
};

const day = 864e5;
const now = Date.now();
const date = ago => new Date(now - ago * day).toISOString().slice(0, 10);
const check = (what, {error}) => {
  if (error) throw new Error(`${what}: ${error.message}`);
};

async function account(name, tag) {
  const email = `units.test.${Date.now()}.${tag}@mailinator.com`;
  check('create user', await admin.auth.admin.createUser({email, password, email_confirm: true}));
  const sb = createClient(url, anon, {auth: {persistSession: false}});
  const {data, error} = await sb.auth.signInWithPassword({email, password});
  if (error) throw error;
  check('profile', await sb.from('profiles').upsert({id: data.user.id, display_name: name}));
  return {sb, id: data.user.id, email};
}

// Partner first, so deleting in this order never hands the family to a stale member.
const created = [];
async function seed(t) {
  const partner = await account(t.partner, 'b');
  created.push(partner);
  const me = await account(t.me, 'a');
  created.push(me);
  const {data: fid, error} = await me.sb.rpc('create_family', {family_name: t.family});
  if (error) throw error;
  const {data: fam} = await me.sb.from('families').select('family_code').eq('id', fid).single();
  check('join', await partner.sb.rpc('join_family_by_code', {input_code: fam.family_code}));
  const {data: baby, error: babyErr} = await me.sb
    .from('babies')
    .insert({family_id: fid, name: t.baby, birthday: date(124), sex: 'female'})
    .select('id')
    .single();
  if (babyErr) throw babyErr;
  const ids = {baby_id: baby.id, family_id: fid};
  const midnight = new Date().setHours(0, 0, 0, 0);
  const at = (back, minutes) => new Date(midnight - back * day + minutes * 60000).toISOString();
  const rows = {feedings: [[], []], baby_events: [[], []]};
  let n = 0;
  const put = (table, time, row) => {
    if (Date.parse(time) > now - 40 * 60000) return;
    const who = n++ % 3 === 1 ? 1 : 0;
    rows[table][who].push({...ids, created_by: (who ? partner : me).id, ...row});
  };
  for (let d = 0; d < 14; d++) {
    const wobble = ((d * 7) % 5) * 10;
    for (const [h, ml] of [
      [1, 140],
      [4.5, 150],
      [7.5, 160],
      [10.5, 150],
      [13.5, 170],
      [16.5, 160],
      [20, 180],
    ]) {
      const time = at(d, h * 60 + wobble / 2);
      put('feedings', time, {fed_at: time, amount_ml: ml + wobble - 20, feeding_type: 'formula'});
    }
    for (const [h, diaper] of [
      [1.2, 'wet'],
      [5, 'both'],
      [8, 'wet'],
      [11, 'dirty'],
      [14, 'wet'],
      [17, 'wet'],
      [20.5, 'both'],
    ]) {
      const time = at(d, h * 60 + wobble / 3);
      put('baby_events', time, {kind: 'diaper', started_at: time, diaper});
    }
    for (const [from, to] of [
      [-2.8, 0.8],
      [1.6, 4.3],
      [5.2, 7.2],
      [8.8, 10.2],
      [11.8, 13.2],
      [15, 16.2],
      [17.3, 18.1],
    ]) {
      if (Date.parse(at(d, to * 60)) > now - 70 * 60000) continue;
      const time = at(d, from * 60 + wobble / 4);
      put('baby_events', time, {kind: 'sleep', started_at: time, ended_at: at(d, to * 60 + wobble / 4)});
    }
    if (d % 2 === 1) put('baby_events', at(d, 18.5 * 60), {kind: 'bath', started_at: at(d, 18.5 * 60)});
  }
  for (const table of ['feedings', 'baby_events']) {
    check(table, await me.sb.from(table).insert(rows[table][0]));
    check(table, await partner.sb.from(table).insert(rows[table][1]));
  }
  check(
    'growth',
    await me.sb.from('growth_measurements').insert(
      [
        [124, 3.3, 50.2, 34.4],
        [110, 3.9, 53.0, 36.1],
        [93, 4.6, 55.4, 37.5],
        [62, 5.5, 58.6, 39.0],
        [30, 6.2, 61.2, 40.2],
        [3, 6.8, 63.4, 41.0],
      ].map(([ago, weight_kg, length_cm, head_cm]) => ({
        ...ids,
        recorded_by: me.id,
        measured_at: date(ago),
        weight_kg,
        length_cm,
        head_cm,
      })),
    ),
  );
  check(
    'moments',
    await me.sb.from('baby_moments').insert(
      t.moments.map(([ago, kind, title, note]) => ({
        ...ids,
        recorded_by: me.id,
        occurred_on: date(ago),
        kind,
        title,
        note,
      })),
    ),
  );
  return {me, partner};
}

const frame = (title, sub, image, lang) => `<!doctype html><html lang="${lang}"><body style="margin:0">
<div style="width:1320px;height:2868px;overflow:hidden;position:relative;font-family:system-ui,-apple-system,'PingFang SC',sans-serif;
 background:radial-gradient(1200px 900px at 15% 0%,#dcebe3 0%,transparent 70%),radial-gradient(1000px 900px at 100% 30%,#f6ead9 0%,transparent 70%),#f4f1e8">
 <div style="padding:150px 110px 0;text-align:center">
  <div style="font-size:${lang === 'zh' ? 104 : 100}px;line-height:1.08;font-weight:800;letter-spacing:${lang === 'zh' ? '0' : '-0.035em'};color:#163a2d">${title}</div>
  <div style="margin-top:34px;font-size:46px;line-height:1.3;font-weight:500;color:#5b7268">${sub}</div>
 </div>
 <div style="position:absolute;left:150px;top:560px;width:1020px;border-radius:112px;padding:20px;background:#12241d;box-shadow:0 60px 120px rgba(22,58,45,.28),0 12px 30px rgba(22,58,45,.16);box-sizing:border-box">
  <img src="data:image/png;base64,${image}" style="display:block;width:980px;border-radius:92px">
 </div>
</div></body></html>`;

const browser = await chromium.launch({channel: 'chrome'});
const errors = [];
try {
  for (const [lang, t] of Object.entries(copy)) {
    try {
      const {me} = await seed(t);
      const ctx = await browser.newContext({
        viewport: {width: 402, height: 874},
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
        locale: lang === 'zh' ? 'zh-CN' : 'en-US',
      });
      await ctx.addInitScript(prefs => {
        for (const [k, v] of Object.entries(prefs)) localStorage.setItem(k, v);
      }, t.prefs);
      const page = await ctx.newPage();
      page.on('pageerror', e => errors.push(`${lang}: ${e.message}`));
      await page.goto(`${base}/auth`);
      await page.locator('input[type=email]').fill(me.email);
      await page.locator('input[type=password]').fill(password);
      await page.getByRole('button', {name: /^(Sign in|登录)$/}).click();
      await page.waitForURL(/\/today/, {timeout: 20000});
      const paths = {
        today: '/today',
        records: '/history',
        trends: '/trends',
        growth: '/growth',
        timeline: '/timeline',
        family: '/family',
      };
      const composer = await browser.newPage({viewport: {width: 1320, height: 2868}});
      for (const [i, [name, title, sub]] of t.shots.entries()) {
        await page.goto(base + paths[name]);
        await page.waitForTimeout(2500);
        if (name === 'family') {
          await page.locator('summary').first().click();
          await page.waitForTimeout(500);
        }
        const image = join(raw, `${lang}-${name}.png`);
        await page.screenshot({path: image});
        await composer.setContent(frame(title, sub, readFileSync(image).toString('base64'), lang));
        await composer.waitForFunction(
          () => document.images[0]?.complete && document.images[0].naturalWidth > 0,
        );
        await composer.waitForTimeout(300);
        await composer.screenshot({path: join(out, `${lang}-${i + 1}-${name}.png`)});
        console.log(`${lang}-${i + 1}-${name}.png`);
      }
      await composer.close();
      await ctx.close();
    } finally {
      for (const a of created.splice(0)) await a.sb.rpc('delete_account');
    }
  }
} finally {
  await browser.close();
  rmSync(raw, {recursive: true, force: true});
}
if (errors.length) {
  console.log('Page errors:\n' + errors.join('\n'));
  process.exitCode = 1;
}
