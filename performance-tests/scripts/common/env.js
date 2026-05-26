export function loadEnv() {
    const envName = __ENV.ENV || 'local';

    let filePath;

    if (envName === 'local') {
        filePath = '../../config/local.env.json';
    } else if (envName === 'staging') {
        filePath = '../../config/staging.env.json';
    } else {
        throw new Error(`Unsupported ENV="${envName}". Use ENV=local or ENV=staging.`);
    }

    const config = JSON.parse(open(filePath));

    if (!config.baseUrl) {
        throw new Error(`Missing baseUrl in ${filePath}`);
    }

    return config;
}

export function buildUrl(config, path) {
    const baseUrl = config.baseUrl.replace(/\/$/, '');
    const apiPrefix = (config.apiPrefix || '').replace(/\/$/, '');
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;

    return `${baseUrl}${apiPrefix}${normalizedPath}`;
}