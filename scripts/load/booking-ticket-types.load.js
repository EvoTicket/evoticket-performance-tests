// scripts/load/booking-ticket-types.load.js

import { check, sleep } from 'k6';
import exec from 'k6/execution';

import { config, getRoute } from '../common/env.js';
import { loginAs, loginCurrentVuBuyer } from '../common/auth.js';
import { get, responseData } from '../common/http.js';
import { createRate, recordRate } from '../common/metrics.js';

const bookingTicketTypesOk = createRate('booking_ticket_types_ok');

// ============================================================
// Threshold policy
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
        booking_ticket_types_load: {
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

        booking_ticket_types_ok: thresholdWithOptionalAbort(
            `rate>${PASS_MIN_BUSINESS_RATE}`,
            `rate>${ABORT_MIN_BUSINESS_RATE}`
        ),
    },
};

const flashSale = config.testData.flashSale;
const eventId = flashSale.eventId;
const eventName = flashSale.eventName;
const showtimeId = flashSale.showtimeId;
const defaultTicketTypeId = flashSale.defaultTicketTypeId;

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
            `eventName=${eventName}`,
            `expectedShowtimeId=${showtimeId}`,
            `expectedTicketTypeId=${defaultTicketTypeId}`,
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
            'buyer login failed',
            error ? `error=${formatError(error)}` : null,
        ]
            .filter(Boolean)
            .join(' | ')
    );

    if (ABORT_ON_FIRST_FAILURE) {
        exec.test.abort(`[${operation}] buyer login failed. Check log above.`);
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
    if (Array.isArray(payload)) return payload;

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
        const id = showtime.showtimeId ?? showtime.id;
        return Number(id) === Number(showtimeId);
    });
}

function extractTicketTypes(payload) {
    if (!payload) return [];
    if (Array.isArray(payload)) return payload;

    const candidates = [
        payload.ticketTypes,
        payload.ticket_types,
        payload.content,
        payload.data,
        payload.data?.ticketTypes,
        payload.data?.ticket_types,
        payload.data?.content,
        payload.result,
        payload.result?.ticketTypes,
        payload.payload,
        payload.payload?.ticketTypes,
    ];

    const matched = candidates.find((value) => Array.isArray(value));
    return matched || [];
}

function hasExpectedTicketType(payload) {
    const ticketTypes = extractTicketTypes(payload);

    return ticketTypes.some((ticketType) => {
        const id = ticketType.ticketTypeId ?? ticketType.id;
        return Number(id) === Number(defaultTicketTypeId);
    });
}

function safeLoginBuyer(operation, loginFn) {
    try {
        const buyer = loginFn();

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

function runBookingTicketTypesFlow(token, tagPrefix = 'booking') {
    const detailRes = get(getRoute('inventory', 'eventDetail', { eventId }), {
        token,
        tags: {
            operation: `${tagPrefix}-event-detail`,
            event_id: String(eventId),
        },
    });

    const showtimesRes = get(getRoute('inventory', 'showtimesByEvent', { eventId }), {
        token,
        tags: {
            operation: `${tagPrefix}-showtimes`,
            event_id: String(eventId),
        },
    });

    const ticketTypesRes = get(getRoute('inventory', 'ticketTypesByEvent', { eventId }), {
        token,
        tags: {
            operation: `${tagPrefix}-ticket-types`,
            event_id: String(eventId),
        },
    });

    return {
        detailRes,
        showtimesRes,
        ticketTypesRes,
        detailPayload: responseData(detailRes, null),
        showtimesPayload: responseData(showtimesRes, {}),
        ticketTypesPayload: responseData(ticketTypesRes, []),
    };
}

function validateBookingTicketTypesResult(result, tagPrefix = 'booking') {
    const {
        detailRes,
        showtimesRes,
        ticketTypesRes,
        showtimesPayload,
        ticketTypesPayload,
    } = result;

    return check(null, {
        'event detail status is 200': () =>
            expectStatus(`${tagPrefix}-event-detail`, detailRes),

        'showtimes status is 200': () =>
            expectStatus(`${tagPrefix}-showtimes`, showtimesRes),

        'showtimes contain PLT data': () => {
            const ok = hasExpectedShowtime(showtimesPayload);

            if (!ok) {
                logDataFailure(
                    `${tagPrefix}-showtimes-data`,
                    showtimesPayload,
                    'expected showtime not found'
                );
            }

            return ok;
        },

        'ticket types status is 200': () =>
            expectStatus(`${tagPrefix}-ticket-types`, ticketTypesRes),

        'ticket types contain PLT data/default ticket type': () => {
            const ok = hasExpectedTicketType(ticketTypesPayload);

            if (!ok) {
                logDataFailure(
                    `${tagPrefix}-ticket-types-data`,
                    ticketTypesPayload,
                    'expected default ticket type not found'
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
        `[preflight] Checking booking-ticket-types flow. eventId=${eventId}, expectedShowtimeId=${showtimeId}, expectedTicketTypeId=${defaultTicketTypeId}`
    );

    const buyer = safeLoginBuyer('preflight-login', () => loginAs('buyer'));

    if (!buyer?.token) {
        throw new Error(
            'Booking-ticket-types preflight failed. Buyer login failed. Check config/local.env.json credentials.buyer.'
        );
    }

    const result = runBookingTicketTypesFlow(
        buyer.token,
        'preflight-booking'
    );

    let failed = false;

    if (result.detailRes.status !== 200) {
        failed = true;
        logHttpFailure(
            'preflight-booking-event-detail',
            result.detailRes,
            'preflight expected=200'
        );
    }

    if (result.showtimesRes.status !== 200) {
        failed = true;
        logHttpFailure(
            'preflight-booking-showtimes',
            result.showtimesRes,
            'preflight expected=200'
        );
    }

    if (result.showtimesRes.status === 200 && !hasExpectedShowtime(result.showtimesPayload)) {
        failed = true;
        logDataFailure(
            'preflight-booking-showtimes-data',
            result.showtimesPayload,
            'expected showtime not found'
        );
    }

    if (result.ticketTypesRes.status !== 200) {
        failed = true;
        logHttpFailure(
            'preflight-booking-ticket-types',
            result.ticketTypesRes,
            'preflight expected=200'
        );
    }

    if (result.ticketTypesRes.status === 200 && !hasExpectedTicketType(result.ticketTypesPayload)) {
        failed = true;
        logDataFailure(
            'preflight-booking-ticket-types-data',
            result.ticketTypesPayload,
            'expected default ticket type not found'
        );
    }

    if (failed) {
        throw new Error(
            'Booking-ticket-types preflight failed. Fix route/config/testData before running 10m load test.'
        );
    }

    console.log('[preflight] OK. Starting booking-ticket-types load test.');
    return {};
}

export default function () {
    const buyer = safeLoginBuyer('booking-login', () => loginCurrentVuBuyer());

    if (!buyer?.token) {
        const ok = check(null, {
            'login success': () => false,
        });

        recordRate(bookingTicketTypesOk, ok);
        sleep(Math.random() * 2 + 1);
        return;
    }

    const result = runBookingTicketTypesFlow(
        buyer.token,
        'booking'
    );

    const ok = check(null, {
        'login success': () => true,
    }) && validateBookingTicketTypesResult(result, 'booking');

    recordRate(bookingTicketTypesOk, ok);

    sleep(Math.random() * 2 + 1);
}