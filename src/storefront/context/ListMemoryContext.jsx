import React, { createContext, useCallback, useContext, useState } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

// Lists the shopper has left, so Back can draw them whole at once: the browser can only return to
// a place far down a page that is already that long. Lives as long as the tab's storefront.
const ListMemoryContext = createContext(null);

// Each holds the cards of one list; older ones load afresh.
const MAX_LISTS = 20;

export function ListMemoryProvider({ children }) {
  const [memory] = useState(() => new Map());
  return <ListMemoryContext.Provider value={memory}>{children}</ListMemoryContext.Provider>;
}

// `name` tells apart things kept for the same history entry. `recall` answers only on Back or
// Forward: a link always opens a fresh list.
export function useListMemory(name) {
  const memory = useContext(ListMemoryContext);
  const isPop = useNavigationType() === "POP";
  const key = `${useLocation().key}:${name}`;

  const recall = useCallback(() => (isPop && memory?.get(key)) || null, [isPop, memory, key]);
  const remember = useCallback(
    (value) => {
      if (!memory) return;
      memory.delete(key);
      memory.set(key, value);
      if (memory.size > MAX_LISTS) memory.delete(memory.keys().next().value);
    },
    [memory, key]
  );
  return { recall, remember };
}
