import React, { useLayoutEffect, useRef } from "react";

// Shows the element the server drew (lib/serverPage.js serverScreen) while the page's own read is on its way.
export default function ServerScreen({ element, className }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    ref.current.replaceChildren(element);
  }, [element]);
  return <div ref={ref} data-testid="server-screen" className={className} />;
}
