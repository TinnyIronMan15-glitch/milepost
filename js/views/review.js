// A year of trains as a short run of cards, ending in a picture to share.
import { html, useMemo, useState } from '../../vendor/preact-htm.js';
import { Sketch } from '../mapview.js';
import { dayLabelYear, formatDuration, fromStop, passportStats, ridePoints, toStopOf, trainName } from '../model.js';
import { useStore } from '../store.js';
import { Icon, distanceText, go, goBack, plural, speedText } from '../ui.js';
import { SharePicture } from './passport.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function buildCards(s, before, year, units) {
  const ride = (trip) => `${fromStop(trip.train).name} to ${toStopOf(trip.train).name}`;
  const cards = [];
  const soFar = year === new Date().getFullYear() && new Date().getMonth() < 11;
  const change = before.rides.length ? s.km - before.km : 0;
  cards.push({ lead: `In ${year} you rode`, big: distanceText(s.km, units), note: `across ${plural(s.rides.length, 'ride')}. ${!before.rides.length ? '' : `That's ${distanceText(Math.abs(change), units)} ${change >= 0 ? 'more' : 'less'} than ${year - 1}.`}`, lines: s.rides.map((t) => ridePoints(t.train)) });
  cards.push({ lead: 'You spent', big: formatDuration(s.minutes), note: `on board, over ${plural(s.dayCount, 'day')} of travel. Your trains passed ${plural(s.stopsPassed, 'stop')} on the way.` });
  cards.push({ lead: 'Your longest ride was', big: distanceText(s.longest.km, units), note: `${ride(s.longest.trip)} on ${trainName(s.longest.trip.train)}, ${dayLabelYear(fromStop(s.longest.trip.train).schedDep, fromStop(s.longest.trip.train).tz)}.`, lines: [ridePoints(s.longest.trip.train)] });
  if (s.rides.length > 1) {
    const busiest = s.months.indexOf(Math.max(...s.months));
    cards.push({ lead: 'Your biggest month was', big: MONTHS[busiest], note: `with ${distanceText(s.months[busiest], units)} by train.` });
  }
  if (s.topRoutes[0]?.[1] > 1) cards.push({ lead: 'You kept going back to', big: s.topRoutes[0][0].replace(' and ', ' – '), small: true, note: `${s.topRoutes[0][1]} rides, in both directions together.` });
  if (s.fastest) cards.push({ lead: 'Your fastest ride averaged', big: speedText(s.fastest.kmh, units), note: `${ride(s.fastest.trip)} on ${trainName(s.fastest.trip.train)}.` });
  if (s.liveRides) cards.push({ lead: 'Your trains were on time', big: `${s.onTimePercent}%`, note: `of the time, from the ${plural(s.liveRides, 'ride')} with live data. Delays cost you ${formatDuration(s.lateMinutes)}.` });
  cards.push({ end: true, lead: soFar ? `Your ${year} so far` : `That was your ${year}`, big: distanceText(s.km, units), note: `${plural(s.stationCount, 'station')}, ${plural(s.operatorCount, 'operator')}${s.countryCount ? `, ${plural(s.countryCount, 'country', 'countries')}` : ''}.` });
  return cards;
}

export function ReviewView({ q }) {
  const store = useStore();
  const units = store.prefs.units;
  const year = /^\d{4}$/.test(q.y || '') ? q.y : String(new Date().getFullYear());
  const s = useMemo(() => passportStats(store.trips, year), [store.trips, year]);
  const before = useMemo(() => passportStats(store.trips, String(year - 1)), [store.trips, year]);
  const [at, setAt] = useState(0);
  if (!s.rides.length) { return html`<div class="scroll review"><div class="review-body"><p class="review-lead">No finished rides in ${year} yet.</p><button class="primary" onClick=${() => go('/passport/add')}>Add a past train</button></div></div>`; }
  const cards = buildCards(s, before, +year, units);
  const card = cards[Math.min(at, cards.length - 1)];
  const last = at >= cards.length - 1;
  const total = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(units === 'mi' ? s.km * 0.621371 : s.km);
  return html`
    <div class="review">
      <div class="review-top">
        <div class="review-steps" role="img" aria-label=${`Card ${at + 1} of ${cards.length}`}>${cards.map((_, i) => html`<i key=${i} class=${i <= at ? 'is-on' : ''}></i>`)}</div>
        <button class="iconbtn" aria-label="Close" onClick=${() => goBack('/passport')}><${Icon} name="close"/></button>
      </div>
      <div class="review-body" key=${at} aria-live="polite">
        ${card.lines ? html`<div class="review-map"><${Sketch} lines=${card.lines} faint=${[]} marks=${[]}/></div>` : null}
        <p class="review-lead">${card.lead}</p>
        <h1 class=${card.small ? 'is-small' : ''}>${card.big}</h1>
        <p class="review-note">${card.note}</p>
        ${card.end ? html`<${SharePicture} s=${s} units=${units} year=${year} total=${total} lines=${s.rides.map((t) => ridePoints(t.train))}/>` : null}
      </div>
      <div class="review-nav">
        <button class="outbtn" disabled=${!at} onClick=${() => setAt(at - 1)}>Back</button>
        <button class="primary" onClick=${() => (last ? goBack('/passport') : setAt(at + 1))}>${last ? 'Done' : 'Next'}</button>
      </div>
    </div>`;
}
