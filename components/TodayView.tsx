'use client';
import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {ChevronDown, ChevronRight, Milk, Moon, Pencil, Plus, Sunrise} from 'lucide-react';
import {EmptyState} from './ui';
import {tap} from '@/lib/native';
import {locale} from '@/lib/i18n';
import BabyAvatar from './BabyAvatar';
import {useWeather} from './WeatherCard';
import {moduleOn, useHomePrefs} from '@/lib/home-prefs';
import {babyAge, localDay, timeLabel} from '@/lib/dates';
import {babyName, type Baby, type BabyEvent, type EventKind, type Feeding, typeLabels} from '@/lib/types';
import {
  durationText,
  eventDetail,
  eventKinds,
  eventLabel,
  openSleep,
  shortDuration,
  summarize,
} from '@/lib/events';
import {DiaperIcon, EventBadge} from './event-ui';
import {tr} from '@/lib/i18n';
import {quickAmountsFor} from '@/lib/quick-amounts';
import {feedingAmount, minutesLabel, useUnit, volumeLabel, volumeNumber} from '@/lib/units';

// After this long without a feeding, the "since last feeding" counter turns to the alert color.
const LONG_GAP_MINUTES = 180;
// Matches the carousel's px-5 / scroll-px-5 inset.
const EDGE = 20;
const ACTIVE_KEY = 'today-active-baby';

type Props = {
  babies: Baby[];
  feedings: Feeding[];
  avatarUrls: Record<string, string>;
  now: number;
  recorderName: (userId: string) => string;
  onStartFeed: (baby: Baby, amount: number) => void;
  onEditFeed: (item: Feeding) => void;
  /** Care events (sleep, diapers…), or null while the table doesn't exist yet. */
  events: BabyEvent[] | null;
  /** `kinds` limits the sheet's type picker; a single kind hides it. */
  onStartEvent: (baby: Baby, kind: EventKind, kinds?: EventKind[]) => void;
  /** Opens the one-tap diaper choices. */
  onQuickDiaper: (baby: Baby) => void;
  onEditEvent: (item: BabyEvent) => void;
  onWakeUp: (item: BabyEvent) => void;
  onAddBaby: () => void;
};
type Gap = {minutes: number; hours: number; rest: number; long: boolean};

/** Time-of-day greeting for the page title. */
function greeting(now: number) {
  const h = new Date(now).getHours();
  if (h < 5) return tr('夜深了，辛苦了', 'Late night, you’re doing great');
  if (h < 11) return tr('早上好', 'Good morning');
  if (h < 14) return tr('中午好', 'Good afternoon');
  if (h < 18) return tr('下午好', 'Good afternoon');
  return tr('晚上好', 'Good evening');
}
/** "just now", "25 min ago", "1 h 5 min ago". */
function agoText(ms: number) {
  const minutes = ms / 60000;
  if (minutes < 1) return tr('刚刚', 'just now');
  return tr(`${durationText(minutes)}前`, `${durationText(minutes)} ago`);
}
function gapSince(item: Feeding | undefined, now: number): Gap | null {
  if (!item) return null;
  const minutes = Math.max(0, Math.floor((now - new Date(item.fed_at).getTime()) / 60000));
  return {minutes, hours: Math.floor(minutes / 60), rest: minutes % 60, long: minutes >= LONG_GAP_MINUTES};
}

/**
 * Elapsed time for a tile: big numbers with small units ("3h 8m"), so it fits a narrow tile in
 * either language. "ago" is added while there is room for it (under ten hours).
 */
function Elapsed({minutes, ago = false}: {minutes: number; ago?: boolean}) {
  const m = Math.max(0, Math.floor(minutes));
  if (m < 1) return <span className="text-[15px] leading-[1.5]">{tr('刚刚', 'Just now')}</span>;
  const h = Math.floor(m / 60);
  const parts: [number, string][] =
    h >= 24
      ? [
          [Math.floor(h / 24), tr('天', 'd')],
          [h % 24, tr('小时', 'h')],
        ]
      : h
        ? [
            [h, tr('小时', 'h')],
            [m % 60, tr('分', 'm')],
          ]
        : [[m, tr('分钟', 'm')]];
  const unit = 'text-[10px] font-semibold text-(--muted)';
  return (
    <>
      {parts.map(([n, u], i) => (
        <span key={u} className={i ? 'ml-0.5' : ''}>
          {n}
          <small className={unit}>{u}</small>
        </span>
      ))}
      {ago && h < 10 && <small className={`ml-0.5 font-medium! ${unit}`}>{tr('前', 'ago')}</small>}
    </>
  );
}

export default function TodayView({
  babies,
  feedings,
  avatarUrls,
  now,
  recorderName,
  onStartFeed,
  onEditFeed,
  events,
  onStartEvent,
  onQuickDiaper,
  onEditEvent,
  onWakeUp,
  onAddBaby,
}: Props) {
  const unit = useUnit();
  const prefs = useHomePrefs();
  const weather = useWeather(now, prefs.weather);
  // Sections this device shows; care sections also need the care-log table to exist.
  const showDiaper = !!events && moduleOn(prefs.diaper, now);
  const showSleep = !!events && moduleOn(prefs.sleep, now);
  // The "more" row offers whatever has no tile of its own.
  const moreKinds = eventKinds.filter(k => !(k === 'diaper' && showDiaper) && !(k === 'sleep' && showSleep));
  const [expanded, setExpanded] = useState<string[]>([]);
  const [active, setActive] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const restored = useRef(false);
  const multi = babies.length > 1;
  const current = Math.min(active, Math.max(0, babies.length - 1));

  const start = localDay(new Date(now));
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  const todayFeedings = feedings.filter(f => {
    const t = new Date(f.fed_at).getTime();
    return t >= start.getTime() && t < end.getTime();
  });
  const lastByBaby = new Map<string, Feeding>();
  for (const item of feedings) if (!lastByBaby.has(item.baby_id)) lastByBaby.set(item.baby_id, item);

  // Scroll offset at which slide `index` is snapped: earlier slides align to the start, the last slide to the end.
  function snapLeft(index: number) {
    const el = scroller.current;
    const slide = el?.children[index] as HTMLElement | undefined;
    if (!el || !slide) return 0;
    const left =
      index === babies.length - 1
        ? slide.offsetLeft + slide.offsetWidth + EDGE - el.clientWidth
        : slide.offsetLeft - EDGE;
    return Math.max(0, Math.min(el.scrollWidth - el.clientWidth, left));
  }
  function remember(index: number) {
    try {
      localStorage.setItem(ACTIVE_KEY, babies[index].id);
    } catch {}
  }
  function scrollToIndex(index: number, behavior: ScrollBehavior = 'smooth') {
    scroller.current?.scrollTo({left: snapLeft(index), behavior});
  }
  function select(index: number) {
    setActive(index);
    remember(index);
    if (multi) scrollToIndex(index);
  }
  function onScroll() {
    const el = scroller.current;
    if (!el) return;
    let index = 0;
    let best = Infinity;
    babies.forEach((_, i) => {
      const distance = Math.abs(snapLeft(i) - el.scrollLeft);
      if (distance < best) {
        best = distance;
        index = i;
      }
    });
    if (index !== active) {
      setActive(index);
      remember(index);
    }
  }
  // Each card fills the space down to the tab bar, but grows only with its own content: the carousel
  // aligns cards to the top, so expanding one card no longer stretches the others. The fill height is
  // written straight to a CSS variable on the scroller.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!multi || !el) return;
    const measure = () => {
      const tabBar = document.querySelector<HTMLElement>('[data-tab-bar]');
      const top = el.getBoundingClientRect().top + window.scrollY;
      // pt-1 + pb-5 on the scroller, plus the page dots under it.
      const room = window.innerHeight - (tabBar?.offsetHeight ?? 0) - top - 24 - 28;
      el.style.setProperty('--slide-min', `${Math.max(360, Math.round(room))}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (el.parentElement) observer.observe(el.parentElement);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [multi]);
  // Reopen on the baby the user last looked at.
  useEffect(() => {
    if (!multi || restored.current) return;
    restored.current = true;
    let id: string | null = null;
    try {
      id = localStorage.getItem(ACTIVE_KEY);
    } catch {}
    const index = babies.findIndex(b => b.id === id);
    if (index > 0) {
      setActive(index);
      scrollToIndex(index, 'auto');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [multi, babies]);

  function renderCard(baby: Baby, i: number) {
    const items = todayFeedings.filter(f => f.baby_id === baby.id);
    const last = lastByBaby.get(baby.id);
    const gap = gapSince(last, now);
    const total = items.reduce((sum, f) => sum + (f.amount_ml ?? 0), 0);
    const minutes = items.reduce((sum, f) => sum + (f.amount_ml === null ? (f.duration_min ?? 0) : 0), 0);
    const isExpanded = expanded.includes(baby.id);
    const care = (events ?? []).filter(e => e.baby_id === baby.id);
    const careToday = care.filter(e => {
      const t = new Date(e.started_at).getTime();
      return t >= start.getTime() && t < end.getTime();
    });
    const asleep = showSleep ? openSleep(care, baby.id) : undefined;
    const lastSleep = care.find(e => e.kind === 'sleep' && e.ended_at);
    const careSummary = summarize(care, start.getTime(), end.getTime(), now);
    const lastDiaper = care.find(e => e.kind === 'diaper');
    // Today's feeds and care records in one list, newest first.
    const todayRows = [
      ...items.map(f => ({at: f.fed_at, feed: f, event: null})),
      ...careToday.map(e => ({at: e.started_at, feed: null, event: e})),
    ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
    const quickAmounts = quickAmountsFor(feedings, baby.id, 3);
    const warm = i % 2 === 1;
    const since = (iso: string) => (now - new Date(iso).getTime()) / 60000;
    const alert = prefs.gapAlert && !!gap?.long;
    const tile =
      'flex min-h-[104px] min-w-0 flex-col justify-center gap-1 rounded-[18px] border px-2 py-2 text-left transition active:scale-[.98]';
    const tileLabel = 'flex items-center gap-1 text-[11px] font-semibold text-(--muted)';
    const tileValue =
      'flex items-baseline whitespace-nowrap text-[18px] leading-tight font-bold tracking-tight';
    const tileSub = 'truncate text-[11px] leading-tight text-(--muted)';
    const columns = 1 + Number(showDiaper) + Number(showSleep);
    // What the one-line summary says; with stats hidden it is only a way into today's list.
    const summaryParts = prefs.stats
      ? [
          total > 0 ? volumeLabel(total) : '',
          minutes > 0 ? tr(`亲喂 ${minutesLabel(minutes)}`, `nursing ${minutesLabel(minutes)}`) : '',
          items.length ? tr(`${items.length} 次`, `${items.length} feeds`) : '',
          showDiaper && careSummary.diapers
            ? tr(`尿布 ${careSummary.diapers}`, `${careSummary.diapers} diapers`)
            : '',
          showSleep && careSummary.sleepMinutes >= 1
            ? tr(
                `睡 ${shortDuration(careSummary.sleepMinutes)}`,
                `slept ${shortDuration(careSummary.sleepMinutes)}`,
              )
            : '',
        ].filter(Boolean)
      : [];
    return (
      <section
        className={`ui-card p-3.5! relative flex flex-col overflow-hidden bg-gradient-to-br from-(--surface) ${warm ? 'to-(--warm-pale)' : 'to-(--surface-2)'}`}
      >
        <span className={`absolute inset-x-0 top-0 h-1 ${warm ? 'bg-[#e6aa75]' : 'bg-[#5ca789]'}`} />
        {/* "Last time" for each thing the family tracks; tapping a tile logs that thing. */}
        <div className="grid gap-2" style={{gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`}}>
          <button
            type="button"
            className={`${tile} ${alert ? 'border-(--alert)/35 bg-(--alert-pale)' : warm ? 'border-(--warm-line) bg-(--warm-pale)' : 'border-(--line-strong) bg-(--brand-pale)'}`}
            aria-label={
              gap && last
                ? tr(
                    `喂奶：${agoText(now - new Date(last.fed_at).getTime())}，${feedingAmount(last)}。点按记录喂奶`,
                    `Feed: ${agoText(now - new Date(last.fed_at).getTime())}, ${feedingAmount(last)}. Tap to log a feed`,
                  )
                : tr('喂奶：还没有记录。点按记录喂奶', 'Feed: nothing yet. Tap to log a feed')
            }
            onClick={() => onStartFeed(baby, 0)}
          >
            <span className={tileLabel}>
              <Milk size={13} className="shrink-0 text-(--brand)" />
              {tr('喂奶', 'Feed')}
            </span>
            {gap && last ? (
              <>
                <span className={`${tileValue} ${alert ? 'text-(--alert)' : 'text-(--ink)'}`}>
                  <Elapsed minutes={gap.minutes} ago />
                </span>
                <span className={tileSub}>
                  {last.amount_ml === null && !last.duration_min
                    ? tr('奶量待补充', 'amount pending')
                    : feedingAmount(last)}{' '}
                  · {recorderName(last.created_by)}
                </span>
              </>
            ) : (
              <>
                <span className={`${tileValue} text-(--faint)`}>—</span>
                <span className={`${tileSub} font-semibold text-(--brand)!`}>{tr('记一次', 'Log one')}</span>
              </>
            )}
          </button>
          {showDiaper && (
            <button
              type="button"
              className={`${tile} border-(--line) bg-(--surface)/70`}
              aria-label={
                lastDiaper
                  ? tr(
                      `尿布：${agoText(now - new Date(lastDiaper.started_at).getTime())}，${eventDetail(lastDiaper, now)}。点按记录尿布`,
                      `Diaper: ${agoText(now - new Date(lastDiaper.started_at).getTime())}, ${eventDetail(lastDiaper, now)}. Tap to log a diaper`,
                    )
                  : tr('尿布：还没有记录。点按记录尿布', 'Diaper: nothing yet. Tap to log a diaper')
              }
              onClick={() => onQuickDiaper(baby)}
            >
              <span className={tileLabel}>
                <DiaperIcon size={13} className="shrink-0 text-(--warm)" />
                {tr('尿布', 'Diaper')}
              </span>
              {lastDiaper ? (
                <>
                  <span className={`${tileValue} text-(--ink)`}>
                    <Elapsed minutes={since(lastDiaper.started_at)} ago />
                  </span>
                  <span className={tileSub}>
                    {eventDetail(lastDiaper, now)} · {recorderName(lastDiaper.created_by)}
                  </span>
                </>
              ) : (
                <>
                  <span className={`${tileValue} text-(--faint)`}>—</span>
                  <span className={`${tileSub} font-semibold text-(--brand)!`}>
                    {tr('记一次', 'Log one')}
                  </span>
                </>
              )}
            </button>
          )}
          {showSleep &&
            (asleep ? (
              <button
                type="button"
                className={`${tile} border-(--plum)/30 bg-(--plum-pale)`}
                aria-label={tr(
                  `睡眠：已睡 ${durationText(since(asleep.started_at))}。点按记录醒了`,
                  `Sleep: asleep for ${durationText(since(asleep.started_at))}. Tap when the baby wakes`,
                )}
                onClick={() => {
                  void tap();
                  onWakeUp(asleep);
                }}
              >
                <span className={`${tileLabel} text-(--plum)!`}>
                  <Moon size={13} className="shrink-0" />
                  {tr('睡着了', 'Asleep')}
                </span>
                <span className={`${tileValue} text-(--plum)`}>
                  <Elapsed minutes={since(asleep.started_at)} />
                </span>
                <span className="flex min-h-6 items-center justify-center gap-1 self-start whitespace-nowrap rounded-full bg-(--plum) px-2 text-[11px] font-semibold text-white">
                  <Sunrise size={12} className="shrink-0" />
                  {tr('醒了', 'Wake')}
                </span>
              </button>
            ) : (
              <button
                type="button"
                className={`${tile} border-(--line) bg-(--surface)/70`}
                aria-label={
                  lastSleep?.ended_at
                    ? tr(
                        `睡眠：已醒 ${durationText(since(lastSleep.ended_at))}。点按记录睡觉`,
                        `Sleep: awake for ${durationText(since(lastSleep.ended_at))}. Tap to log sleep`,
                      )
                    : tr('睡眠：还没有记录。点按记录睡觉', 'Sleep: nothing yet. Tap to log sleep')
                }
                onClick={() => onStartEvent(baby, 'sleep', ['sleep'])}
              >
                <span className={tileLabel}>
                  <Moon size={13} className="shrink-0 text-(--plum)" />
                  {lastSleep?.ended_at ? tr('醒着', 'Awake') : tr('睡眠', 'Sleep')}
                </span>
                <span className={`${tileValue} ${lastSleep?.ended_at ? 'text-(--ink)' : 'text-(--faint)'}`}>
                  {lastSleep?.ended_at ? <Elapsed minutes={since(lastSleep.ended_at)} /> : '—'}
                </span>
                <span className={`${tileSub} font-semibold text-(--plum)!`}>
                  {tr('开始睡', 'Start sleep')}
                </span>
              </button>
            ))}
        </div>
        <div
          className="mt-2 grid grid-cols-4 gap-2"
          role="group"
          aria-label={tr(`快捷记录喂奶 · ${unit}`, `Quick feed · ${unit}`)}
        >
          {quickAmounts.map(amount => (
            <button
              key={amount}
              className="min-h-11 rounded-2xl border border-(--line-strong) bg-(--surface)/75 px-1 text-sm font-semibold text-(--brand) shadow-[0_3px_10px_rgba(32,84,63,.05)] transition active:scale-[.97] active:bg-(--brand-pale)"
              aria-label={tr(`记录 ${volumeLabel(amount)}`, `Log ${volumeLabel(amount)}`)}
              onClick={() => {
                void tap();
                onStartFeed(baby, amount);
              }}
            >
              +{volumeNumber(amount)}
            </button>
          ))}
          <button
            type="button"
            className="flex min-h-11 items-center justify-center gap-1 rounded-2xl bg-(--brand-solid) px-1 text-sm font-semibold text-white transition active:scale-[.97]"
            aria-label={tr('输入奶量或亲喂时长', 'Enter amount or nursing time')}
            onClick={() => onStartFeed(baby, 0)}
          >
            <Pencil size={14} className="shrink-0" />
            {tr('其他', 'Other')}
          </button>
        </div>
        <p className="mt-1 px-1 text-[10px] text-(--soft)">
          {tr(`点数字快捷记录喂奶，单位 ${unit}`, `Tap a number to log a feed in ${unit}`)}
        </p>
        {todayRows.length > 0 && (
          <div className="mt-1.5 border-t border-(--line) pt-1">
            <button
              type="button"
              aria-expanded={isExpanded}
              aria-controls={`today-feedings-${baby.id}`}
              className="flex min-h-9 w-full items-center justify-between gap-2 rounded-xl px-1 py-1.5 text-left text-[13px] leading-snug transition active:bg-(--surface)/70"
              onClick={() =>
                setExpanded(list =>
                  list.includes(baby.id) ? list.filter(id => id !== baby.id) : [...list, baby.id],
                )
              }
            >
              <span className="min-w-0">
                <span className="font-semibold text-(--brand)">{tr('今日', 'Today')}</span>
                <span className="text-(--ink-2)">
                  {summaryParts.length
                    ? ` · ${summaryParts.join(' · ')}`
                    : tr(` · ${todayRows.length} 条记录`, ` · ${todayRows.length} records`)}
                </span>
              </span>
              <ChevronDown
                size={16}
                className={`shrink-0 text-(--brand) transition-transform ${isExpanded ? 'rotate-180' : ''}`}
              />
            </button>
            <div
              id={`today-feedings-${baby.id}`}
              hidden={!isExpanded}
              className="mt-1 divide-y divide-(--line) rounded-2xl border border-(--line) bg-(--surface-2) px-3"
            >
              {todayRows.map(({feed: item, event}) =>
                item ? (
                  <button
                    key={item.id}
                    type="button"
                    className="flex min-h-12 w-full items-center gap-2 text-left text-sm"
                    onClick={() => onEditFeed(item)}
                  >
                    <span className="w-12 font-semibold text-(--ink)">{timeLabel(item.fed_at)}</span>
                    <span className="min-w-0 flex-1 truncate text-(--muted)">
                      {typeLabels[item.feeding_type]} · {recorderName(item.created_by)}
                    </span>
                    <strong className="text-(--ink)">{feedingAmount(item)}</strong>
                    <ChevronRight size={16} className="text-(--faint)" />
                  </button>
                ) : event ? (
                  <button
                    key={event.id}
                    type="button"
                    className="flex min-h-12 w-full items-center gap-2 text-left text-sm"
                    onClick={() => onEditEvent(event)}
                  >
                    <span className="w-12 font-semibold text-(--ink)">{timeLabel(event.started_at)}</span>
                    <EventBadge kind={event.kind} size={24} />
                    <span className="min-w-12 flex-1 truncate text-(--muted)">
                      {eventLabel[event.kind]()}
                      {event.kind === 'medicine' && event.note ? ` · ${event.note}` : ''}
                    </span>
                    <strong className="min-w-0 truncate text-(--ink)">{eventDetail(event, now)}</strong>
                    <ChevronRight size={16} className="text-(--faint)" />
                  </button>
                ) : null,
              )}
            </div>
          </div>
        )}
        {events && prefs.other && (
          <button
            type="button"
            className="mt-1.5 flex min-h-10 w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-(--line-strong) px-3 text-[13px] font-semibold text-(--brand) transition active:bg-(--surface)/70"
            onClick={() => onStartEvent(baby, moreKinds[0], moreKinds)}
          >
            <Plus size={15} className="shrink-0" />
            <span className="truncate">
              {tr('其他记录', 'More')}
              <span className="font-medium text-(--muted)">
                {' '}
                · {moreKinds.map(k => eventLabel[k]()).join(' · ')}
              </span>
            </span>
          </button>
        )}
      </section>
    );
  }

  return (
    <div
      className="flex flex-col gap-3"
      style={{
        minHeight: 'calc(100dvh - max(24px, env(safe-area-inset-top)) - 88px - env(safe-area-inset-bottom))',
      }}
    >
      <header className="flex items-end justify-between gap-3 px-1">
        <div className="min-w-0">
          <p className="page-kicker truncate">
            {new Date(now).toLocaleDateString(locale(), {month: 'long', day: 'numeric', weekday: 'long'})}
          </p>
          <h1 className="page-title truncate">{greeting(now)}</h1>
        </div>
        {weather.chip}
      </header>
      {weather.panel}
      {babies.length === 0 ? (
        <EmptyState
          kind="baby"
          title={tr('还没有宝宝', 'No baby yet')}
          text={tr(
            '添加宝宝后，这里会显示距上次喂奶的时间和今天的记录。',
            'Add your baby to see time since the last feed and today’s log here.',
          )}
          action={tr('添加宝宝', 'Add baby')}
          onAction={onAddBaby}
        />
      ) : (
        <div className="flex flex-1 flex-col">
          <div
            className="no-scrollbar flex gap-2 overflow-x-auto"
            role="tablist"
            aria-label={tr('切换宝宝', 'Switch baby')}
          >
            {babies.map((baby, i) => {
              const selected = i === current;
              return (
                <button
                  key={baby.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`baby-slide-${baby.id}`}
                  className={`flex min-h-[56px] flex-1 items-center gap-2.5 rounded-[20px] border px-3 py-2 text-left transition active:scale-[.98] ${babies.length > 2 ? 'min-w-[46%]' : 'min-w-0'} ${selected ? 'border-(--brand) bg-(--brand-pale) shadow-[0_4px_14px_rgba(19,121,91,.12)]' : 'border-(--line) bg-(--surface)/70'}`}
                  onClick={() => select(i)}
                >
                  <BabyAvatar
                    baby={baby}
                    url={avatarUrls[baby.id]}
                    tone={i % 2 ? 'warm' : 'green'}
                    small
                    onTint={selected}
                  />
                  <span className="min-w-0">
                    <span
                      className={`block truncate text-[15px] font-semibold ${selected ? 'text-(--brand)' : 'text-(--ink)'}`}
                    >
                      {babyName(baby)}
                    </span>
                    <span className="block truncate text-xs text-(--muted)">{babyAge(baby.birthday)}</span>
                  </span>
                </button>
              );
            })}
          </div>
          {!multi ? (
            <div className="mt-2.5 flex flex-1 flex-col">{renderCard(babies[0], 0)}</div>
          ) : (
            <>
              <div
                ref={scroller}
                onScroll={onScroll}
                className="no-scrollbar relative -mx-5 mt-1.5 flex flex-1 snap-x snap-mandatory items-start gap-3 overflow-x-auto overscroll-x-contain scroll-px-5 px-5 pb-5 pt-1"
                aria-roledescription="carousel"
                aria-label={tr('宝宝卡片，左右滑动切换', 'Baby cards, swipe to switch')}
              >
                {babies.map((baby, i) => (
                  <div
                    key={baby.id}
                    id={`baby-slide-${baby.id}`}
                    role="tabpanel"
                    aria-roledescription="slide"
                    aria-label={tr(
                      `${babyName(baby)}，第 ${i + 1} 个，共 ${babies.length} 个`,
                      `${babyName(baby)}, ${i + 1} of ${babies.length}`,
                    )}
                    className={`flex min-h-(--slide-min) w-[calc(100%-56px)] shrink-0 flex-col snap-always ${i === babies.length - 1 ? 'snap-end' : 'snap-start'}`}
                  >
                    {renderCard(baby, i)}
                  </div>
                ))}
                <div aria-hidden className="w-2 shrink-0" />
              </div>
              <div className="-mt-3 flex justify-center gap-1.5" aria-hidden>
                {babies.map((baby, i) => (
                  <span
                    key={baby.id}
                    className={`h-1.5 rounded-full transition-all ${i === current ? 'w-5 bg-(--brand)' : 'w-1.5 bg-(--faint)/60'}`}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
