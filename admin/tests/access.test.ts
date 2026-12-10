import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AdminAccessRoutes } from "../src/server/access/routes.js";
import { hashAdminPassword } from "../src/server/access/secrets.js";
import { AdminAccessService } from "../src/server/access/service.js";
import { AdminAccessStore } from "../src/server/access/store.js";
import { createAdminServer } from "../src/server/service.js";

const origin = "https://bot.example.test";
const rootPassword = "a local test password";
const staffPassword = "another local test password";
const discordId = "234567890123456789";
type Response = Awaited<ReturnType<typeof fetch>>;

describe("standalone dashboard access", () => {
  const disposers: (() => void | Promise<void>)[] = [];

  afterEach(async () => {
    for (const dispose of disposers.splice(0).reverse()) await dispose();
  });

  async function setup() {
    const database = new DatabaseSync(":memory:");
    disposers.push(() => {
      database.close();
    });
    const store = new AdminAccessStore(database);
    let time = Date.UTC(2026, 11, 10);
    store.provisionRoot("owner", await hashAdminPassword(rootPassword), discordId, time);
    const deliverCode = vi
      .fn<(userId: string, value: string) => Promise<void>>()
      .mockResolvedValue();
    const access = new AdminAccessService({
      store,
      mfaKey: "test-key-not-for-production-has-32-bytes",
      deliverCode,
      now: () => time,
    });
    const server = createAdminServer({
      access: new AdminAccessRoutes(access, origin),
      telemetry: {
        createHealth: () => Promise.reject(new Error("Bot is down")),
        refreshGuildRuntime: () => Promise.reject(new Error("Bot is down")),
        getUserDmQueues: () => [],
      },
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    disposers.push(
      () =>
        new Promise<void>((resolve, reject) =>
          server.close((error) => {
            if (error) reject(error);
            else resolve();
          }),
        ),
    );
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Missing test server address");
    const port = address.port;

    function request(
      path: string,
      options: {
        body?: unknown;
        method?: string;
        cookie?: string;
        origin?: string;
        token?: string;
      } = {},
    ) {
      const method = options.method ?? (options.body === undefined ? "GET" : "POST");
      return fetch(`http://127.0.0.1:${String(port)}/admin/api/${path}`, {
        method,
        headers: {
          ...(method === "POST" ? { origin: options.origin ?? origin } : {}),
          ...(options.body === undefined ? {} : { "content-type": "application/json" }),
          ...(options.cookie ? { cookie: options.cookie } : {}),
          ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      });
    }

    async function signInRoot() {
      const login = await request("auth/sign-in", {
        body: { username: "owner", password: rootPassword },
      });
      const challenge = cookieFrom(login, "__Host-fullparty-challenge");
      const code = deliverCode.mock.lastCall?.[1];
      if (!code) throw new Error("Missing verification code");
      const verification = await request("auth/verify", {
        cookie: challenge,
        body: { code },
      });
      return cookieFrom(verification, "__Host-fullparty-admin");
    }

    return {
      request,
      store,
      deliverCode,
      signInRoot,
      advance: (amount: number) => {
        time += amount;
      },
    };
  }

  it("requires both factors and never returns a reusable token to the browser", async () => {
    const { request, deliverCode } = await setup();
    expect((await request("metrics", { token: "old-admin-token" })).status).toBe(401);
    const login = await request("auth/sign-in", {
      body: { username: "owner", password: rootPassword },
    });
    expect(await login.json()).toEqual({ data: { status: "mfa_required" } });
    expect(login.headers.getSetCookie()).toHaveLength(1);
    const challenge = cookieFrom(login, "__Host-fullparty-challenge");
    const code = deliverCode.mock.lastCall?.[1];
    expect(deliverCode).toHaveBeenCalledExactlyOnceWith(
      discordId,
      expect.stringMatching(/^\d{8}$/u),
    );
    expect((await request("auth/session", { cookie: challenge })).status).toBe(401);
    expect((await request("auth/verify", { body: { code } })).status).toBe(401);
    const verification = await request("auth/verify", {
      body: { code },
      cookie: challenge,
    });
    expect(verification.status).toBe(200);
    expect(verification.headers.get("set-cookie")).toContain(
      "HttpOnly; SameSite=Strict; Secure",
    );
    expect(await verification.json()).toMatchObject({
      data: { account: { role: "root" } },
    });
    const session = cookieFrom(verification, "__Host-fullparty-admin");
    expect((await request("auth/session", { cookie: session })).status).toBe(200);
    expect(
      (await request("auth/verify", { body: { code }, cookie: challenge })).status,
    ).toBe(401);
    expect(
      (
        await request("auth/sign-out", {
          method: "POST",
          cookie: session,
          origin: "https://other.example.test",
        })
      ).status,
    ).toBe(403);
    expect(
      (await request("auth/sign-out", { method: "POST", cookie: session })).status,
    ).toBe(200);
    expect((await request("auth/session", { cookie: session })).status).toBe(401);
  });

  it("bounds MFA attempts and cannot verify an expired challenge", async () => {
    const { request, deliverCode, advance } = await setup();
    const login = () =>
      request("auth/sign-in", { body: { username: "owner", password: rootPassword } });
    const first = cookieFrom(await login(), "__Host-fullparty-challenge");
    const code = deliverCode.mock.lastCall?.[1];
    const wrong = code === "00000000" ? "99999999" : "00000000";
    for (let index = 0; index < 5; index++) {
      expect(
        (await request("auth/verify", { body: { code: wrong }, cookie: first })).status,
      ).toBe(401);
    }
    expect((await request("auth/verify", { body: { code }, cookie: first })).status).toBe(
      401,
    );
    advance(30_001);
    const next = cookieFrom(await login(), "__Host-fullparty-challenge");
    advance(300_001);
    expect(
      (
        await request("auth/verify", {
          body: { code: deliverCode.mock.lastCall?.[1] },
          cookie: next,
        })
      ).status,
    ).toBe(401);
  });

  it("enrolls staff once and revokes their access when reset or disabled", async () => {
    const { request, signInRoot } = await setup();
    const root = await signInRoot();
    const invite = await request("accounts", {
      cookie: root,
      body: { username: "helper" },
    });
    expect(invite.status).toBe(201);
    const inviteBody: unknown = await invite.json();
    const {
      data: { id, enrollment },
    } = z
      .object({ data: z.object({ id: z.uuid(), enrollment: z.string() }) })
      .parse(inviteBody);
    const body = { enrollment, password: staffPassword };
    expect((await request("auth/enroll", { body })).status).toBe(200);
    expect((await request("auth/enroll", { body })).status).toBe(400);
    const loginStaff = () =>
      request("auth/sign-in", { body: { username: "helper", password: staffPassword } });
    const staff = cookieFrom(await loginStaff(), "__Host-fullparty-admin");
    expect((await request("accounts", { cookie: staff })).status).toBe(403);
    expect(
      (await request(`accounts/${id}/disable`, { method: "POST", cookie: staff })).status,
    ).toBe(403);
    const reset = await request(`accounts/${id}/reset`, { method: "POST", cookie: root });
    expect(reset.status).toBe(200);
    expect((await request("auth/session", { cookie: staff })).status).toBe(401);
    expect((await loginStaff()).status).toBe(401);
    expect(
      (await request(`accounts/${id}/disable`, { method: "POST", cookie: root })).status,
    ).toBe(200);
    const resetBody: unknown = await reset.json();
    const replacement = (resetBody as { data: { enrollment: string } }).data.enrollment;
    expect(
      (
        await request("auth/enroll", {
          body: { enrollment: replacement, password: staffPassword },
        })
      ).status,
    ).toBe(400);
    expect((await request("auth/session", { cookie: root })).status).toBe(200);
  });
});

function cookieFrom(response: Response, name: string): string {
  const cookie = response.headers
    .getSetCookie()
    .find((entry) => entry.startsWith(`${name}=`));
  const value = cookie?.split(";")[0];
  if (!value) throw new Error(`Missing ${name} cookie (HTTP ${String(response.status)})`);
  return value;
}
