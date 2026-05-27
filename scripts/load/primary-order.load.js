import {check, sleep} from 'k6';
import {config, getRoute} from '../common/env.js';
import {loginCurrentVuBuyer} from '../common/auth.js';
import {post, responseData} from '../common/http.js';
import {createCounter, createRate, incrementCounter, recordRate} from '../common/metrics.js';

const orderOk = createRate('primary_order_ok');
const reserveOk = createRate('primary_order_reserve_ok');
const duplicateOrderGuard = createRate('duplicate_order_guard_ok');
const ordersCreated = createCounter('primary_orders_created');

export const options = {
    scenarios: {
        primary_order_load: {
            executor: 'constant-vus',
            vus: Number(__ENV.VUS || 100),
            duration: __ENV.DURATION || '15m',
        },
    },
    thresholds: {
        http_req_duration: ['p(95)<1500'],
        http_req_failed: ['rate<0.05'],
        checks: ['rate>0.95'],
        primary_order_ok: ['rate>0.90'],
        duplicate_order_guard_ok: ['rate>0.95'],
    },
};

const ticketTypeId = Number(__ENV.TICKET_TYPE_ID || config.testData.flashSale.defaultTicketTypeId);
const qty = Number(__ENV.ORDER_QTY || 1);
const paymentMethod = __ENV.PAYMENT_METHOD || 'SEPAY';

function orderPayload(sessionId, buyerEmail) {
    // Contract: Order Service reads ticket items from Redis by bookingSessionId,
    // so the create-order payload does not send line items directly.
    return {
        fullName: `PLT Buyer ${__VU}`,
        phoneNumber: `0912${String(__VU).padStart(6, '0')}`.slice(0, 10),
        email: buyerEmail,
        paymentMethod,
        bookingSessionId: sessionId,
        locale: __ENV.LOCALE || 'vi',
    };
}

function extractOrderCode(redirectUrl) {
    // SePay returns a backend redirect URL containing orderCode. PayOS may return
    // an external checkout URL, so this helper is best-effort.
    if (!redirectUrl) return null;
    const match = String(redirectUrl).match(/[?&]orderCode=([^&]+)/);
    return match ? decodeURIComponent(match[1]) : null;
}

export default function () {
    // Measured business path: reserve inventory first, then create an order and
    // payment transaction. Payment success is tested separately by callback load.
    const buyer = loginCurrentVuBuyer();

    // Step 1: hold one PLT General ticket by default.
    const reserveRes = post(
        getRoute('inventory', 'reserve'),
        {items: [{ticketTypeId, qty}]},
        {
            token: buyer.token,
            tags: {operation: 'primary-order-reserve', ticket_type_id: String(ticketTypeId)},
        }
    );

    if (reserveRes.status !== 200) {
        console.log(
            [
                'primary reserve failed',
                `ticketTypeId=${ticketTypeId}`,
                `qty=${qty}`,
                `status=${reserveRes.status}`,
                `body=${String(reserveRes.body).slice(0, 800)}`,
            ].join(' | ')
        );
    }

    const bookingSessionId = responseData(reserveRes, {})?.bookingSessionId;
    recordRate(reserveOk, reserveRes.status === 200 && !!bookingSessionId);

    if (!bookingSessionId) {
        check(reserveRes, {
            'reserve before order succeeded': (r) => r.status === 200,
        });
        sleep(1);
        return;
    }

    // Step 2: create order/payment link from the booking session.
    const orderRes = post(
        getRoute('order', 'create'),
        orderPayload(bookingSessionId, buyer.email),
        {
            token: buyer.token,
            tags: {operation: 'primary-order-create'},
        }
    );

    const redirectUrl = responseData(orderRes, {})?.redirectUrl;
    const orderCode = extractOrderCode(redirectUrl);

    if (orderRes.status === 201) {
        incrementCounter(ordersCreated);
    }

    // Duplicate-order prevention is ultimately verified by SQL on booking_session_id/order_code.
    const ok = check(orderRes, {
        'create order status is 201': (r) => r.status === 201,
        'payment redirect exists': () => !!redirectUrl,
        'order code can be read from redirect': () => !!orderCode || paymentMethod !== 'SEPAY',
    });

    recordRate(orderOk, ok);
    recordRate(duplicateOrderGuard, orderRes.status !== 409);
    sleep(Math.random() * 2 + 1);
}
