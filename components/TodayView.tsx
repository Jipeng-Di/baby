'use client';
import {type ReactNode, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {ChevronRight, Milk, Moon, Plus, Sunrise, X} from 'lucide-react';
import {EmptyState} from './ui';
import {tap} from '@/lib/native';
import {locale} from '@/lib/i18n';
import BabyAvatar from './BabyAvatar';
import {useWeather} from './WeatherCard';
import {DayRhythm} from './HistoryCalendar';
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
  eventTime,
  onDay,
  openSleep,
  shortDuration,
  summarize,
} from '@/lib/events';
import {DiaperIcon} from './event-ui';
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
type DetailKind = 'feed' | 'diaper' | 'sleep';

/**
 * Elapsed time for a tile: big numbers with small units ("3h 8m"), so it fits a narrow tile in
 * either language.
 */
function Elapsed({minutes, ago = false}: {minutes: number; ago?: boolean}) {
  const m = Math.max(0, Math.floor(minutes));
  if (m < 1) return <span className="text-[22px]">{tr('刚刚', 'Just now')}</span>;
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
  const unit = 'text-[11px] font-semibold text-(--muted)';
  return (
    <>
      {parts.map(([n, u], i) => (
        <span key={u} className={i ? 'ml-1' : ''}>
          {n}
          <small className={`ml-px ${unit}`}>{u}</small>
        </span>
      ))}
      {ago && <small className={`font-medium! ${unit} ${tr('ml-px', 'ml-1')}`}>{tr('前', 'ago')}</small>}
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
  // Height the cards have to fill; spare room is used for today's latest records and the day strip.
  const [room, setRoom] = useState(0);
  // Today's records of one kind, opened by tapping the top of a card.
  const [detail, setDetail] = useState<{baby: string; kind: DetailKind} | null>(null);
  const [active, setActive] = useState(0);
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
    measure();
    // The tab bar is watched too: its height changes once the safe-area inset is known.
    const observer = new ResizeObserver(() => {
      measure();
      setRoom(available());
    });
    if (el.parentElement) observer.observe(el.parentElement);
    const tabBar = document.querySelector<HTMLElement>('[data-tab-bar]');
    if (tabBar) observer.observe(tabBar);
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

  /** Everything the cards and the detail sheet need to know about one baby's day. */
  function dayOf(baby: Baby) {
    const feeds = todayFeedings.filter(f => f.baby_id === baby.id);
    const last = lastByBaby.get(baby.id);
    const care = (events ?? []).filter(e => e.baby_id === baby.id);
    const today = care.filter(e => onDay(e, start.getTime(), end.getTime(), now));
    return {
      feeds,
      last,
      gap: gapSince(last, now),
      total: feeds.reduce((sum, f) => sum + (f.amount_ml ?? 0), 0),
      nursing: feeds.reduce((sum, f) => sum + (f.amount_ml === null ? (f.duration_min ?? 0) : 0), 0),
      asleep: showSleep ? openSleep(care, baby.id) : undefined,
      lastSleep: care.find(e => e.kind === 'sleep' && e.ended_at),
      lastDiaper: care.find(e => e.kind === 'diaper'),
      today,
      diapers: today.filter(e => e.kind === 'diaper'),
      sleeps: today.filter(e => e.kind === 'sleep'),
      summary: summarize(care, start.getTime(), end.getTime(), now),
    };
  }
  /** Today's numbers for one kind of record, e.g. "695 ml · 4×". */
  function todayText(day: ReturnType<typeof dayOf>, kind: DetailKind) {
    if (kind === 'feed')
      return [
        day.total > 0 ? volumeLabel(day.total) : '',
        day.nursing > 0 ? minutesLabel(day.nursing) : '',
        day.feeds.length ? tr(`${day.feeds.length} 次`, `${day.feeds.length}×`) : '',
      ]
        .filter(Boolean)
        .join(' · ');
    if (kind === 'diaper')
      return day.summary.diapers ? tr(`${day.summary.diapers} 次`, `${day.summary.diapers}×`) : '';
    return day.summary.sleepMinutes >= 1 ? shortDuration(day.summary.sleepMinutes) : '';
  }

  /** Today's records of one kind as tappable rows, newest first. */
  function recordRows(day: ReturnType<typeof dayOf>, kind: DetailKind, limit: number, picked?: () => void) {
    const row = 'flex min-h-11 w-full items-center gap-2 text-left text-sm';
    return kind === 'feed'
      ? day.feeds.slice(0, limit).map(item => (
          <button
            key={item.id}
            type="button"
            className={row}
            onClick={() => {
              picked?.();
              onEditFeed(item);
            }}
          >
            <span className="w-12 font-semibold text-(--ink)">{timeLabel(item.fed_at)}</span>
            <span className="min-w-0 flex-1 truncate text-(--muted)">
              {typeLabels[item.feeding_type]} · {recorderName(item.created_by)}
            </span>
            <strong className="text-(--ink)">{feedingAmount(item)}</strong>
            <ChevronRight size={16} className="text-(--faint)" />
          </button>
        ))
      : (kind === 'diaper' ? day.diapers : day.sleeps).slice(0, limit).map(event => (
          <button
            key={event.id}
            type="button"
            className={row}
            onClick={() => {
              picked?.();
              onEditEvent(event);
            }}
          >
            <span className="shrink-0 font-semibold text-(--ink)">{eventTime(event)}</span>
            <span className="min-w-0 flex-1 truncate text-(--muted)">
              {recorderName(event.created_by)}
              {event.note ? ` · ${event.note}` : ''}
            </span>
            <strong className="min-w-0 truncate text-(--ink)">{eventDetail(event, now)}</strong>
            <ChevronRight size={16} className="shrink-0 text-(--faint)" />
          </button>
        ));
  }

  // Three cards per baby, one for each thing the family tracks. The top of a card opens today's
  // records of that kind; the buttons under it log a new one.
  function renderCard(baby: Baby) {
    const day = dayOf(baby);
    const {last, gap, asleep, lastSleep, lastDiaper} = day;
    const quickAmounts = quickAmountsFor(feedings, baby.id, 3);
    const since = (iso: string) => (now - new Date(iso).getTime()) / 60000;
    const alert = prefs.gapAlert && !!gap?.long;
    const card = 'flex flex-col rounded-[26px] border p-3.5 shadow-[0_8px_24px_rgba(35,67,54,.06)]';
    const badge = 'flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl';
    const title = 'text-[15px] font-semibold text-(--ink)';
    const value = 'flex items-baseline whitespace-nowrap text-[26px] leading-none font-bold tracking-tight';
    const sub = 'min-w-0 truncate text-[13px] text-(--muted)';
    const quick =
      'min-h-12 rounded-2xl border bg-(--surface) px-1 text-[15px] font-semibold transition active:scale-[.97]';
    /** The tappable top of a card: icon, name, today's numbers, then the "last time" line. */
    const head = (kind: DetailKind, icon: ReactNode, name: string, label: string, line: ReactNode) => {
      const stat = prefs.stats ? todayText(day, kind) : '';
      return (
        <button
          type="button"
          className="w-full rounded-2xl text-left transition active:opacity-70"
          aria-label={label}
          onClick={() => setDetail({baby: baby.id, kind})}
        >
          <span className="flex items-center gap-2.5">
            {icon}
            <span className={title}>{name}</span>
            <span className="ml-auto flex min-w-0 items-center gap-1 text-[13px] text-(--muted)">
              {stat && (
                <span className="truncate">
                  {tr('今日 ', 'Today ')}
                  <b className="font-semibold text-(--ink-2)">{stat}</b>
                </span>
              )}
              <ChevronRight size={16} className="shrink-0 text-(--faint)" />
            </span>
          </span>
          <span className="mt-2.5 flex items-baseline gap-2 px-0.5">{line}</span>
        </button>
      );
    };
    // With fewer cards there is room to spare: first a strip of the whole day, then each card's
    // latest records of today. A card is about 164px tall, a record 44px.
    const cards = 1 + Number(showDiaper) + Number(showSleep);
    let spare = room - cards * 164 - (cards - 1) * 10;
    const strip = spare >= 124 && (day.feeds.length > 0 || day.today.length > 0);
    if (strip) spare -= 124;
    const inlineRows = Math.min(5, Math.max(0, Math.floor((spare / cards - 16) / 44)));
    const latest = (kind: DetailKind) => {
      const rows = inlineRows ? recordRows(day, kind, inlineRows) : [];
      return rows.length ? (
        <div className="mt-3 divide-y divide-(--line) rounded-2xl bg-(--surface)/70 px-3">{rows}</div>
      ) : null;
    };
    const nothing = <span className="text-[15px] text-(--soft)">{tr('还没有记录', 'Nothing yet')}</span>;
    return (
      <>
        <section
          className={`${card} ${alert ? 'border-(--alert)/35 bg-(--alert-pale)' : 'border-(--line-strong) bg-(--brand-pale)'}`}
        >
          {head(
            'feed',
            <span className={`${badge} bg-(--surface) text-(--brand)`}>
              <Milk size={19} />
            </span>,
            tr('喂奶', 'Feed'),
            gap && last
              ? tr(
                  `喂奶：${agoText(now - new Date(last.fed_at).getTime())}，${feedingAmount(last)}。点按查看今天的喂奶记录`,
                  `Feed: ${agoText(now - new Date(last.fed_at).getTime())}, ${feedingAmount(last)}. Tap for today's feeds`,
                )
              : tr('喂奶：还没有记录。点按查看今天的喂奶记录', "Feed: nothing yet. Tap for today's feeds"),
            gap && last ? (
              <>
                <span className={`${value} ${alert ? 'text-(--alert)' : 'text-(--ink)'}`}>
                  <Elapsed minutes={gap.minutes} ago />
                </span>
                <span className={sub}>
                  {last.amount_ml === null && !last.duration_min
                    ? tr('奶量待补充', 'amount pending')
                    : feedingAmount(last)}{' '}
                  · {recorderName(last.created_by)}
                </span>
              </>
            ) : (
              nothing
            ),
          )}
          <div
            className="mt-3 grid grid-cols-4 gap-2"
            role="group"
            aria-label={tr(`快捷记录喂奶 · ${unit}`, `Quick feed · ${unit}`)}
          >
            {quickAmounts.map(amount => (
              <button
                key={amount}
                className={`${quick} border-(--line-strong) text-(--brand) active:bg-(--brand-pale)`}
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
              className={`${quick} border-(--line-strong) text-(--brand) active:bg-(--brand-pale)`}
              aria-label={tr('输入奶量或亲喂时长', 'Enter amount or nursing time')}
              onClick={() => onStartFeed(baby, 0)}
            >
              {tr('其他', 'Other')}
            </button>
          </div>
          {latest('feed')}
        </section>
        {showDiaper && (
          <section className={`${card} border-(--warm-line) bg-(--warm-pale)`}>
            {head(
              'diaper',
              <span className={`${badge} bg-(--surface) text-(--warm)`}>
                <DiaperIcon size={19} />
              </span>,
              tr('尿布', 'Diaper'),
              lastDiaper
                ? tr(
                    `尿布：${agoText(now - new Date(lastDiaper.started_at).getTime())}，${eventDetail(lastDiaper, now)}。点按查看今天的尿布记录`,
                    `Diaper: ${agoText(now - new Date(lastDiaper.started_at).getTime())}, ${eventDetail(lastDiaper, now)}. Tap for today's diapers`,
                  )
                : tr(
                    '尿布：还没有记录。点按查看今天的尿布记录',
                    "Diaper: nothing yet. Tap for today's diapers",
                  ),
              lastDiaper ? (
                <>
                  <span className={`${value} text-(--ink)`}>
                    <Elapsed minutes={since(lastDiaper.started_at)} ago />
                  </span>
                  <span className={sub}>
                    {eventDetail(lastDiaper, now)} · {recorderName(lastDiaper.created_by)}
                  </span>
                </>
              ) : (
                nothing
              ),
            )}
            <div
              className="mt-3 grid grid-cols-4 gap-2"
              role="group"
              aria-label={tr('快捷记录尿布', 'Quick diaper')}
            >
              {diaperTypes.map(type => (
                <button
                  key={type}
                  type="button"
                  className={`${quick} border-(--warm-line) text-(--warm-ink) active:bg-(--warm-pale)`}
                  aria-label={tr(`记录尿布：${diaperLabel[type]()}`, `Log diaper: ${diaperLabel[type]()}`)}
                  onClick={() => once(() => onLogDiaper(baby, type))}
                >
                  {type === 'both' ? tr('都有', 'Both') : diaperLabel[type]()}
                </button>
              ))}
            </div>
            {latest('diaper')}
          </section>
        )}
        {showSleep && (
          <section className={`${card} border-(--plum)/25 bg-(--plum-pale)`}>
            {head(
              'sleep',
              <span className={`${badge} bg-(--surface) text-(--plum)`}>
                <Moon size={19} />
              </span>,
              tr('睡眠', 'Sleep'),
              asleep
                ? tr(
                    `睡眠：已睡 ${durationText(since(asleep.started_at))}。点按查看今天的睡眠记录`,
                    `Sleep: asleep for ${durationText(since(asleep.started_at))}. Tap for today's sleep`,
                  )
                : lastSleep?.ended_at
                  ? tr(
                      `睡眠：已醒 ${durationText(since(lastSleep.ended_at))}。点按查看今天的睡眠记录`,
                      `Sleep: awake for ${durationText(since(lastSleep.ended_at))}. Tap for today's sleep`,
                    )
                  : tr(
                      '睡眠：还没有记录。点按查看今天的睡眠记录',
                      "Sleep: nothing yet. Tap for today's sleep",
                    ),
              asleep ? (
                <>
                  <span className={`${value} text-(--plum)`}>
                    <Elapsed minutes={since(asleep.started_at)} />
                  </span>
                  <span className={`${sub} font-semibold text-(--plum)!`}>{tr('睡着了', 'asleep')}</span>
                </>
              ) : lastSleep?.ended_at ? (
                <>
                  <span className={`${value} text-(--ink)`}>
                    <Elapsed minutes={since(lastSleep.ended_at)} />
                  </span>
                  <span className={sub}>{tr('醒着', 'awake')}</span>
                </>
              ) : (
                nothing
              ),
            )}
            {asleep ? (
              <button
                type="button"
                className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-(--plum) text-[15px] font-semibold text-white transition active:scale-[.98]"
                aria-label={tr('记录醒了', 'Log wake-up')}
                onClick={() => once(() => onWakeUp(asleep))}
              >
                <Sunrise size={17} className="shrink-0" />
                {tr('醒了', 'Woke up')}
              </button>
            ) : (
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  className={`${quick} flex items-center justify-center gap-1.5 border-(--plum)/30 text-(--plum) active:bg-(--plum-pale)`}
                  aria-label={tr('现在开始睡', 'Start sleep now')}
                  onClick={() => once(() => onStartSleep(baby))}
                >
                  <Moon size={16} className="shrink-0" />
                  {tr('开始睡', 'Start sleep')}
                </button>
                <button
                  type="button"
                  className={`${quick} border-(--plum)/30 text-(--plum) active:bg-(--plum-pale)`}
                  onClick={() => onStartEvent(baby, 'sleep', ['sleep'])}
                >
                  {tr('补记一段', 'Add past sleep')}
                </button>
              </div>
            )}
            {latest('sleep')}
          </section>
        )}
        {strip && (
          <section aria-label={tr('今天一览', 'Today at a glance')}>
            <DayRhythm
              from={start.getTime()}
              to={end.getTime()}
              feeds={day.feeds}
              events={day.today.filter(
                e => !(e.kind === 'sleep' && !showSleep) && !(e.kind === 'diaper' && !showDiaper),
              )}
              now={now}
            />
          </section>
        )}
      </>
    );
  }

  const detailBaby = detail ? (babies.find(b => b.id === detail.baby) ?? null) : null;
  /** Today's records of one kind, opened from the top of a card. */
  function renderDetail(baby: Baby, kind: DetailKind) {
    const day = dayOf(baby);
    const close = () => setDetail(null);
    const rows = recordRows(day, kind, Infinity, close);
    const names = {
      feed: tr('今天的喂奶', 'Feeds today'),
      diaper: tr('今天的尿布', 'Diapers today'),
      sleep: tr('今天的睡眠', 'Sleep today'),
    };
    const add = {
      feed: [tr('记录喂奶', 'Log a feed'), () => onStartFeed(baby, 0)] as const,
      diaper: [tr('记录尿布', 'Log a diaper'), () => onQuickDiaper(baby)] as const,
      sleep: [tr('记录睡眠', 'Log sleep'), () => onStartEvent(baby, 'sleep', ['sleep'])] as const,
    }[kind];
    const stat = todayText(day, kind);
    return createPortal(
      <div
        className="fixed inset-0 z-30 flex items-end justify-center bg-[#10231b]/40"
        onMouseDown={e => {
          if (e.target === e.currentTarget) close();
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={names[kind]}
          className="safe-bottom flex max-h-[82dvh] w-full max-w-lg flex-col rounded-t-[32px] bg-(--surface-2) p-5 shadow-2xl"
        >
          <div className="mx-auto mb-4 h-1.5 w-12 shrink-0 rounded-full bg-(--line)" />
          <div className="flex shrink-0 items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-sm text-(--brand)">
                {babyName(baby)}
                {stat ? ` · ${stat}` : ''}
              </p>
              <h2 className="text-2xl font-semibold">{names[kind]}</h2>
            </div>
            <button
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-(--chip)"
              aria-label={tr('关闭', 'Close')}
              onClick={close}
            >
              <X size={20} />
            </button>
          </div>
          {rows.length ? (
            <div className="mt-4 min-h-0 flex-1 divide-y divide-(--line) overflow-y-auto rounded-2xl border border-(--line) bg-(--surface) px-3">
              {rows}
            </div>
          ) : (
            <p className="mt-4 rounded-2xl border border-dashed border-(--line-strong) px-4 py-8 text-center text-sm text-(--muted)">
              {tr('今天还没有记录', 'Nothing logged yet today')}
            </p>
          )}
          <button
            type="button"
            className="mt-4 flex min-h-12 w-full shrink-0 items-center justify-center gap-2 rounded-full bg-(--brand-solid) text-base font-semibold text-white transition active:scale-[.98]"
            onClick={() => {
              close();
              add[1]();
            }}
          >
            <Plus size={18} className="shrink-0" />
            {add[0]}
          </button>
        </div>
      </div>,
      document.body,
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
            <div ref={scroller} className="mt-2.5 flex min-h-(--slide-min) flex-1 flex-col gap-2.5">
              {renderCard(babies[0])}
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
                    className={`flex min-h-(--slide-min) w-[calc(100%-36px)] shrink-0 flex-col gap-2.5 snap-always ${i === babies.length - 1 ? 'snap-end' : 'snap-start'}`}
                  >
                    {renderCard(baby)}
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
      {detail && detailBaby && renderDetail(detailBaby, detail.kind)}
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
