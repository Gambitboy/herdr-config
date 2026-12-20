// Claude usage per account, from Anthropic's usage endpoint with each account's saved login.
// The status bar polls this and shares the result as shared("usage.accounts") for the Usage popup.
import { exec, home, appHome, readTextFile, window } from "herdr";
import { out } from "./linked.js";

// The accounts come from usage.json in the app's folder, one per machine (not in git):
// { "accounts": [{ "alias", "dir", "keychain" }] }. `dir` is the CLAUDE_CONFIG_DIR relative to home
// (null: the default ~/.claude); `keychain` is the login's Keychain entry, macOS only.
// Null when the file is missing or has no accounts: the Usage button then asks for setup.
export async function accounts() {
  const text = await readTextFile(`${appHome()}/usage.json`).catch(() => null);
  const list = (() => { try { return JSON.parse(text ?? "").accounts; } catch { return null; } })();
  return Array.isArray(list) && list.length ? list.filter((a) => a?.alias) : null;
}
export const configDir = (a) => `${home()}/${a.dir ?? ".claude"}`;

// Prints the access token's expiry and the login's (refresh token's) expiry (ms), then the usage JSON while the token is valid.
// An expired access token is first refreshed with the refresh token and the new login saved back. Tokens never go in argv.
// The login is the Keychain entry $2 on macOS, or the file $2 (<config dir>/.credentials.json) elsewhere.
const FETCH = `
if [ "$1" = keychain ]; then c=$(security find-generic-password -s "$2" -w 2>/dev/null) || exit 3
else c=$(cat "$2" 2>/dev/null) || exit 3; fi
e=$(printf %s "$c" | jq -r '.claudeAiOauth.expiresAt // 0')
if [ "$e" -le "$(( $(date +%s) * 1000 + 60000 ))" ]; then
  r=$(printf %s "$c" | jq -c '{grant_type: "refresh_token", refresh_token: .claudeAiOauth.refreshToken, client_id: "9d1c250a-e61b-44d9-88ed-5944d1962f5e"}' |
    curl -s -m 15 -H 'Content-Type: application/json' --data-binary @- https://platform.claude.com/v1/oauth/token)
  n=$(printf %s "$r" | jq -c --argjson c "$c" --argjson now "$(( $(date +%s) * 1000 ))" '
    select(.access_token) | $c | .claudeAiOauth += {accessToken: $r.access_token, expiresAt: ($now + $r.expires_in * 1000)}
    | if $r.refresh_token then .claudeAiOauth.refreshToken = $r.refresh_token else . end
    | if $r.refresh_token_expires_in then .claudeAiOauth.refreshTokenExpiresAt = ($now + $r.refresh_token_expires_in * 1000) else . end' --argjson r "$r" 2>/dev/null)
  if [ -n "$n" ]; then
    if [ "$1" = keychain ]; then
      a=$(security find-generic-password -s "$2" 2>/dev/null | sed -n 's/.*"acct"<blob>="\\(.*\\)"/\\1/p')
      printf 'add-generic-password -U -a "%s" -s "%s" -X %s\n' "$a" "$2" "$(printf %s "$n" | xxd -p | tr -d '\n')" | security -i >/dev/null 2>&1
    else (umask 077; printf %s "$n" > "$2.tmp" && mv "$2.tmp" "$2"); fi
    c=$n; e=$(printf %s "$c" | jq -r '.claudeAiOauth.expiresAt // 0')
  fi
fi
printf %s "$c" | jq -r '"\\(.claudeAiOauth.expiresAt // 0) \\(.claudeAiOauth.refreshTokenExpiresAt // 0)"'
[ "$e" -gt "$(( $(date +%s) * 1000 + 60000 ))" ] || exit 0
printf %s "$c" | jq -r '"Authorization: Bearer " + .claudeAiOauth.accessToken' |
  curl -s -m 15 -H @- -H 'anthropic-beta: oauth-2025-04-20' https://api.anthropic.com/api/oauth/usage`;

// "Team · Max 5x", "Ultra · Max 20x": the plan name, then the Max tier.
function plan(acct) {
  const name = acct.planDisplayName ?? (acct.organizationType === "claude_team" ? "Team" : null);
  const tier = /max_(\d+x)/.exec(acct.userRateLimitTier ?? acct.organizationRateLimitTier ?? "")?.[1];
  return [name, tier && `Max ${tier}`].filter(Boolean).join(" · ");
}

const limit = (l) => (l ? { pct: l.utilization ?? l.percent, resets: l.resets_at ? Date.parse(l.resets_at) : null } : null);

// One account: { alias, email, plan, loginUntil, expired, at, five, week, fable }; loginUntil is when it must log in again (ms); five/week/fable are { pct, resets } or null.
// An expired login keeps the numbers from `before` (the last fetch).
async function account(a, before) {
  const file = a.dir ? `${configDir(a)}/.claude.json` : `${home()}/.claude.json`;
  const info = JSON.parse((await out("jq", ["-c", ".oauthAccount // {}", file])) || "{}");
  const login = window()?.platform === "macos" ? ["keychain", a.keychain] : ["file", `${configDir(a)}/.credentials.json`];
  const r = await exec("sh", ["-c", FETCH, "sh", ...login]).catch(() => null);
  const [head, ...body] = (r?.stdout ?? "").split("\n");
  const [expiry, loginUntil] = (head ?? "").split(" ").map(Number);
  const base = { alias: a.alias, dir: a.dir ? configDir(a) : null, email: info.emailAddress ?? null, plan: plan(info), loginUntil: loginUntil || null };
  const json = (() => { try { return JSON.parse(body.join("\n")); } catch { return null; } })();
  if (!json?.seven_day) {
    const expired = r?.code === 3 || Number(expiry) < Date.now() + 60000;
    return { ...before, ...base, expired, error: expired ? null : "Couldn't reach Anthropic" };
  }
  const fable = (json.limits ?? []).find((l) => l.kind === "weekly_scoped" && /fable/i.test(l.scope?.model?.display_name ?? ""));
  return { ...base, expired: false, error: null, at: Date.now(), five: limit(json.five_hour), week: limit(json.seven_day), fable: limit(fable) };
}

// Null when usage.json has no accounts.
export async function usage(before = {}) {
  const list = await accounts();
  if (!list) return null;
  const done = await Promise.all(list.map((a) => account(a, before[a.alias] ?? {})));
  return Object.fromEntries(done.map((x) => [x.alias, x]));
}

// The account the Claude Code in `terminal` runs under (its CLAUDE_CONFIG_DIR), else the first account, else null.
export async function accountOf(terminal) {
  const list = await accounts();
  const t = JSON.parse((await out(`${home()}/.local/bin/hc`, ["get", terminal, "--json"])) || "{}");
  const pid = t.foreground?.pid;
  if (!pid || !list) return null;
  const env = window()?.platform === "linux"
    ? " " + (await out("sh", ["-c", `tr '\\0' ' ' < /proc/${Number(pid)}/environ`]))
    : await out("ps", ["-wwE", "-p", String(pid), "-o", "command="]);
  const dir = / CLAUDE_CONFIG_DIR=(\S+)/.exec(env)?.[1]?.replace(/\/+$/, "");
  return (list.find((a) => configDir(a) === (dir ?? `${home()}/.claude`)) ?? list[0]).alias;
}
