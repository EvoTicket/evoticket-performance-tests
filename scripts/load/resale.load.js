// scripts/load/resale.load.js

import { check, sleep } from 'k6';
import exec from 'k6/execution';

import { config } from '../common/env.js';
import { loginSeededBuyer } from '../common/auth.js';
import { get, post, responseData } from '../common/http.js';
import {
  createCounter,
  createRate,
  incrementCounter,
  isBusinessConflict,
  recordRate,
} from '../common/metrics.js';

const resaleListOk = createRate('resale_list_ok');
const resaleReserveOk = createRate('resale_reserve_ok');
const resaleCheckoutOk = createRate('resale_checkout_ok');
const soldTwiceGuard = createRate('sold_twice_guard_ok');
const resaleOrdersCreated = createCounter('resale_orders_created');

// ============================================================
// Threshold policy
// ============================================================

const ABORT_ON_TOO_MANY_ERRORS =
    String(__ENV.ABORT_ON_TOO_MANY_ERRORS || 'true') === 'true';

const ABORT_DELAY = __ENV.ABORT_DELAY || '30s';

const PASS_MAX_HTTP_ERROR_RATE = Number(__ENV.PASS_MAX_HTTP_ERROR_RATE || 0.1);
const PASS_MIN_CHECK_RATE = Number(__ENV.PASS_MIN_CHECK_RATE || 0.9);
const PASS_MIN_SOLD_TWICE_GUARD_RATE = Number(
    __ENV.PASS_MIN_SOLD_TWICE_GUARD_RATE || 0.95
);
const PASS_MAX_P95_MS = Number(__ENV.PASS_MAX_P95_MS || 1500);

const ABORT_MAX_HTTP_ERROR_RATE = Number(__ENV.ABORT_MAX_HTTP_ERROR_RATE || 0.2);
const ABORT_MIN_CHECK_RATE = Number(__ENV.ABORT_MIN_CHECK_RATE || 0.5);
const ABORT_MIN_SOLD_TWICE_GUARD_RATE = Number(
    __ENV.ABORT_MIN_SOLD_TWICE_GUARD_RATE || 0.5
);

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
    resale_load: {
      executor: 'constant-vus',
      vus: Number(__ENV.VUS || 50),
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

    sold_twice_guard_ok: thresholdWithOptionalAbort(
        `rate>${PASS_MIN_SOLD_TWICE_GUARD_RATE}`,
        `rate>${ABORT_MIN_SOLD_TWICE_GUARD_RATE}`
    ),
  },
};

const resaleData = config.testData.resale;
const eventId = resaleData.eventId;
const ticketTypeId = resaleData.ticketTypeId;
const paymentMethod = __ENV.PAYMENT_METHOD || 'SEPAY';

const buyerCount = Number(__ENV.BUYER_COUNT || config.seed?.buyerCount || 100);

// Seed resale listings are owned by plt_buyer_001@evoticket.test.
// Start resale buyers from index 2 to avoid buyer buying their own listing.
const RESALE_BUYER_START_INDEX = Number(__ENV.RESALE_BUYER_START_INDEX || 2);

const listPath = '/order-service/api/v1/resale/listings';
const detailPath = (listingCode) =>
    `/order-service/api/v1/resale/listings/${encodeURIComponent(listingCode)}`;
const reservePath = (listingCode) =>
    `/order-service/api/v1/resale/listings/${encodeURIComponent(listingCode)}/reserve`;
const sessionPath = (sessionId) =>
    `/order-service/api/v1/resale/session/${encodeURIComponent(sessionId)}`;
const checkoutPath = '/order-service/api/v1/resale/listings/checkout';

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

function previewPayload(payload) {
  if (payload === undefined || payload === null) return '<empty>';

  try {
    return JSON.stringify(payload).replace(/\s+/g, ' ').slice(0, DEBUG_BODY_LIMIT);
  } catch {
    return String(payload).replace(/\s+/g, ' ').slice(0, DEBUG_BODY_LIMIT);
  }
}

function formatError(error) {
  if (!error) return '<empty>';

  if (error instanceof Error) {
    return `${error.name}: ${error.message}`;
  }

  return String(error);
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

function logDataFailure(operation, payload, extra = '') {
  if (!shouldLogFailure()) return;

  console.error(
      [
        `[${operation}] failed`,
        extra || null,
        `eventId=${eventId}`,
        `ticketTypeId=${ticketTypeId}`,
        `paymentMethod=${paymentMethod}`,
        `payload=${previewPayload(payload)}`,
      ]
          .filter(Boolean)
          .join(' | ')
  );

  if (ABORT_ON_FIRST_FAILURE) {
    exec.test.abort(`[${operation}] failed. Check log above.`);
  }
}

function logLoginFailure(operation, error = null) {
  if (!shouldLogFailure()) return;

  console.error(
      [
        `[${operation}] failed`,
        'resale buyer login failed',
        error ? `error=${formatError(error)}` : null,
      ]
          .filter(Boolean)
          .join(' | ')
  );

  if (ABORT_ON_FIRST_FAILURE) {
    exec.test.abort(`[${operation}] resale buyer login failed. Check log above.`);
  }
}

function query(params) {
  const parts = [];

  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }

  return parts.length ? `?${parts.join('&')}` : '';
}

function fallbackListingCodes() {
  if (__ENV.RESALE_LISTING_CODES) {
    return __ENV.RESALE_LISTING_CODES
        .split(',')
        .map((code) => code.trim())
        .filter(Boolean);
  }

  const count = Number(__ENV.RESALE_LISTING_FALLBACK_COUNT || 40);

  return Array.from({ length: count }, (_, index) =>
      `PLT-LISTING-${String(index + 1).padStart(4, '0')}`
  );
}

function extractListings(payload) {
  if (!payload) return [];

  const candidates = [
    payload.content,
    payload.listings,
    payload.data?.content,
    payload.data?.listings,
    payload.result?.content,
    payload.result?.listings,
    payload.payload?.content,
    payload.payload?.listings,
  ];

  const matched = candidates.find((value) => Array.isArray(value));
  return matched || [];
}

function pickListingCode(listingsPayload) {
  const listings = extractListings(listingsPayload);

  const activeCodes = listings
      .filter((listing) => listing.status === 'ACTIVE' && listing.listingCode)
      .map((listing) => listing.listingCode);

  const codes = activeCodes.length > 0 ? activeCodes : fallbackListingCodes();

  if (codes.length === 0) {
    return null;
  }

  const vu = typeof __VU === 'undefined' ? 1 : __VU;
  const iter = typeof __ITER === 'undefined' ? 0 : __ITER;

  return codes[(vu + iter) % codes.length];
}

function resaleBuyerIndex() {
  const start = Math.max(1, RESALE_BUYER_START_INDEX);
  const usableBuyerCount = Math.max(1, buyerCount - start + 1);

  if (typeof __VU === 'undefined') {
    return start;
  }

  return start + ((__VU - 1) % usableBuyerCount);
}

function safeLoginResaleBuyer(operation) {
  const index = resaleBuyerIndex();

  try {
    const buyer = loginSeededBuyer(index);

    if (!buyer?.token) {
      logLoginFailure(operation);
      return null;
    }

    return buyer;
  } catch (error) {
    logLoginFailure(operation, error);
    return null;
  }
}

function readListings(buyer, tagPrefix = 'resale') {
  const listingsRes = get(
      `${listPath}${query({
        eventId,
        ticketTypeId,
        page: 0,
        size: 20,
      })}`,
      {
        token: buyer.token,
        tags: {
          operation: `${tagPrefix}-list`,
        },
      }
  );

  const listingsPayload = responseData(listingsRes, {});
  const listingCode = pickListingCode(listingsPayload);

  if (listingsRes.status !== 200) {
    logHttpFailure(
        `${tagPrefix}-list`,
        listingsRes,
        `eventId=${eventId}, ticketTypeId=${ticketTypeId}, expected status=200`
    );
  }

  if (listingsRes.status === 200 && !listingCode) {
    logDataFailure(
        `${tagPrefix}-list-data`,
        listingsPayload,
        'no resale listing code selected'
    );
  }

  return {
    listingsRes,
    listingsPayload,
    listingCode,
  };
}

function readListingDetail(buyer, listingCode, tagPrefix = 'resale') {
  const detailRes = get(detailPath(listingCode), {
    token: buyer.token,
    tags: {
      operation: `${tagPrefix}-detail`,
      listing_code: listingCode,
    },
  });

  const detailPayload = responseData(detailRes, {});

  if (![200, 404].includes(detailRes.status)) {
    logHttpFailure(
        `${tagPrefix}-detail`,
        detailRes,
        `listingCode=${listingCode}, expected status=200 or 404`
    );
  }

  return {
    detailRes,
    detailPayload,
  };
}

function reserveListing(buyer, listingCode, tagPrefix = 'resale') {
  const reserveRes = post(reservePath(listingCode), null, {
    token: buyer.token,
    tags: {
      operation: `${tagPrefix}-reserve`,
      listing_code: listingCode,
    },
  });

  const reservePayload = responseData(reserveRes, {});
  const resaleSessionId = reservePayload?.resaleSessionId;
  const businessConflict = isBusinessConflict(reserveRes);

  if (reserveRes.status !== 200 && !businessConflict) {
    logHttpFailure(
        `${tagPrefix}-reserve`,
        reserveRes,
        `listingCode=${listingCode}, expected status=200 or business conflict`
    );
  }

  if (reserveRes.status === 200 && !resaleSessionId) {
    logDataFailure(
        `${tagPrefix}-reserve-session`,
        reservePayload,
        `listingCode=${listingCode}, successful reserve does not contain resaleSessionId`
    );
  }

  return {
    reserveRes,
    reservePayload,
    resaleSessionId,
    businessConflict,
  };
}

function readResaleSession(buyer, resaleSessionId, listingCode, tagPrefix = 'resale') {
  const sessionRes = get(sessionPath(resaleSessionId), {
    token: buyer.token,
    tags: {
      operation: `${tagPrefix}-session`,
      listing_code: listingCode,
    },
  });

  const sessionPayload = responseData(sessionRes, {});

  if (sessionRes.status !== 200) {
    logHttpFailure(
        `${tagPrefix}-session`,
        sessionRes,
        `listingCode=${listingCode}, resaleSessionId=${resaleSessionId}, expected status=200`
    );
  }

  return {
    sessionRes,
    sessionPayload,
  };
}

function checkoutResaleOrder(buyer, resaleSessionId, listingCode, tagPrefix = 'resale') {
  const checkoutRes = post(
      checkoutPath,
      {
        paymentMethod,
        fullName: `PLT Resale Buyer ${typeof __VU === 'undefined' ? 'preflight' : __VU}`,
        email: buyer.email,
        phoneNumber:
            typeof __VU === 'undefined'
                ? '0914000001'
                : `0914${String(__VU).padStart(6, '0')}`.slice(0, 10),
        locale: __ENV.LOCALE || 'vi',
        resaleSessionId,
      },
      {
        token: buyer.token,
        tags: {
          operation: `${tagPrefix}-checkout`,
          listing_code: listingCode,
        },
      }
  );

  const checkoutPayload = responseData(checkoutRes, {});

  if (![200, 201].includes(checkoutRes.status)) {
    logHttpFailure(
        `${tagPrefix}-checkout`,
        checkoutRes,
        `listingCode=${listingCode}, resaleSessionId=${resaleSessionId}, expected status=200 or 201`
    );
  }

  if ([200, 201].includes(checkoutRes.status) && !checkoutPayload?.orderCode) {
    logDataFailure(
        `${tagPrefix}-checkout-order-code`,
        checkoutPayload,
        `listingCode=${listingCode}, checkout response does not contain orderCode`
    );
  }

  return {
    checkoutRes,
    checkoutPayload,
  };
}

function runResaleFlow(buyer, tagPrefix = 'resale') {
  const listResult = readListings(buyer, tagPrefix);

  if (!listResult.listingCode) {
    return {
      listResult,
      detailResult: null,
      reserveResult: null,
      sessionResult: null,
      checkoutResult: null,
    };
  }

  const detailResult = readListingDetail(buyer, listResult.listingCode, tagPrefix);
  const reserveResult = reserveListing(buyer, listResult.listingCode, tagPrefix);

  if (!reserveResult.resaleSessionId) {
    return {
      listResult,
      detailResult,
      reserveResult,
      sessionResult: null,
      checkoutResult: null,
    };
  }

  const sessionResult = readResaleSession(
      buyer,
      reserveResult.resaleSessionId,
      listResult.listingCode,
      tagPrefix
  );

  const checkoutResult = checkoutResaleOrder(
      buyer,
      reserveResult.resaleSessionId,
      listResult.listingCode,
      tagPrefix
  );

  return {
    listResult,
    detailResult,
    reserveResult,
    sessionResult,
    checkoutResult,
  };
}

function validateResaleResult(result, tagPrefix = 'resale') {
  const {
    listResult,
    detailResult,
    reserveResult,
    sessionResult,
    checkoutResult,
  } = result;

  const listPassed = check(listResult.listingsRes, {
    'resale list status is 200': (r) => r.status === 200,
    'resale listing code selected': () => !!listResult.listingCode,
  });

  recordRate(resaleListOk, listPassed);

  if (!listResult.listingCode || !detailResult || !reserveResult) {
    recordRate(resaleReserveOk, false);
    recordRate(soldTwiceGuard, false);
    return false;
  }

  const reservePassed = check(null, {
    'detail returns 200 or listing already gone': () =>
        detailResult.detailRes.status === 200 || detailResult.detailRes.status === 404,

    'reserve returns success or business conflict': () =>
        reserveResult.reserveRes.status === 200 || reserveResult.businessConflict,

    'successful reserve has resaleSessionId': () =>
        reserveResult.reserveRes.status !== 200 || !!reserveResult.resaleSessionId,
  });

  recordRate(
      resaleReserveOk,
      reserveResult.reserveRes.status === 200 && !!reserveResult.resaleSessionId
  );

  if (!reserveResult.resaleSessionId) {
    recordRate(soldTwiceGuard, reserveResult.businessConflict);
    return listPassed && reservePassed && reserveResult.businessConflict;
  }

  const sessionPassed = check(sessionResult.sessionRes, {
    'resale session status is 200': (r) => r.status === 200,
  });

  const checkoutData = checkoutResult.checkoutPayload;

  if ([200, 201].includes(checkoutResult.checkoutRes.status)) {
    incrementCounter(resaleOrdersCreated);
  }

  const checkoutPassed = check(checkoutResult.checkoutRes, {
    'checkout status is 200 or 201': (r) => r.status === 200 || r.status === 201,
    'checkout returns order code': () => !!checkoutData.orderCode,
  });

  recordRate(resaleCheckoutOk, checkoutPassed);
  recordRate(soldTwiceGuard, checkoutResult.checkoutRes.status !== 409);

  return (
      listPassed &&
      reservePassed &&
      sessionPassed &&
      checkoutPassed &&
      checkoutResult.checkoutRes.status !== 409
  );
}

export function setup() {
  if (!PREFLIGHT) {
    return {};
  }

  console.log(
      `[preflight] Checking resale flow. eventId=${eventId}, ticketTypeId=${ticketTypeId}, buyerStartIndex=${RESALE_BUYER_START_INDEX}`
  );

  const buyer = safeLoginResaleBuyer('preflight-resale-login');

  if (!buyer?.token) {
    throw new Error(
        'Resale preflight failed. Buyer login failed. Check seeded buyers and RESALE_BUYER_START_INDEX.'
    );
  }

  const result = runResaleFlow(buyer, 'preflight-resale');

  const listOk =
      result.listResult?.listingsRes?.status === 200 &&
      !!result.listResult?.listingCode;

  const reserveOkPreflight =
      result.reserveResult?.reserveRes?.status === 200 &&
      !!result.reserveResult?.resaleSessionId;

  const sessionOk =
      result.sessionResult?.sessionRes?.status === 200;

  const checkoutOk =
      [200, 201].includes(result.checkoutResult?.checkoutRes?.status) &&
      !!result.checkoutResult?.checkoutPayload?.orderCode;

  if (!listOk || !reserveOkPreflight || !sessionOk || !checkoutOk) {
    throw new Error(
        'Resale preflight failed. Fix listing data, buyer credential, resale routes, Redis session, or Order-Service resale checkout before running load test.'
    );
  }

  console.log('[preflight] OK. Starting resale load test.');
  return {};
}

export default function () {
  const buyer = safeLoginResaleBuyer('resale-login');

  if (!buyer?.token) {
    const loginPassed = check(null, {
      'login success': () => false,
    });

    recordRate(resaleListOk, false);
    recordRate(resaleReserveOk, false);
    recordRate(soldTwiceGuard, false);

    sleep(Math.random() * 2 + 1);
    return loginPassed;
  }

  const loginPassed = check(null, {
    'login success': () => true,
  });

  const result = runResaleFlow(buyer, 'resale');
  const businessPassed = validateResaleResult(result, 'resale');

  if (!loginPassed || !businessPassed) {
    // Detailed logging is handled inside the flow functions.
  }

  sleep(Math.random() * 2 + 1);
}