'use client';
import {AreaChart, Area, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis} from 'recharts';
import {useState} from 'react';
import {babyName, type Baby, type BabyEvent, type Feeding} from '@/lib/types';
import {minutesWithin, shortDuration} from '@/lib/events';
import {dayKey, localDay} from '@/lib/dates';
import {chartPalette, useDarkMode} from '@/lib/theme';
import {tr} from '@/lib/i18n';
import {toDisplay, useUnit} from '@/lib/units';
import {card, chip} from './ui';

type Metric = 'feed' | 'sleep' | 'diaper';
const metrics: [Metric, () => string][] = [
  ['feed', () => tr('喂奶', 'Feeding')],
  ['sleep', () => tr('睡眠', 'Sleep')],
  ['diaper', () => tr('尿布', 'Diapers')],
];

export default function TrendView({
  babies,
  feedings,
  events,
  now,
  days,
}: {
  babies: Baby[];
  feedings: Feeding[];
  /** Care records; null when this family's database has no care log yet. */
  events: BabyEvent[] | null;
  now: number;
  days: 7 | 30;
}) {
  const [picked, setPicked] = useState<Metric>('feed');
  const metric: Metric = events ? picked : 'feed';
  const care = events ?? [];
  const unit = useUnit();
  const palette = chartPalette(useDarkMode());
  const colors = palette.series;
  const rows = Array.from({length: days}, (_, i) => {
    const d = localDay();
    d.setDate(d.getDate() - (days - 1 - i));
    const key = dayKey(d);
    const row: Record<string, string | number> = {date: key, label: `${d.getMonth() + 1}/${d.getDate()}`};
    babies.forEach(b => (row[b.id] = 0));
    if (metric === 'feed') {
      feedings.forEach(f => {
        if (dayKey(new Date(f.fed_at)) === key && row[f.baby_id] !== undefined)
          row[f.baby_id] = Number(row[f.baby_id]) + (f.amount_ml ?? 0);
      });
      babies.forEach(b => (row[b.id] = toDisplay(Number(row[b.id]))));
    } else {
      const from = d.getTime();
      const to = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
      care.forEach(e => {
        if (row[e.baby_id] === undefined) return;
        if (metric === 'sleep' && e.kind === 'sleep')
          row[e.baby_id] = Number(row[e.baby_id]) + minutesWithin(e, from, to, now);
        if (metric === 'diaper' && e.kind === 'diaper' && dayKey(new Date(e.started_at)) === key)
          row[e.baby_id] = Number(row[e.baby_id]) + 1;
      });
      // Sleep is charted in hours.
      if (metric === 'sleep') babies.forEach(b => (row[b.id] = Math.round(Number(row[b.id]) / 6) / 10));
    }
    return row;
  });
  const since = localDay();
  since.setDate(since.getDate() - (days - 1));
  const chartUnit = metric === 'feed' ? unit : metric === 'sleep' ? tr('小时', 'h') : tr('次', '×');
  const heading = {
    feed: tr('每日总奶量', 'Daily total'),
    sleep: tr('每日睡眠', 'Sleep per day'),
    diaper: tr('每日尿布', 'Diapers per day'),
  }[metric];
  const stat = (value: string | number, label: string) => (
    <div>
      <strong className="text-lg">{value}</strong>
      <p className="mt-1 text-xs text-(--muted)">{label}</p>
    </div>
  );
  return (
    <>
      {events && (
        <div className="flex gap-2" role="radiogroup" aria-label={tr('趋势内容', 'What to chart')}>
          {metrics.map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={metric === key}
              className={chip(metric === key)}
              onClick={() => setPicked(key)}
            >
              {label()}
            </button>
          ))}
        </div>
      )}
      <section className={card}>
        <h2 className="text-lg font-semibold">{heading}</h2>
        <p className="mt-0.5 text-[13px] text-(--muted)">
          {tr(`单位 ${chartUnit} · 按本地日期统计`, `${chartUnit} · by local date`)}
        </p>
        {babies.length ? (
          <div
            className="mt-4 h-60 w-full"
            role="img"
            aria-label={tr(`${days} 天各宝宝：${heading}`, `${heading} for each baby over ${days} days`)}
          >
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={rows} margin={{top: 10, right: 5, left: -25, bottom: 0}}>
                <CartesianGrid vertical={false} stroke={palette.grid} />
                <XAxis
                  dataKey="label"
                  tick={{fontSize: 11, fill: palette.tick}}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={15}
                />
                <YAxis tick={{fontSize: 11, fill: palette.tick}} tickLine={false} axisLine={false} />
                <Tooltip
                  contentStyle={palette.tooltip}
                  formatter={(value, name) => [
                    `${value} ${chartUnit}`,
                    babies.find(b => b.id === name)?.nickname ||
                      babies.find(b => b.id === name)?.name ||
                      name,
                  ]}
                />
                <Legend
                  formatter={value =>
                    babies.find(b => b.id === value)?.nickname ||
                    babies.find(b => b.id === value)?.name ||
                    value
                  }
                />
                {babies.map((b, i) => (
                  <Area
                    key={b.id}
                    type="monotone"
                    dataKey={b.id}
                    name={b.id}
                    stroke={colors[i % colors.length]}
                    fill={colors[i % colors.length]}
                    fillOpacity={0.04}
                    strokeWidth={2.5}
                    dot={days === 7}
                    isAnimationActive={false}
                  />
                ))}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="mt-6 text-(--muted)">{tr('添加宝宝后即可查看趋势。', 'Add a baby to see trends.')}</p>
        )}
      </section>
      {babies.map((b, i) => {
        const items = feedings.filter(f => f.baby_id === b.id && new Date(f.fed_at) >= since);
        const completed = items.filter(
          (item): item is Feeding & {amount_ml: number} => item.amount_ml !== null,
        );
        const total = completed.reduce((s, f) => s + f.amount_ml, 0);
        const mine = care.filter(e => e.baby_id === b.id);
        const until = now + 1;
        const sleeps = mine.filter(
          e => e.kind === 'sleep' && minutesWithin(e, since.getTime(), until, now) > 0,
        );
        const sleepMinutes = sleeps.reduce(
          (sum, e) => sum + minutesWithin(e, since.getTime(), until, now),
          0,
        );
        const longest = Math.max(
          0,
          ...sleeps.map(
            e =>
              ((e.ended_at ? new Date(e.ended_at).getTime() : now) - new Date(e.started_at).getTime()) /
              60000,
          ),
        );
        const diapers = mine.filter(e => e.kind === 'diaper' && new Date(e.started_at) >= since);
        const wet = diapers.filter(e => e.diaper === 'wet' || e.diaper === 'both').length;
        const dirty = diapers.filter(e => e.diaper === 'dirty' || e.diaper === 'both').length;
        return (
          <section className={`${card} p-4!`} key={b.id}>
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full" style={{background: colors[i % colors.length]}} />
              <h3 className="text-[15px] font-semibold">{babyName(b)}</h3>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              {metric === 'feed' && (
                <>
                  {stat(toDisplay(total / days), tr(`${unit} / 天`, `${unit} / day`))}
                  {stat((items.length / days).toFixed(1), tr('次 / 天', 'feeds / day'))}
                  {stat(
                    completed.length ? toDisplay(total / completed.length) : 0,
                    tr(`${unit} / 次`, `${unit} / feed`),
                  )}
                </>
              )}
              {metric === 'sleep' && (
                <>
                  {stat(shortDuration(sleepMinutes / days), tr('每天', 'per day'))}
                  {stat((sleeps.length / days).toFixed(1), tr('段 / 天', 'sleeps / day'))}
                  {stat(longest >= 1 ? shortDuration(longest) : '—', tr('最长一觉', 'longest sleep'))}
                </>
              )}
              {metric === 'diaper' && (
                <>
                  {stat((diapers.length / days).toFixed(1), tr('次 / 天', 'per day'))}
                  {stat((wet / days).toFixed(1), tr('尿 / 天', 'wet / day'))}
                  {stat((dirty / days).toFixed(1), tr('便 / 天', 'dirty / day'))}
                </>
              )}
            </div>
          </section>
        );
      })}
      <p className="px-1 text-xs leading-relaxed text-(--soft)">
        {tr(
          '仅展示记录的描述性统计，不用于医疗判断。',
          'Descriptive statistics of your records only. Not for medical decisions.',
        )}
      </p>
    </>
  );
}
