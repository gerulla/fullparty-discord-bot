import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { adminUsernameSchema, newAdminPasswordSchema } from "../../shared/accounts.js";
import { AdminHttpError, readAdminJson, writeAdminJson } from "../http.js";
import type { AdminAccessService } from "./service.js";
import type { AdminPrincipal } from "./store.js";

const secretSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);
const credentialsSchema = z.object({
  username: adminUsernameSchema,
  password: z.string().min(1).max(256),
});

export class AdminAccessRoutes {
  private readonly secure: boolean;
  private readonly sessionCookie: string;
  private readonly challengeCookie: string;

  public constructor(
    private readonly access: AdminAccessService,
    private readonly origin: string,
  ) {
    const url = new URL(origin);
    this.secure = url.protocol === "https:";
    if (
      url.origin !== origin ||
      (!this.secure &&
        !(
          url.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
        ))
    ) {
      throw new Error("Admin origin must be an HTTPS origin or an HTTP loopback origin.");
    }
    this.sessionCookie = this.secure ? "__Host-fullparty-admin" : "fullparty-admin";
    this.challengeCookie = this.secure
      ? "__Host-fullparty-challenge"
      : "fullparty-challenge";
  }

  public verifyOrigin(request: IncomingMessage): void {
    if (
      request.method !== "GET" &&
      request.method !== "HEAD" &&
      (request.headers.origin !== this.origin ||
        request.headers["sec-fetch-site"] === "cross-site")
    ) {
      throw new AdminHttpError(
        403,
        "invalid_origin",
        "Open the dashboard directly to perform this action.",
      );
    }
  }

  public principal(request: IncomingMessage): AdminPrincipal {
    const secret = readCookie(request, this.sessionCookie);
    const principal =
      secret && this.access.store.readSession(secret, this.access.getTime());
    if (!principal) {
      throw new AdminHttpError(401, "sign_in_required", "Sign in to continue.");
    }
    return principal;
  }

  public async handle(
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
  ): Promise<boolean> {
    const handled = ["/admin/api/auth/", "/admin/api/accounts", "/admin/api/audit"].some(
      (prefix) => url.pathname.startsWith(prefix),
    );
    if (!handled) return false;
    this.verifyOrigin(request);
    const route = `${request.method ?? ""} ${url.pathname}`;
    switch (route) {
      case "POST /admin/api/auth/sign-in": {
        const { username, password } = await readAdminJson(request, credentialsSchema);
        const result = await this.access.signIn(username, password);
        if (result.status === "mfa_required") {
          response.setHeader(
            "set-cookie",
            this.cookie(this.challengeCookie, result.challenge, 300),
          );
          writeAdminJson(response, 200, { data: { status: result.status } });
        } else {
          this.setSession(response, result.secret);
          writeAdminJson(response, 200, {
            data: { status: result.status, account: result.account },
          });
        }
        break;
      }
      case "POST /admin/api/auth/verify": {
        const challenge = readCookie(request, this.challengeCookie);
        if (!challenge)
          throw new AdminHttpError(401, "mfa_invalid", "Start a new sign-in attempt.");
        const { code } = await readAdminJson(
          request,
          z.object({ code: z.string().regex(/^\d{8}$/u) }),
        );
        const result = this.access.verifyMfa(challenge, code);
        this.setSession(response, result.secret);
        writeAdminJson(response, 200, {
          data: { status: "authenticated", account: result.account },
        });
        break;
      }
      case "POST /admin/api/auth/enroll": {
        const { enrollment, password } = await readAdminJson(
          request,
          z.object({
            enrollment: secretSchema,
            password: newAdminPasswordSchema,
          }),
        );
        await this.access.enroll(enrollment, password);
        writeAdminJson(response, 200, { data: { enrolled: true } });
        break;
      }
      case "POST /admin/api/auth/sign-out": {
        const session = readCookie(request, this.sessionCookie);
        const challenge = readCookie(request, this.challengeCookie);
        if (session) this.access.store.revokeSession(session);
        if (challenge) this.access.store.discardMfa(challenge);
        response.setHeader("set-cookie", [
          this.cookie(this.sessionCookie, "", 0),
          this.cookie(this.challengeCookie, "", 0),
        ]);
        writeAdminJson(response, 200, { data: { signedOut: true } });
        break;
      }
      case "GET /admin/api/auth/session":
        writeAdminJson(response, 200, { data: this.principal(request).account });
        break;
      case "GET /admin/api/accounts":
        this.requireRoot(this.principal(request), "account.list", "accounts");
        writeAdminJson(response, 200, { data: this.access.store.listAccounts() });
        break;
      case "POST /admin/api/accounts": {
        const { username } = await readAdminJson(
          request,
          z.object({ username: adminUsernameSchema }),
        );
        const principal = this.principal(request);
        this.requireRoot(principal, "account.invite", "accounts");
        if (this.access.store.findCredentials(username)) {
          throw new AdminHttpError(
            409,
            "account_exists",
            "This username is already in use.",
          );
        }
        writeAdminJson(response, 201, {
          data: this.access.store.inviteStaff(
            principal.account.id,
            username,
            this.access.getTime(),
          ),
        });
        break;
      }
      case "GET /admin/api/audit":
        this.principal(request);
        writeAdminJson(response, 200, { data: this.access.store.getAudit(100) });
        break;
      default: {
        const accountAction =
          /^POST \/admin\/api\/accounts\/([a-f\d-]{36})\/(disable|reset)$/u.exec(route);
        const [, id, action] = accountAction ?? [];
        if (!id || !action)
          throw new AdminHttpError(404, "not_found", "Route not found.");
        const principal = this.principal(request);
        this.requireRoot(principal, `account.${action}`, id);
        const now = this.access.getTime();
        const result =
          action === "disable"
            ? this.access.store.disableStaff(principal.account.id, id, now)
            : this.access.store.resetStaff(principal.account.id, id, now);
        if (!result)
          throw new AdminHttpError(404, "staff_not_found", "Staff account not found.");
        writeAdminJson(response, 200, {
          data: action === "disable" ? { disabled: true } : { enrollment: result },
        });
      }
    }
    return true;
  }

  private setSession(response: ServerResponse, secret: string): void {
    response.setHeader("set-cookie", [
      this.cookie(this.sessionCookie, secret, 43_200),
      this.cookie(this.challengeCookie, "", 0),
    ]);
  }

  private requireRoot(principal: AdminPrincipal, action: string, target: string): void {
    assertAdminRoot(principal, () => {
      this.access.store.audit(
        principal.account.id,
        action,
        target,
        "denied",
        this.access.getTime(),
      );
    });
  }

  private cookie(name: string, value: string, maxAge: number): string {
    return `${name}=${value}; Path=/; Max-Age=${String(maxAge)}; HttpOnly; SameSite=Strict${this.secure ? "; Secure" : ""}`;
  }
}

export function assertAdminRoot(principal: AdminPrincipal, onDenied?: () => void): void {
  if (principal.account.role !== "root" || principal.mfaAt === null) {
    onDenied?.();
    throw new AdminHttpError(
      403,
      "root_required",
      "This action requires the root account.",
    );
  }
}

function readCookie(request: IncomingMessage, name: string): string | undefined {
  const prefix = `${name}=`;
  const cookies =
    request.headers.cookie
      ?.split(";")
      .map((cookie) => cookie.trim())
      .filter((cookie) => cookie.startsWith(prefix)) ?? [];
  if (cookies.length !== 1) return;
  const result = secretSchema.safeParse(cookies[0]?.slice(prefix.length));
  return result.success ? result.data : undefined;
}
