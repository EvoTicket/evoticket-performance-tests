// scripts/load/checkin.load.js

import { check, fail, sleep } from 'k6';
import exec from 'k6/execution';

import { config, getRoute } from '../common/env.js';
import { loginAs } from '../common/auth.js';
import { get, post, responseData } from '../common/http.js';
import {
    createCounter,
    createRate,
    incrementCounter,
    pickByVuIteration,
    recordRate,
} from '../common/metrics.js';

const qrOk = createRate('checkin_qr_ok');
const scanOk = createRate('checkin_scan_ok');
const doubleScanRejected = createRate('double_checkin_rejected');
const scansAccepted = createCounter('checkin_scans_accepted');

// ============================================================
// Threshold policy
// ============================================================

const ABORT_ON_TOO_MANY_ERRORS =
    String(__ENV.ABORT_ON_TOO_MANY_ERRORS || 'true') === 'true';

const ABORT_DELAY = __ENV.ABORT_DELAY || '30s';

const PASS_MAX_HTTP_ERROR_RATE = Number(__ENV.PASS_MAX_HTTP_ERROR_RATE || 0.05);
const PASS_MIN_CHECK_RATE = Number(__ENV.PASS_MIN_CHECK_RATE || 0.95);
const PASS_MIN_QR_RATE = Number(__ENV.PASS_MIN_QR_RATE || 0.95);
const PASS_MIN_SCAN_RATE = Number(__ENV.PASS_MIN_SCAN_RATE || 0.90);
const PASS_MAX_P95_MS = Number(__ENV.PASS_MAX_P95_MS || 500);

const ABORT_MAX_HTTP_ERROR_RATE = Number(__ENV.ABORT_MAX_HTTP_ERROR_RATE || 0.2);
const ABORT_MIN_CHECK_RATE = Number(__ENV.ABORT_MIN_CHECK_RATE || 0.5);
const ABORT_MIN_QR_RATE = Number(__ENV.ABORT_MIN_QR_RATE || 0.5);
const ABORT_MIN_SCAN_RATE = Number(__ENV.ABORT_MIN_SCAN_RATE || 0.5);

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
        checkin_load: {
            executor: 'constant-arrival-rate',
            rate: Number(__ENV.SCAN_RATE || 120),
            timeUnit: __ENV.SCAN_TIME_UNIT || '1m',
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

        checkin_qr_ok: thresholdWithOptionalAbort(
            `rate>${PASS_MIN_QR_RATE}`,
            `rate>${ABORT_MIN_QR_RATE}`
        ),

        checkin_scan_ok: thresholdWithOptionalAbort(
            `rate>${PASS_MIN_SCAN_RATE}`,
            `rate>${ABORT_MIN_SCAN_RATE}`
        ),
    },
};

const checkinData = config.testData.checkin;
const checkerDeviceId = __ENV.CHECKER_DEVICE_ID || 'plt-checker-device-001';

const DEBUG_ERRORS = String(__ENV.DEBUG_ERRORS || 'true') === 'true';
const PREFLIGHT = String(__ENV.PREFLIGHT || 'true') === 'true';

// Preflight scan sẽ tiêu thụ 1 vé nếu vé còn VALID.
// Với local load test thì nên bật để xác nhận full flow QR -> scan.
// Nếu chỉ muốn kiểm tra QR token mà không check-in thật, set PREFLIGHT_SCAN=false.
const PREFLIGHT_SCAN = String(__ENV.PREFLIGHT_SCAN || 'true') === 'true';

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
            `eventId=${checkinData.eventId}`,
            `showtimeId=${checkinData.showtimeId}`,
            `eventName=${checkinData.eventName}`,
            `checkerDeviceId=${checkerDeviceId}`,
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
            'login failed',
            error ? `error=${formatError(error)}` : null,
        ]
            .filter(Boolean)
            .join(' | ')
    );

    if (ABORT_ON_FIRST_FAILURE) {
        exec.test.abort(`[${operation}] login failed. Check log above.`);
    }
}

function configuredTicketAssetIds() {
    if (__ENV.CHECKIN_TICKET_ASSET_IDS) {
        return __ENV.CHECKIN_TICKET_ASSET_IDS
            .split(',')
            .map((id) => Number(id.trim()))
            .filter(Boolean);
    }

    if (
        Array.isArray(checkinData.ticketAssetIds) &&
        checkinData.ticketAssetIds.length > 0
    ) {
        return checkinData.ticketAssetIds.map(Number).filter(Boolean);
    }

    const start = Number(__ENV.CHECKIN_TICKET_ASSET_START || 161);
    const end = Number(__ENV.CHECKIN_TICKET_ASSET_END || 280);

    return Array.from({ length: end - start + 1 }, (_, index) => start + index);
}

function normalizeTicketAssetId(ticket) {
    return (
        ticket.ticketAssetId ??
        ticket.ticket_asset_id ??
        ticket.assetId ??
        ticket.ticketAsset?.id ??
        ticket.id
    );
}

function extractTicketAssetIds(myTickets) {
    const ids = [];
    const groups = Array.isArray(myTickets) ? myTickets : [];

    for (const group of groups) {
        if (group.eventName !== checkinData.eventName) continue;

        for (const ticket of group.tickets || []) {
            if (ticket.ticketAccessStatus !== 'VALID') continue;

            const id = normalizeTicketAssetId(ticket);

            if (id) {
                ids.push(Number(id));
            }
        }
    }

    return ids.filter(Boolean);
}

function uniqueNumbers(values) {
    return Array.from(new Set(values.map(Number).filter(Boolean)));
}

function pickAssetId(ticketAssetIds) {
    return pickByVuIteration(ticketAssetIds);
}

function safeLogin(role) {
    try {
        const user = loginAs(role);

        if (!user?.token) {
            logLoginFailure(`checkin-setup-login-${role}`);
            return null;
        }

        return user;
    } catch (error) {
        logLoginFailure(`checkin-setup-login-${role}`, error);
        return null;
    }
}

function discoverTicketAssetIds(buyerToken) {
    const ticketsRes = get(getRoute('order', 'myTickets'), {
        token: buyerToken,
        tags: {
            operation: 'checkin-setup-my-tickets',
            phase: 'setup',
        },
    });

    if (ticketsRes.status !== 200) {
        logHttpFailure(
            'checkin-setup-my-tickets',
            ticketsRes,
            'expected status=200'
        );
        return [];
    }

    const payload = responseData(ticketsRes, []);
    const ids = extractTicketAssetIds(payload);

    if (ids.length === 0) {
        logDataFailure(
            'checkin-setup-my-tickets-data',
            payload,
            'no VALID PLT check-in ticketAssetId discovered from /tickets/me'
        );
    }

    return ids;
}

function requestQrToken(buyerToken, ticketAssetId, tagPrefix = 'checkin') {
    const qrRes = get(getRoute('checkin', 'qrToken', { ticketAssetId }), {
        token: buyerToken,
        tags: {
            operation: `${tagPrefix}-qr-token`,
            ticket_asset_id: String(ticketAssetId),
        },
    });

    const qrPayload = responseData(qrRes, {});
    const qrToken = qrPayload?.qrToken ?? qrPayload?.token;

    if (qrRes.status !== 200) {
        logHttpFailure(
            `${tagPrefix}-qr-token`,
            qrRes,
            `ticketAssetId=${ticketAssetId}, expected status=200`
        );
    }

    if (qrRes.status === 200 && !qrToken) {
        logDataFailure(
            `${tagPrefix}-qr-token-data`,
            qrPayload,
            `ticketAssetId=${ticketAssetId}, qrToken missing`
        );
    }

    return {
        qrRes,
        qrPayload,
        qrToken,
    };
}

function scanQrToken(checkerToken, qrToken, ticketAssetId, tagPrefix = 'checkin') {
    const scanRes = post(
        getRoute('checkin', 'scan'),
        {
            qrToken,
            eventId: checkinData.eventId,
            showtimeId: checkinData.showtimeId,
            scannedAt: new Date().toISOString(),
            deviceId: checkerDeviceId,
        },
        {
            token: checkerToken,
            tags: {
                operation: `${tagPrefix}-scan`,
                ticket_asset_id: String(ticketAssetId),
            },
        }
    );

    const scanPayload = responseData(scanRes, {});
    const resultCode = scanPayload?.resultCode;

    if (scanRes.status !== 200) {
        logHttpFailure(
            `${tagPrefix}-scan`,
            scanRes,
            `ticketAssetId=${ticketAssetId}, expected status=200`
        );
    }

    if (
        scanRes.status === 200 &&
        resultCode !== 'VALID_CHECKED_IN' &&
        resultCode !== 'ALREADY_USED'
    ) {
        logDataFailure(
            `${tagPrefix}-scan-result`,
            scanPayload,
            `ticketAssetId=${ticketAssetId}, unexpected resultCode=${resultCode}`
        );
    }

    return {
        scanRes,
        scanPayload,
        resultCode,
    };
}

function validateQrResult(qrResult, tagPrefix = 'checkin') {
    return check(qrResult.qrRes, {
        'qr token status is 200': (r) => r.status === 200,
        'qr token exists': () => !!qrResult.qrToken,
    });
}

function validateScanResult(scanResult, tagPrefix = 'checkin') {
    return check(scanResult.scanRes, {
        'scan status is 200': (r) => r.status === 200,

        'scan result is valid or already-used business result': () =>
            scanResult.resultCode === 'VALID_CHECKED_IN' ||
            scanResult.resultCode === 'ALREADY_USED',
    });
}

function runCheckinFlow(data, ticketAssetId, tagPrefix = 'checkin') {
    const qrResult = requestQrToken(
        data.buyerToken,
        ticketAssetId,
        tagPrefix
    );

    const qrPassed = validateQrResult(qrResult, tagPrefix);
    recordRate(qrOk, qrPassed);

    if (!qrResult.qrToken) {
        recordRate(scanOk, false);
        recordRate(doubleScanRejected, false);

        return {
            qrResult,
            scanResult: null,
            businessPassed: false,
        };
    }

    const scanResult = scanQrToken(
        data.checkerToken,
        qrResult.qrToken,
        ticketAssetId,
        tagPrefix
    );

    if (scanResult.resultCode === 'VALID_CHECKED_IN') {
        incrementCounter(scansAccepted);
    }

    const scanPassed = validateScanResult(scanResult, tagPrefix);

    // checkin_scan_ok đo business result hợp lệ:
    // - VALID_CHECKED_IN: scan thành công lần đầu
    // - ALREADY_USED: hệ thống chặn double check-in đúng kỳ vọng khi ID bị dùng lại
    const businessScanOk =
        scanPassed &&
        (
            scanResult.resultCode === 'VALID_CHECKED_IN' ||
            scanResult.resultCode === 'ALREADY_USED'
        );

    recordRate(scanOk, businessScanOk);
    recordRate(doubleScanRejected, scanResult.resultCode === 'ALREADY_USED');

    return {
        qrResult,
        scanResult,
        businessPassed: qrPassed && businessScanOk,
    };
}

export function setup() {
    const buyer = safeLogin('buyer');
    const checker = safeLogin('checker');

    if (!buyer?.token) {
        fail('Check-in setup failed: buyer login failed. Check credentials.buyer.');
    }

    if (!checker?.token) {
        fail('Check-in setup failed: checker login failed. Check credentials.checker.');
    }

    const discoveredIds = discoverTicketAssetIds(buyer.token);
    const fallbackIds = configuredTicketAssetIds();

    const ticketAssetIds =
        discoveredIds.length > 0
            ? uniqueNumbers(discoveredIds)
            : uniqueNumbers(fallbackIds);

    if (ticketAssetIds.length === 0) {
        fail(
            'No check-in ticket assets found. Run verify SQL and add CHECKIN_TICKET_ASSET_IDS or testData.checkin.ticketAssetIds.'
        );
    }

    console.log(
        `[setup] Check-in ticketAssetIds count=${ticketAssetIds.length}, first=${ticketAssetIds
            .slice(0, 10)
            .join(',')}`
    );

    const data = {
        buyerToken: buyer.token,
        checkerToken: checker.token,
        ticketAssetIds,
    };

    if (PREFLIGHT) {
        const preflightTicketAssetId = ticketAssetIds[0];

        console.log(
            `[preflight] Checking check-in flow. ticketAssetId=${preflightTicketAssetId}, eventId=${checkinData.eventId}, showtimeId=${checkinData.showtimeId}, preflightScan=${PREFLIGHT_SCAN}`
        );

        const qrResult = requestQrToken(
            buyer.token,
            preflightTicketAssetId,
            'preflight-checkin'
        );

        const qrPassed = qrResult.qrRes.status === 200 && !!qrResult.qrToken;

        if (!qrPassed) {
            throw new Error(
                'Check-in preflight failed at QR token step. Check ticket ownership, ticketAssetId, buyer credential, and Checkin-Service route.'
            );
        }

        if (PREFLIGHT_SCAN) {
            const scanResult = scanQrToken(
                checker.token,
                qrResult.qrToken,
                preflightTicketAssetId,
                'preflight-checkin'
            );

            const scanPassed =
                scanResult.scanRes.status === 200 &&
                (
                    scanResult.resultCode === 'VALID_CHECKED_IN' ||
                    scanResult.resultCode === 'ALREADY_USED'
                );

            if (!scanPassed) {
                throw new Error(
                    'Check-in preflight failed at scan step. Check checker assignment, checker device, eventId/showtimeId, and Checkin-Service state.'
                );
            }
        }

        console.log('[preflight] OK. Starting check-in load test.');
    }

    return data;
}

export default function (data) {
    const ticketAssetId = pickAssetId(data.ticketAssetIds);

    runCheckinFlow(data, ticketAssetId, 'checkin');

    sleep(Math.random());
}