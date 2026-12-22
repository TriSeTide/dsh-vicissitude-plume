/**
 * Git server address normalization for credential entries. The stored host is
 * the value used by `git credential fill` (a lowercase hostname with an
 * optional non-default port), never a URL with user information.
 * @module @trisetide/vicissitude-plume/repo/host
 */
import { WikiError } from "../errors.js";
/**
 * Normalize a user-entered Git server address (hostname or URL) for storage
 * and credential-helper requests.
 * @param value - hostname, host:port, or https URL; undefined/null/blank means no host.
 * @returns normalized host, or null when the value is blank.
 */
export function normalizeCredentialHost(value) {
    const raw = (value ?? '').trim();
    if (raw === '')
        return null;
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw);
    let parsed;
    try {
        parsed = new URL(withScheme ? raw : 'https://' + raw);
    }
    catch {
        throw new WikiError('WIKI_INVALID_INPUT', 'invalid Git server address; use a hostname such as github.com or an https URL');
    }
    if (parsed.protocol !== 'https:') {
        throw new WikiError('WIKI_INVALID_INPUT', 'Git server address must be an https URL or hostname');
    }
    if (parsed.username !== '' || parsed.password !== '') {
        throw new WikiError('WIKI_INVALID_INPUT', 'do not put credentials in the Git server address; use the credential fields instead');
    }
    if (parsed.hostname === '') {
        throw new WikiError('WIKI_INVALID_INPUT', 'invalid Git server address');
    }
    return parsed.host.toLowerCase();
}
//# sourceMappingURL=host.js.map