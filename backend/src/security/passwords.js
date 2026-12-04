import { randomBytes } from 'node:crypto';
import { verify as verifyArgon } from 'argon2';
import bcrypt from 'bcrypt';

export const hashPassword = (password) =>
  bcrypt.hash(password, 12);

let fallbackHash;

export async function checkPassword(password, passwordHash) {
  if (!passwordHash) {
    fallbackHash ??= hashPassword(randomBytes(32).toString('base64url'));
    await bcrypt.compare(password, await fallbackHash);
    return false;
  }
  if (passwordHash.startsWith('$argon2')) {
    return verifyArgon(passwordHash, password);
  }
  return bcrypt.compare(password, passwordHash);
}
