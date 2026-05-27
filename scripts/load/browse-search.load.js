import {check, sleep} from 'k6';
import exec from 'k6/execution';

import {config, getRoute} from '../common/env.js';
import {get, responseData} from '../common/http.js';
import {createRate, recordRate} from '../common/metrics.js';

const browseOk = createRate('browse_search_ok');

// ============================================================
// Threshold policy
// ============================================================
// PASS_*  : tiêu chí để testcase được xem là đạt.
// ABORT_* : ngưỡng dừng sớm khi lỗi quá nhiều, tránh chờ hết 10 phút
//           trong trường hợp sai config, rate limit, service down, route sai.
// ============================================================

const ABORT_ON_TOO_MANY_ERRORS =
    String(__ENV.ABORT_ON_TOO_MANY_ERRORS || 'true') === 'true';

const ABORT_DELAY = __ENV.ABORT_DELAY || '30s';

const PASS_MAX_HTTP_ERROR_RATE = Number(__ENV.PASS_MAX_HTTP_ERROR_RATE || 0.01);
const PASS_MIN_CHECK_RATE = Number(__ENV.PASS_MIN_CHECK_RATE || 0.95);
const PASS_MIN_BUSINESS_RATE = Number(__ENV.PASS_MIN_BUSINESS_RATE || 0.95);
const PASS_MAX_P95_MS = Number(__ENV.PASS_MAX_P95_MS || 1000);

// Abort threshold nên lỏng hơn pass threshold.
// Ví dụ: pass yêu cầu error < 1%, nhưng abort chỉ khi error > 20%.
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
        browse_search_load: {
            executor: 'constant-vus',
            vus: Number(__ENV.VUS || 50),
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

        browse_search_ok: thresholdWithOptionalAbort(
            `rate>${PASS_MIN_BUSINESS_RATE}`,
            `rate>${ABORT_MIN_BUSINESS_RATE}`
        ),
    },
};

const eventId = config.testData.flashSale.eventId;
const expectedShowtimeId = config.testData.flashSale.showtimeId;
const keyword = __ENV.SEARCH_KEYWORD || 'PLT';

const DEBUG_ERRORS = String(__ENV.DEBUG_ERRORS || 'true') === 'true';
const PREFLIGHT = String(__ENV.PREFLIGHT || 'true') === 'true';

// Dùng khi debug route/config.
// Không nên bật khi chạy load test chính thức.
const ABORT_ON_FIRST_FAILURE =
    String(__ENV.ABORT_ON_FIRST_FAILURE || 'false') === 'true';

const LOG_FIRST_VUS = Number(__ENV.LOG_FIRST_VUS || 3);
const LOG_FIRST_ITERATIONS = Number(__ENV.LOG_FIRST_ITERATIONS || 2);
const DEBUG_BODY_LIMIT = Number(__ENV.DEBUG_BODY_LIMIT || 1000);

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

function shouldLogFailure() {
    if (!DEBUG_ERRORS) return false;

    // Trong setup/preflight thì __VU có thể chưa có giá trị như default.
    if (typeof __VU === 'undefined' || typeof __ITER === 'undefined') {
        return true;
    }

    // Tránh spam log: chỉ log vài VU đầu và vài iteration đầu.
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

function expectStatus(operation, res, expectedStatus = 200) {
    const ok = res.status === expectedStatus;

    if (!ok) {
        logHttpFailure(operation, res, `expected=${expectedStatus}`);
    }

    return ok;
}

function extractShowtimes(res) {
    const data = responseData(res, {});

    if (Array.isArray(data?.showtimes)) return data.showtimes;
    if (Array.isArray(data?.showTimes)) return data.showTimes;
    if (Array.isArray(data?.data?.showtimes)) return data.data.showtimes;
    if (Array.isArray(data?.data?.showTimes)) return data.data.showTimes;

    return [];
}

function hasExpectedShowtime(res) {
    const showtimes = extractShowtimes(res);

    return showtimes.some((showtime) => {
        const id = showtime.showtimeId ?? showtime.id;
        return Number(id) === Number(expectedShowtimeId);
    });
}

function expectShowtimesContainPltData(res) {
    const ok = hasExpectedShowtime(res);

    if (!ok) {
        logHttpFailure(
            'browse-showtimes-data',
            res,
            `expectedShowtimeId=${expectedShowtimeId}`
        );
    }

    return ok;
}

function runBrowseFlow(tagPrefix = 'browse') {
    const homeRes = listEvents(
        {
            page: 1,
            size: 20,
            includeExpired: true,
            sort: 'NEWEST',
        },
        {operation: `${tagPrefix}-home`}
    );

    const searchRes = listEvents(
        {
            keyword,
            page: 1,
            size: 20,
            includeExpired: true,
            sort: 'NEWEST',
        },
        {operation: `${tagPrefix}-search`}
    );

    const filterRes = listEvents(
        {
            keyword,
            categories: 'LIVESTAGE',
            provinceCodes: config.seed?.provinceCode || 1,
            page: 1,
            size: 20,
            includeExpired: true,
            sort: 'POPULAR',
        },
        {operation: `${tagPrefix}-filter`}
    );

    const detailRes = get(getRoute('inventory', 'eventDetail', {eventId}), {
        tags: {
            operation: `${tagPrefix}-event-detail`,
            event_id: String(eventId),
        },
    });

    const showtimesRes = get(getRoute('inventory', 'showtimesByEvent', {eventId}), {
        tags: {
            operation: `${tagPrefix}-showtimes`,
            event_id: String(eventId),
        },
    });

    return {
        homeRes,
        searchRes,
        filterRes,
        detailRes,
        showtimesRes,
    };
}

export function setup() {
    if (!PREFLIGHT) {
        return {};
    }

    console.log(
        `[preflight] Checking browse-search endpoints before load test. eventId=${eventId}, expectedShowtimeId=${expectedShowtimeId}`
    );

    const {
        homeRes,
        searchRes,
        filterRes,
        detailRes,
        showtimesRes,
    } = runBrowseFlow('preflight');

    const results = [
        ['preflight-home', homeRes],
        ['preflight-search', searchRes],
        ['preflight-filter', filterRes],
        ['preflight-event-detail', detailRes],
        ['preflight-showtimes', showtimesRes],
    ];

    let failed = false;

    for (const [name, res] of results) {
        if (res.status !== 200) {
            failed = true;
            logHttpFailure(name, res, 'preflight expected=200');
        }
    }

    if (showtimesRes.status === 200 && !hasExpectedShowtime(showtimesRes)) {
        failed = true;
        logHttpFailure(
            'preflight-showtimes-data',
            showtimesRes,
            `expectedShowtimeId=${expectedShowtimeId}`
        );
    }

    if (failed) {
        throw new Error(
            'Browse/search preflight failed. Fix route/config/testData before running 10m load test.'
        );
    }

    console.log('[preflight] OK. Starting browse-search load test.');
    return {};
}

export default function () {
    const {
        homeRes,
        searchRes,
        filterRes,
        detailRes,
        showtimesRes,
    } = runBrowseFlow('browse');

    const ok = check(null, {
        'home list status is 200': () => expectStatus('browse-home', homeRes),
        'search status is 200': () => expectStatus('browse-search', searchRes),
        'filter status is 200': () => expectStatus('browse-filter', filterRes),
        'event detail status is 200': () => expectStatus('browse-event-detail', detailRes),
        'showtimes status is 200': () => expectStatus('browse-showtimes', showtimesRes),
        'showtimes contain PLT data': () => expectShowtimesContainPltData(showtimesRes),
    });

    recordRate(browseOk, ok);
    sleep(Math.random() * 2 + 1);
}