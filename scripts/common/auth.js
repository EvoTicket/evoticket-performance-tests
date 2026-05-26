import { check, fail } from 'k6';
import { config, getRoute, namedCredentials, seededBuyerCredentials } from './env.js';
import { post, responseData } from './http.js';

function extractToken(response) {
  const data = responseData(response, {});
  return data.token || data.accessToken || data.jwt || null;
}

function extractRefreshToken(response) {
  const data = responseData(response, {});
  return data.refreshToken || null;
}

export function loginWithCredentials(credentials, tags = {}) {
  const loginPath = getRoute('auth', 'login');
  const response = post(loginPath, {
    email: credentials.email,
    password: credentials.password,
  }, {
    tags: {
      operation: 'login',
      ...tags,
    },
    expectedStatuses: [200],
  });

  const ok = check(response, {
    'login status is 200': (r) => r.status === 200,
    'login token exists': (r) => !!extractToken(r),
  });

  if (!ok) {
    console.error(`Login failed for ${credentials.email}. status=${response.status}, body=${response.body}`);
    fail(`Cannot login as ${credentials.email}`);
  }

  return {
    token: extractToken(response),
    refreshToken: extractRefreshToken(response),
    email: credentials.email,
  };
}

export function loginAs(name) {
  return loginWithCredentials(namedCredentials(name), { role: name });
}

export function loginSeededBuyer(index) {
  return loginWithCredentials(seededBuyerCredentials(index), {
    role: 'seeded-buyer',
    buyer_index: String(index),
  });
}

export function currentVuBuyerIndex() {
  const count = Number(__ENV.BUYER_COUNT || config.seed?.buyerCount || 100);
  return ((__VU - 1) % count) + 1;
}

export function loginCurrentVuBuyer() {
  return loginSeededBuyer(currentVuBuyerIndex());
}
