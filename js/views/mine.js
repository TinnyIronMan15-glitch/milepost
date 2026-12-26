import { html, useEffect, useState } from '../../vendor/preact-htm.js';
import {
  connectionBetween, dayKey, dayLabel, formatDuration, fromStop, minutesBetween, onTimeSummary, sumTrips, toStopOf, trainName, trainStatus, tripFacts, untilLabel,
} from '../model.js';
import { removeWatch, useStore } from '../store.js';
import { catchUp } from '../track.js';
import { ticketText } from './train.js';
import { Clock, Icon, Notice, Status, distanceText, go, hrefFor, plural, speedText, useNow } from '../ui.js';

const linkTo = (trip) => hrefFor('/train', { trip: trip.train.tripId, from: fromStop(trip.train).id, to: toStopOf(trip.train).id, saved: trip.id });

const who = (t) => {
  const name = trainName(t);
  return t.operator && !name.includes(t.operator) ? `${name}, ${t.operator}` : name;
};

const part = (iso, tz, opts) => new Intl.DateTimeFormat(undefined, { timeZone: tz || undefined, ...opts }).format(new Date(iso));

// The next train, or the one you are on, with room for the things you look up on the day.
function NextTrain({ trip, now, units }) {
  const t = trip.train;
  const from = fromStop(t), to = toStopOf(t);
  const status = trainStatus(t, now);
  const f = tripFacts(t);
  const riding = status.phase === 'enroute';
  const total = Math.max(1, minutesBetween(from.dep, to.arr));
  const done = Math.min(100, Math.max(0, (minutesBetween(from.dep, new Date(now).toISOString()) / total) * 100));
  const ahead = t.stops.slice(t.board + 1, t.alight + 1).find((s) => +new Date(s.arr || s.dep) > now);
  return html`
    <a class="nexttrain" href=${linkTo(trip)}>
      <span class="nexttrain-top">
        <span>${riding ? 'On the way' : dayLabel(from.dep, from.tz)}</span>
        <${Status} status=${status}/>
      </span>
      <b class="nexttrain-count">${riding ? `Arrives ${untilLabel(+new Date(to.arr), now)}` : `Leaves ${untilLabel(+new Date(from.dep), now)}`}</b>
      <span class="nexttrain-ends">
        <span><${Clock} iso=${from.dep} tz=${from.tz}/><b>${from.name}</b></span>
        <span class="end"><${Clock} iso=${to.arr} tz=${to.tz}/><b>${to.name}</b></span>
      </span>
      <span class="nexttrain-line" aria-hidden="true"><i style=${{ width: `${riding ? done : 0}%` }}></i></span>
      <span class="nexttrain-who">${who(t)}${ticketText(trip.ticket) ? html`<b>${ticketText(trip.ticket)}</b>` : null}</span>
      <span class="statrow">
        <span><small>Distance</small><b>${distanceText(f.km, units, f.approx)}</b></span>
        <span><small>Time on board</small><b>${formatDuration(f.minutes)}</b></span>
        ${riding && ahead
          ? html`<span><small>Next stop</small><b>${ahead.name}</b></span>`
          : from.track ? html`<span><small>Platform</small><b>${from.track}</b></span>`
          : html`<span><small>Stops between</small><b>${f.stopsBetween}</b></span>`}
      </span>
    </a>`;
}

const Connection = ({ link }) => (link ? html`
  <p class=${`transfer is-${link.code}`}><b>${link.label}.</b> ${link.minutes >= 0
    ? `${formatDuration(link.minutes)} to change at ${link.station}.`
    : `Your first train now arrives ${formatDuration(-link.minutes)} after the next one leaves.`}</p>` : null);

function TrainRow({ trip, now, units, link }) {
  const t = trip.train;
  const from = fromStop(t), to = toStopOf(t);
  const status = trainStatus(t, now);
  const f = tripFacts(t);
  const finished = status.phase === 'after';
  // A finished train with no live data has nothing to report, so it shows no status.
  const showStatus = !finished || status.live;
  return html`
    <li>
      <${Connection} link=${link}/>
      <a class="trip" href=${linkTo(trip)}>
        <span class="trip-date"><b>${part(from.schedDep, from.tz, { day: 'numeric' })}</b><small>${part(from.schedDep, from.tz, { weekday: 'short' })}</small></span>
        <span class="trip-main">
          <b class="trip-route">${from.name} to ${to.name}</b>
          <span class="trip-who">${who(t)}</span>
          <span class="trip-stats"><span><${Clock} iso=${from.dep} tz=${from.tz}/> to <${Clock} iso=${to.arr} tz=${to.tz}/></span></span>
          <span class="trip-stats">
            <span>${distanceText(f.km, units, f.approx)}</span>
            <span>${formatDuration(f.minutes)}</span>
            ${finished && f.kmh ? html`<span>${speedText(f.kmh, units)} avg</span>` : null}
          </span>
          ${showStatus ? html`<${Status} status=${status}/>` : null}
        </span>
      </a>
    </li>`;
}

const Totals = ({ trips, units, label }) => {
  const n = sumTrips(trips);
  return html`
    <div class="totals">
      <span><b>${n.rides}</b><small>${label}</small></span>
      <span><b>${distanceText(n.km, units)}</b><small>Distance</small></span>
      <span><b>${formatDuration(n.minutes)}</b><small>Time on board</small></span>
    </div>`;
};

function byMonth(trips) {
  const groups = new Map();
  for (const trip of trips) {
    const s = fromStop(trip.train);
    const key = dayKey(s.schedDep, s.tz).slice(0, 7);
    if (!groups.has(key)) groups.set(key, { key, title: part(s.schedDep, s.tz, { month: 'long', year: 'numeric' }), trips: [] });
    groups.get(key).trips.push(trip);
  }
  return [...groups.values()];
}

function MonthGroup({ group, now, units, withTotal, links }) {
  const n = sumTrips(group.trips);
  return html`
    <section class="tripgroup">
      <header><h2>${group.title}</h2>${withTotal ? html`<span>${plural(n.rides, 'ride')}, ${distanceText(n.km, units)}</span>` : null}</header>
      <ul>${group.trips.map((t) => html`<${TrainRow} key=${t.id} trip=${t} now=${now} units=${units} link=${links?.get(t.id)}/>`)}</ul>
    </section>`;
}

function Watched({ store }) {
  return html`
    <section class="minesection">
      <p class="block-note">Open the app after a watched train arrives, the same day, to log its run.</p>
      <ul class="watchlist">
        ${store.watches.map((w) => {
          const s = onTimeSummary(store.runs[w.key] || []);
          return html`
            <li key=${w.key}>
              <span><b>${w.name}</b>
                <small>${s.total ? `${s.percent === null ? 'No runs completed' : `${s.percent}% on time`} over ${plural(s.total, 'run')}` : 'No runs logged yet'}</small>
                ${s.worst ? html`<small>Worst delay ${formatDuration(s.worst)}${s.averageLate ? `, ${formatDuration(s.averageLate)} on average when late` : ''}</small>` : null}
              </span>
              <button class="iconbtn" aria-label=${`Stop watching ${w.name}`} onClick=${() => removeWatch(w.key)}><${Icon} name="close" size=${20}/></button>
            </li>`;
        })}
      </ul>
    </section>`;
}

const FIRST_MONTHS = 6;
let lastTab = ''; // the list you were on, kept while the app is open

export function MineView() {
  const store = useStore();
  const units = store.prefs.units;
  const now = useNow();
  const [chosen, setChosen] = useState(lastTab);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => { catchUp(); }, []);

  const byDep = (a, b) => new Date(fromStop(a.train).dep) - new Date(fromStop(b.train).dep);
  const finished = (t) => +new Date(toStopOf(t.train).arr) < now;
  const coming = store.trips.filter((t) => !finished(t)).sort(byDep);
  const past = store.trips.filter(finished).sort(byDep).reverse();
  const tabs = [
    { id: 'coming', label: 'Upcoming', n: coming.length },
    { id: 'past', label: 'Finished', n: past.length },
    { id: 'watching', label: 'Watching', n: store.watches.length },
  ];
  const tab = chosen || (tabs.find((t) => t.n) || tabs[0]).id;
  const choose = (id) => { lastTab = id; setChosen(id); };

  const next = coming.find((t) => !t.train.cancelled) || null;
  const later = coming.filter((t) => t !== next);
  const running = coming.filter((t) => !t.train.cancelled);
  const links = new Map(running.slice(1).map((t, i) => [t.id, connectionBetween(running[i].train, t.train)]));
  const months = byMonth(past);
  const monthsShown = showAll ? months : months.slice(0, FIRST_MONTHS);
  const addPast = html`<a class="outbtn" href=${hrefFor('/passport/add')}>Add a past train</a>`;

  return html`
    <div class="scroll">
      <header class="pagehead">
        <h1>My Trains</h1>
        <a class="iconbtn" href=${hrefFor('/passport/add')} aria-label="Add a past train"><${Icon} name="plus"/></a>
      </header>

      ${!store.trips.length && !store.watches.length ? html`
        <${Notice} title="No trains yet"
          action=${html`<div class="stackbtns"><button class="primary" onClick=${() => go('/')}>Find a train</button>${addPast}</div>`}>
          Add a train and it stays here with its latest times. Finished trains go into your Passport.
        <//>` : html`
        <div class="tabbar">
          <div class="segmented" role="group" aria-label="Choose a list">
            ${tabs.filter((t) => t.n || t.id !== 'watching').map((t) => html`
              <button key=${t.id} aria-pressed=${tab === t.id} onClick=${() => choose(t.id)}>${t.label}${t.n ? html`<small>${t.n}</small>` : null}</button>`)}
          </div>
        </div>

        ${tab === 'coming' ? html`
          ${next ? html`<${NextTrain} trip=${next} now=${now} units=${units}/>` : html`
            <${Notice} title="Nothing coming up" action=${html`<button class="primary" onClick=${() => go('/')}>Find a train</button>`}>
              Trains you add from Find show here until they arrive.
            <//>`}
          ${coming.length > 1 ? html`<${Totals} trips=${coming} units=${units} label="Trains ahead"/>` : null}
          ${byMonth(later).map((g) => html`<${MonthGroup} key=${g.key} group=${g} now=${now} units=${units} links=${links}/>`)}` : null}

        ${tab === 'past' ? html`
          ${past.length ? html`
            <${Totals} trips=${past} units=${units} label=${past.length === 1 ? 'Ride' : 'Rides'}/>
            ${monthsShown.map((g) => html`<${MonthGroup} key=${g.key} group=${g} now=${now} units=${units} withTotal=${true}/>`)}
            ${months.length > monthsShown.length ? html`<button class="pagebtn" onClick=${() => setShowAll(true)}>Show earlier months</button>` : null}
            <div class="actions">${addPast}</div>` : html`
            <${Notice} title="No finished trains" action=${addPast}>Trains move here once they arrive. You can also add ones you took before.<//>`}` : null}

        ${tab === 'watching' ? html`<${Watched} store=${store}/>` : null}`}
    </div>`;
}
