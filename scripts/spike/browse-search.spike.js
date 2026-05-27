// scripts/spike/browse-search.spike.js

import browseSearchFlow, {setup as loadSetup} from '../load/browse-search.load.js';

const ABORT_ON_TOO_MANY_ERRORS =
    String(__ENV.ABORT_ON_TOO_MANY_ERRORS || 'true') === 'true';

const ABORT_DELAY = __ENV.ABORT_DELAY || '30s';

const BASELINE_VUS = Number(__ENV.BASELINE_VUS || 20);
const PEAK_VUS = Number(__ENV.PEAK_VUS || 200);

const WARMUP_DURATION = __ENV.WARMUP_DURATION || '30s';
const SPIKE_RAMP_DURATION = __ENV.SPIKE_RAMP_DURATION || '15s';
const SPIKE_HOLD_DURATION = __ENV.SPIKE_HOLD_DURATION || '2m';
const RECOVERY_DURATION = __ENV.RECOVERY_DURATION || '30s';
const COOLDOWN_DURATION = __ENV.COOLDOWN_DURATION || '45s';

const PASS_MAX_HTTP_ERROR_RATE = Number(__ENV.PASS_MAX_HTTP_ERROR_RATE || 0.03);
const PASS_MIN_CHECK_RATE = Number(__ENV.PASS_MIN_CHECK_RATE || 0.90);
const PASS_MIN_BUSINESS_RATE = Number(__ENV.PASS_MIN_BUSINESS_RATE || 0.90);
const PASS_MAX_P95_MS = Number(__ENV.PASS_MAX_P95_MS || 2000);

const ABORT_MAX_HTTP_ERROR_RATE = Number(__ENV.ABORT_MAX_HTTP_ERROR_RATE || 0.4);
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
        browse_search_spike: {
            executor: 'ramping-vus',
            startVUs: 0,
            stages: [
                {duration: WARMUP_DURATION, target: BASELINE_VUS},
                {duration: SPIKE_RAMP_DURATION, target: PEAK_VUS},
                {duration: SPIKE_HOLD_DURATION, target: PEAK_VUS},
                {duration: RECOVERY_DURATION, target: BASELINE_VUS},
                {duration: COOLDOWN_DURATION, target: 0},
            ],
            gracefulRampDown: '10s',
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