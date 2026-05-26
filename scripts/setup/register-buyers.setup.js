import { sleep, check } from 'k6';
import { config, getRoute, seededBuyerCredentials, padNumber } from '../common/env.js';
import { post } from '../common/http.js';

export const options = {
  vus: 1,
  iterations: 1,
  thresholds: {
    checks: ['rate>=0.95'],
    http_req_failed: ['rate<0.10'],
    http_req_duration: ['p(95)<2000'],
  },
};

const BUYER_COUNT = Number(__ENV.BUYER_COUNT || config.seed?.buyerCount || 100);
const REGISTER_PATH = getRoute('auth', 'register');

function phoneFor(index) {
  const prefix = config.seed?.phonePrefix || '09120';
  const suffix = String(index).padStart(5, '0');
  return `${prefix}${suffix}`.slice(0, 10);
}

function registerPayload(index) {
  const credentials = seededBuyerCredentials(index);
  return {
    email: credentials.email,
    password: credentials.password,
    firstName: 'PLT',
    lastName: `Buyer ${padNumber(index)}`,
    phoneNumber: phoneFor(index),
    dateOfBirth: '2000-05-20',
    gender: index % 2 === 0 ? 'FEMALE' : 'MALE',
    userAddress: config.seed?.userAddress || 'Performance Test Address',
    provinceCode: Number(config.seed?.provinceCode || 1),
    wardCode: Number(config.seed?.wardCode || 4),
  };
}

export default function () {
  console.log(`Registering ${BUYER_COUNT} performance buyers...`);

  for (let i = 1; i <= BUYER_COUNT; i += 1) {
    const payload = registerPayload(i);
    const res = post(REGISTER_PATH, payload, {
      tags: {
        operation: 'seed-register-buyer',
        buyer_index: String(i),
      },
    });

    const accepted = [200, 201, 409].includes(res.status);
    check(res, {
      'register buyer created or already exists': () => accepted,
    });

    if (!accepted) {
      console.error(`Buyer seed failed: index=${i}, email=${payload.email}, status=${res.status}, body=${res.body}`);
    }

    if (i % 25 === 0) {
      console.log(`Registered/verified ${i}/${BUYER_COUNT} buyers`);
      sleep(0.2);
    }
  }
}
