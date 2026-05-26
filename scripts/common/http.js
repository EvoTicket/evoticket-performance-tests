import http from 'k6/http';
import { check, fail } from 'k6';
import { getBaseUrl, interpolatePath } from './env.js';

export function jsonHeaders(extra = {}) {
  return {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...extra,
  };
}

export function authHeaders(token, extra = {}) {
  if (!token) {
    throw new Error('authHeaders(token): token is required');
  }
  return jsonHeaders({
    Authorization: `Bearer ${token}`,
    ...extra,
  });
}

export function makeUrl(path, params = {}) {
  const resolvedPath = interpolatePath(path, params);
  if (/^https?:\/\//.test(resolvedPath)) {
    return resolvedPath;
  }
  return `${getBaseUrl()}${resolvedPath}`;
}

export function request(method, path, body = null, options = {}) {
  const {
    token,
    headers = {},
    params = {},
    tags = {},
    timeout,
    expectedStatuses,
    failOnUnexpectedStatus = false,
  } = options;

  const url = makeUrl(path, params);
  const requestParams = {
    headers: token ? authHeaders(token, headers) : jsonHeaders(headers),
    tags,
  };

  if (timeout) {
    requestParams.timeout = timeout;
  }

  const payload = body === null || body === undefined || typeof body === 'string'
    ? body
    : JSON.stringify(body);

  const response = http.request(method, url, payload, requestParams);

  if (expectedStatuses?.length) {
    const ok = expectedStatuses.includes(response.status);
    check(response, {
      [`${method} ${path} status in [${expectedStatuses.join(', ')}]`]: () => ok,
    });
    if (!ok && failOnUnexpectedStatus) {
      fail(`${method} ${url} returned ${response.status}. Body=${response.body}`);
    }
  }

  return response;
}

export const get = (path, options = {}) => request('GET', path, null, options);
export const post = (path, body, options = {}) => request('POST', path, body, options);
export const put = (path, body, options = {}) => request('PUT', path, body, options);
export const del = (path, options = {}) => request('DELETE', path, null, options);

export function parseJson(response, fallback = null) {
  try {
    return response.json();
  } catch (_) {
    return fallback;
  }
}

export function responseData(response, fallback = null) {
  const json = parseJson(response, null);
  if (!json) return fallback;
  return json.data ?? json;
}

export function expectStatus(response, expectedStatuses, label = 'status is expected') {
  const statuses = Array.isArray(expectedStatuses) ? expectedStatuses : [expectedStatuses];
  return check(response, {
    [label]: (r) => statuses.includes(r.status),
  });
}

export function expectJsonStatusUp(response, label = 'body status is UP') {
  return check(response, {
    [label]: (r) => {
      try {
        return r.json('status') === 'UP';
      } catch (_) {
        return false;
      }
    },
  });
}

export function logFailure(response, label = 'HTTP failure') {
  if (response.status < 200 || response.status >= 300) {
    console.error(`${label}: status=${response.status}, body=${response.body}`);
  }
}
