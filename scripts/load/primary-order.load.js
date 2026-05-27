// scripts/load/primary-order.load.js

import { check, sleep } from 'k6';
import exec from 'k6/execution';

import { config, getRoute } from '../common/env.js';
import { loginAs, loginCurrentVuBuyer } from '../common/auth.js';
import { post, responseData } from '../common/http.js';
import {
    createCounter,
    createRate,
    incrementCounter,
    recordRate,
} from '../common/metrics.js';

const orderOk = createRate('primary_order_ok');
const reserveOk = createRate('primary_order_reserve_ok');
const duplicateOrderGuard = createRate('duplicate_order_guard_ok');
const ordersCreated = createCounter('primary_orders_created');

// ============================================================
// Threshold policy
// ============================================================

const ABORT_ON_TOO_MANY_ERRORS =
    String(__ENV.ABORT_ON_TOO_MANY_ERRORS || 'true') === 'true';

const ABORT_DELAY = __ENV.ABORT_DELAY || '30s';

const PASS_MAX_HTTP_ERROR_RATE = Number(__ENV.PASS_MAX_HTTP_ERROR_RATE || 0.05);
const PASS_MIN_CHECK_RATE = Number(__ENV.PASS_MIN_CHECK_RATE || 0.95);
const PASS_MIN_ORDER_RATE = Number(__ENV.PASS_MIN_ORDER_RATE || 0.9);
const PASS_MIN_DUPLICATE_GUARD_RATE = Number(
    __ENV.PASS_MIN_DUPLICATE_GUARD_RATE || 0.95
);
const PASS_MAX_P95_MS = Number(__ENV.PASS_MAX_P95_MS || 1500);

const ABORT_MAX_HTTP_ERROR_RATE = Number(__ENV.ABORT_MAX_HTTP_ERROR_RATE || 0.2);
const ABORT_MIN_CHECK_RATE = Number(__ENV.ABORT_MIN_CHECK_RATE || 0.5);
const ABORT_MIN_ORDER_RATE = Number(__ENV.ABORT_MIN_ORDER_RATE || 0.5);
const ABORT_MIN_DUPLICATE_GUARD_RATE = Number(
    __ENV.ABORT_MIN_DUPLICATE_GUARD_RATE || 0.5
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
        primary_order_load: {
            executor: 'constant-vus',
            vus: Number(__ENV.VUS || 100),
            duration: __ENV.DURATION || '15m',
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

        primary_order_ok: thresholdWithOptionalAbort(
            `rate>${PASS_MIN_ORDER_RATE}`,
            `rate>${ABORT_MIN_ORDER_RATE}`
        ),

        duplicate_order_guard_ok: thresholdWithOptionalAbort(
            `rate>${PASS_MIN_DUPLICATE_GUARD_RATE}`,
            `rate>${ABORT_MIN_DUPLICATE_GUARD_RATE}`
        ),
    },
};

const ticketTypeId = Number(
    __ENV.TICKET_TYPE_ID || config.testData.flashSale.defaultTicketTypeId
);
const qty = Number(__ENV.ORDER_QTY || 1);
const paymentMethod = __ENV.PAYMENT_METHOD || 'SEPAY';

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
            `ticketTypeId=${ticketTypeId}`,
            `qty=${qty}`,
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

function orderPayload(sessionId, buyer, tagPrefix = 'primary') {
    const vuLabel = typeof __VU === 'undefined' ? 'preflight' : String(__VU);

    return {
        fullName: tagPrefix === 'preflight' ? 'PLT Preflight Buyer' : `PLT Buyer ${vuLabel}`,
        phoneNumber:
            tagPrefix === 'preflight'
                ? '0912000001'
                : `0912${String(__VU).padStart(6, '0')}`.slice(0, 10),
        email: buyer.email,
        paymentMethod,
        bookingSessionId: sessionId,
        locale: __ENV.LOCALE || 'vi',
    };
}

function extractOrderCode(redirectUrl) {
    if (!redirectUrl) return null;

    const match = String(redirectUrl).match(/[?&]orderCode=([^&]+)/);
    return match ? decodeURIComponent(match[1]) : null;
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

function reserveTicket(buyer, tagPrefix = 'primary-order') {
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
                operation: `${tagPrefix}-reserve`,
                ticket_type_id: String(ticketTypeId),
            },
        }
    );

    const reservePayload = responseData(reserveRes, {});
    const bookingSessionId = reservePayload?.bookingSessionId;

    if (reserveRes.status !== 200 || !bookingSessionId) {
        logHttpFailure(
            `${tagPrefix}-reserve`,
            reserveRes,
            `ticketTypeId=${ticketTypeId}, qty=${qty}, expected status=200 and bookingSessionId`
        );
    }

    return {
        reserveRes,
        reservePayload,
        bookingSessionId,
    };
}

function createOrderFromSession(buyer, bookingSessionId, tagPrefix = 'primary-order') {
    const payload = orderPayload(bookingSessionId, buyer, tagPrefix);

    const orderRes = post(getRoute('order', 'create'), payload, {
        token: buyer.token,
        tags: {
            operation: `${tagPrefix}-create`,
        },
    });

    const orderPayloadData = responseData(orderRes, {});
    const redirectUrl = orderPayloadData?.redirectUrl;
    const orderCode = extractOrderCode(redirectUrl);

    if (orderRes.status !== 201) {
        logHttpFailure(
            `${tagPrefix}-create`,
            orderRes,
            `bookingSessionId=${bookingSessionId}, expected status=201`
        );
    }

    if (!redirectUrl) {
        logDataFailure(
            `${tagPrefix}-redirect`,
            orderPayloadData,
            `bookingSessionId=${bookingSessionId}, payment redirect missing`
        );
    }

    if (paymentMethod === 'SEPAY' && !orderCode) {
        logDataFailure(
            `${tagPrefix}-order-code`,
            orderPayloadData,
            `bookingSessionId=${bookingSessionId}, cannot extract orderCode from redirectUrl`
        );
    }

    return {
        orderRes,
        orderPayloadData,
        redirectUrl,
        orderCode,
    };
}

function runPrimaryOrderFlow(buyer, tagPrefix = 'primary-order') {
    const reserveResult = reserveTicket(buyer, tagPrefix);

    if (!reserveResult.bookingSessionId) {
        return {
            buyer,
            reserveResult,
            orderResult: null,
        };
    }

    const orderResult = createOrderFromSession(
        buyer,
        reserveResult.bookingSessionId,
        tagPrefix
    );

    return {
        buyer,
        reserveResult,
        orderResult,
    };
}

function validatePrimaryOrderResult(result, tagPrefix = 'primary-order') {
    const { reserveResult, orderResult } = result;

    const reservePassed = check(reserveResult.reserveRes, {
        'reserve before order succeeded': (r) => r.status === 200,
        'booking session exists': () => !!reserveResult.bookingSessionId,
    });

    recordRate(
        reserveOk,
        reserveResult.reserveRes.status === 200 && !!reserveResult.bookingSessionId
    );

    if (!orderResult) {
        recordRate(orderOk, false);
        recordRate(duplicateOrderGuard, false);
        return false;
    }

    const { orderRes, redirectUrl, orderCode } = orderResult;

    if (orderRes.status === 201) {
        incrementCounter(ordersCreated);
    }

    const orderPassed = check(orderRes, {
        'create order status is 201': (r) => r.status === 201,
        'payment redirect exists': () => !!redirectUrl,
        'order code can be read from redirect': () =>
            !!orderCode || paymentMethod !== 'SEPAY',
    });

    const duplicateGuardPassed = orderRes.status !== 409;

    recordRate(orderOk, reservePassed && orderPassed);
    recordRate(duplicateOrderGuard, duplicateGuardPassed);

    if (!duplicateGuardPassed) {
        logHttpFailure(
            `${tagPrefix}-duplicate-guard`,
            orderRes,
            'order create returned 409'
        );
    }

    return reservePassed && orderPassed && duplicateGuardPassed;
}

export function setup() {
    if (!PREFLIGHT) {
        return {};
    }

    console.log(
        `[preflight] Checking primary-order flow. ticketTypeId=${ticketTypeId}, qty=${qty}, paymentMethod=${paymentMethod}`
    );

    const buyer = safeLoginBuyer('preflight-primary-order-login', () => loginAs('buyer'));

    if (!buyer?.token) {
        throw new Error(
            'Primary-order preflight failed. Buyer login failed. Check config/local.env.json credentials.buyer.'
        );
    }

    const result = runPrimaryOrderFlow(buyer, 'preflight-primary-order');

    const reserveOkPreflight =
        result.reserveResult.reserveRes.status === 200 &&
        !!result.reserveResult.bookingSessionId;

    const orderOkPreflight =
        !!result.orderResult &&
        result.orderResult.orderRes.status === 201 &&
        !!result.orderResult.redirectUrl &&
        (!!result.orderResult.orderCode || paymentMethod !== 'SEPAY');

    if (!reserveOkPreflight || !orderOkPreflight) {
        throw new Error(
            'Primary-order preflight failed. Fix reserve/order route, ticketTypeId, buyer credential, Redis hold, or order service state before running load test.'
        );
    }

    console.log('[preflight] OK. Starting primary-order load test.');
    return {};
}

export default function () {
    const buyer = safeLoginBuyer('primary-order-login', () => loginCurrentVuBuyer());

    if (!buyer?.token) {
        const loginPassed = check(null, {
            'login success': () => false,
        });

        recordRate(reserveOk, false);
        recordRate(orderOk, false);
        recordRate(duplicateOrderGuard, false);

        sleep(Math.random() * 2 + 1);
        return loginPassed;
    }

    const loginPassed = check(null, {
        'login success': () => true,
    });

    const result = runPrimaryOrderFlow(buyer, 'primary-order');
    const businessPassed = validatePrimaryOrderResult(result, 'primary-order');

    recordRate(orderOk, loginPassed && businessPassed);

    sleep(Math.random() * 2 + 1);
}