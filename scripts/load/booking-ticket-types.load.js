import {check, sleep} from 'k6';
import {config, getRoute} from '../common/env.js';
import {loginCurrentVuBuyer} from '../common/auth.js';
import {get, responseData} from '../common/http.js';
import {createRate, recordRate} from '../common/metrics.js';

// Logged-in booking metric: did the buyer reach ticket-type selection data?
const bookingTicketTypesOk = createRate('booking_ticket_types_ok');

export const options = {
    scenarios: {
        booking_ticket_types_load: {
            executor: 'constant-vus',
            vus: Number(__ENV.VUS || 50),
            duration: __ENV.DURATION || '10m',
        },
    },
    thresholds: {
        http_req_duration: ['p(95)<1000'],
        http_req_failed: ['rate<0.01'],
        checks: ['rate>0.95'],
        booking_ticket_types_ok: ['rate>0.95'],
    },
};

const flashSale = config.testData.flashSale;
const eventId = flashSale.eventId;
const showtimeId = flashSale.showtimeId;
const defaultTicketTypeId = flashSale.defaultTicketTypeId;

export default function () {
    // Booking page is authenticated. loginCurrentVuBuyer spreads VUs over
    // plt_buyer_001..N, so load is not concentrated on one account.
    const buyer = loginCurrentVuBuyer();

    const detailRes = get(getRoute('inventory', 'eventDetail', {eventId}), {
        token: buyer.token,
        tags: {operation: 'booking-event-detail', event_id: String(eventId)},
    });

    const showtimesRes = get(getRoute('inventory', 'showtimesByEvent', {eventId}), {
        token: buyer.token,
        tags: {operation: 'booking-showtimes', event_id: String(eventId)},
    });

    // This is the booking-page read step only. Do not reserve, hold, or order.
    const ticketTypesRes = get(getRoute('inventory', 'ticketTypesByEvent', {eventId}), {
        token: buyer.token,
        tags: {operation: 'booking-ticket-types', event_id: String(eventId)},
    });

    const ok = check(null, {
        'login success': () => !!buyer.token,
        'event detail status is 200': () => detailRes.status === 200,
        'showtimes status is 200': () => showtimesRes.status === 200,
        'showtimes contain PLT data': () => {
            const data = responseData(showtimesRes, {});
            const showtimes = Array.isArray(data?.showtimes) ? data.showtimes : [];
            return showtimes.some((showtime) => Number(showtime.showtimeId || showtime.id) === Number(showtimeId));
        },
        'ticket types status is 200': () => ticketTypesRes.status === 200,
        'ticket types contain PLT data/default ticket type': () => {
            const ticketTypes = responseData(ticketTypesRes, []);
            return Array.isArray(ticketTypes)
                && ticketTypes.some((ticketType) => Number(ticketType.ticketTypeId || ticketType.id) === Number(defaultTicketTypeId));
        },
    });

    recordRate(bookingTicketTypesOk, ok);
    sleep(Math.random() * 2 + 1);
}
