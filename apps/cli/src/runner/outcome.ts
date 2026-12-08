export type Outcome = { ok: true; value: unknown } | { ok: false; error: { code: string; message: string } };

export function success(value: unknown): Outcome {
  return { ok: true, value };
}

export function failure(code: string, message: string): Outcome {
  return { ok: false, error: { code, message } };
}
