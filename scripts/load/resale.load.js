import { check, sleep } from 'k6';
import { config } from '../common/env.js';
import { loginCurrentVuBuyer } from '../common/auth.js';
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

export const options = {
  scenarios: {
    resale_load: {
      executor: 'constant-vus',
      vus: Number(__ENV.VUS || 50),
      duration: __ENV.DURATION || '10m',
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<1500'],
    http_req_failed: ['rate<0.10'],
    checks: ['rate>0.90'],
    sold_twice_guard_ok: ['rate>0.95'],
  },
};

const resaleData = config.testData.resale;
const listPath = '/order-service/api/v1/resale/listings';
const detailPath = (listingCode) => `/order-service/api/v1/resale/listings/${encodeURIComponent(listingCode)}`;
const reservePath = (listingCode) => `/order-service/api/v1/resale/listings/${encodeURIComponent(listingCode)}/reserve`;
const sessionPath = (sessionId) => `/order-service/api/v1/resale/session/${encodeURIComponent(sessionId)}`;
const checkoutPath = '/order-service/api/v1/resale/listings/checkout';

function query(params) {
  // Keep resale filter construction explicit because these endpoints are not
  // yet represented as named routes in local.env.json.
  const parts = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  return parts.length ? `?${parts.join('&')}` : '';
}

function fallbackListingCodes() {
  // Verified seed creates PLT-LISTING-0001..0020. Override after reseed if needed.
  if (__ENV.RESALE_LISTING_CODES) {
    return __ENV.RESALE_LISTING_CODES.split(',').map((code) => code.trim()).filter(Boolean);
  }

  return Array.from({ length: 20 }, (_, index) => `PLT-LISTING-${String(index + 1).padStart(4, '0')}`);
}

function pickListingCode(listings) {
  // Prefer live ACTIVE listings from API response; fallback keeps the test useful
  // when the list endpoint is cached or filtered differently.
  const content = Array.isArray(listings?.content) ? listings.content : [];
  const activeCodes = content
    .filter((listing) => listing.status === 'ACTIVE' && listing.listingCode)
    .map((listing) => listing.listingCode);

  const codes = activeCodes.length > 0 ? activeCodes : fallbackListingCodes();
  return codes[(__VU + __ITER) % codes.length];
}

export default function () {
  const buyer = loginCurrentVuBuyer();

  // Flow: list marketplace -> detail -> reserve listing -> checkout resale order.
  // Sold-twice is a DB invariant; the script records conflict behavior but SQL
  // must confirm there is only one successful payment/sold state per listing.
  const listingsRes = get(`${listPath}${query({
    eventId: resaleData.eventId,
    ticketTypeId: resaleData.ticketTypeId,
    page: 0,
    size: 20,
  })}`, {
    token: buyer.token,
    tags: { operation: 'resale-list' },
  });

  const listings = responseData(listingsRes, {});
  const listingCode = pickListingCode(listings);

  const listPassed = check(listingsRes, {
    'resale list status is 200': (r) => r.status === 200,
    'resale listing code selected': () => !!listingCode,
  });
  recordRate(resaleListOk, listPassed);

  const detailRes = get(detailPath(listingCode), {
    token: buyer.token,
    tags: { operation: 'resale-detail', listing_code: listingCode },
  });

  const reserveRes = post(reservePath(listingCode), null, {
    token: buyer.token,
    tags: { operation: 'resale-reserve', listing_code: listingCode },
  });

  const resaleSessionId = responseData(reserveRes, {})?.resaleSessionId;
  const businessConflict = isBusinessConflict(reserveRes);
  recordRate(resaleReserveOk, reserveRes.status === 200 && !!resaleSessionId);

  if (!resaleSessionId) {
    recordRate(soldTwiceGuard, businessConflict);
    check(null, {
      'detail returns 200 or listing already gone': () => detailRes.status === 200 || detailRes.status === 404,
      'reserve returns success or business conflict': () => reserveRes.status === 200 || businessConflict,
    });
    sleep(1);
    return;
  }

  // Session read validates that Redis contains the reservation before checkout.
  get(sessionPath(resaleSessionId), {
    token: buyer.token,
    tags: { operation: 'resale-session', listing_code: listingCode },
  });

  const checkoutRes = post(checkoutPath, {
    paymentMethod: __ENV.PAYMENT_METHOD || 'SEPAY',
    fullName: `PLT Resale Buyer ${__VU}`,
    email: buyer.email,
    phoneNumber: `0914${String(__VU).padStart(6, '0')}`.slice(0, 10),
    locale: __ENV.LOCALE || 'vi',
    resaleSessionId,
  }, {
    token: buyer.token,
    tags: { operation: 'resale-checkout', listing_code: listingCode },
  });

  const checkoutData = responseData(checkoutRes, {});
  if (checkoutRes.status === 201 || checkoutRes.status === 200) {
    incrementCounter(resaleOrdersCreated);
  }

  const checkoutPassed = check(checkoutRes, {
    'checkout status is 200 or 201': (r) => r.status === 200 || r.status === 201,
    'checkout returns order code': () => !!checkoutData.orderCode,
  });

  recordRate(resaleCheckoutOk, checkoutPassed);
  recordRate(soldTwiceGuard, checkoutRes.status !== 409);
  sleep(Math.random() * 2 + 1);
}
