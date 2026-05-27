import { sleep, check } from 'k6';
import { config, getRoute, seededBuyerCredentials, padNumber } from '../common/env.js';
import { post } from '../common/http.js';

export const options = {
  vus: 1,
  iterations: 1,
  thresholds: {
    checks: ['rate>=0.95'],
    http_req_duration: ['p(95)<3000'],

    // Không đặt http_req_failed ở setup script vì:
    // - 409 có thể là "already exists" và vẫn được xem là hợp lệ.
    // - 429 sẽ được retry.
    // Seed/setup không phải kết quả performance chính để đưa vào báo cáo.
  },
};

const BUYER_COUNT = Number(__ENV.BUYER_COUNT || config.seed?.buyerCount || 100);
const START_INDEX = Number(__ENV.START_INDEX || 1);
const END_INDEX = Number(__ENV.END_INDEX || BUYER_COUNT);

const REGISTER_PATH = getRoute('auth', 'register');

const REQUEST_DELAY_SECONDS = Number(
    __ENV.SETUP_DELAY_SECONDS || config.seed?.setupDelaySeconds || 0.15
);

const MAX_RETRIES = Number(
    __ENV.SETUP_MAX_RETRIES || config.seed?.setupMaxRetries || 5
);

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
    firstName: config.seed?.tag || 'PLT',
    lastName: `Buyer ${padNumber(index)}`,
    phoneNumber: phoneFor(index),
    dateOfBirth: '2000-05-20',
    gender: index % 2 === 0 ? 'FEMALE' : 'MALE',
    userAddress: config.seed?.userAddress || 'Performance Test Address',
    provinceCode: Number(config.seed?.provinceCode || 1),
    wardCode: Number(config.seed?.wardCode || 4),
  };
}

function registerBuyerWithRetry(index) {
  const payload = registerPayload(index);

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt += 1) {
    const res = post(REGISTER_PATH, payload, {
      tags: {
        operation: 'seed-register-buyer',
        buyer_index: String(index),
        attempt: String(attempt),
      },
    });

    // 201: created
    // 200: some APIs return OK after register
    // 409: already exists, still acceptable for repeatable setup
    const accepted = [200, 201, 409].includes(res.status);

    if (accepted) {
      return {
        ok: true,
        status: res.status,
        email: payload.email,
      };
    }

    if (res.status === 429 && attempt < MAX_RETRIES) {
      const waitSeconds = Math.min(1 + attempt * 0.5, 5);
      console.warn(
          `Rate limited when registering buyer index=${index}, attempt=${attempt}/${MAX_RETRIES}. Retrying after ${waitSeconds}s...`
      );
      sleep(waitSeconds);
      continue;
    }

    return {
      ok: false,
      status: res.status,
      email: payload.email,
      body: res.body,
    };
  }

  return {
    ok: false,
    status: 0,
    email: payload.email,
    body: 'Max retries reached',
  };
}

export default function () {
  console.log(
      `Registering performance buyers from ${START_INDEX} to ${END_INDEX}...`
  );

  let successCount = 0;
  let failureCount = 0;

  for (let i = START_INDEX; i <= END_INDEX; i += 1) {
    const result = registerBuyerWithRetry(i);

    const ok = check(result, {
      'register buyer created or already exists': (r) => r.ok === true,
    });

    if (ok) {
      successCount += 1;
    } else {
      failureCount += 1;
      console.error(
          `Buyer seed failed: index=${i}, email=${result.email}, status=${result.status}, body=${result.body}`
      );
    }

    if (i % 25 === 0 || i === END_INDEX) {
      console.log(
          `Progress ${i}/${END_INDEX}. Success=${successCount}, Failed=${failureCount}`
      );
    }

    sleep(REQUEST_DELAY_SECONDS);
  }

  console.log(
      `Buyer setup completed. Success=${successCount}, Failed=${failureCount}`
  );
}