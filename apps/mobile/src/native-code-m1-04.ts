export type NativeCodeRequest = {
  challenge: string;
  redirect: 'hector://auth';
};

export type NativeCodeResponse = {
  code: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export const NativeCodeResponseSchema = {
  safeParse(value: unknown): { success: true; data: NativeCodeResponse } | { success: false } {
    if (isRecord(value) && typeof value.code === 'string') {
      return { success: true, data: { code: value.code } };
    }
    return { success: false };
  },
};
