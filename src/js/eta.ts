/*
 * Time elapsed, time left and finish time for a long-running report or
 * export, for the progress panel and the popup.
 */

import * as request_log from './request_log';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// "45 sec", "12 min", "1 hr 40 min", "2 days 3 hr".
export function formatDuration(millis: number): string {
  const ms = Math.max(0, millis);

  if (ms < MINUTE - SECOND / 2) {
    return `${Math.round(ms / SECOND)} sec`;
  }

  const minutes = Math.round(ms / MINUTE);
  if (minutes < 60) {
    return `${minutes} min`;
  }

  if (minutes < 24 * 60) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return `${h} hr` + (m ? ` ${m} min` : '');
  }

  const hours = Math.round(ms / HOUR);
  const d = Math.floor(hours / 24);
  const h = hours % 24;
  return `${d} ${d == 1 ? 'day' : 'days'}` + (h ? ` ${h} hr` : '');
}

// "3:45 PM", "tomorrow at 3:45 PM", "Fri at 3:45 PM", "Dec 18 at 3:45 PM".
export function formatFinishTime(finishAtMillis: number, nowMillis: number): string {
  const finish = new Date(finishAtMillis);
  const now = new Date(nowMillis);
  const time = finish.toLocaleTimeString(
    [], {hour: 'numeric', minute: '2-digit'});
  const midnight = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const daysAhead = Math.round((midnight(finish) - midnight(now)) / DAY);

  if (daysAhead <= 0) {
    return time;
  }
  if (daysAhead == 1) {
    return `tomorrow at ${time}`;
  }
  if (daysAhead < 7) {
    const weekday = finish.toLocaleDateString([], {weekday: 'short'});
    return `${weekday} at ${time}`;
  }
  const date = finish.toLocaleDateString([], {month: 'short', day: 'numeric'});
  return `${date} at ${time}`;
}

// How fast pages are being finished, from the last few minutes only: the
// pace changes as a report moves from cached pages to ones Amazon must send.
export class Estimator {
  static readonly WINDOW_MILLIS = 5 * MINUTE;
  static readonly MIN_SPAN_MILLIS = 20 * SECOND;
  static readonly MIN_DONE = 3;

  private samples: {t: number, done: number}[] = [];

  sample(nowMillis: number, done: number): void {
    const last = this.samples.at(-1);

    if (last && done < last.done) {
      // The counts started again: a new report.
      this.samples = [];
    }

    this.samples.push({t: nowMillis, done});

    // Keep one sample from before the window, to measure across all of it.
    while (
      this.samples.length > 2 &&
      this.samples[1].t <= nowMillis - Estimator.WINDOW_MILLIS
    ) {
      this.samples.shift();
    }
  }

  // Pages per millisecond; null until there's enough to go on.
  rate(): number | null {
    const first = this.samples.at(0);
    const last = this.samples.at(-1);

    if (!first || !last) {
      return null;
    }

    const span = last.t - first.t;
    const done = last.done - first.done;

    if (span < Estimator.MIN_SPAN_MILLIS || done < Estimator.MIN_DONE) {
      return null;
    }

    return done / span;
  }

  remainingMillis(remainingPages: number): number | null {
    const rate = this.rate();
    return rate === null ? null : Math.max(0, remainingPages) / rate;
  }
}

export type Workload = {
  done: number;  // pages finished so far
  remaining: number;  // pages still to do, including ones not yet asked for
  // The order lists aren't all read yet, so nobody knows how many orders
  // (and so pages) there are.
  counting: boolean;
};

const DETAIL_PAGES = 'extractDetailPromise';

// Pages only asked for once an order's detail page is in.
const FOLLOW_ON_PAGES = ['get_items', 'get_tracking_id', 'getCategoryForProduct'];

// How much is left, from the requests so far. An order's item and tracking
// pages are only asked for once its detail page is in, so the orders still
// waiting for theirs are assumed to need as many as the others did.
export function workload(
  rows: request_log.Row[],
  readingLists: boolean,
): Workload {
  let done = 0;
  let remaining = 0;
  let detailsArrived = 0;
  let detailsWaiting = 0;
  let followOnsRequested = 0;

  for (const row of rows) {
    const c = row.counts;
    done += request_log.done(c);
    remaining += Math.max(0, c.requested - request_log.done(c));

    if (row.requestType == DETAIL_PAGES) {
      detailsArrived = c.arrived;
      detailsWaiting = request_log.waiting(c);
    } else if (FOLLOW_ON_PAGES.includes(row.requestType)) {
      followOnsRequested += c.requested;
    }
  }

  if (detailsArrived > 0) {
    remaining += detailsWaiting * (followOnsRequested / detailsArrived);
  }

  return {done, remaining, counting: readingLists};
}

export type Estimate =
  | {kind: 'none'}  // nothing to estimate from: show the time elapsed only
  | {kind: 'counting'}
  | {kind: 'estimating'}
  | {kind: 'known', finishAtMillis: number};

export function estimate(
  rows: request_log.Row[],
  readingLists: boolean,
  estimator: Estimator,
  nowMillis: number,
): Estimate {
  if (rows.length == 0) {
    return {kind: 'none'};
  }

  const work = workload(rows, readingLists);
  estimator.sample(nowMillis, work.done);

  if (work.counting) {
    return {kind: 'counting'};
  }

  const remainingMillis = estimator.remainingMillis(work.remaining);

  if (remainingMillis === null) {
    return {kind: 'estimating'};
  }

  return {kind: 'known', finishAtMillis: nowMillis + remainingMillis};
}

// One line for the progress panel or popup, e.g.
// "Elapsed 12 min · about 1 hr 40 min left · should finish around 3:45 PM".
export function describe(
  startedAtMillis: number,
  nowMillis: number,
  est: Estimate,
): string {
  const elapsed = `Elapsed ${formatDuration(nowMillis - startedAtMillis)}`;

  switch (est.kind) {
    case 'none':
      return elapsed;
    case 'counting':
      return `${elapsed} · time left will show once every order is found`;
    case 'estimating':
      return `${elapsed} · working out the time left`;
    case 'known': {
      const left = est.finishAtMillis - nowMillis;

      if (left < 30 * SECOND) {
        return `${elapsed} · nearly done`;
      }

      return `${elapsed} · about ${formatDuration(left)} left · ` +
        `should finish around ${formatFinishTime(est.finishAtMillis, nowMillis)}`;
    }
  }
}
