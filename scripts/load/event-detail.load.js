// scripts/load/event-detail.load.js

import { check, sleep } from 'k6';
import { config, getRoute } from '../common/env.js';
import { get, responseData } from '../common/http.js';
import { createRate, recordRate } from '../common/metrics.js';

const eventDetailOk = createRate('event_detail_ok');

export const options = {
  scenarios: {
    event_detail_load: {
      executor: 'constant-vus',
      vus: Number(__ENV.VUS || 100),
      duration: __ENV.DURATION || '10m',
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<1000'],
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.95'],
    event_detail_ok: ['rate>0.95'],
  },
};

const eventId = config.testData.flashSale.eventId;
const eventName = config.testData.flashSale.eventName;
const showtimeId = config.testData.flashSale.showtimeId;

function extractShowtimes(payload) {
  if (!payload) return [];

  const candidates = [
    payload.showtimes,
    payload.showTimes,
    payload.eventShowtimes,
    payload.data?.showtimes,
    payload.data?.showTimes,
    payload.data?.eventShowtimes,
    payload.result?.showtimes,
    payload.result?.showTimes,
    payload.payload?.showtimes,
    payload.payload?.showTimes,
  ];

  const matched = candidates.find((value) => Array.isArray(value));
  return matched || [];
}

function hasExpectedShowtime(payload) {
  const showtimes = extractShowtimes(payload);

  return showtimes.some((showtime) => {
    const id = showtime.id ?? showtime.showtimeId;
    return String(id) === String(showtimeId);
  });
}

export default function () {
  // Anonymous event detail page:
  // User can view event information and showtime information.
  // Ticket types are intentionally not called here because they belong to
  // the logged-in booking flow.
  const detailRes = get(getRoute('inventory', 'eventDetail', { eventId }), {
    tags: {
      operation: 'event-detail',
      event_id: String(eventId),
    },
  });

  const payload = responseData(detailRes, null);

  const detailPassed = check(detailRes, {
    'event detail status is 200': (r) => r.status === 200,

    'event detail has payload': () => !!payload,

    'event detail matches PLT event': () => {
      if (!payload) return false;

      const actualId = payload.id ?? payload.eventId;
      const actualName = payload.eventName ?? payload.name ?? payload.title;

      return (
          String(actualId) === String(eventId) ||
          String(actualName || '').includes(eventName)
      );
    },

    'event detail has showtimes': () => extractShowtimes(payload).length >= 1,

    'event detail contains expected showtime': () => hasExpectedShowtime(payload),
  });

  recordRate(eventDetailOk, detailPassed);

  sleep(Math.random() + 0.5);
}