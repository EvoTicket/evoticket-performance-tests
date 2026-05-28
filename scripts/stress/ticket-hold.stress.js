// scripts/stress/ticket-hold.stress.js

import ticketHoldFlow, { setup as loadSetup } from '../load/ticket-hold.load.js';

const ABORT_ON_TOO_MANY_ERRORS =
    String(__ENV.ABORT_ON_TOO_MANY_ERRORS || 'true') === 'true';

const ABORT_DELAY = __ENV.ABORT_DELAY || '45s';

const VUS = Number(__ENV.VUS || 200);
const DURATION = __ENV.DURATION || '5m';

const PASS_MAX_HTTP_ERROR_RATE = Number(__ENV.PASS_MAX_HTTP_ERROR_RATE || 0.15);
const PASS_MIN_CHECK_RATE = Number(__ENV.PASS_MIN_CHECK_RATE || 0.75);
const PASS_MIN_HOLD_RATE = Number(__ENV.PASS_MIN_HOLD_RATE || 0.60);
const PASS_MAX_P95_MS = Number(__ENV.PASS_MAX_P95_MS || 3000);

const ABORT_MAX_HTTP_ERROR_RATE = Number(__ENV.ABORT_MAX_HTTP_ERROR_RATE || 0.5);
const ABORT_MIN_CHECK_RATE = Number(__ENV.ABORT_MIN_CHECK_RATE || 0.3);
const ABORT_MIN_HOLD_RATE = Number(__ENV.ABORT_MIN_HOLD_RATE || 0.2);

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
        ticket_hold_stress: {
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

        ticket_hold_ok: thresholdWithOptionalAbort(
            `rate>${PASS_MIN_HOLD_RATE}`,
            `rate>${ABORT_MIN_HOLD_RATE}`
        ),
    },
};

export function setup() {
    return loadSetup();
}

export default function () {
    ticketHoldFlow();
}