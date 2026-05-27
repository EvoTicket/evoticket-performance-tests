import { Counter, Rate } from 'k6/metrics';

/**
 * Common k6 metric helpers.
 *
 * Keep custom metric construction in one place so every load script uses the
 * same naming/recording style. k6 requires metrics to be created in init
 * context, so these helpers are intentionally small wrappers around Rate and
 * Counter constructors.
 */

export function createRate(name) {
  return new Rate(name);
}

export function createCounter(name) {
  return new Counter(name);
}

export function recordRate(metric, passed) {
  const value = Boolean(passed);
  metric.add(value);
  return value;
}

export function incrementCounter(metric, value = 1) {
  metric.add(value);
}

export function isHttpSuccess(response) {
  return response?.status >= 200 && response?.status < 300;
}

export function isBusinessConflict(response) {
  return response?.status >= 400 && response?.status < 500;
}

export function isSystemFailure(response) {
  return response?.status >= 500 || response?.error;
}

export function pickByVuIteration(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return undefined;
  }

  return items[((__VU - 1) * 100000 + __ITER) % items.length];
}
