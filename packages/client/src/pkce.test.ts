import { expect, test } from 'bun:test';
import { PkceChallenge, PkceVerifier } from '@hector/protocol';
import { challengeFor, createPkce, randomVerifier } from './pkce';

test('challengeFor matches the RFC 7636 appendix B vector', async () => {
  const challenge = await challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk');
  expect(challenge).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

test('randomVerifier is a 43-char base64url string the protocol accepts', () => {
  const verifier = randomVerifier();
  expect(verifier).toHaveLength(43);
  expect(PkceVerifier.safeParse(verifier).success).toBe(true);
  expect(randomVerifier()).not.toBe(verifier);
});

test('createPkce pairs a verifier with its S256 challenge', async () => {
  const { verifier, challenge } = await createPkce();
  expect(PkceChallenge.safeParse(challenge).success).toBe(true);
  expect(challenge).toBe(await challengeFor(verifier));
});
