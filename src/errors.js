export const ExitCode = Object.freeze({
  OK: 0,
  USAGE: 2,
  CONNECTION: 3,
  API: 4,
  OUTCOME_UNKNOWN: 5,
  IDEMPOTENCY_CONFLICT: 6,
  RUN_FAILED: 7,
  INTERRUPTED: 130,
});

export class CliError extends Error {
  constructor(message, options = {}) {
    super(message, options.cause ? { cause: options.cause } : undefined);
    this.name = "CliError";
    this.code = options.code ?? "ERROR";
    this.exitCode = options.exitCode ?? ExitCode.API;
    this.details = options.details;
    this.status = options.status;
  }
}

export function usageError(message) {
  return new CliError(message, { code: "USAGE", exitCode: ExitCode.USAGE });
}

export function connectionError(message, cause) {
  return new CliError(message, {
    code: "CONNECTION",
    exitCode: ExitCode.CONNECTION,
    cause,
  });
}

export function apiError(message, options = {}) {
  return new CliError(message, { code: "API", ...options, exitCode: options.exitCode ?? ExitCode.API });
}
