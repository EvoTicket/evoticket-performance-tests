// scripts/spike/checkin.spike.js

import checkinFlow, { setup as loadSetup } from '../load/checkin.load.js';

const ABORT_ON_TOO_MANY_ERRORS =
    String(__ENV.ABORT_ON_TOO_MANY_ERRORS || 'true') === 'true';

const ABORT_DELAY = __ENV.ABORT_DELAY || '30s';

const BASELINE_RATE = Number(__ENV.BASELINE_SCAN_RATE || 60);
const PEAK_RATE = Number(__ENV.PEAK_SCAN_RATE || 300);

const WARMUP_DURATION = __ENV.WARMUP_DURATION || '30s';
const SPIKE_RAMP_DURATION = __ENV.SPIKE_RAMP_DURATION || '15s';
const SPIKE_HOLD_DURATION = __ENV.SPIKE_HOLD_DURATION || '2m';
const RECOVERY_DURATION = __ENV.RECOVERY_DURATION || '30s';
const COOLDOWN_DURATION = __ENV.COOLDOWN_DURATION || '45s';

const PASS_MAX_HTTP_ERROR_RATE = Number(__ENV.PASS_MAX_HTTP_ERROR_RATE || 0.05);
const PASS_MIN_CHECK_RATE = Number(__ENV.PASS_MIN_CHECK_RATE || 0.90);
const PASS_MIN_QR_RATE = Number(__ENV.PASS_MIN_QR_RATE || 0.90);
const PASS_MIN_SCAN_RATE = Number(__ENV.PASS_MIN_SCAN_RATE || 0.85);
const PASS_MAX_P95_MS = Number(__ENV.PASS_MAX_P95_MS || 1000);

const ABORT_MAX_HTTP_ERROR_RATE = Number(__ENV.ABORT_MAX_HTTP_ERROR_RATE || 0.4);
const ABORT_MIN_CHECK_RATE = Number(__ENV.ABORT_MIN_CHECK_RATE || 0.3);
const ABORT_MIN_QR_RATE = Number(__ENV.ABORT_MIN_QR_RATE || 0.3);
const ABORT_MIN_SCAN_RATE = Number(__ENV.ABORT_MIN_SCAN_RATE || 0.3);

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
        checkin_gate_spike: {
            executor: 'ramping-arrival-rate',
            startRate: 0,
            timeUnit: '1m',
            preAllocatedVUs: Number(__ENV.PREALLOCATED_VUS || 30),
            maxVUs: Number(__ENV.MAX_VUS || 100),
            stages: [
                { duration: WARMUP_DURATION, target: BASELINE_RATE },
                { duration: SPIKE_RAMP_DURATION, target: PEAK_RATE },
                { duration: SPIKE_HOLD_DURATION, target: PEAK_RATE },
                { duration: RECOVERY_DURATION, target: BASELINE_RATE },
                { duration: COOLDOWN_DURATION, target: 0 },
            ],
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

export function setup() {
    return loadSetup();
}

export default function (data) {
    checkinFlow(data);
}