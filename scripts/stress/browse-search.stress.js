// scripts/stress/browse-search.stress.js

import browseSearchFlow, { setup as loadSetup } from '../load/browse-search.load.js';

const ABORT_ON_TOO_MANY_ERRORS =
    String(__ENV.ABORT_ON_TOO_MANY_ERRORS || 'true') === 'true';

const ABORT_DELAY = __ENV.ABORT_DELAY || '45s';

const VUS = Number(__ENV.VUS || 300);
const DURATION = __ENV.DURATION || '5m';

const PASS_MAX_HTTP_ERROR_RATE = Number(__ENV.PASS_MAX_HTTP_ERROR_RATE || 0.10);
const PASS_MIN_CHECK_RATE = Number(__ENV.PASS_MIN_CHECK_RATE || 0.80);
const PASS_MIN_BUSINESS_RATE = Number(__ENV.PASS_MIN_BUSINESS_RATE || 0.80);
const PASS_MAX_P95_MS = Number(__ENV.PASS_MAX_P95_MS || 2500);

const ABORT_MAX_HTTP_ERROR_RATE = Number(__ENV.ABORT_MAX_HTTP_ERROR_RATE || 0.5);
const ABORT_MIN_CHECK_RATE = Number(__ENV.ABORT_MIN_CHECK_RATE || 0.3);
const ABORT_MIN_BUSINESS_RATE = Number(__ENV.ABORT_MIN_BUSINESS_RATE || 0.3);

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
        browse_search_stress: {
            executor: 'constant-vus',
            vus: VUS,
            duration: DURATION,
            gracefulStop: '30s',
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

export function setup() {
    return loadSetup();
}

export default function () {
    browseSearchFlow();
}