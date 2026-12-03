import { randomBytes } from 'node:crypto';
import { argon2id, hash, verify } from 'argon2';

export const hashPassword = (password) =>
  hash(password, {
    type: argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });

let fallbackHash;

export async function checkPassword(password, passwordHash) {
  if (!passwordHash) {
    fallbackHash ??= hashPassword(randomBytes(32).toString('base64url'));
    await verify(await fallbackHash, password);
    return false;
  }
  return verify(passwordHash, password);
}
