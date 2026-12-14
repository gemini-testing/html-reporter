import {SecretConfigFilter, TestStepCompressed, TestStepKey} from './types';

const NETWORK_HEADER_PREFIX = 'network-request.header.';
const SENSITIVE_FIELDS = /token|secret|password|passwd|apikey|accesskey|privatekey/;
const SENSITIVE_HEADERS = /^(authorization|proxyauthorization|cookie|setcookie)$|csrf|xsrf|session/;
const AUTH_CREDENTIAL = /^(?:Basic|Bearer)[ \t]+[a-z0-9._~+/-]+=*$/i;
// Recognize common compact JWS/JWE shapes without decoding or verifying tokens.
const JWT = /^eyJ[\w-]+\.(?:[\w-]+\.[\w-]*|[\w-]*\.[\w-]+\.[\w-]+\.[\w-]+)$/;

export const defaultSecretConfigFilter = (value: string, path: string): boolean => {
    const isHeader = path.startsWith(NETWORK_HEADER_PREFIX);
    const segments = isHeader ? [path.slice(NETWORK_HEADER_PREFIX.length)] : path.split('/').slice(1);
    const sensitivePath = segments.some(segment => {
        const name = segment.replace(/~1/g, '/').replace(/~0/g, '~').replace(/[^a-z0-9]/gi, '').toLowerCase();

        return SENSITIVE_FIELDS.test(name) || (isHeader && SENSITIVE_HEADERS.test(name));
    });

    if (sensitivePath) {
        return true;
    }

    const trimmedValue = value.trim();
    return trimmedValue.startsWith('AQAD') || trimmedValue.startsWith('y1_')
        || AUTH_CREDENTIAL.test(trimmedValue) || JWT.test(trimmedValue);
};

export const maskSecret = (value: string, path: string, filter: SecretConfigFilter | null = null): string => {
    const result = filter?.(value, path) ?? defaultSecretConfigFilter(value, path);

    if (typeof result === 'string') {
        return result;
    }
    if (!result) {
        return value;
    }

    return path.startsWith(NETWORK_HEADER_PREFIX) ? `${value.slice(0, 5)}...` : 'XXXX';
};

export const maskHistory = (history: TestStepCompressed[], filter: SecretConfigFilter | null): TestStepCompressed[] => {
    const maskInput = (value: string, selector?: string): string =>
        maskSecret(value, selector ? `/history/args/${selector}` : '/history/args', filter);
    let lastSelector: string | undefined;

    return history.map(({selector, ...step}) => {
        const {[TestStepKey.Name]: name, [TestStepKey.Args]: args, [TestStepKey.Children]: children} = step;

        // Testplane records the element lookup separately from the input command.
        if (name === '$' || name === '$$') {
            lastSelector = args[0];
        }

        const target = selector ?? (name === 'setValue' || name === 'addValue' ? lastSelector : undefined);
        const title = name.replace(/^Fill "(.*)"( \w+\(.*\))?$/s, (_, value, locator = '') =>
            `Fill "${maskInput(value, selector ?? locator)}"${locator}`
        );

        return {
            ...step,
            [TestStepKey.Name]: maskSecret(title, '/history/name', filter),
            [TestStepKey.Args]: args.map((arg, index) => maskInput(arg, index === 0 ? target : undefined)),
            ...(children && {[TestStepKey.Children]: maskHistory(children, filter)})
        };
    });
};
