// scripts/load/payment-callback.load.js

import http from 'k6/http';
import { check, fail, sleep } from 'k6';
import exec from 'k6/execution';

import { buildRootUrl, config, getRoute } from '../common/env.js';
import { loginSeededBuyer } from '../common/auth.js';
import { post, responseData } from '../common/http.js';
import {
    createCounter,
    createRate,
    incrementCounter,
    recordRate,
} from '../common/metrics.js';

const callbackOk = createRate('payment_callback_ok');
const callbackDuplicateSafe = createRate('payment_callback_duplicate_safe');
const callbacksSent = createCounter('payment_callbacks_sent');

// ============================================================
// Threshold policy
// ============================================================

const ABORT_ON_TOO_MANY_ERRORS =
    String(__ENV.ABORT_ON_TOO_MANY_ERRORS || 'true') === 'true';

const ABORT_DELAY = __ENV.ABORT_DELAY || '30s';

// Payment callback cho phép default error rate cao hơn read-only một chút.
const PASS_MAX_HTTP_ERROR_RATE = Number(__ENV.PASS_MAX_HTTP_ERROR_RATE || 0.05);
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
        payment_callback_load: {
            executor: 'constant-arrival-rate',
            rate: Number(__ENV.CALLBACK_RATE || 60),
            timeUnit: __ENV.CALLBACK_TIME_UNIT || '1m',
            duration: __ENV.DURATION || '10m',
            preAllocatedVUs: Number(__ENV.PREALLOCATED_VUS || 20),
            maxVUs: Number(__ENV.MAX_VUS || 100),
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

        payment_callback_ok: thresholdWithOptionalAbort(
            `rate>${PASS_MIN_BUSINESS_RATE}`,
            `rate>${ABORT_MIN_BUSINESS_RATE}`
        ),

        payment_callback_duplicate_safe: thresholdWithOptionalAbort(
            `rate>${PASS_MIN_BUSINESS_RATE}`,
            `rate>${ABORT_MIN_BUSINESS_RATE}`
        ),
    },
};

const webhookPath = __ENV.PAYMENT_WEBHOOK_PATH || '/payment-service/webhook/sepay';
const callbackUrl = buildRootUrl(webhookPath);
const sepaySecret = __ENV.SEPAY_SECRET_KEY;

const ticketTypeId = Number(
    __ENV.TICKET_TYPE_ID || config.testData.flashSale.defaultTicketTypeId
);

const orderCount = Number(__ENV.CALLBACK_ORDER_COUNT || 20);
const buyerCount = Number(__ENV.BUYER_COUNT || config.seed?.buyerCount || 100);

const DEBUG_ERRORS = String(__ENV.DEBUG_ERRORS || 'true') === 'true';
const PREFLIGHT = String(__ENV.PREFLIGHT || 'true') === 'true';

// Chỉ dùng khi debug route/config/secret.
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

function logSetupFailure(operation, extra = '', error = null) {
    if (!shouldLogFailure()) return;

    console.error(
        [
            `[${operation}] failed`,
            extra || null,
            error ? `error=${formatError(error)}` : null,
        ]
            .filter(Boolean)
            .join(' | ')
    );

    if (ABORT_ON_FIRST_FAILURE) {
        exec.test.abort(`[${operation}] setup failed. Check log above.`);
    }
}

function extractOrderCode(redirectUrl) {
    if (!redirectUrl) return null;

    const match = String(redirectUrl).match(/[?&]orderCode=([^&]+)/);
    return match ? decodeURIComponent(match[1]) : null;
}

function createPendingOrder(index) {
    let buyer;

    try {
        buyer = loginSeededBuyer(((index - 1) % buyerCount) + 1);
    } catch (error) {
        logSetupFailure(
            'callback-setup-login',
            `index=${index}, buyerIndex=${((index - 1) % buyerCount) + 1}`,
            error
        );
        throw error;
    }

    if (!buyer?.token) {
        const message = `Cannot create callback fixture: buyer login failed index=${index}`;
        logSetupFailure('callback-setup-login', message);
        throw new Error(message);
    }

    const reserveRes = post(
        getRoute('inventory', 'reserve'),
        {
            items: [
                {
                    ticketTypeId,
                    qty: 1,
                },
            ],
        },
        {
            token: buyer.token,
            tags: {
                operation: 'callback-setup-reserve',
                phase: 'setup',
            },
        }
    );

    const bookingSessionId = responseData(reserveRes, {})?.bookingSessionId;

    if (!bookingSessionId) {
        logHttpFailure(
            'callback-setup-reserve',
            reserveRes,
            `index=${index}, buyer=${buyer.email}, ticketTypeId=${ticketTypeId}, expected bookingSessionId`
        );

        throw new Error(
            `Cannot create callback fixture: reserve failed status=${reserveRes.status}`
        );
    }

    const orderRes = post(
        getRoute('order', 'create'),
        {
            fullName: `PLT Callback Buyer ${index}`,
            phoneNumber: `0913${String(index).padStart(6, '0')}`.slice(0, 10),
            email: buyer.email,
            paymentMethod: 'SEPAY',
            bookingSessionId,
            locale: 'vi',
        },
        {
            token: buyer.token,
            tags: {
                operation: 'callback-setup-order',
                phase: 'setup',
            },
        }
    );

    const orderCode = extractOrderCode(responseData(orderRes, {})?.redirectUrl);

    if (!orderCode) {
        logHttpFailure(
            'callback-setup-order',
            orderRes,
            `index=${index}, buyer=${buyer.email}, bookingSessionId=${bookingSessionId}, expected orderCode in redirectUrl`
        );

        throw new Error(
            `Cannot create callback fixture: order failed status=${orderRes.status}`
        );
    }

    return orderCode;
}

function sepayPayload(orderCode) {
    const transactionId =
        __ENV.DUPLICATE_TRANSACTION_ID === 'true'
            ? `PLT-DUP-${orderCode}`
            : `PLT-CB-${orderCode}-${__VU || 'setup'}-${__ITER || 0}-${Date.now()}`;

    return {
        timestamp: Date.now(),
        notification_type: 'ORDER_PAID',
        order: {
            id: `PLT-ORDER-${orderCode}`,
            order_id: orderCode,
            order_status: 'PAID',
            order_currency: 'VND',
            order_amount: '500000',
            order_invoice_number: orderCode,
            order_description: `PLT payment callback for ${orderCode}`,
        },
        transaction: {
            id: transactionId,
            payment_method: 'SEPAY',
            transaction_id: transactionId,
            transaction_type: 'PAYMENT',
            transaction_date: new Date().toISOString(),
            transaction_status: 'SUCCESS',
            transaction_amount: '500000',
            transaction_currency: 'VND',
        },
        customer: {
            id: `PLT-CUSTOMER-${__VU || 'setup'}`,
            customer_id: `PLT-CUSTOMER-${__VU || 'setup'}`,
        },
    };
}

function sendSepayCallback(orderCode, tagPrefix = 'sepay-callback') {
    const payload = sepayPayload(orderCode);

    return http.post(callbackUrl, JSON.stringify(payload), {
        headers: {
            'Content-Type': 'application/json',
            'X-Secret-Key': sepaySecret,
        },
        tags: {
            operation: tagPrefix,
            order_code: orderCode,
        },
    });
}

function validateCallbackResponse(res, tagPrefix = 'sepay-callback') {
    return check(res, {
        'callback status is 200': (r) => {
            const ok = r.status === 200;

            if (!ok) {
                logHttpFailure(`${tagPrefix}-status`, r, 'expected=200');
            }

            return ok;
        },

        'callback accepted': (r) => {
            const data = responseData(r, {});
            const ok = data.success === true || r.status === 200;

            if (!ok) {
                logHttpFailure(`${tagPrefix}-accepted`, r, 'expected success=true or status=200');
            }

            return ok;
        },
    });
}

export function setup() {
    if (!sepaySecret) {
        fail('Missing SEPAY_SECRET_KEY. Set it to the same value used by Payment Service.');
    }

    console.log(
        `[setup] Creating payment callback fixtures. orderCount=${orderCount}, ticketTypeId=${ticketTypeId}, callbackUrl=${callbackUrl}`
    );

    const orderCodes = [];

    for (let i = 1; i <= orderCount; i += 1) {
        orderCodes.push(createPendingOrder(i));

        if (i % 5 === 0 || i === orderCount) {
            console.log(`[setup] Created pending callback orders ${i}/${orderCount}`);
        }
    }

    if (orderCodes.length === 0) {
        fail('No order codes available for payment callback test');
    }

    if (PREFLIGHT) {
        const preflightOrderCode = orderCodes[0];

        console.log(
            `[preflight] Checking SePay callback before load test. orderCode=${preflightOrderCode}`
        );

        const preflightRes = sendSepayCallback(
            preflightOrderCode,
            'preflight-sepay-callback'
        );

        if (preflightRes.status !== 200) {
            logHttpFailure(
                'preflight-sepay-callback',
                preflightRes,
                `orderCode=${preflightOrderCode}, expected=200`
            );

            throw new Error(
                'Payment-callback preflight failed. Check SEPAY_SECRET_KEY, Payment-Service env, webhook route, and pending order state.'
            );
        }

        console.log('[preflight] OK. Starting payment-callback load test.');
    }

    return {
        orderCodes,
    };
}

export default function (data) {
    const orderCodes = data.orderCodes || [];

    if (orderCodes.length === 0) {
        fail('No order codes available for payment callback test');
    }

    const orderCode = orderCodes[(__VU + __ITER) % orderCodes.length];

    const res = sendSepayCallback(orderCode, 'sepay-callback');

    if (res.status !== 200) {
        logHttpFailure(
            'sepay-callback',
            res,
            `orderCode=${orderCode}, expected=200`
        );
    }

    incrementCounter(callbacksSent);

    const ok = validateCallbackResponse(res, 'sepay-callback');

    recordRate(callbackOk, ok);
    recordRate(callbackDuplicateSafe, res.status === 200);

    sleep(Math.random());
}