#!/usr/bin/env node
/**
 * One-time Google Drive setup for the phone "Add item" photos (edge function inventory-photos).
 * The owner runs it in their own terminal and signs in as the shop Google account.
 *
 *   node scripts/drive-photos-setup.mjs --sa <service-account-email> [--root-name "Bindals Inventory Photos"] [--dry-run]
 *
 * 1. Reads GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET from the environment (or asks).
 * 2. Opens Google consent (scope drive.file, offline) with a loopback redirect on 127.0.0.1.
 * 3. Finds or creates the root folder in My Drive and shares it with the service account (writer),
 *    so mockup-generator can read every product folder under it.
 * 4. `supabase secrets set --env-file` with GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET,
 *    GOOGLE_DRIVE_REFRESH_TOKEN, DRIVE_PHOTOS_ROOT_ID. The env file lives in a private temp
 *    directory (0600) and is deleted afterwards. --dry-run skips this step.
 *
 * Never prints the client secret or the refresh token. Guide: docs/mobile-add-item.md
 */
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const SCOPE = "https://www.googleapis.com/auth/drive.file";
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const CONSENT_TIMEOUT_MS = 5 * 60 * 1000;
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SA_EMAIL_RE = /^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/;

function fail(message) {
  console.error(`Error: ${message}`);
  process.exit(1);
}

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) => rl.question(question, (answer) => {
    rl.close();
    resolve(answer.trim());
  }));
}

/** Reads a value from the terminal without echoing it. */
function askHidden(question) {
  const { stdin, stderr } = process;
  if (!stdin.isTTY) fail("needs an interactive terminal to type the client secret (or set GOOGLE_OAUTH_CLIENT_SECRET)");
  return new Promise((resolve) => {
    let value = "";
    stderr.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n" || ch === "\u0003") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.removeListener("data", onData);
          stderr.write("\n");
          if (ch === "\u0003") fail("cancelled");
          return resolve(value.trim());
        }
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

/** Google's error text from a failed response; never includes what we sent. */
async function googleError(res, what) {
  const text = await res.text();
  let message = text.slice(0, 300);
  try {
    const body = JSON.parse(text);
    if (typeof body?.error?.message === "string") message = body.error.message;
    else if (typeof body?.error_description === "string") message = `${body.error}: ${body.error_description}`;
    else if (typeof body?.error === "string") message = body.error;
  } catch {
    // not JSON: keep the raw text
  }
  return new Error(`${what} failed (${res.status}): ${message}`);
}

/** Waits for Google to redirect back with ?code=...; resolves {code, redirectUri}. */
function consent(clientId, codeChallenge, state) {
  return new Promise((resolve, reject) => {
    let redirectUri = "";
    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", redirectUri);
      if (url.pathname !== "/") {
        res.writeHead(404).end();
        return;
      }
      const finish = (status, text, outcome) => {
        res.writeHead(status, { "content-type": "text/plain; charset=utf-8" }).end(text);
        clearTimeout(timer);
        server.close();
        outcome();
      };
      if (url.searchParams.get("state") !== state) {
        return finish(400, "State mismatch. Run the setup script again.", () => reject(new Error("OAuth state mismatch")));
      }
      const error = url.searchParams.get("error");
      if (error) return finish(400, `Google said: ${error}. You can close this tab.`, () => reject(new Error(`consent refused: ${error}`)));
      const code = url.searchParams.get("code");
      if (!code) return finish(400, "No code received.", () => reject(new Error("no authorization code")));
      finish(200, "Done. You can close this tab and go back to the terminal.", () => resolve({ code, redirectUri }));
    });
    const timer = setTimeout(() => {
      server.close();
      reject(new Error("no answer from Google within 5 minutes"));
    }, CONSENT_TIMEOUT_MS);
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      redirectUri = `http://127.0.0.1:${server.address().port}`;
      const url = `${AUTH_URL}?${new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: SCOPE,
        access_type: "offline",
        prompt: "consent",
        state,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
      })}`;
      console.log("\nOpen this link and sign in as the shop Google account:\n");
      console.log(url + "\n");
      const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
      const child = spawn(opener, [url], { stdio: "ignore", detached: true });
      child.on("error", () => console.log("(Could not open the browser: copy the link above.)"));
      child.unref();
    });
  });
}

async function exchangeCode({ clientId, clientSecret, code, redirectUri, codeVerifier }) {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
    }),
  });
  if (!res.ok) throw await googleError(res, "Token exchange");
  const body = await res.json();
  if (!body.refresh_token) {
    throw new Error(
      "Google returned no refresh token. Remove this app at https://myaccount.google.com/permissions and run again.",
    );
  }
  return { accessToken: body.access_token, refreshToken: body.refresh_token };
}

async function drive(accessToken, url, init, what) {
  const res = await fetch(url, {
    ...init,
    headers: { ...(init.headers ?? {}), authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw await googleError(res, what);
  return res.json();
}

/** drive.file only sees folders this app created, so a re-run reuses its own earlier root. */
async function findOrCreateRoot(accessToken, name) {
  const escaped = name.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const q = `name = '${escaped}' and mimeType = '${FOLDER_MIME}' and 'root' in parents and trashed = false`;
  const list = await drive(
    accessToken,
    `${DRIVE_FILES_URL}?${new URLSearchParams({ q, fields: "files(id)", pageSize: "10" })}`,
    { method: "GET" },
    "Root folder lookup",
  );
  if (list.files?.length) return { id: list.files[0].id, created: false };
  const created = await drive(
    accessToken,
    `${DRIVE_FILES_URL}?fields=id`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, mimeType: FOLDER_MIME }),
    },
    "Root folder create",
  );
  return { id: created.id, created: true };
}

async function shareWithServiceAccount(accessToken, folderId, email) {
  await drive(
    accessToken,
    `${DRIVE_FILES_URL}/${encodeURIComponent(folderId)}/permissions?sendNotificationEmail=false&supportsAllDrives=true`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "user", role: "writer", emailAddress: email }),
    },
    "Share with service account",
  );
}

function setSecrets(secrets) {
  for (const [name, value] of Object.entries(secrets)) {
    if (!value || /\s/.test(value)) throw new Error(`${name} is empty or contains whitespace`);
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "drive-setup-"));
  try {
    fs.chmodSync(dir, 0o700);
    const file = path.join(dir, "secrets.env");
    const text = Object.entries(secrets).map(([k, v]) => `${k}=${v}`).join("\n") + "\n";
    fs.writeFileSync(file, text, { mode: 0o600 });
    const r = spawnSync("supabase", ["secrets", "set", "--env-file", file], { cwd: REPO_ROOT, stdio: "inherit" });
    if (r.error) throw new Error(`could not run supabase: ${r.error.message}`);
    if (r.status !== 0) throw new Error(`supabase secrets set exited with ${r.status}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      sa: { type: "string" },
      "root-name": { type: "string", default: "Bindals Inventory Photos" },
      "dry-run": { type: "boolean", default: false },
    },
  });
  const sa = values.sa?.trim().toLowerCase();
  if (!sa || !SA_EMAIL_RE.test(sa)) fail("--sa <service-account-email> is required (…@….iam.gserviceaccount.com)");
  const rootName = values["root-name"].trim();
  if (!rootName) fail("--root-name must not be empty");

  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID?.trim() || (await ask("OAuth client ID: "));
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() || (await askHidden("OAuth client secret (hidden): "));
  if (!clientId || !clientSecret) fail("client ID and secret are required");

  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier).digest("base64url");
  const state = crypto.randomBytes(16).toString("hex");

  const { code, redirectUri } = await consent(clientId, codeChallenge, state);
  const { accessToken, refreshToken } = await exchangeCode({ clientId, clientSecret, code, redirectUri, codeVerifier });
  console.log("Signed in. Got a refresh token (not shown).");

  const root = await findOrCreateRoot(accessToken, rootName);
  console.log(`${root.created ? "Created" : "Reusing"} folder "${rootName}".`);
  await shareWithServiceAccount(accessToken, root.id, sa);
  console.log(`Shared it with ${sa} (writer).`);

  const secrets = {
    GOOGLE_OAUTH_CLIENT_ID: clientId,
    GOOGLE_OAUTH_CLIENT_SECRET: clientSecret,
    GOOGLE_DRIVE_REFRESH_TOKEN: refreshToken,
    DRIVE_PHOTOS_ROOT_ID: root.id,
  };
  if (values["dry-run"]) {
    console.log(`Dry run: would set Supabase secrets ${Object.keys(secrets).join(", ")}.`);
  } else {
    setSecrets(secrets);
    console.log(`Set Supabase secrets ${Object.keys(secrets).join(", ")}.`);
  }
  console.log(`\nRoot folder: https://drive.google.com/drive/folders/${root.id}`);
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)));
