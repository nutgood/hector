import type { Logger } from '@hector/core';

export interface AuthContext {
  userId: string;
  role: 'admin' | 'member';
  deviceId: string;
  via: 'bearer' | 'cookie';
}

export type UserContext = Pick<AuthContext, 'userId' | 'role'>;

export type AppEnv = {
  Variables: {
    requestId: string;
    clientIp: string;
    logger: Logger;
    auth: AuthContext | undefined;
  };
};
