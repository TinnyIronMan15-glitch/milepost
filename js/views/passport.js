import { html, useMemo, useState } from '../../vendor/preact-htm.js';
import { MapView } from '../mapview.js';
import {
  ON_TIME_LIMIT_MIN, dayLabelYear, flag, formatDuration, fromStop, goalProgress, goalYearFor, kmToMiles, manualTrain, nextMilepost, passportStats, ridePoints, rideYears, stamps, stationTimeToUtc,
  timeParts, toStopOf, trainName,
} from '../model.js';
import { addTrip, rememberStation, setPrefs, useStore } from '../store.js';
import { countryAt } from '../api.js';
import { Icon, Notice, ViewHeader, distanceText, go, hrefFor, plural, speedText } from '../ui.js';
import { passportPicture, shareFile } from '../share.js';
import { StationPicker } from './find.js';
import { past } from './pastride.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function MonthBars({ months, units }) {
  const top = Math.max(...months, 1);
  const busiest = months.indexOf(Math.max(...months));
  const [picked, setPicked] = useState(busiest);
  return html`
    <div class="months">
      <p class="months-read" aria-live="polite">${MONTHS[picked]}: ${distanceText(months[picked], units)}</p>
      <div class="monthbars">
        ${months.map((km, i) => html`
          <button key=${MONTHS[i]} class=${`monthbar ${i === picked ? 'is-picked' : ''}`} aria-label=${`${MONTHS[i]}: ${distanceText(km, units)}`} onClick=${() => setPicked(i)}>
            <span class="monthbar-track"><i style=${{ height: km ? `${Math.max(4, (km / top) * 100)}%` : '0' }}></i></span>
            <small>${MONTHS[i][0]}</small>
          </button>`)}
      </div>
    </div>`;
}

// A lifetime measured the way a railway measures a line.
function LifetimeLine({ km, units }) {
  const { next, passed } = nextMilepost(km);
  const start = passed?.km || 0;
  const share = next ? Math.min(100, ((km - start) / (next.km - start)) * 100) : 100;
  const done = passed ? `You have ridden ${passed.done || `past ${distanceText(passed.km, units)}`}. ` : '';
  const ahead = !next ? ''
    : km === 0 ? `Your first milepost is ${distanceText(next.km, units)}.`
    : `${distanceText(next.km - km, units)} to go to ${next.goal || `reach ${distanceText(next.km, units)}`}.`;
  return html`
    <div class="lifetime">
      <div class="lifetime-line" aria-hidden="true">
        <i class="lifetime-fill" style=${{ width: `${share}%` }}></i>
        <i class="lifetime-now" style=${{ left: `${share}%` }}></i>
      </div>
      <p class="lifetime-note">${done}${ahead}</p>
    </div>`;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAYPARTS = ['Night, before 6:00', 'Morning, 6:00 to 12:00', 'Afternoon, 12:00 to 18:00', 'Evening, after 18:00'];

function countryName(code) {
  try { return new Intl.DisplayNames(undefined, { type: 'region' }).of(code) || code; } catch { return code; }
}

// Labelled bars, longest first or in their natural order. The number is always written out.
const Bars = ({ rows, text = (n) => n }) => {
  const top = Math.max(1, ...rows.map(([, n]) => n));
  return html`
    <ul class="bars">
      ${rows.map(([label, n]) => html`
        <li key=${label}><span class="bars-label">${label}</span><b>${text(n)}</b><span class="bars-track" aria-hidden="true"><i style=${{ width: `${(n / top) * 100}%` }}></i></span></li>`)}
    </ul>`;
};

const DayColumns = ({ counts }) => {
  const top = Math.max(1, ...counts);
  return html`
    <ul class="daycols" aria-label="Rides by day of the week">
      ${WEEKDAYS.map((d, i) => html`<li key=${d}><span>${counts[i] ? html`<b>${counts[i]}</b><i style=${{ height: `${(counts[i] / top) * 70}px` }}></i>` : null}</span><small>${d}</small></li>`)}
    </ul>`;
};

const GOALS = [1000, 2500, 5000, 10000];

// A distance to aim for this calendar year. Goals are round numbers in the units you use.
function YearGoal({ trips, units, goalKm, goalYear }) {
  const [editing, setEditing] = useState(false);
  const thisYear = new Date().getFullYear();
  const year = String(!goalKm || editing ? goalYearFor() : Math.max(goalYear, thisYear));
  const ahead = +year > thisYear;
  const km = useMemo(() => passportStats(trips, year).km, [trips, year]);
  const perKm = units === 'mi' ? kmToMiles(1) : 1;
  const g = goalKm ? goalProgress(km, goalKm) : null;
  const choose = (value) => { setPrefs({ goalKm: value, goalYear: goalYearFor() }); setEditing(false); };
  return html`
    <section class="block">
      <h2>${year} goal</h2>
      ${g && !editing ? html`
        <p class="goal-read"><b>${Math.floor(g.share * 100)}%</b> ${distanceText(km, units)} of ${distanceText(goalKm, units)}</p>
        <span class="goal-track" aria-hidden="true"><i style=${{ width: `${g.share * 100}%` }}></i></span>
        <p class="block-note">${ahead ? `Starts January 1. That's about ${distanceText(goalKm / 12, units)} a month.` : g.done ? 'You did it. Time for a bigger one?'
          : g.monthsLeft === 1 ? `${distanceText(g.left, units)} to go before the year ends.`
          : `${distanceText(g.left, units)} to go, about ${distanceText(g.perMonth, units)} a month.`}</p>
        <button class="linkbtn" onClick=${() => setEditing(true)}>Change goal</button>` : html`
        <p class="block-text">How far do you want to ride in ${year}?</p>
        <div class="goals">
          ${GOALS.map((n) => html`<button key=${n} class="chip" aria-pressed=${Math.round(goalKm * perKm) === n} onClick=${() => choose(n / perKm)}>${distanceText(n / perKm, units)}</button>`)}
          ${goalKm ? html`<button class="chip" onClick=${() => choose(0)}>No goal</button>` : null}
        </div>`}
    </section>`;
}

function Stamps({ s }) {
  const list = stamps(s);
  const [picked, setPicked] = useState('');
  const earned = list.filter((x) => x.done);
  const ordered = [...earned, ...list.filter((x) => !x.done).sort((a, b) => b.share - a.share)];
  const shown = ordered.find((x) => x.id === picked) || ordered.find((x) => !x.done) || ordered[0];
  return html`
    <section class="block">
      <h2>Stamps</h2>
      <p class="block-note">${earned.length} of ${list.length} earned</p>
      <ul class="stamps">
        ${ordered.map((x) => html`
          <li key=${x.id}><button class=${`stamp ${x.done ? 'is-done' : ''}`} aria-pressed=${shown.id === x.id} aria-label=${`${x.title}, ${x.done ? 'earned' : 'not earned yet'}`} onClick=${() => setPicked(x.id)}>
            <span aria-hidden="true">${x.mark}</span></button><small aria-hidden="true">${x.title}</small></li>`)}
      </ul>
      <p class="stamps-read" aria-live="polite"><b>${shown.title}.</b> ${shown.how}. ${shown.done ? 'Earned.' : `${Math.floor(shown.share * 100)}% there.`}</p>
    </section>`;
}

export function SharePicture({ s, units, year, total, lines }) {
  const [state, setState] = useState({ busy: false, said: '' });
  async function share() {
    setState({ busy: true, said: '' });
    try {
      const file = await passportPicture({
        title: year ? `My ${year} by train` : 'My trains',
        distance: total, unit: units === 'mi' ? 'miles' : 'km',
        note: `${plural(s.rides.length, 'ride')}, ${formatDuration(s.minutes)} on board`,
        figures: [
          [String(s.stationCount), s.stationCount === 1 ? 'station' : 'stations'],
          [String(Math.max(1, s.countryCount)), s.countryCount > 1 ? 'countries' : 'country'],
          [String(s.routeCount), s.routeCount === 1 ? 'route' : 'routes'],
          [distanceText(s.longest.km, units), 'longest ride'],
        ].filter(([, label]) => label !== 'country' || s.countryCount),
        lines,
      });
      setState({ busy: false, said: await shareFile(file) });
    } catch {
      setState({ busy: false, said: 'The picture could not be made. Try again.' });
    }
  }
  return html`
    <button class="togglebtn" disabled=${state.busy} onClick=${share}><${Icon} name="share" size=${20}/>${state.busy ? 'Making your picture' : 'Share as a picture'}</button>
    ${state.said ? html`<p class="block-note" role="status">${state.said}</p>` : null}`;
}

const Fact = ({ label, children }) => html`<div><dt>${label}</dt><dd>${children}</dd></div>`;

// One line of the records list, linking to the ride that set it.
const RecordRow = ({ label, value, trip }) => html`
  <li><a href=${rideLink(trip)}>
    <span>${label}</span><b>${value}</b>
    <small>${fromStop(trip.train).name} to ${toStopOf(trip.train).name}, ${dayLabelYear(fromStop(trip.train).schedDep, fromStop(trip.train).tz)}</small>
  </a></li>`;

const rideLink = (trip) => hrefFor('/train', { trip: trip.train.tripId, from: fromStop(trip.train).id, to: toStopOf(trip.train).id, saved: trip.id });

const FIRST_RIDES = 10;

function Stats({ s, units, year, years, hour12, total, lines, trips, goalKm, goalYear }) {
  const [top, setTop] = useState('routes');
  const [allRides, setAllRides] = useState(false);
  const rides = [...s.rides].reverse();
  const lists = { routes: s.topRoutes, stations: s.topStations, operators: s.topOperators };
  const clock = (r) => { const p = timeParts(fromStop(r.trip.train).schedDep, fromStop(r.trip.train).tz, hour12); return p.clock + p.suffix; };
  const several = s.rides.length > 1;
  return html`
    <dl class="facts passfacts">
      <${Fact} label="Time on board">${formatDuration(s.minutes)}<//>
      <${Fact} label="Days travelled">${s.dayCount}<//>
      <${Fact} label="Stations used">${s.stationCount}<//>
      <${Fact} label="Stops passed">${s.stopsPassed}<//>
      <${Fact} label="Operators">${s.operatorCount}<//>
      <${Fact} label="Different routes">${s.routeCount}<//>
      ${s.international ? html`<${Fact} label="Border crossings">${s.international}<//>` : null}
      ${s.night ? html`<${Fact} label="Night trains">${s.night}<//>` : null}
      <${Fact} label="Around the Earth">${s.earthLaps < 0.995 ? `${s.earthLaps < 0.01 ? '<1' : Math.round(s.earthLaps * 100)}%` : `${s.earthLaps.toFixed(1)} times`}<//>
    </dl>

    <section class="block is-tight"><${SharePicture} s=${s} units=${units} year=${year} total=${total} lines=${lines}/></section>

    ${year ? null : html`<${YearGoal} trips=${trips} units=${units} goalKm=${goalKm} goalYear=${goalYear}/>`}
    ${year ? null : html`<${Stamps} s=${s}/>`}

    ${s.countries.length ? html`
      <section class="block">
        <h2>${plural(s.countries.length, 'country', 'countries')}</h2>
        <ul class="countries">
          ${s.countries.map(([code, n]) => html`<li key=${code}><span aria-hidden="true">${flag(code)}</span><b>${countryName(code)}</b><small>${plural(n, 'ride')}</small></li>`)}
        </ul>
      </section>` : null}

    <section class="block">
      <h2>Your average ride</h2>
      <dl class="facts is-three">
        <${Fact} label="Distance">${distanceText(s.averageKm, units)}<//>
        <${Fact} label="Time">${formatDuration(s.averageMinutes)}<//>
        <${Fact} label="Speed">${speedText(s.averageKmh, units)}<//>
      </dl>
    </section>

    ${s.liveRides ? html`
      <section class="block">
        <h2>Punctuality</h2>
        <dl class="facts is-three">
          <${Fact} label="On time">${s.onTimePercent}%<//>
          <${Fact} label="Lost to delays">${formatDuration(s.lateMinutes)}<//>
          <${Fact} label="Average delay">${formatDuration(s.averageDelay)}<//>
        </dl>
        <p class="block-note">From the ${plural(s.liveRides, 'ride')} with live times. On time means within ${ON_TIME_LIMIT_MIN} minutes.</p>
      </section>` : null}

    <section class="block">
      <h2>Distance by month</h2>
      <${MonthBars} key=${year || 'all'} months=${s.months} units=${units}/>
      ${!year && years.length > 1 ? html`<p class="block-note">All years combined.</p>` : null}
    </section>

    ${!year && s.years.length > 1 ? html`
      <section class="block"><h2>Distance by year</h2><${Bars} rows=${s.years} text=${(km) => distanceText(km, units)}/></section>` : null}

    <section class="block">
      <h2>Most used</h2>
      <div class="segmented is-block" role="group" aria-label="Choose a list">
        ${[['routes', 'Routes'], ['stations', 'Stations'], ['operators', 'Operators']].map(([id, label]) => html`
          <button key=${id} aria-pressed=${top === id} onClick=${() => setTop(id)}>${label}</button>`)}
      </div>
      ${lists[top].length ? html`<${Bars} rows=${lists[top]}/>` : html`<p class="block-note">No operators listed on your rides yet.</p>`}
    </section>

    ${several ? html`
      <section class="block">
        <h2>When you ride</h2>
        <${DayColumns} counts=${s.weekdays}/>
        <${Bars} rows=${DAYPARTS.map((d, i) => [d, s.dayparts[i]]).filter(([, n]) => n)}/>
      </section>` : null}

    <section class="block"><h2>Types of train</h2><${Bars} rows=${s.kinds}/></section>

    <section class="block">
      <h2>Records</h2>
      <ul class="records">
        <${RecordRow} label="Longest distance" value=${distanceText(s.longest.km, units)} trip=${s.longest.trip}/>
        <${RecordRow} label="Longest time" value=${formatDuration(s.longestTime.minutes)} trip=${s.longestTime.trip}/>
        ${s.fastest ? html`<${RecordRow} label="Fastest average" value=${speedText(s.fastest.kmh, units)} trip=${s.fastest.trip}/>` : null}
        ${several ? html`
          <${RecordRow} label="Shortest distance" value=${distanceText(s.shortest.km, units)} trip=${s.shortest.trip}/>
          <${RecordRow} label="Earliest departure" value=${clock(s.earliest)} trip=${s.earliest.trip}/>
          <${RecordRow} label="Latest departure" value=${clock(s.latest)} trip=${s.latest.trip}/>` : null}
        ${s.worstDelay ? html`<${RecordRow} label="Longest delay" value=${formatDuration(s.worstDelay.minutes)} trip=${s.worstDelay.trip}/>` : null}
      </ul>
      <table class="details is-tight">
        <tbody>
          ${s.busiestDay[1] > 1 ? html`<tr><th scope="row">Most rides in a day</th><td>${s.busiestDay[1]}, on ${dayLabelYear(`${s.busiestDay[0]}T12:00:00Z`, 'UTC')}</td></tr>` : null}
          <tr><th scope="row">Farthest north</th><td>${s.northernmost.name}</td></tr>
          <tr><th scope="row">Farthest south</th><td>${s.southernmost.name}</td></tr>
          <tr><th scope="row">First ride</th><td>${dayLabelYear(fromStop(s.rides[0].train).schedDep, fromStop(s.rides[0].train).tz)}</td></tr>
        </tbody>
      </table>
    </section>

    <section class="block">
      <h2>Your rides</h2>
      <ul class="ridelist">
        ${(allRides ? rides : rides.slice(0, FIRST_RIDES)).map((trip) => {
          const t = trip.train, from = fromStop(t), to = toStopOf(t);
          return html`
            <li key=${trip.id}>
              <a href=${rideLink(trip)}>
                <b>${from.name} to ${to.name}</b>
                <small>${dayLabelYear(from.schedDep, from.tz)}, ${trainName(t)}</small>
              </a>
            </li>`;
        })}
      </ul>
      ${rides.length > FIRST_RIDES && !allRides ? html`<button class="linkbtn" onClick=${() => setAllRides(true)}>Show all ${rides.length} rides</button>` : null}
    </section>`;
}

export function PassportView() {
  const store = useStore();
  const units = store.prefs.units;
  const [year, setYear] = useState(null);
  const now = Date.now();
  const years = useMemo(() => rideYears(store.trips, now), [store.trips]);
  const s = useMemo(() => passportStats(store.trips, year, now), [store.trips, year]);
  const lines = useMemo(() => s.rides.map((t) => ridePoints(t.train)), [s.rides]);

  const total = units === 'mi' ? kmToMiles(s.km) : s.km;
  const shownDistance = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(total);
  const isEmpty = !s.rides.length;

  return html`
    <div class="scroll passport">
      <header class="pagehead">
        <h1>Passport</h1>
        <a class="iconbtn" href=${hrefFor('/passport/add')} aria-label="Add a past train"><${Icon} name="plus"/></a>
      </header>

      ${years.length > 1 ? html`
        <div class="filters" role="group" aria-label="Choose a year">
          <button class="chip" aria-pressed=${!year} onClick=${() => setYear(null)}>All time</button>
          ${years.map((y) => html`<button class="chip" aria-pressed=${year === y} onClick=${() => setYear(y)}>${y}</button>`)}
        </div>` : null}

      <section class="distance">
        <p class="distance-figure">${s.anyApprox ? html`<span class="distance-about">about</span>` : null}<b>${shownDistance}</b><span>${units === 'mi' ? 'miles' : 'km'}</span></p>
        <p class="distance-label">${isEmpty ? 'Finished trains add up here' : `by train, across ${plural(s.rides.length, 'ride')}`}</p>
        <${LifetimeLine} km=${s.km} units=${units}/>
        ${isEmpty ? null : html`<a class="outbtn addpast" href=${hrefFor('/passport/add')}><${Icon} name="plus" size=${20}/>Add a past train</a>`}
      </section>

      ${isEmpty ? html`
        <${Notice} title="Your first ride goes here"
          action=${html`
            <div class="stackbtns">
              <a class="primary aslink" href=${hrefFor('/passport/add')}>Add a past train</a>
              <a class="outbtn" href=${hrefFor('/')}>Find a train</a>
            </div>`}>
          Add the trains you have already taken by city and date. Trains in My Trains also count here once they finish.
        <//>` : html`
        <a class="reviewlink" href=${hrefFor('/passport/review', { y: year || years[0] })}><span><b>Your ${year || years[0]} by train</b><small>See your year in review</small></span><i aria-hidden="true"><${Icon} name="back" size=${22}/></i></a>
        <div class="passmap"><${MapView} lines=${lines} globe=${true} label=${`Map of ${plural(s.rides.length, 'ride')}`}/></div>
        <${Stats} s=${s} units=${units} year=${year} years=${years} hour12=${store.prefs.hour12} total=${shownDistance} lines=${lines} trips=${store.trips} goalKm=${store.prefs.goalKm} goalYear=${store.prefs.goalYear}/>`}
    </div>`;
}

export function AddRideView() {
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({ from: past.from, to: past.to, date: past.date || today, dep: '09:00', arr: '12:00', operator: '', name: '', mode: 'LONG_DISTANCE' });
  const [picking, setPicking] = useState(null);
  const [problem, setProblem] = useState('');
  const set = (patch) => { setF((v) => ({ ...v, ...patch })); setProblem(''); };

  function pick(station) {
    rememberStation(station);
    set({ [picking]: station });
    setPicking(null);
  }

  async function save() {
    if (!f.from || !f.to) { setProblem('Choose both places.'); return; }
    if (f.from.id === f.to.id) { setProblem('Choose two different places.'); return; }
    const departIso = stationTimeToUtc(f.date, f.dep, f.from.tz);
    let arriveIso = stationTimeToUtc(f.date, f.arr, f.to.tz);
    if (new Date(arriveIso) <= new Date(departIso)) arriveIso = new Date(+new Date(arriveIso) + 86400000).toISOString();
    if (new Date(arriveIso) > new Date()) { setProblem('Log trips that have already finished. For a future train, use Find.'); return; }
    const train = manualTrain({ from: f.from, to: f.to, departIso, arriveIso, operator: f.operator.trim(), name: f.name.trim(), mode: f.mode });
    const countries = { from: f.from.country || await countryAt(f.from.lat, f.from.lon), to: f.to.country || await countryAt(f.to.lat, f.to.lon) };
    addTrip(train, { manual: true, countries });
    go('/passport');
  }

  return html`
    <div class="scroll">
      <${ViewHeader} title="Enter a train by hand" sub="Distance is estimated, since there is no recorded route" fallback="/passport/add"/>
      <section class="routeform">
        <div class="routefields is-plain">
          <button class=${`routefield ${f.from ? '' : 'is-empty'}`} onClick=${() => setPicking('from')}>
            <i class="node" aria-hidden="true"></i><small>From</small><b>${f.from?.name || 'City or station'}</b>
          </button>
          <button class=${`routefield ${f.to ? '' : 'is-empty'}`} onClick=${() => setPicking('to')}>
            <i class="node" aria-hidden="true"></i><small>To</small><b>${f.to?.name || 'City or station'}</b>
          </button>
        </div>
        <div class="datetime is-three">
          <label class="wide">Date<input id="ride-date" type="date" value=${f.date} max=${today} onInput=${(e) => set({ date: e.target.value })}/></label>
          <label>Departed<input id="ride-dep" type="time" value=${f.dep} onInput=${(e) => set({ dep: e.target.value })}/></label>
          <label>Arrived<input id="ride-arr" type="time" value=${f.arr} onInput=${(e) => set({ arr: e.target.value })}/></label>
        </div>
        <label class="field">Operator<input id="ride-operator" type="text" placeholder="For example, ÖBB" value=${f.operator} onInput=${(e) => set({ operator: e.target.value })}/></label>
        <label class="field">Train name or number<input id="ride-name" type="text" placeholder="For example, RJX 63" value=${f.name} onInput=${(e) => set({ name: e.target.value })}/></label>
        <label class="field">Type of train
          <select id="ride-mode" value=${f.mode} onChange=${(e) => set({ mode: e.target.value })}>
            <option value="LONG_DISTANCE">Intercity</option>
            <option value="HIGHSPEED_RAIL">High-speed</option>
            <option value="NIGHT_RAIL">Night train</option>
            <option value="REGIONAL_RAIL">Regional</option>
            <option value="SUBURBAN">Commuter</option>
          </select>
        </label>
        ${problem ? html`<p class="formnote" role="alert">${problem}</p>` : null}
        <button class="primary" onClick=${save}>Add to Passport</button>
      </section>
      ${picking ? html`<${StationPicker} cities=${true} title=${picking === 'from' ? 'Where you left from' : 'Where you arrived'} onPick=${pick} onClose=${() => setPicking(null)}/>` : null}
    </div>`;
}
