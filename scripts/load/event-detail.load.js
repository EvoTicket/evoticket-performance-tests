// scripts/load/event-detail.load.js

import { check, sleep } from 'k6';
import exec from 'k6/execution';

import { config, getRoute } from '../common/env.js';
import { get, responseData } from '../common/http.js';
import { createRate, recordRate } from '../common/metrics.js';

const eventDetailOk = createRate('event_detail_ok');

// ============================================================
// Threshold policy
// ============================================================
// PASS_*  : tiêu chí để testcase được xem là đạt.
// ABORT_* : ngưỡng dừng sớm khi lỗi quá nhiều.
// ============================================================

const ABORT_ON_TOO_MANY_ERRORS =
    String(__ENV.ABORT_ON_TOO_MANY_ERRORS || 'true') === 'true';

const ABORT_DELAY = __ENV.ABORT_DELAY || '30s';

const PASS_MAX_HTTP_ERROR_RATE = Number(__ENV.PASS_MAX_HTTP_ERROR_RATE || 0.01);
const PASS_MIN_CHECK_RATE = Number(__ENV.PASS_MIN_CHECK_RATE || 0.95);
const PASS_MIN_BUSINESS_RATE = Number(__ENV.PASS_MIN_BUSINESS_RATE || 0.95);
const PASS_MAX_P95_MS = Number(__ENV.PASS_MAX_P95_MS || 1000);

const ABORT_MAX_HTTP_ERROR_RATE = Number(__ENV.ABORT_MAX_HTTP_ERROR_RATE || 0.2);
const ABORT_MIN_CHECK_RATE = Number(__ENV.ABORT_MIN_CHECK_RATE || 0.5);
const ABORT_MIN_BUSINESS_RATE = Number(__ENV.ABORT_MIN_BUSINESS_RATE || 0.5);

function thresholdWithOptionalAbort(passRule, abortRule) {
  if (!ABORT_ON_TOO_MANY_ERRORS) {
    return [passRule];
  }

  return [
    passRule,
    {
      threshold: abortRule,
      abortOnFail: true,
      delayAbortEval: ABORT_DELAY,
    },
  ];
}

export const options = {
  scenarios: {
    event_detail_load: {
      executor: 'constant-vus',
      vus: Number(__ENV.VUS || 100),
      duration: __ENV.DURATION || '10m',
    },
  },
  thresholds: {
    http_req_duration: [`p(95)<${PASS_MAX_P95_MS}`],

    http_req_failed: thresholdWithOptionalAbort(
        `rate<${PASS_MAX_HTTP_ERROR_RATE}`,
        `rate<${ABORT_MAX_HTTP_ERROR_RATE}`
    ),

    checks: thresholdWithOptionalAbort(
        `rate>${PASS_MIN_CHECK_RATE}`,
        `rate>${ABORT_MIN_CHECK_RATE}`
    ),

    event_detail_ok: thresholdWithOptionalAbort(
        `rate>${PASS_MIN_BUSINESS_RATE}`,
        `rate>${ABORT_MIN_BUSINESS_RATE}`
    ),
  },
};

const eventId = config.testData.flashSale.eventId;
const eventName = config.testData.flashSale.eventName;
const showtimeId = config.testData.flashSale.showtimeId;

const DEBUG_ERRORS = String(__ENV.DEBUG_ERRORS || 'true') === 'true';
const PREFLIGHT = String(__ENV.PREFLIGHT || 'true') === 'true';

// Chỉ dùng khi debug route/config.
// Không nên bật khi chạy load test chính thức.
const ABORT_ON_FIRST_FAILURE =
    String(__ENV.ABORT_ON_FIRST_FAILURE || 'false') === 'true';

const LOG_FIRST_VUS = Number(__ENV.LOG_FIRST_VUS || 3);
const LOG_FIRST_ITERATIONS = Number(__ENV.LOG_FIRST_ITERATIONS || 2);
const DEBUG_BODY_LIMIT = Number(__ENV.DEBUG_BODY_LIMIT || 1000);

function shouldLogFailure() {
  if (!DEBUG_ERRORS) return false;

  if (typeof __VU === 'undefined' || typeof __ITER === 'undefined') {
    return true;
  }

  return __VU <= LOG_FIRST_VUS && __ITER < LOG_FIRST_ITERATIONS;
}

function previewBody(res) {
  if (!res || res.body === undefined || res.body === null || res.body === '') {
    return '<empty>';
  }

  return String(res.body)
      .replace(/\s+/g, ' ')
      .slice(0, DEBUG_BODY_LIMIT);
}

function logHttpFailure(operation, res, extra = '') {
  if (!shouldLogFailure()) return;

  const status = res?.status ?? 'NO_STATUS';
  const url = res?.request?.url || '<unknown-url>';
  const error = res?.error || '';
  const errorCode = res?.error_code || '';
  const duration = res?.timings?.duration ?? '';

  console.error(
      [
        `[${operation}] failed`,
        `status=${status}`,
        error ? `error=${error}` : null,
        errorCode ? `error_code=${errorCode}` : null,
        duration !== '' ? `duration=${duration}ms` : null,
        `url=${url}`,
        extra || null,
        `body=${previewBody(res)}`,
      ]
          .filter(Boolean)
          .join(' | ')
  );

  if (ABORT_ON_FIRST_FAILURE) {
    exec.test.abort(`[${operation}] failed with status=${status}. Check log above.`);
  }
}

function logDataFailure(operation, extra = '') {
  if (!shouldLogFailure()) return;

  console.error(
      [
        `[${operation}] failed`,
        extra || null,
        `eventId=${eventId}`,
        `eventName=${eventName}`,
        `expectedShowtimeId=${showtimeId}`,
      ]
          .filter(Boolean)
          .join(' | ')
  );

  if (ABORT_ON_FIRST_FAILURE) {
    exec.test.abort(`[${operation}] failed. Check log above.`);
  }
}

function expectStatus(operation, res, expectedStatus = 200) {
  const ok = res.status === expectedStatus;

  if (!ok) {
    logHttpFailure(operation, res, `expected=${expectedStatus}`);
  }

  return ok;
}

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

function matchesExpectedEvent(payload) {
  if (!payload) return false;

  const actualId = payload.id ?? payload.eventId;
  const actualName = payload.eventName ?? payload.name ?? payload.title;

  return (
      String(actualId) === String(eventId) ||
      String(actualName || '').includes(eventName)
  );
}

function hasExpectedShowtime(payload) {
  const showtimes = extractShowtimes(payload);

  return showtimes.some((showtime) => {
    const id = showtime.id ?? showtime.showtimeId;
    return String(id) === String(showtimeId);
  });
}

function runEventDetailFlow(tagPrefix = 'event-detail') {
  const detailRes = get(getRoute('inventory', 'eventDetail', { eventId }), {
    tags: {
      operation: tagPrefix,
      event_id: String(eventId),
    },
  });

  const payload = responseData(detailRes, null);

  return {
    detailRes,
    payload,
  };
}

function validateEventDetailResult(detailRes, payload, tagPrefix = 'event-detail') {
  return check(detailRes, {
    'event detail status is 200': (r) =>
        expectStatus(`${tagPrefix}-status`, r),

    'event detail has payload': () => {
      const ok = !!payload;

      if (!ok) {
        logHttpFailure(`${tagPrefix}-payload`, detailRes, 'payload is empty or invalid');
      }

      return ok;
    },

    'event detail matches PLT event': () => {
      const ok = matchesExpectedEvent(payload);

      if (!ok) {
        logDataFailure(
            `${tagPrefix}-event-match`,
            'event detail does not match expected PLT event'
        );
      }

      return ok;
    },

    'event detail has showtimes': () => {
      const count = extractShowtimes(payload).length;
      const ok = count >= 1;

      if (!ok) {
        logDataFailure(
            `${tagPrefix}-showtimes-exist`,
            `showtimes count=${count}`
        );
      }

      return ok;
    },

    'event detail contains expected showtime': () => {
      const ok = hasExpectedShowtime(payload);

      if (!ok) {
        logDataFailure(
            `${tagPrefix}-expected-showtime`,
            'expected showtime not found in event detail payload'
        );
      }

      return ok;
    },
  });
}

export function setup() {
  if (!PREFLIGHT) {
    return {};
  }

  console.log(
      `[preflight] Checking event-detail endpoint before load test. eventId=${eventId}, eventName=${eventName}, expectedShowtimeId=${showtimeId}`
  );

  const { detailRes, payload } = runEventDetailFlow('preflight-event-detail');

  let failed = false;

  if (detailRes.status !== 200) {
    failed = true;
    logHttpFailure(
        'preflight-event-detail-status',
        detailRes,
        'preflight expected=200'
    );
  }

  if (!payload) {
    failed = true;
    logHttpFailure(
        'preflight-event-detail-payload',
        detailRes,
        'payload is empty or invalid'
    );
  }

  if (payload && !matchesExpectedEvent(payload)) {
    failed = true;
    logDataFailure(
        'preflight-event-detail-match',
        'event detail does not match expected PLT event'
    );
  }

  if (payload && extractShowtimes(payload).length < 1) {
    failed = true;
    logDataFailure(
        'preflight-event-detail-showtimes',
        'event detail has no showtimes'
    );
  }

  if (payload && !hasExpectedShowtime(payload)) {
    failed = true;
    logDataFailure(
        'preflight-event-detail-expected-showtime',
        'expected showtime not found'
    );
  }

  if (failed) {
    throw new Error(
        'Event-detail preflight failed. Fix route/config/testData before running 10m load test.'
    );
  }

  console.log('[preflight] OK. Starting event-detail load test.');
  return {};
}

export default function () {
  const { detailRes, payload } = runEventDetailFlow('event-detail');

  const detailPassed = validateEventDetailResult(
      detailRes,
      payload,
      'event-detail'
  );

  recordRate(eventDetailOk, detailPassed);

  sleep(Math.random() + 0.5);
}