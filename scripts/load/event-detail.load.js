import { check, sleep } from 'k6';
import { config, getRoute } from '../common/env.js';
import { get, responseData } from '../common/http.js';
import { createRate, recordRate } from '../common/metrics.js';

const eventDetailOk = createRate('event_detail_ok');
const availabilityOk = createRate('ticket_availability_ok');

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
    ticket_availability_ok: ['rate>0.95'],
  },
};

const eventId = config.testData.flashSale.eventId;

export default function () {
  // Isolate the two endpoints users tend to refresh aggressively before sale time.
  // This script is intentionally read-only, so it is safe to run before write-heavy tests.
  const detailRes = get(getRoute('inventory', 'eventDetail', { eventId }), {
    tags: { operation: 'event-detail', event_id: String(eventId) },
  });

  const availabilityRes = get(getRoute('inventory', 'ticketTypesByEvent', { eventId }), {
    tags: { operation: 'ticket-availability', event_id: String(eventId) },
  });

  const detailPassed = check(detailRes, {
    'event detail status is 200': (r) => r.status === 200,
    'event detail has payload': (r) => !!responseData(r, null),
  });

  const availabilityPassed = check(availabilityRes, {
    'availability status is 200': (r) => r.status === 200,
    'availability has ticket types': (r) => {
      const data = responseData(r, []);
      return Array.isArray(data) && data.length >= 1;
    },
  });

  recordRate(eventDetailOk, detailPassed);
  recordRate(availabilityOk, availabilityPassed);
  sleep(Math.random() + 0.5);
}
