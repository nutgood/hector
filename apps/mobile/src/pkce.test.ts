import { expect, test } from 'bun:test';
import { PkceChallenge, PkceVerifier } from '@hector/protocol';
import { challengeFor, createPkce, randomVerifier } from './pkce';

test('challengeFor matches the RFC 7636 appendix B vector', async () => {
  const challenge = await challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk');
  expect(challenge).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

test('randomVerifier fits the protocol schema', () => {
  for (let round = 0; round < 25; round += 1) {
    expect(PkceVerifier.safeParse(randomVerifier()).success).toBe(true);
  }
});

test('createPkce pairs a verifier with its challenge', async () => {
  const pkce = await createPkce();
  expect(PkceVerifier.safeParse(pkce.verifier).success).toBe(true);
  expect(PkceChallenge.safeParse(pkce.challenge).success).toBe(true);
  expect(await challengeFor(pkce.verifier)).toBe(pkce.challenge);
});
