import { AdminHttpError } from "../http.js";
import { hashAdminPassword, newAdminCode, verifyAdminPassword } from "./secrets.js";
import type { AdminAccessStore } from "./store.js";

type AdminAccessOptions = {
  store: AdminAccessStore;
  mfaKey: string;
  deliverCode(discordId: string, code: string): Promise<void>;
  now?: () => number;
};

const limitWindow = 60_000;

export class AdminAccessService {
  private readonly now: () => number;
  private readonly requests = new Map<string, { startedAt: number; count: number }>();
  private inFlightPasswords = 0;
  private lastMfaSentAt: number | undefined;

  public constructor(private readonly options: AdminAccessOptions) {
    if (Buffer.byteLength(options.mfaKey) < 32)
      throw new Error("Admin MFA key must be at least 32 bytes.");
    this.now = options.now ?? Date.now;
  }

  public get store(): AdminAccessStore {
    return this.options.store;
  }

  public async signIn(username: string, password: string) {
    this.consumeAttempt("global", 60);
    this.consumeAttempt(`account:${username}`, 10);
    const credentials = this.store.findCredentials(username);
    const match = await this.withPasswordSlot(() =>
      verifyAdminPassword(
        password,
        credentials?.account.state === "active" ? credentials.passwordHash : null,
      ),
    );
    const current = this.store.findCredentials(username);
    if (
      !match ||
      !credentials ||
      current?.account.state !== "active" ||
      credentials.passwordHash !== current.passwordHash
    ) {
      throw new AdminHttpError(
        401,
        "invalid_credentials",
        "Username or password is incorrect.",
      );
    }
    const { account } = current;
    const now = this.now();
    if (account.role === "staff") {
      this.store.audit(account.id, "session.sign_in", account.id, "success", now);
      return {
        status: "authenticated",
        account,
        secret: this.store.issueSession(account.id, null, now),
      } as const;
    }
    if (!account.discordId) {
      throw new AdminHttpError(
        503,
        "mfa_unavailable",
        "Root Discord verification is not configured.",
      );
    }
    if (this.lastMfaSentAt !== undefined && now - this.lastMfaSentAt < 30_000) {
      throw new AdminHttpError(
        429,
        "mfa_rate_limited",
        "Wait before requesting another Discord code.",
      );
    }
    this.lastMfaSentAt = now;
    const code = newAdminCode();
    const challenge = this.store.beginMfa(account.id, code, this.options.mfaKey, now);
    try {
      await this.options.deliverCode(account.discordId, code);
    } catch {
      this.store.discardMfa(challenge);
      this.store.audit(
        account.id,
        "session.mfa_delivery",
        account.id,
        "failed",
        this.now(),
      );
      throw new AdminHttpError(
        503,
        "mfa_unavailable",
        "Discord verification could not be delivered. Try again when the bot is online.",
      );
    }
    return { status: "mfa_required", challenge } as const;
  }

  public verifyMfa(challenge: string, code: string) {
    const result = this.store.completeMfa(
      challenge,
      this.options.mfaKey,
      code,
      this.now(),
    );
    if (!result) {
      throw new AdminHttpError(
        401,
        "mfa_invalid",
        "The code or sign-in attempt is no longer valid.",
      );
    }
    return result;
  }

  public async enroll(enrollment: string, password: string): Promise<void> {
    this.consumeAttempt("enrollment", 30);
    if (!this.store.hasEnrollment(enrollment, this.now())) {
      throw new AdminHttpError(
        400,
        "enrollment_invalid",
        "The enrollment code is invalid or expired.",
      );
    }
    const hash = await this.withPasswordSlot(() => hashAdminPassword(password));
    if (!this.store.activateStaff(enrollment, hash, this.now())) {
      throw new AdminHttpError(
        400,
        "enrollment_invalid",
        "The enrollment code is invalid or expired.",
      );
    }
  }

  public getTime(): number {
    return this.now();
  }

  private async withPasswordSlot<T>(work: () => Promise<T>): Promise<T> {
    if (this.inFlightPasswords >= 4) {
      throw new AdminHttpError(
        429,
        "sign_in_busy",
        "Too many sign-in requests. Try again shortly.",
      );
    }
    this.inFlightPasswords++;
    try {
      return await work();
    } finally {
      this.inFlightPasswords--;
    }
  }

  private consumeAttempt(key: string, limit: number): void {
    const now = this.now();
    for (const [name, bucket] of this.requests) {
      if (now - bucket.startedAt >= limitWindow) this.requests.delete(name);
    }
    const bucket = this.requests.get(key) ?? { startedAt: now, count: 0 };
    if (bucket.count >= limit) {
      throw new AdminHttpError(
        429,
        "too_many_requests",
        "Too many requests. Try again shortly.",
      );
    }
    bucket.count++;
    this.requests.set(key, bucket);
  }
}
