import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  scrypt,
  timingSafeEqual,
} from "node:crypto";

const scryptOptions = { N: 32_768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, scryptOptions, (error, value) => {
      if (error) reject(error);
      else resolve(value);
    });
  });
}

export async function hashAdminPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await derive(password, salt);
  return `${salt.toString("hex")}:${hash.toString("hex")}`;
}

export async function verifyAdminPassword(
  password: string,
  storedHash: string | null,
): Promise<boolean> {
  // Absent, disabled and pending accounts still do the same expensive work.
  const [saltHex = "", hashHex = ""] = (storedHash ?? "").split(":");
  const salt = /^[a-f0-9]{32}$/u.test(saltHex)
    ? Buffer.from(saltHex, "hex")
    : Buffer.alloc(16);
  const expected = Buffer.from(hashHex, "hex");
  const candidate = await derive(password, salt);
  return expected.length === candidate.length && timingSafeEqual(expected, candidate);
}

export function newAdminSecret(): string {
  return randomBytes(32).toString("base64url");
}

export function digestAdminSecret(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function newAdminCode(): string {
  return String(randomInt(100_000_000)).padStart(8, "0");
}

export function digestAdminCode(
  key: string,
  challengeDigest: string,
  code: string,
): Buffer {
  return createHmac("sha256", key)
    .update(challengeDigest)
    .update(":")
    .update(code)
    .digest();
}
