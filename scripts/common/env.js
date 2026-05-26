// scripts/common/env.js

/**
 * env.js is the single source of truth for:
 * - selecting the current environment: local / staging
 * - reading config/*.env.json
 * - resolving named routes
 * - resolving named credentials
 * - building root/API URLs
 */

const ENV_NAME = __ENV.ENV || 'local';

const ENV_FILE_MAP = {
    local: '../../config/local.env.json',
    staging: '../../config/staging.env.json',
};

function removeTrailingSlash(value) {
    return String(value || '').replace(/\/$/, '');
}

function ensureLeadingSlash(value) {
    const text = String(value || '');
    return text.startsWith('/') ? text : `/${text}`;
}

/**
 * Render simple template placeholders.
 *
 * Example:
 *   "buyer{{paddedIndex}}@evoticket.local"
 *   + { paddedIndex: "001" }
 *   => "buyer001@evoticket.local"
 */
function renderTemplate(template, values = {}) {
    return String(template).replace(/\{\{(\w+)\}\}/g, (_, key) => {
        const value = values[key];

        if (value === undefined || value === null) {
            throw new Error(`Missing template value "${key}" for "${template}"`);
        }

        return String(value);
    });
}

/**
 * Load environment config once from config/local.env.json or config/staging.env.json.
 */
export function loadEnv() {
    const filePath = ENV_FILE_MAP[ENV_NAME];

    if (!filePath) {
        throw new Error(`Unsupported ENV="${ENV_NAME}". Use ENV=local or ENV=staging.`);
    }

    const resolvedPath = import.meta.resolve(filePath);
    const loadedConfig = JSON.parse(open(resolvedPath));

    if (!loadedConfig.baseUrl) {
        throw new Error(`Missing baseUrl in ${filePath}`);
    }

    return {
        envName: ENV_NAME,
        apiPrefix: '',
        routes: {},
        credentials: {},
        seed: {},
        ...loadedConfig,
    };
}

export const config = loadEnv();

export function getBaseUrl() {
    return removeTrailingSlash(config.baseUrl);
}

export function getApiPrefix() {
    return removeTrailingSlash(config.apiPrefix || '');
}

/**
 * Interpolate path parameters.
 *
 * Supported formats:
 *   /events/{eventId}
 *   /events/:eventId
 */
export function interpolatePath(path, params = {}) {
    let resolvedPath = String(path);

    for (const [key, value] of Object.entries(params)) {
        const encodedValue = encodeURIComponent(String(value));

        resolvedPath = resolvedPath
            .replaceAll(`{${key}}`, encodedValue)
            .replace(new RegExp(`:${key}\\b`, 'g'), encodedValue);
    }

    return resolvedPath;
}

/**
 * Build URL without apiPrefix.
 *
 * Use this for:
 * - /actuator/health
 * - /iam-service/...
 * - /order-service/...
 * - already gateway-prefixed paths
 */
export function buildRootUrl(path, params = {}) {
    const resolvedPath = interpolatePath(path, params);

    if (/^https?:\/\//.test(resolvedPath)) {
        return resolvedPath;
    }

    return `${getBaseUrl()}${ensureLeadingSlash(resolvedPath)}`;
}

/**
 * Build URL with apiPrefix.
 *
 * Use this only when your backend exposes business APIs under a shared prefix,
 * for example /api.
 */
export function buildApiUrl(path, params = {}) {
    const resolvedPath = interpolatePath(path, params);

    if (/^https?:\/\//.test(resolvedPath)) {
        return resolvedPath;
    }

    return `${getBaseUrl()}${getApiPrefix()}${ensureLeadingSlash(resolvedPath)}`;
}

/**
 * Default URL builder used by http.js.
 *
 * api=false:
 *   baseUrl + path
 *
 * api=true:
 *   baseUrl + apiPrefix + path
 */
export function makeUrl(path, params = {}, options = {}) {
    return options.api === true
        ? buildApiUrl(path, params)
        : buildRootUrl(path, params);
}

/**
 * Resolve a named route from config.
 *
 * Example:
 *   getRoute('auth', 'login')
 *   getRoute('event', 'detail', { eventId: 1 })
 */
export function getRoute(group, name, params = {}) {
    const routeGroup = config.routes?.[group];

    if (!routeGroup) {
        throw new Error(`Missing route group "${group}" in ${config.envName}.env.json`);
    }

    const route = routeGroup[name];

    if (!route) {
        throw new Error(`Missing route "${group}.${name}" in ${config.envName}.env.json`);
    }

    const path = typeof route === 'string' ? route : route.path;

    if (!path) {
        throw new Error(`Route "${group}.${name}" must be a string or { "path": "..." }`);
    }

    return interpolatePath(path, params);
}

/**
 * Get predefined credentials from env config.
 *
 * Example:
 *   namedCredentials('admin')
 *   namedCredentials('checker')
 */
export function namedCredentials(name) {
    const credentials = config.credentials?.[name];

    if (!credentials) {
        throw new Error(`Missing credentials "${name}" in ${config.envName}.env.json`);
    }

    if (!credentials.email || !credentials.password) {
        throw new Error(`Credentials "${name}" must include email and password`);
    }

    return {
        email: credentials.email,
        password: credentials.password,
    };
}

/**
 * Resolve a seeded buyer by index.
 *
 * Supports two modes:
 * 1. Explicit buyer list:
 *    seed.buyers = [{ email, password }]
 *
 * 2. Email pattern:
 *    seed.buyerEmailPattern = "buyer{{paddedIndex}}@evoticket.local"
 */
export function seededBuyerCredentials(index) {
    const buyerIndex = Number(index);

    if (!Number.isInteger(buyerIndex) || buyerIndex <= 0) {
        throw new Error(`Buyer index must be a positive integer. Received "${index}"`);
    }

    const buyers = config.seed?.buyers;

    // Mode 1: explicit buyer list
    // Example:
    // seed.buyers = [{ email: "...", password: "..." }]
    if (Array.isArray(buyers)) {
        const buyer = buyers[buyerIndex - 1];

        if (!buyer) {
            throw new Error(`Missing seeded buyer at index ${buyerIndex}`);
        }

        if (!buyer.email || !buyer.password) {
            throw new Error(`Seeded buyer at index ${buyerIndex} must include email and password`);
        }

        return {
            email: buyer.email,
            password: buyer.password,
        };
    }

    const buyerCount = Number(__ENV.BUYER_COUNT || config.seed?.buyerCount || 100);

    if (buyerIndex > buyerCount) {
        throw new Error(`Buyer index ${buyerIndex} exceeds buyerCount=${buyerCount}`);
    }

    const password = config.seed?.buyerPassword || config.seed?.defaultPassword;

    if (!password) {
        throw new Error('Missing seed.buyerPassword or seed.defaultPassword in env config');
    }

    const paddedIndex = padNumber(buyerIndex);

    // Mode 2: pattern-based email
    // Example:
    // buyerEmailPattern = "buyer{{paddedIndex}}@evoticket.local"
    if (config.seed?.buyerEmailPattern) {
        return {
            email: renderTemplate(config.seed.buyerEmailPattern, {
                index: buyerIndex,
                paddedIndex,
            }),
            password,
        };
    }

    // Mode 3: prefix + domain email
    // Example:
    // buyerEmailPrefix = "plt_buyer_"
    // buyerEmailDomain = "evoticket.test"
    // => plt_buyer_001@evoticket.test
    const emailPrefix = config.seed?.buyerEmailPrefix;
    const emailDomain = config.seed?.buyerEmailDomain;

    if (emailPrefix && emailDomain) {
        return {
            email: `${emailPrefix}${paddedIndex}@${emailDomain}`,
            password,
        };
    }

    throw new Error(
        'Missing buyer email config. Use either seed.buyerEmailPattern or seed.buyerEmailPrefix + seed.buyerEmailDomain.'
    );
}

export function padNumber(value, width = config.seed?.buyerIndexPadding || 3) {
    return String(value).padStart(Number(width), '0');
}