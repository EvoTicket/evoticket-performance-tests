import { check, sleep } from 'k6';
import { config, getRoute } from '../common/env.js';
import { loginCurrentVuBuyer } from '../common/auth.js';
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

export const options = {
    scenarios: {
        ticket_hold_load: {
            executor: 'constant-vus',
            vus: Number(__ENV.VUS || 100),
            duration: __ENV.DURATION || '10m',
        },
    },
    thresholds: {
        http_req_duration: ['p(95)<1000'],
        http_req_failed: ['rate<0.05'],
        checks: ['rate>0.95'],
        ticket_hold_ok: ['rate>0.90'],
    },
};

const eventId = config.testData.flashSale.eventId;
const ticketTypeId = Number(__ENV.TICKET_TYPE_ID || config.testData.flashSale.defaultTicketTypeId);
const qty = Number(__ENV.HOLD_QTY || 1);

export default function () {
    // Each VU maps to a seeded buyer. Reserve stores booking:data:<sessionId>
    // against that user, so order creation later cannot use another buyer token.
    const buyer = loginCurrentVuBuyer();

    // Ticket types / availability belong to the authenticated booking flow.
    const availabilityRes = get(getRoute('inventory', 'ticketTypesByEvent', { eventId }), {
        token: buyer.token,
        tags: {
            operation: 'hold-read-availability',
            event_id: String(eventId),
        },
    });

    const reserveRes = post(
        getRoute('inventory', 'reserve'),
        { items: [{ ticketTypeId, qty }] },
        {
            token: buyer.token,
            tags: {
                operation: 'ticket-hold',
                ticket_type_id: String(ticketTypeId),
            },
        }
    );

    const sessionId = responseData(reserveRes, {})?.bookingSessionId;

    if (sessionId) {
        incrementCounter(holdCreated);

        get(getRoute('inventory', 'bookingSession', { sessionId }), {
            token: buyer.token,
            tags: { operation: 'hold-read-session' },
        });
    }

    const conflict = isBusinessConflict(reserveRes);

    const ok = check(null, {
        'availability status is 200': () => availabilityRes.status === 200,
        'reserve returns success or business conflict': () => reserveRes.status === 200 || conflict,
        'successful reserve has bookingSessionId': () => reserveRes.status !== 200 || !!sessionId,
    });

    recordRate(holdOk, ok && reserveRes.status === 200);
    recordRate(holdConflict, conflict);

    sleep(Math.random() * 2 + 1);
}