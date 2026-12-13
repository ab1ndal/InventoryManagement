import { useEffect, useState } from "react";
import { loadShopReviews } from "../lib/shopReviews";

// Published shop reviews, newest first; empty until loaded and whenever the read fails.
export default function useShopReviews() {
  const [reviews, setReviews] = useState([]);
  useEffect(() => {
    let active = true;
    loadShopReviews().then((list) => active && setReviews(list));
    return () => {
      active = false;
    };
  }, []);
  return reviews;
}
