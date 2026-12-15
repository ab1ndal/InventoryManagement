import { useEffect, useState } from "react";
import { supabase } from "lib/supabaseClient";
import { listColorCodes } from "./mobileData";

// Colour choices for the photo step. If they fail to load, photos can still go up
// with "No colour", so the failure is logged rather than blocking the screen.
export function useColorCodes() {
  const [colors, setColors] = useState([]);
  useEffect(() => {
    let cancelled = false;
    listColorCodes(supabase)
      .then((codes) => !cancelled && setColors(codes))
      .catch((err) => console.error("[mobile] colours failed to load", { message: err.message }));
    return () => {
      cancelled = true;
    };
  }, []);
  return colors;
}
