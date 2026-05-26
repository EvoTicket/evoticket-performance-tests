import http from 'k6/http';
import { check } from 'k6';
import { loadEnv, buildRootUrl } from '../common/env.js';

export const options = {
    vus: 1,
    iterations: 1,
    thresholds: {
        checks: ['rate>=0.95'],
        http_req_duration: ['p(95)<1000'],
        http_req_failed: ['rate<0.05'],
    },
};

const config = loadEnv();

const services = [
    {
        name: 'api-gateway',
        path: '/actuator/health',
        required: true,
    },
    {
        name: 'iam-service',
        path: '/iam-service/actuator/health',
        required: true,
    },
    {
        name: 'inventory-service',
        path: '/inventory-service/actuator/health',
        required: true,
    },
    {
        name: 'order-service',
        path: '/order-service/actuator/health',
        required: true,
    },
    {
        name: 'payment-service',
        path: '/payment-service/actuator/health',
        required: true,
    },
    {
        name: 'checkin-service',
        path: '/checkin-service/actuator/health',
        required: true,
    },
    {
        name: 'notification-service',
        path: '/notification-service/actuator/health',
        required: false,
    },
];

function isUpResponse(res) {
    try {
        return res.json('status') === 'UP';
    } catch {
        return false;
    }
}

export default function () {
    for (const service of services) {
        const url = buildRootUrl(config, service.path);

        const res = http.get(url, {
            tags: {
                test_type: 'smoke',
                service: service.name,
                required: String(service.required),
            },
        });

        // console.log(`[${service.name}] URL: ${url}`);
        // console.log(`[${service.name}] Status: ${res.status}`);
        // console.log(`[${service.name}] Body: ${res.body}`);

        check(res, {
            [`${service.name} returns 200`]: (r) => r.status === 200,
            [`${service.name} status is UP`]: (r) => isUpResponse(r),
        });
    }
}