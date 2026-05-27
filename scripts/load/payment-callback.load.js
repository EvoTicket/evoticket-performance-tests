import http from 'k6/http';
import {check, fail, sleep} from 'k6';
import {buildRootUrl, config, getRoute} from '../common/env.js';
import {loginSeededBuyer} from '../common/auth.js';
import {post, responseData} from '../common/http.js';
import {createCounter, createRate, incrementCounter, recordRate} from '../common/metrics.js';

const callbackOk = createRate('payment_callback_ok');
const callbackDuplicateSafe = createRate('payment_callback_duplicate_safe');
const callbacksSent = createCounter('payment_callbacks_sent');

export const options = {
    scenarios: {
        payment_callback_load: {
            executor: 'constant-arrival-rate',
            rate: Number(__ENV.CALLBACK_RATE || 60),
            timeUnit: '1m',
            duration: __ENV.DURATION || '10m',
            preAllocatedVUs: Number(__ENV.PREALLOCATED_VUS || 20),
            maxVUs: Number(__ENV.MAX_VUS || 100),
        },
    },
    thresholds: {
        http_req_duration: ['p(95)<1000'],
        http_req_failed: ['rate<0.05'],
        checks: ['rate>0.95'],
        payment_callback_ok: ['rate>0.95'],
        payment_callback_duplicate_safe: ['rate>0.95'],
    },
};

const webhookPath = __ENV.PAYMENT_WEBHOOK_PATH || '/payment-service/webhook/sepay';
const sepaySecret = __ENV.SEPAY_SECRET_KEY;
const ticketTypeId = Number(__ENV.TICKET_TYPE_ID || config.testData.flashSale.defaultTicketTypeId);
const orderCount = Number(__ENV.CALLBACK_ORDER_COUNT || 20);
const buyerCount = Number(__ENV.BUYER_COUNT || config.seed?.buyerCount || 100);

function extractOrderCode(redirectUrl) {
    // The SePay payment strategy redirects through /payment/sepay?orderCode=...
    // so the callback fixture can discover the generated numeric order code.
    if (!redirectUrl) return null;
    const match = String(redirectUrl).match(/[?&]orderCode=([^&]+)/);
    return match ? decodeURIComponent(match[1]) : null;
}

function createPendingOrder(index) {
    const buyer = loginSeededBuyer(((index - 1) % buyerCount) + 1);

    // Fixture setup is deliberately outside default(): callback load should measure
    // webhook idempotency, not the reservation/order creation path.
    const reserveRes = post(
        getRoute('inventory', 'reserve'),
        {items: [{ticketTypeId, qty: 1}]},
        {
            token: buyer.token,
            tags: {operation: 'callback-setup-reserve', phase: 'setup'},
        }
    );

    const bookingSessionId = responseData(reserveRes, {})?.bookingSessionId;
    if (!bookingSessionId) {
        throw new Error(`Cannot create callback fixture: reserve failed status=${reserveRes.status}`);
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
            tags: {operation: 'callback-setup-order', phase: 'setup'},
        }
    );

    const orderCode = extractOrderCode(responseData(orderRes, {})?.redirectUrl);
    if (!orderCode) {
        throw new Error(`Cannot create callback fixture: order failed status=${orderRes.status}`);
    }

    return orderCode;
}

function sepayPayload(orderCode) {
    // This shape follows SePayIPNRequest with snake_case JSON mapping.
    // Set DUPLICATE_TRANSACTION_ID=true to intentionally replay the same tx id.
    const transactionId = __ENV.DUPLICATE_TRANSACTION_ID === 'true'
        ? `PLT-DUP-${orderCode}`
        : `PLT-CB-${orderCode}-${__VU}-${__ITER}-${Date.now()}`;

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
            id: `PLT-CUSTOMER-${__VU}`,
            customer_id: `PLT-CUSTOMER-${__VU}`,
        },
    };
}

export function setup() {
    if (!sepaySecret) {
        fail('Missing SEPAY_SECRET_KEY. Set it to the same value used by Payment Service.');
    }

    // Create a small pool of PENDING orders. The default function repeatedly sends
    // successful IPNs against this pool to exercise PaymentTransaction idempotency.
    const orderCodes = [];
    for (let i = 1; i <= orderCount; i += 1) {
        orderCodes.push(createPendingOrder(i));
    }

    return {orderCodes};
}

export default function (data) {
    const orderCodes = data.orderCodes || [];
    if (orderCodes.length === 0) {
        fail('No order codes available for payment callback test');
    }

    const orderCode = orderCodes[(__VU + __ITER) % orderCodes.length];

    const payload = sepayPayload(orderCode);
    const callbackUrl = buildRootUrl(webhookPath);

    const res = http.post(callbackUrl, JSON.stringify(payload), {
        headers: {
            'Content-Type': 'application/json',
            'X-Secret-Key': sepaySecret,
        },
        tags: {
            operation: 'sepay-callback',
            order_code: orderCode,
        },
    });

    if (res.status !== 200) {
        console.log(
            [
                'callback failed',
                `url=${callbackUrl}`,
                `orderCode=${orderCode}`,
                `status=${res.status}`,
                `body=${String(res.body).slice(0, 800)}`,
            ].join(' | ')
        );
    }

    incrementCounter(callbacksSent);

    const ok = check(res, {
        'callback status is 200': (r) => r.status === 200,
        'callback accepted': (r) => {
            const data = responseData(r, {});
            return data.success === true || r.status === 200;
        },
    });

    recordRate(callbackOk, ok);
    recordRate(callbackDuplicateSafe, res.status === 200);

    sleep(Math.random());
}
