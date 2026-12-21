/**
 * Strips credentials from a log before it leaves the runner.
 *
 * Logs are the one artifact written by arbitrary commands, so anything a build prints reaches the
 * bucket: SAS tokens, service connection strings, a token echoed by a debug line. The patterns are
 * deliberately narrow — a redactor that eats too much makes a failing line useless.
 */
const RULES: [RegExp, string][] = [
  // Azure/S3 style query signatures.
  [/\b(sig|se|st|sv|sp|skoid)=([A-Za-z0-9%._~-]{8,})/g, '$1=…'],
  // Postgres/Redis URLs keep the host, drop the password.
  [/\b(postgres(?:ql)?|redis|amqp):\/\/([^:@/\s]+):([^@\s/]+)@/g, '$1://$2:…@'],
  // GitHub tokens.
  [/\bgh[pousr]_[A-Za-z0-9]{16,}/g, 'gh*_…'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, 'github_pat_…'],
  // A bearer header printed by curl -v.
  [/(?<=authorization: Bearer )[A-Za-z0-9._~+/=-]{16,}/gi, '…'],
];

export function redact(text: string): string {
  return RULES.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text);
}

// `bun .ci/redact.ts` reads stdin: the pump pipes a chunk through it before it leaves the runner.
if (import.meta.main) {
  const input = await Bun.stdin.text();
  process.stdout.write(redact(input));
}
