// scripts/load/ticket-hold.load.js

import { check, sleep } from 'k6';
import exec from 'k6/execution';

import { config, getRoute } from '../common/env.js';
import { loginAs, loginCurrentVuBuyer } from '../common/auth.js';
import { get, post, responseData } from '../common/http.js';
import {
    createCounter,
    createRate,
    incrementCounter,
    isBusinessConflict,
    recordRate,
} from '../common/metrics.js';

const holdOk = createRate('ticket_hold_ok');
const holdConflict = createRate('ticket_hold_business_conflict');
const holdCreated = createCounter('ticket_hold_created');

// ============================================================
// Threshold policy
// ============================================================

const ABORT_ON_TOO_MANY_ERRORS =
    String(__ENV.ABORT_ON_TOO_MANY_ERRORS || 'true') === 'true';

const ABORT_DELAY = __ENV.ABORT_DELAY || '30s';

const PASS_MAX_HTTP_ERROR_RATE = Number(__ENV.PASS_MAX_HTTP_ERROR_RATE || 0.05);
const PASS_MIN_CHECK_RATE = Number(__ENV.PASS_MIN_CHECK_RATE || 0.95);
const PASS_MIN_HOLD_RATE = Number(__ENV.PASS_MIN_HOLD_RATE || 0.9);
const PASS_MAX_P95_MS = Number(__ENV.PASS_MAX_P95_MS || 1000);

const ABORT_MAX_HTTP_ERROR_RATE = Number(__ENV.ABORT_MAX_HTTP_ERROR_RATE || 0.2);
const ABORT_MIN_CHECK_RATE = Number(__ENV.ABORT_MIN_CHECK_RATE || 0.5);
const ABORT_MIN_HOLD_RATE = Number(__ENV.ABORT_MIN_HOLD_RATE || 0.5);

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
        ticket_hold_load: {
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

        ticket_hold_ok: thresholdWithOptionalAbort(
            `rate>${PASS_MIN_HOLD_RATE}`,
            `rate>${ABORT_MIN_HOLD_RATE}`
        ),
    },
};

const eventId = config.testData.flashSale.eventId;
const ticketTypeId = Number(
    __ENV.TICKET_TYPE_ID || config.testData.flashSale.defaultTicketTypeId
);
const qty = Number(__ENV.HOLD_QTY || 1);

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
            `qty=${qty}`,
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

function hasTargetTicketType(payload) {
    const ticketTypes = extractTicketTypes(payload);

    return ticketTypes.some((ticketType) => {
        const id = ticketType.ticketTypeId ?? ticketType.id;
        return Number(id) === Number(ticketTypeId);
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

function readAvailability(buyer, tagPrefix = 'ticket-hold') {
    const availabilityRes = get(getRoute('inventory', 'ticketTypesByEvent', { eventId }), {
        token: buyer.token,
        tags: {
            operation: `${tagPrefix}-read-availability`,
            event_id: String(eventId),
        },
    });

    const availabilityPayload = responseData(availabilityRes, []);

    if (availabilityRes.status !== 200) {
        logHttpFailure(
            `${tagPrefix}-read-availability`,
            availabilityRes,
            `eventId=${eventId}, expected status=200`
        );
    }

    if (availabilityRes.status === 200 && !hasTargetTicketType(availabilityPayload)) {
        logDataFailure(
            `${tagPrefix}-availability-data`,
            availabilityPayload,
            'target ticket type not found in availability response'
        );
    }

    return {
        availabilityRes,
        availabilityPayload,
    };
}

function reserveTicket(buyer, tagPrefix = 'ticket-hold') {
    const reserveRes = post(
        getRoute('inventory', 'reserve'),
        {
            items: [
                {
                    ticketTypeId,
                    qty,
                },
            ],
        },
        {
            token: buyer.token,
            tags: {
                operation: tagPrefix,
                ticket_type_id: String(ticketTypeId),
            },
        }
    );

    const reservePayload = responseData(reserveRes, {});
    const sessionId = reservePayload?.bookingSessionId;
    const conflict = isBusinessConflict(reserveRes);

    if (reserveRes.status !== 200 && !conflict) {
        logHttpFailure(
            `${tagPrefix}-reserve`,
            reserveRes,
            `ticketTypeId=${ticketTypeId}, qty=${qty}, expected status=200 or business conflict`
        );
    }

    if (reserveRes.status === 200 && !sessionId) {
        logDataFailure(
            `${tagPrefix}-reserve-session`,
            reservePayload,
            'successful reserve does not contain bookingSessionId'
        );
    }

    return {
        reserveRes,
        reservePayload,
        sessionId,
        conflict,
    };
}

function readBookingSession(buyer, sessionId, tagPrefix = 'ticket-hold') {
    if (!sessionId) {
        return {
            sessionRes: null,
            sessionPayload: null,
        };
    }

    const sessionRes = get(getRoute('inventory', 'bookingSession', { sessionId }), {
        token: buyer.token,
        tags: {
            operation: `${tagPrefix}-read-session`,
        },
    });

    const sessionPayload = responseData(sessionRes, {});

    if (sessionRes.status !== 200) {
        logHttpFailure(
            `${tagPrefix}-read-session`,
            sessionRes,
            `sessionId=${sessionId}, expected status=200`
        );
    }

    return {
        sessionRes,
        sessionPayload,
    };
}

function runTicketHoldFlow(buyer, tagPrefix = 'ticket-hold') {
    const availabilityResult = readAvailability(buyer, tagPrefix);
    const reserveResult = reserveTicket(buyer, tagPrefix);

    let sessionResult = {
        sessionRes: null,
        sessionPayload: null,
    };

    if (reserveResult.sessionId) {
        incrementCounter(holdCreated);
        sessionResult = readBookingSession(buyer, reserveResult.sessionId, tagPrefix);
    }

    return {
        availabilityResult,
        reserveResult,
        sessionResult,
    };
}

function validateTicketHoldResult(result, tagPrefix = 'ticket-hold') {
    const { availabilityResult, reserveResult, sessionResult } = result;

    const availabilityPassed = check(availabilityResult.availabilityRes, {
        'availability status is 200': (r) => r.status === 200,

        'availability contains target ticket type': () =>
            hasTargetTicketType(availabilityResult.availabilityPayload),
    });

    const reservePassed = check(reserveResult.reserveRes, {
        'reserve returns success or business conflict': (r) =>
            r.status === 200 || reserveResult.conflict,

        'successful reserve has bookingSessionId': () =>
            reserveResult.reserveRes.status !== 200 || !!reserveResult.sessionId,
    });

    let sessionPassed = true;

    if (reserveResult.sessionId) {
        sessionPassed = check(sessionResult.sessionRes, {
            'booking session status is 200': (r) => r.status === 200,
        });
    }

    const reserveSuccess =
        reserveResult.reserveRes.status === 200 && !!reserveResult.sessionId;

    recordRate(holdOk, availabilityPassed && reservePassed && sessionPassed && reserveSuccess);
    recordRate(holdConflict, reserveResult.conflict);

    if (!reserveSuccess && !reserveResult.conflict) {
        logHttpFailure(
            `${tagPrefix}-reserve-not-successful`,
            reserveResult.reserveRes,
            `ticketTypeId=${ticketTypeId}, qty=${qty}`
        );
    }

    return availabilityPassed && reservePassed && sessionPassed && reserveSuccess;
}

export function setup() {
    if (!PREFLIGHT) {
        return {};
    }

    console.log(
        `[preflight] Checking ticket-hold flow. eventId=${eventId}, ticketTypeId=${ticketTypeId}, qty=${qty}`
    );

    const buyer = safeLoginBuyer('preflight-ticket-hold-login', () => loginAs('buyer'));

    if (!buyer?.token) {
        throw new Error(
            'Ticket-hold preflight failed. Buyer login failed. Check config/local.env.json credentials.buyer.'
        );
    }

    const result = runTicketHoldFlow(buyer, 'preflight-ticket-hold');

    const availabilityOk =
        result.availabilityResult.availabilityRes.status === 200 &&
        hasTargetTicketType(result.availabilityResult.availabilityPayload);

    const reserveOkPreflight =
        result.reserveResult.reserveRes.status === 200 &&
        !!result.reserveResult.sessionId;

    const sessionOk =
        !result.reserveResult.sessionId ||
        result.sessionResult.sessionRes?.status === 200;

    if (!availabilityOk || !reserveOkPreflight || !sessionOk) {
        throw new Error(
            'Ticket-hold preflight failed. Fix ticketTypeId, buyer credential, Inventory route, Redis hold, or Gateway rate limit before running load test.'
        );
    }

    console.log('[preflight] OK. Starting ticket-hold load test.');
    return {};
}

export default function () {
    const buyer = safeLoginBuyer('ticket-hold-login', () => loginCurrentVuBuyer());

    if (!buyer?.token) {
        const loginPassed = check(null, {
            'login success': () => false,
        });

        recordRate(holdOk, false);
        recordRate(holdConflict, false);

        sleep(Math.random() * 2 + 1);
        return loginPassed;
    }

    const loginPassed = check(null, {
        'login success': () => true,
    });

    const result = runTicketHoldFlow(buyer, 'ticket-hold');
    const businessPassed = validateTicketHoldResult(result, 'ticket-hold');

    if (!loginPassed || !businessPassed) {
        // Detailed logging is already handled inside the flow functions.
    }

    sleep(Math.random() * 2 + 1);
}