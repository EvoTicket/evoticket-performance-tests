import http from 'k6/http';
import { check } from 'k6';
import { loadEnv, buildUrl } from '../common/env.js';

const config = loadEnv();

export const options = {
    vus: 1,
    iterations: 1,
    thresholds: {
        http_req_failed: ['rate<0.01'],
        http_req_duration: ['p(95)<1000']
    }
};

export default function () {
    const url = buildUrl(config, '/health');

    const res = http.get(url, {
        timeout: config.timeouts?.requestTimeout || '30s',
        tags: {
            test_type: 'smoke',
            flow: 'healthcheck',
            env: config.envName
        }
    });

    check(res, {
        'healthcheck status is 200': (r) => r.status === 200,
        'healthcheck body is not empty': (r) => !!r.body
    });
}