import http from 'k6/http';
import { check } from 'k6';

export const options = {
  vus: 1,
  iterations: 1,
  thresholds: {
    http_req_duration: ['p(95)<1000'],
    http_req_failed: ['rate<0.01'],
    checks: ['rate==1'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080';
const HEALTH_PATH = __ENV.HEALTH_PATH || '/actuator/health';

export default function () {
  const url = `${BASE_URL}${HEALTH_PATH}`;

  const res = http.get(url, {
    tags: {
      test_type: 'smoke',
      endpoint: 'healthcheck',
    },
  });

  console.log(`Healthcheck URL: ${url}`);
  console.log(`Status: ${res.status}`);
  console.log(`Body: ${res.body}`);

  check(res, {
    'healthcheck status is 200': (r) => r.status === 200,
    'healthcheck body is not empty': (r) => !!r.body && r.body.length > 0,
    'healthcheck status is UP': (r) => {
      try {
        return r.json('status') === 'UP';
      } catch {
        return false;
      }
    },
  });
}