import {check, sleep} from 'k6';
import {config, getRoute} from '../common/env.js';
import {get, responseData} from '../common/http.js';
import {createRate, recordRate} from '../common/metrics.js';

// One high-level business metric keeps the report readable beside k6's HTTP metrics.
const browseOk = createRate('browse_search_ok');

export const options = {
    scenarios: {
        browse_search_load: {
            executor: 'constant-vus',
            vus: Number(__ENV.VUS || 50),
            duration: __ENV.DURATION || '10m',
        },
    },
    thresholds: {
        http_req_duration: ['p(95)<1000'],
        http_req_failed: ['rate<0.01'],
        checks: ['rate>0.95'],
        browse_search_ok: ['rate>0.95'],
    },
};

const eventId = config.testData.flashSale.eventId;
const keyword = __ENV.SEARCH_KEYWORD || 'PLT';

// k6 has URLSearchParams in newer builds, but this helper keeps compatibility
// with the current local k6 runtime and avoids adding dependency noise.
function query(params) {
    const parts = [];

    for (const [key, value] of Object.entries(params)) {
        if (value === undefined || value === null || value === '') continue;
        parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
    }

    return parts.length ? `?${parts.join('&')}` : '';
}

function listEvents(params, tags) {
    return get(`${getRoute('inventory', 'events')}${query(params)}`, {tags});
}

export default function () {
    // Read-only browse path. It should not change PLT inventory, so post-test
    // SQL should show the same quantity_sold values for ticket types 10/11/12.
    const homeRes = listEvents({
        page: 1,
        size: 20,
        includeExpired: true,
        sort: 'NEWEST',
    }, {operation: 'browse-home'});

    const searchRes = listEvents({
        keyword,
        page: 1,
        size: 20,
        includeExpired: true,
        sort: 'NEWEST',
    }, {operation: 'browse-search'});

    // Filter uses the seeded LIVESTAGE/HCM values from seed-performance-data.sql.
    const filterRes = listEvents({
        keyword,
        categories: 'LIVESTAGE',
        provinceCodes: config.seed?.provinceCode || 1,
        page: 1,
        size: 20,
        includeExpired: true,
        sort: 'POPULAR',
    }, {operation: 'browse-filter'});

    // Anonymous users only see event detail and showtime metadata here.
    // Ticket types belong to the logged-in booking flow, not browse/search.
    const detailRes = get(getRoute('inventory', 'eventDetail', {eventId}), {
        tags: {operation: 'browse-event-detail', event_id: String(eventId)},
    });

    // Inventory currently exposes showtimes inside the event-detail payload.
    // Keep a separate route name so the script follows the UI intent clearly.
    const showtimesRes = get(getRoute('inventory', 'showtimesByEvent', {eventId}), {
        tags: {operation: 'browse-showtimes', event_id: String(eventId)},
    });

    const ok = check(null, {
        'home list status is 200': () => homeRes.status === 200,
        'search status is 200': () => searchRes.status === 200,
        'filter status is 200': () => filterRes.status === 200,
        'event detail status is 200': () => detailRes.status === 200,
        'showtimes status is 200': () => showtimesRes.status === 200,
        'showtimes contain PLT data': () => {
            const data = responseData(showtimesRes, {});
            const showtimes = Array.isArray(data?.showtimes) ? data.showtimes : [];
            return showtimes.some((showtime) => Number(showtime.showtimeId || showtime.id) === Number(config.testData.flashSale.showtimeId));
        },
    });

    recordRate(browseOk, ok);
    sleep(Math.random() * 2 + 1);
}
