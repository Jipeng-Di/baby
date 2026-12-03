'use client';
import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {ChevronDown, ChevronRight, Milk, Moon, Plus, Sunrise, X} from 'lucide-react';
import {EmptyState} from './ui';
import {tap} from '@/lib/native';
import {locale} from '@/lib/i18n';
import BabyAvatar from './BabyAvatar';
import {useWeather} from './WeatherCard';
import {moduleOn, useHomePrefs} from '@/lib/home-prefs';
import {babyAge, localDay, timeLabel} from '@/lib/dates';
import {
  babyName,
  type Baby,
  type BabyEvent,
  type DiaperType,
  type EventKind,
  type Feeding,
  typeLabels,
} from '@/lib/types';
import {
  diaperLabel,
  diaperTypes,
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
  /** Saves a diaper of this type for right now, in one tap. */
  onLogDiaper: (baby: Baby, type: DiaperType) => void;
  /** Starts a sleep now, in one tap. */
  onStartSleep: (baby: Baby) => void;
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

// One-tap saves ignore a second tap right after the first, so a double tap is not two records.
let lastOneTap = 0;
function once(save: () => void) {
  if (Date.now() - lastOneTap < 1200) return;
  lastOneTap = Date.now();
  void tap();
  save();
}
/** Height kept free above the tab bar for the Log button. */
const LOG_BAR = 64;
/** The fewest of today's records a card shows before "Show all"; taller screens show more. */
const PREVIEW_ROWS = 2;

/**
 * Elapsed time for a tile: big numbers with small units ("3h 8m"), so it fits a narrow tile in
 * either language.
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
      {ago && <small className={`ml-0.5 font-medium! ${unit}`}>{tr('前', 'ago')}</small>}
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
  onLogDiaper,
  onStartSleep,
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
  // Height a card has to fill, used to decide how many of today's records fit without scrolling.
  const [room, setRoom] = useState(0);
  // The "Log" sheet: which baby it is for, or null when closed.
  const [logFor, setLogFor] = useState<string | null>(null);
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
    if (!el) return;
    const available = () => {
      const tabBar = document.querySelector<HTMLElement>('[data-tab-bar]');
      const top = el.getBoundingClientRect().top + window.scrollY;
      // pt-1 + pb-5 on the scroller, plus the page dots under it (the carousel only).
      return Math.round(
        window.innerHeight - (tabBar?.offsetHeight ?? 0) - top - 24 - (multi ? 28 : 0) - LOG_BAR,
      );
    };
    const measure = () => {
      el.style.setProperty('--slide-min', `${Math.max(360, available())}px`);
      const tabBar = document.querySelector<HTMLElement>('[data-tab-bar]');
      document.documentElement.style.setProperty('--tab-bar', `${tabBar?.offsetHeight ?? 0}px`);
    };
    const remeasure = () => {
      measure();
      setRoom(available());
    };
    measure();
    // The observer also reports once right after observe(), which sets the first value.
    const observer = new ResizeObserver(remeasure);
    if (el.parentElement) observer.observe(el.parentElement);
    window.addEventListener('resize', remeasure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', remeasure);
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
    const rowBox = 'rounded-[20px] border p-2.5';
    const rowHead = 'flex min-h-8 w-full min-w-0 items-center gap-2 rounded-xl px-1 text-left';
    const rowLabel = 'flex shrink-0 items-center gap-1.5 text-[13px] font-semibold text-(--muted)';
    const rowValue =
      'flex shrink-0 items-baseline whitespace-nowrap text-[19px] leading-tight font-bold tracking-tight';
    const rowSub = 'ml-auto min-w-0 truncate text-xs text-(--muted)';
    const rowButton =
      'min-h-11 rounded-2xl border bg-(--surface)/75 px-1 text-sm font-semibold transition active:scale-[.97]';
    // Show as many of today's records as the card has room for: the rows above and the summary take
    // about this much height, and a record is 48px.
    const fixedHeight =
      28 + 104 + (showDiaper ? 112 : 0) + (showSleep ? 74 : 0) + 20 + (prefs.stats ? 56 : 36) + 46;
    const previewRows = Math.min(10, Math.max(PREVIEW_ROWS, Math.floor((room - fixedHeight) / 48)));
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
        className={`ui-card p-3.5! relative flex flex-1 flex-col overflow-hidden bg-gradient-to-br from-(--surface) ${warm ? 'to-(--warm-pale)' : 'to-(--surface-2)'}`}
      >
        <span className={`absolute inset-x-0 top-0 h-1 ${warm ? 'bg-[#e6aa75]' : 'bg-[#5ca789]'}`} />
        {/* One row per thing the family tracks: when it last happened, and buttons that log it. */}
        <div className="flex flex-col gap-2">
          <div
            className={`${rowBox} ${alert ? 'border-(--alert)/35 bg-(--alert-pale)' : warm ? 'border-(--warm-line) bg-(--warm-pale)' : 'border-(--line-strong) bg-(--brand-pale)'}`}
          >
            <button
              type="button"
              className={rowHead}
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
              <span className={rowLabel}>
                <Milk size={15} className="shrink-0 text-(--brand)" />
                {tr('喂奶', 'Feed')}
              </span>
              {gap && last ? (
                <>
                  <span className={`${rowValue} ${alert ? 'text-(--alert)' : 'text-(--ink)'}`}>
                    <Elapsed minutes={gap.minutes} ago />
                  </span>
                  <span className={rowSub}>
                    {last.amount_ml === null && !last.duration_min
                      ? tr('奶量待补充', 'amount pending')
                      : feedingAmount(last)}{' '}
                    · {recorderName(last.created_by)}
                  </span>
                </>
              ) : (
                <span className={rowSub}>{tr('还没有记录', 'Nothing yet')}</span>
              )}
            </button>
            <div
              className="mt-2 grid grid-cols-4 gap-2"
              role="group"
              aria-label={tr(`快捷记录喂奶 · ${unit}`, `Quick feed · ${unit}`)}
            >
              {quickAmounts.map(amount => (
                <button
                  key={amount}
                  className={`${rowButton} border-(--line-strong) text-(--brand) active:bg-(--brand-pale)`}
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
                className={`${rowButton} flex items-center justify-center gap-1 border-(--line-strong) text-(--brand) active:bg-(--brand-pale)`}
                aria-label={tr('输入奶量或亲喂时长', 'Enter amount or nursing time')}
                onClick={() => onStartFeed(baby, 0)}
              >
                {tr('其他', 'Other')}
              </button>
            </div>
          </div>
          {showDiaper && (
            <div className={`${rowBox} border-(--line) bg-(--surface)/70`}>
              <button
                type="button"
                className={rowHead}
                aria-label={
                  lastDiaper
                    ? tr(
                        `尿布：${agoText(now - new Date(lastDiaper.started_at).getTime())}，${eventDetail(lastDiaper, now)}。点按选择时间或加备注`,
                        `Diaper: ${agoText(now - new Date(lastDiaper.started_at).getTime())}, ${eventDetail(lastDiaper, now)}. Tap to set a time or add a note`,
                      )
                    : tr('尿布：还没有记录。点按记录尿布', 'Diaper: nothing yet. Tap to log a diaper')
                }
                onClick={() => onQuickDiaper(baby)}
              >
                <span className={rowLabel}>
                  <DiaperIcon size={15} className="shrink-0 text-(--warm)" />
                  {tr('尿布', 'Diaper')}
                </span>
                {lastDiaper ? (
                  <>
                    <span className={`${rowValue} text-(--ink)`}>
                      <Elapsed minutes={since(lastDiaper.started_at)} ago />
                    </span>
                    <span className={rowSub}>
                      {eventDetail(lastDiaper, now)} · {recorderName(lastDiaper.created_by)}
                    </span>
                  </>
                ) : (
                  <span className={rowSub}>{tr('还没有记录', 'Nothing yet')}</span>
                )}
              </button>
              <div
                className="mt-2 grid grid-cols-4 gap-2"
                role="group"
                aria-label={tr('快捷记录尿布', 'Quick diaper')}
              >
                {diaperTypes.map(type => (
                  <button
                    key={type}
                    type="button"
                    className={`${rowButton} border-(--warm-line) text-(--warm-ink) active:bg-(--warm-pale)`}
                    aria-label={tr(`记录尿布：${diaperLabel[type]()}`, `Log diaper: ${diaperLabel[type]()}`)}
                    onClick={() => once(() => onLogDiaper(baby, type))}
                  >
                    {type === 'both' ? tr('都有', 'Both') : diaperLabel[type]()}
                  </button>
                ))}
              </div>
            </div>
          )}
          {showSleep && (
            <div
              className={`${rowBox} flex items-center gap-2 ${asleep ? 'border-(--plum)/30 bg-(--plum-pale)' : 'border-(--line) bg-(--surface)/70'}`}
            >
              <button
                type="button"
                className={`${rowHead} min-h-11 flex-1 overflow-hidden`}
                aria-label={
                  asleep
                    ? tr(
                        `睡眠：已睡 ${durationText(since(asleep.started_at))}。点按修改`,
                        `Sleep: asleep for ${durationText(since(asleep.started_at))}. Tap to edit`,
                      )
                    : lastSleep?.ended_at
                      ? tr(
                          `睡眠：已醒 ${durationText(since(lastSleep.ended_at))}。点按补记一段睡眠`,
                          `Sleep: awake for ${durationText(since(lastSleep.ended_at))}. Tap to add a past sleep`,
                        )
                      : tr('睡眠：还没有记录。点按记录睡眠', 'Sleep: nothing yet. Tap to log sleep')
                }
                onClick={() => (asleep ? onEditEvent(asleep) : onStartEvent(baby, 'sleep', ['sleep']))}
              >
                <span className={`${rowLabel} ${asleep ? 'text-(--plum)!' : ''}`}>
                  <Moon size={15} className="shrink-0 text-(--plum)" />
                  {asleep
                    ? tr('睡着了', 'Asleep')
                    : lastSleep?.ended_at
                      ? tr('醒着', 'Awake')
                      : tr('睡眠', 'Sleep')}
                </span>
                {asleep ? (
                  <span className={`${rowValue} text-(--plum)`}>
                    <Elapsed minutes={since(asleep.started_at)} />
                  </span>
                ) : lastSleep?.ended_at ? (
                  <span className={`${rowValue} text-(--ink)`}>
                    <Elapsed minutes={since(lastSleep.ended_at)} />
                  </span>
                ) : (
                  <span className={rowSub}>{tr('还没有记录', 'Nothing yet')}</span>
                )}
              </button>
              {asleep ? (
                <button
                  type="button"
                  className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-2xl bg-(--plum) px-4 text-sm font-semibold text-white transition active:scale-[.97]"
                  aria-label={tr('记录醒了', 'Log wake-up')}
                  onClick={() => once(() => onWakeUp(asleep))}
                >
                  <Sunrise size={15} className="shrink-0" />
                  {tr('醒了', 'Wake')}
                </button>
              ) : (
                <button
                  type="button"
                  className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-2xl border border-(--plum)/35 bg-(--surface)/75 px-3.5 text-sm font-semibold text-(--plum) transition active:scale-[.97] active:bg-(--plum-pale)"
                  aria-label={tr('现在开始睡', 'Start sleep now')}
                  onClick={() => once(() => onStartSleep(baby))}
                >
                  <Moon size={15} className="shrink-0" />
                  {tr('开始睡', 'Start')}
                </button>
              )}
            </div>
          )}
        </div>
        {/* Today's records fill the middle of the card: the latest few, or all of them when opened. */}
        {todayRows.length === 0 ? (
          <div className="mt-2.5 flex flex-1 flex-col items-center justify-center gap-1 border-t border-(--line) px-4 py-6 text-center">
            <p className="text-sm font-semibold text-(--ink-2)">
              {tr('今天还没有记录', 'Nothing logged yet today')}
            </p>
            <p className="text-xs text-(--muted)">
              {tr('点上面的格子或奶量开始记录', 'Tap a tile or an amount above to start')}
            </p>
          </div>
        ) : (
          <div className="mt-2.5 flex flex-1 flex-col border-t border-(--line) pt-1">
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
              {todayRows.length > previewRows && (
                <ChevronDown
                  size={16}
                  className={`shrink-0 text-(--brand) transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                />
              )}
            </button>
            <div
              id={`today-feedings-${baby.id}`}
              className="mt-1 divide-y divide-(--line) rounded-2xl border border-(--line) bg-(--surface-2) px-3"
            >
              {(isExpanded ? todayRows : todayRows.slice(0, previewRows)).map(({feed: item, event}) =>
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
              {!isExpanded && todayRows.length > previewRows && (
                <button
                  type="button"
                  className="flex min-h-10 w-full items-center justify-center text-[13px] font-semibold text-(--brand)"
                  onClick={() => setExpanded(list => [...list, baby.id])}
                >
                  {tr(`查看今天全部 ${todayRows.length} 条`, `Show all ${todayRows.length} today`)}
                </button>
              )}
            </div>
          </div>
        )}
      </section>
    );
  }

  const logBaby = babies.find(b => b.id === logFor) ?? null;
  /** What the Log sheet offers: feeding always, then the sections this family keeps on Today. */
  function logChoices(baby: Baby) {
    const asleep = showSleep ? openSleep(events ?? [], baby.id) : undefined;
    return [
      {
        key: 'feed',
        label: tr('喂奶', 'Feed'),
        hint: tr('奶量或亲喂时长', 'Amount or nursing time'),
        icon: <Milk size={19} className="shrink-0 text-(--brand)" />,
        run: () => onStartFeed(baby, 0),
      },
      showDiaper && {
        key: 'diaper',
        label: tr('尿布', 'Diaper'),
        hint: tr('尿 · 便 · 都有 · 干净', 'Wet · Dirty · Both · Dry'),
        icon: <DiaperIcon size={19} className="shrink-0 text-(--warm)" />,
        run: () => onQuickDiaper(baby),
      },
      showSleep && {
        key: 'sleep',
        label: asleep ? tr('醒了', 'Woke up') : tr('睡眠', 'Sleep'),
        hint: asleep ? tr('结束这次睡眠', 'End this sleep') : tr('现在开始，或补记', 'Start now or add one'),
        icon: <Moon size={19} className="shrink-0 text-(--plum)" />,
        run: () => (asleep ? onWakeUp(asleep) : onStartEvent(baby, 'sleep', ['sleep'])),
      },
      !!events &&
        prefs.other && {
          key: 'other',
          label: tr('其他', 'Other'),
          hint: moreKinds.map(k => eventLabel[k]()).join(' · '),
          icon: <Plus size={19} className="shrink-0 text-(--brand)" />,
          run: () => onStartEvent(baby, moreKinds[0], moreKinds),
        },
    ].filter(c => !!c);
  }

  return (
    <div
      className="flex flex-col gap-3 pb-16"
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
            <div ref={scroller} className="mt-2.5 flex min-h-(--slide-min) flex-1 flex-col">
              {renderCard(babies[0], 0)}
            </div>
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
      {babies.length > 0 && (
        <div
          className="pointer-events-none fixed inset-x-0 z-10 mx-auto flex max-w-lg justify-center px-5"
          style={{bottom: 'calc(var(--tab-bar, 76px) + 10px)'}}
        >
          <button
            type="button"
            className="pointer-events-auto flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-(--brand-solid) text-base font-semibold text-white shadow-[0_10px_26px_rgba(20,84,60,.28)] transition active:scale-[.98]"
            onClick={() => {
              void tap();
              setLogFor((babies[current] ?? babies[0]).id);
            }}
          >
            <Plus size={19} className="shrink-0" />
            {tr('记录', 'Log')}
          </button>
        </div>
      )}
      {logBaby &&
        createPortal(
          <div
            className="fixed inset-0 z-30 flex items-end justify-center bg-[#10231b]/40"
            onMouseDown={e => {
              if (e.target === e.currentTarget) setLogFor(null);
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={tr('选择要记录的内容', 'Choose what to log')}
              className="safe-bottom w-full max-w-lg rounded-t-[32px] bg-(--surface-2) p-5 shadow-2xl"
            >
              <div className="mx-auto mb-4 h-1.5 w-12 rounded-full bg-(--line)" />
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm text-(--brand)">{babyName(logBaby)}</p>
                  <h2 className="text-2xl font-semibold">{tr('记录什么？', 'What to log?')}</h2>
                </div>
                <button
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-(--chip)"
                  aria-label={tr('关闭', 'Close')}
                  onClick={() => setLogFor(null)}
                >
                  <X size={20} />
                </button>
              </div>
              {multi && (
                <div
                  className="mt-3 flex gap-2 overflow-x-auto"
                  role="radiogroup"
                  aria-label={tr('给哪个宝宝记录', 'Which baby')}
                >
                  {babies.map(b => (
                    <button
                      key={b.id}
                      type="button"
                      role="radio"
                      aria-checked={b.id === logBaby.id}
                      className={`min-h-10 shrink-0 rounded-full border px-4 text-sm font-semibold transition ${b.id === logBaby.id ? 'border-(--brand) bg-(--brand-pale) text-(--brand)' : 'border-(--line) text-(--muted)'}`}
                      onClick={() => setLogFor(b.id)}
                    >
                      {babyName(b)}
                    </button>
                  ))}
                </div>
              )}
              <div className="mt-4 grid grid-cols-2 gap-2.5">
                {logChoices(logBaby).map(choice => (
                  <button
                    key={choice.key}
                    type="button"
                    className="flex min-h-[76px] flex-col items-start justify-center gap-1 rounded-2xl border border-(--line) bg-(--surface) px-4 text-left transition active:scale-[.98] active:bg-(--brand-pale)"
                    onClick={() => {
                      setLogFor(null);
                      choice.run();
                    }}
                  >
                    <span className="flex items-center gap-2 text-[17px] font-semibold text-(--ink)">
                      {choice.icon}
                      {choice.label}
                    </span>
                    {choice.hint && (
                      <span className="w-full truncate text-xs text-(--muted)">{choice.hint}</span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
