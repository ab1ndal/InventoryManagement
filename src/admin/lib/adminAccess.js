export const ADMIN_ROLES = ["admin", "superadmin"];

// Set before leaving for Google, so the route guard can tell a fresh admin sign-in attempt from a
// shop customer who wandered to /admin. Only the first should be signed out on refusal.
export const OAUTH_PENDING_KEY = "adminOAuthPending";

// Supabase sends a failed Google sign-in back to the page that was asked for, with the reason in the
// URL. Read only when this tab started a sign-in, so a crafted link cannot put words on the login page.
export function oauthFailureReason({ search, hash }) {
  if (!sessionStorage.getItem(OAUTH_PENDING_KEY)) return null;
  return (
    new URLSearchParams(search).get("error_description") ||
    new URLSearchParams(hash.replace(/^#/, "")).get("error_description")
  );
}

export const NO_ADMIN_ACCESS = "This account does not have admin access.";

let lastCheckedProfile = null;

// The role from the check that let this user in, so the admin menu need not fetch it again. It only
// picks which menu items show: the database still enforces access on every request.
export const lastCheckedRole = (userId) =>
  lastCheckedProfile?.userId === userId ? lastCheckedProfile.role : null;

// The signed-in user's role, for choosing what a page shows. Uses the route guard's own check, so a page
// does not wait for two more requests to learn what the guard just read.
export async function signedInRole(client) {
  const { data: { session } } = await client.auth.getSession();
  if (!session?.user) return null;
  const checked = lastCheckedRole(session.user.id);
  if (checked) return checked;
  const { data, error } = await client.from("profiles").select("role").eq("id", session.user.id).single();
  if (error) throw error;
  return data?.role ?? null;
}

async function profileAllows(client, userId, allowedRoles) {
  const { data, error } = await client
    .from("profiles")
    .select("role, is_active")
    .eq("id", userId)
    .single();
  if (error) {
    console.warn("admin access check failed", { userId, message: error.message });
    return false;
  }
  lastCheckedProfile = { userId, role: data?.role ?? null, isActive: data?.is_active !== false };
  return roleAllows(lastCheckedProfile, allowedRoles);
}

// The profile the last check read for this user, so a nested route guard can reuse it.
export const checkedProfile = (userId) =>
  lastCheckedProfile?.userId === userId ? lastCheckedProfile : null;

export const roleAllows = (profile, allowedRoles) =>
  allowedRoles.includes(profile?.role) && profile?.isActive !== false;

// Per tab (sessionStorage), so a reload or route change skips a claim that already ran.
const inviteClaimedKey = (userId) => `adminInviteClaimed:${userId}`;

async function claimInvite(client, userId) {
  const { error } = await client.rpc("claim_admin_invite");
  if (error) {
    console.warn("admin invite claim failed", { userId, message: error.message });
    return;
  }
  sessionStorage.setItem(inviteClaimedKey(userId), "1");
}

// One rule for the login page and the route guard. The database enforces the same rule in is_admin().
export async function hasAdminAccess(client, userId, allowedRoles = ADMIN_ROLES) {
  // A pending invite for this person's confirmed email becomes their role here. If this fails they
  // are simply refused below, and the invite stays for their next try. It runs beside the role read
  // so an existing admin does not wait for it, and only once per tab for someone already let in.
  // Anyone refused always waits for a fresh claim, then is read again.
  const claim = sessionStorage.getItem(inviteClaimedKey(userId)) ? null : claimInvite(client, userId);

  if (await profileAllows(client, userId, allowedRoles)) return true;
  await (claim ?? claimInvite(client, userId));
  return profileAllows(client, userId, allowedRoles);
}
