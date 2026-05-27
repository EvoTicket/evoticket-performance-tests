// scripts/smoke/healthcheck.smoke.js

import http from 'k6/http';
import { check } from 'k6';
import { buildRootUrl } from '../common/env.js';

export const options = {
    vus: 1,
    iterations: 1,
    thresholds: {
        checks: ['rate>=0.95'],
        http_req_duration: ['p(95)<1000'],
        http_req_failed: ['rate<0.05'],
    },
};

const requiredServices = [
    'api-gateway',
    'payment-service',
    'order-service',
    'checkin-service',
    'inventory-service',
    'iam-service',
    'notification-service',
];

function getDiscoveredServices(body) {
    const direct =
        body?.components?.discoveryComposite?.components?.discoveryClient?.details?.services;

    const reactive =
        body?.components?.reactiveDiscoveryClients?.components?.[
            'Spring Cloud Eureka Reactive Discovery Client'
            ]?.details?.services;

    if (Array.isArray(direct)) return direct;
    if (Array.isArray(reactive)) return reactive;

    return [];
}

export default function () {
    const url = buildRootUrl('/actuator/health');

    const res = http.get(url, {
        tags: {
            test_type: 'smoke',
            service: 'api-gateway',
            operation: 'gateway-health',
        },
    });

    console.log(`api-gateway: url=${url}, status=${res.status}`);

    let body = null;

    try {
        body = res.json();
    } catch {
        body = null;
    }

    const discoveredServices = getDiscoveredServices(body);

    check(res, {
        'api-gateway returns 200': (r) => r.status === 200,

        'api-gateway status is UP': () => body?.status === 'UP',

        'redis status is UP': () => body?.components?.redis?.status === 'UP',

        'eureka status is UP': () =>
            body?.components?.discoveryComposite?.components?.eureka?.status === 'UP',

        'all required services are discovered': () =>
            requiredServices.every((service) => discoveredServices.includes(service)),
    });
}