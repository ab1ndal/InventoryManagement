// src/admin/components/RequireAdminAuth.jsx
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { supabase } from "../../lib/supabaseClient";
//import { useToast } from "../../components/hooks/use-toast";
import {
  ADMIN_ROLES,
  NO_ADMIN_ACCESS,
  OAUTH_PENDING_KEY,
  checkedProfile,
  hasAdminAccess,
  oauthFailureReason,
  roleAllows,
} from "../lib/adminAccess";

// The profile the enclosing guard just read, so a nested guard (superadmin pages inside the admin
// area) need not read it again. The database still enforces access on every request.
const GuardProfileContext = createContext(null);

export default function RequireAdminAuth({ allowedRoles = ADMIN_ROLES }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState(null);
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [profile, setProfile] = useState(null);
  const parentProfile = useContext(GuardProfileContext);

  const location = useLocation();

  const checkInFlight = useRef(null);

  // The auth listener and the session restore both ask for this check on load. They share one run.
  // reuseParent: on load only. Later auth events (a refreshed token, a new sign-in) read afresh, so
  // a role removed mid-session still closes a nested page at the next event.
  const checkUserRole = (session, reuseParent = true) => {
    if (!session?.user) return undefined;
    if (checkInFlight.current?.userId !== session.user.id) {
      const run = runRoleCheck(session, reuseParent).finally(() => {
        if (checkInFlight.current?.run === run) checkInFlight.current = null;
      });
      checkInFlight.current = { userId: session.user.id, run };
    }
    return checkInFlight.current.run;
  };

  const runRoleCheck = async (session, reuseParent) => {
    const freshOAuthLogin = sessionStorage.getItem(OAUTH_PENDING_KEY);
    const userId = session.user.id;
    // Reuse the enclosing guard's read only when it already allows this route; otherwise read
    // (and claim any invite) as usual, so an invite that upgrades the role still applies.
    const reused = reuseParent && parentProfile?.userId === userId && roleAllows(parentProfile, allowedRoles);
    const allowed = reused || (await hasAdminAccess(supabase, userId, allowedRoles));
    sessionStorage.removeItem(OAUTH_PENDING_KEY);
    // A Google sign-in that turns out not to be an admin must not stay logged in. Anyone else refused
    // here may be a shop customer, so their shop session is left alone.
    if (!allowed && freshOAuthLogin) {
      sessionStorage.setItem(
        "toastData",
        JSON.stringify({ title: "Login Failed", description: NO_ADMIN_ACCESS, icon: "⚠️" })
      );
      await supabase.auth.signOut({ scope: "local" });
      return;
    }
    setProfile(reused ? parentProfile : checkedProfile(userId));
    setIsAuthorized(allowed);
    setLoading(false);
  };

  const waitForSession = async () => {
    let attempts = 0;
    while (attempts < 10) {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (session) {
        setSession(session);
        checkUserRole(session);
        return;
      }
      await new Promise((res) => setTimeout(res, 500));
      attempts++;
    }
    console.warn("[RequireAdminAuth] Session was never restored");
    setLoading(false);
  };

  useEffect(() => {
    // Auth change listener
    const { data: listener } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        //console.log("[RequireAdminAuth] Auth event:", _event, session);
        if (session) {
          setSession(session);
          checkUserRole(session, _event === "INITIAL_SESSION");
        } else {
          setSession(null);
          setIsAuthorized(false);
          setLoading(false);
        }
      }
    );

    // Fallback session restore for first load
    waitForSession();

    return () => {
      listener.subscription.unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  // UI states
  if (loading) {
    return (
      <div className="h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-10 w-10 border-t-4 border-orange-600 border-opacity-50"></div>
      </div>
    );
  }

  if (!session) {
    const reason = oauthFailureReason(location);
    return (
      <Navigate
        to="/admin/login"
        state={{
          ...(reason ? { toast: "oauth_failed", reason } : { toast: "not_logged_in" }),
          from: location.pathname,
        }}
      />
    );
  }

  if (!isAuthorized) {
    return (
      <Navigate
        to="/unauthorized"
        state={{ toast: "unauthorized", from: location.pathname }}
      />
    );
  }

  return (
    <GuardProfileContext.Provider value={profile}>
      <Outlet />
    </GuardProfileContext.Provider>
  );
}
