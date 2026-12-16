// Phase G2: OAuth 2.1 for the hosted MCP server (authorization code with PKCE, dynamic client registration). An admin
// approves a client in the dashboard (/connect); the access token is an ordinary API key that expires, so it shows up on
// the API keys page and is revoked there.
// A client id is the client's name and redirect addresses signed by this server, so registering stores nothing.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { prisma } from "@workforce/database";
import { API_SCOPES, approveOAuthSchema, OAUTH_TOKEN_DAYS, type OAuthClientInfo } from "@workforce/shared";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { guards, httpError, type Authenticate } from "./auth.ts";
import { hashKey, newKey } from "./public/keys.ts";
import type { Counter } from "./shared.ts";

const CODE_MS = 5 * 60_000;
const REGISTRATIONS_PER_HOUR = 30;
/** Desktop editors that take the answer on their own address. */
const APP_SCHEMES = ["cursor:", "vscode:", "vscode-insiders:"];

/** https, an editor's own scheme, or http on this machine. Never javascript:, data: and the like. */
export function redirectAllowed(uri: string) {
  if (!URL.canParse(uri)) return false;
  const url = new URL(uri);
  if (url.hash || url.username || url.password) return false;
  return url.protocol === "https:" || APP_SCHEMES.includes(url.protocol) || (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
}

const registration = z.object({
  client_name: z.string().trim().min(1).max(80).default("MCP client"),
  redirect_uris: z.array(z.string().max(500)).min(1).max(5),
});
const tokenRequest = z.object({
  grant_type: z.literal("authorization_code"),
  code: z.string().min(1).max(200),
  client_id: z.string().min(1).max(5000),
  redirect_uri: z.string().min(1).max(500),
  code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
});

export function oauthRoutes(app: FastifyInstance, authenticate: Authenticate, deps: { secret: string | null; publicUrl: string | null; dashboardOrigin: string; count: Counter }) {
  const { admin, inWorkspace } = guards(authenticate);
  const { publicUrl } = deps;
  const dashboard = deps.dashboardOrigin.replace(/\/+$/, "");
  const needSecret = () => {
    if (!deps.secret) throw httpError(503, "AI_CREDENTIALS_KEY is not set on the server, so apps cannot be connected");
    return deps.secret;
  };
  const sign = (payload: string) => createHmac("sha256", needSecret()).update(`oauth-client:${payload}`).digest();

  const clientIdOf = (client: { name: string; redirectUris: string[] }) => {
    const payload = Buffer.from(JSON.stringify(client)).toString("base64url");
    return `${payload}.${sign(payload).toString("base64url")}`;
  };
  /** The client an id names, or a 400 when this server did not sign it. */
  const clientOf = (clientId: string) => {
    const [payload = "", signature = ""] = clientId.split(".");
    const given = Buffer.from(signature, "base64url");
    const want = sign(payload);
    if (given.length !== want.length || !timingSafeEqual(given, want)) throw httpError(400, "Unknown app: connect it again from the app");
    return JSON.parse(Buffer.from(payload, "base64url").toString()) as { name: string; redirectUris: string[] };
  };
  const checked = (clientId: string, redirectUri: string) => {
    const client = clientOf(clientId);
    if (!client.redirectUris.includes(redirectUri)) throw httpError(400, "This app did not register that return address");
    return client;
  };

  const needUrl = () => {
    if (!publicUrl) throw httpError(404, "PUBLIC_URL is not set on this server");
    return publicUrl;
  };
  const resource = async () => ({ resource: `${needUrl()}/mcp`, authorization_servers: [needUrl()], scopes_supported: API_SCOPES, bearer_methods_supported: ["header"] });
  app.get("/.well-known/oauth-protected-resource", resource);
  app.get("/.well-known/oauth-protected-resource/mcp", resource);
  app.get("/.well-known/oauth-authorization-server", async () => ({
    issuer: needUrl(),
    authorization_endpoint: `${dashboard}/connect`,
    token_endpoint: `${needUrl()}/oauth/token`,
    registration_endpoint: `${needUrl()}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: API_SCOPES,
  }));

  const oauthError = (reply: FastifyReply, error: string, description: string) => reply.code(400).header("cache-control", "no-store").send({ error, error_description: description });

  app.post("/oauth/register", async (req, reply) => {
    const { count } = await deps.count(`oauth-register:${req.ip}`, 3_600_000);
    if (count > REGISTRATIONS_PER_HOUR) throw httpError(429, "Too many registrations. Try again later.");
    const body = registration.safeParse(req.body);
    if (!body.success) return oauthError(reply, "invalid_client_metadata", "Send client_name and one to five redirect_uris");
    const { client_name, redirect_uris } = body.data;
    if (!redirect_uris.every(redirectAllowed)) return oauthError(reply, "invalid_redirect_uri", "Redirect addresses must use https, or http on localhost");
    return reply.code(201).send({
      client_id: clientIdOf({ name: client_name, redirectUris: redirect_uris }),
      client_name,
      redirect_uris,
      grant_types: ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    });
  });

  // ---- The dashboard's approval page ----

  app.get("/oauth/client", async (req): Promise<OAuthClientInfo> => {
    admin(req);
    const { clientId, redirectUri } = z.object({ clientId: z.string().max(5000), redirectUri: z.string().max(500) }).parse(req.query);
    return { name: checked(clientId, redirectUri).name };
  });

  app.post("/oauth/approve", async (req): Promise<{ redirectTo: string }> => {
    const auth = admin(req);
    const body = approveOAuthSchema.parse(req.body);
    const client = checked(body.clientId, body.redirectUri);
    const { workspaceId } = await inWorkspace(auth, body.workspaceId);
    const code = randomBytes(32).toString("base64url");
    await prisma.oAuthCode.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    await prisma.oAuthCode.create({
      data: {
        hash: hashKey(code),
        organizationId: auth.organizationId,
        workspaceId,
        clientId: hashKey(body.clientId),
        clientName: client.name,
        redirectUri: body.redirectUri,
        codeChallenge: body.codeChallenge,
        scopes: [...new Set(body.scopes)],
        createdBy: auth.userId,
        expiresAt: new Date(Date.now() + CODE_MS),
      },
    });
    const to = new URL(body.redirectUri);
    to.searchParams.set("code", code);
    if (body.state !== undefined) to.searchParams.set("state", body.state);
    return { redirectTo: to.href };
  });

  // ---- Code -> access token ----

  void app.register(async (form) => {
    form.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => done(null, Object.fromEntries(new URLSearchParams(body as string))));
    form.post("/oauth/token", async (req, reply) => {
      const body = tokenRequest.safeParse(req.body);
      if (!body.success) {
        const grant = (req.body as { grant_type?: unknown } | null)?.grant_type;
        return grant === "authorization_code"
          ? oauthError(reply, "invalid_request", "code, client_id, redirect_uri and code_verifier are required")
          : oauthError(reply, "unsupported_grant_type", "Use authorization_code");
      }
      const { code, client_id, redirect_uri, code_verifier } = body.data;
      // Deleting claims the code: two requests at once cannot both get a token, and a wrong guess burns it.
      const row = await prisma.oAuthCode.delete({ where: { hash: hashKey(code) } }).catch((err: unknown) => {
        if ((err as { code?: string }).code === "P2025") return null;
        throw err;
      });
      const challenge = createHash("sha256").update(code_verifier).digest("base64url");
      if (!row || row.expiresAt <= new Date() || row.clientId !== hashKey(client_id) || row.redirectUri !== redirect_uri || row.codeChallenge !== challenge)
        return oauthError(reply, "invalid_grant", "The code is wrong, used or expired");
      const { prefix, hash, secret } = newKey();
      const { organizationId, workspaceId, scopes, createdBy } = row;
      await prisma.$transaction(async (tx) => {
        const key = await tx.apiKey.create({
          data: { organizationId, workspaceId, name: row.clientName, scopes, prefix, hash, createdBy, expiresAt: new Date(Date.now() + OAUTH_TOKEN_DAYS * 86_400_000) },
        });
        await tx.developerAuditLog.create({ data: { organizationId, actorId: createdBy, action: "api_key.create", targetId: key.id, detail: { name: key.name, workspaceId, scopes, via: "oauth" } } });
      });
      return reply
        .header("cache-control", "no-store")
        .send({ access_token: secret, token_type: "Bearer", expires_in: OAUTH_TOKEN_DAYS * 86_400, scope: scopes.join(" ") });
    });
  });
}
