import { generateVAPIDKeys } from 'web-push';

export interface PushCommandIo {
  out: (line: string) => void;
  err: (line: string) => void;
}

const usage = 'usage: hector-server push vapid-keys';

export function runPushCommand(argv: string[], io: PushCommandIo): number {
  if (argv.length !== 1 || argv[0] !== 'vapid-keys') {
    io.err(usage);
    return 2;
  }
  const keys = generateVAPIDKeys();
  io.out(`HECTOR_VAPID_PUBLIC_KEY=${keys.publicKey}`);
  io.out(`HECTOR_VAPID_PRIVATE_KEY=${keys.privateKey}`);
  return 0;
}
