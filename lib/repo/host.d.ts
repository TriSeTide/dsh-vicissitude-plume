/**
 * Normalize a user-entered Git server address (hostname or URL) for storage
 * and credential-helper requests.
 * @param value - hostname, host:port, or https URL; undefined/null/blank means no host.
 * @returns normalized host, or null when the value is blank.
 */
export declare function normalizeCredentialHost(value: string | null | undefined): string | null;
//# sourceMappingURL=host.d.ts.map