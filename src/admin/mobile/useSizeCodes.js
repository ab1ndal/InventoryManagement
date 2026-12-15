import { useEffect, useState } from "react";
import { supabase } from "lib/supabaseClient";
import { listSizeCodes } from "./mobileData";

// Size choices for the colour cards. If they fail to load, photos can still go up
// without sizes, so the failure is logged rather than blocking the screen.
export function useSizeCodes() {
  const [sizes, setSizes] = useState([]);
  useEffect(() => {
    let cancelled = false;
    listSizeCodes(supabase)
      .then((codes) => !cancelled && setSizes(codes))
      .catch((err) => console.error("[mobile] sizes failed to load", { message: err.message }));
    return () => {
      cancelled = true;
    };
  }, []);
  return sizes;
}
