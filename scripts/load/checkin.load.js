import {check, fail, sleep} from 'k6';
import {config, getRoute} from '../common/env.js';
import {loginAs} from '../common/auth.js';
import {get, post, responseData} from '../common/http.js';
import {createCounter, createRate, incrementCounter, pickByVuIteration, recordRate,} from '../common/metrics.js';

const qrOk = createRate('checkin_qr_ok');
const scanOk = createRate('checkin_scan_ok');
const doubleScanRejected = createRate('double_checkin_rejected');
const scansAccepted = createCounter('checkin_scans_accepted');

export const options = {
    scenarios: {
        checkin_load: {
            executor: 'constant-arrival-rate',
            rate: Number(__ENV.SCAN_RATE || 120),
            timeUnit: '1m',
            duration: __ENV.DURATION || '10m',
            preAllocatedVUs: Number(__ENV.PREALLOCATED_VUS || 20),
            maxVUs: Number(__ENV.MAX_VUS || 100),
        },
    },
    thresholds: {
        http_req_duration: ['p(95)<500'],
        http_req_failed: ['rate<0.05'],
        checks: ['rate>0.95'],
        checkin_scan_ok: ['rate>0.90'],
    },
};

const checkinData = config.testData.checkin;

function fallbackTicketAssetIds() {
    // Preferred override when verify SQL returns a different asset range after reseed.
    if (__ENV.CHECKIN_TICKET_ASSET_IDS) {
        return __ENV.CHECKIN_TICKET_ASSET_IDS.split(',').map((id) => Number(id.trim())).filter(Boolean);
    }

    if (Array.isArray(checkinData.ticketAssetIds) && checkinData.ticketAssetIds.length > 0) {
        return checkinData.ticketAssetIds.map(Number).filter(Boolean);
    }

    // Current verified seed has resale assets 281..300, so check-in assets are expected before that.
    // Prefer adding testData.checkin.ticketAssetIds to local.env.json after every reseed.
    const start = Number(__ENV.CHECKIN_TICKET_ASSET_START || 161);
    const end = Number(__ENV.CHECKIN_TICKET_ASSET_END || 280);
    return Array.from({length: end - start + 1}, (_, index) => start + index);
}

function extractTicketAssetIds(myTickets) {
    // Order Service groups tickets by order/event. We only scan VALID tickets for
    // the seeded PLT check-in event so resale/flash-sale tickets are ignored.
    const ids = [];
    const groups = Array.isArray(myTickets) ? myTickets : [];

    for (const group of groups) {
        if (group.eventName !== checkinData.eventName) continue;
        for (const ticket of group.tickets || []) {
            if (ticket.ticketAccessStatus === 'VALID') {
                ids.push(ticket.id);
            }
        }
    }

    return ids;
}

function pickAssetId(ticketAssetIds) {
    return pickByVuIteration(ticketAssetIds);
}

export function setup() {
    // Seed SQL assigns PLT check-in tickets to buyer@example.com. The checker
    // account is assigned to the PLT check-in showtime during seed.
    const buyer = loginAs('buyer');
    const checker = loginAs('checker');

    const ticketsRes = get(getRoute('order', 'myTickets'), {
        token: buyer.token,
        tags: {operation: 'checkin-setup-my-tickets', phase: 'setup'},
    });

    const discoveredIds = ticketsRes.status === 200
        ? extractTicketAssetIds(responseData(ticketsRes, []))
        : [];

    // Fall back to the verified current range if /tickets/me cannot discover IDs.
    const ticketAssetIds = discoveredIds.length > 0
        ? discoveredIds
        : fallbackTicketAssetIds();

    if (ticketAssetIds.length === 0) {
        fail('No check-in ticket assets found. Run verify SQL and add CHECKIN_TICKET_ASSET_IDS or testData.checkin.ticketAssetIds.');
    }

    return {
        buyerToken: buyer.token,
        checkerToken: checker.token,
        ticketAssetIds,
    };
}

export default function (data) {
    const ticketAssetId = pickAssetId(data.ticketAssetIds);

    // Buyer first requests a short-lived signed QR token for a ticket they own.
    const qrRes = get(getRoute('checkin', 'qrToken', {ticketAssetId}), {
        token: data.buyerToken,
        tags: {operation: 'checkin-qr-token', ticket_asset_id: String(ticketAssetId)},
    });

    if (qrRes.status !== 200) {
        console.log(
            [
                'qr token failed',
                `ticketAssetId=${ticketAssetId}`,
                `status=${qrRes.status}`,
                `body=${String(qrRes.body).slice(0, 800)}`,
            ].join(' | ')
        );
    }

    const qrToken = responseData(qrRes, {})?.qrToken;
    const qrPassed = check(qrRes, {
        'qr token status is 200': (r) => r.status === 200,
        'qr token exists': () => !!qrToken,
    });
    recordRate(qrOk, qrPassed);

    if (!qrToken) {
        sleep(1);
        return;
    }

    // Checker scans the QR. Business-denied duplicate scans still return HTTP 200
    // with resultCode=ALREADY_USED, which is expected when IDs are reused.
    const scanRes = post(
        getRoute('checkin', 'scan'),
        {
            qrToken,
            eventId: checkinData.eventId,
            showtimeId: checkinData.showtimeId,
            scannedAt: new Date().toISOString(),
        },
        {
            token: data.checkerToken,
            tags: {operation: 'checkin-scan', ticket_asset_id: String(ticketAssetId)},
        }
    );

    if (scanRes.status !== 200) {
        console.log(
            [
                'scan failed',
                `ticketAssetId=${ticketAssetId}`,
                `eventId=${checkinData.eventId}`,
                `showtimeId=${checkinData.showtimeId}`,
                `status=${scanRes.status}`,
                `body=${String(scanRes.body).slice(0, 1000)}`,
            ].join(' | ')
        );
    }

    const resultCode = responseData(scanRes, {})?.resultCode;
    if (resultCode === 'VALID_CHECKED_IN') {
        incrementCounter(scansAccepted);
    }

    const scanPassed = check(scanRes, {
        'scan status is 200': (r) => r.status === 200,
        'scan result is valid or already-used business result': () => (
            resultCode === 'VALID_CHECKED_IN' || resultCode === 'ALREADY_USED'
        ),
    });

    recordRate(scanOk, scanPassed && resultCode === 'VALID_CHECKED_IN');
    recordRate(doubleScanRejected, resultCode === 'ALREADY_USED');
    sleep(Math.random());
}
