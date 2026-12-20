import React from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import HeroSlider from "../../storefront/components/home/HeroSlider";
import { firstSlideHtml, homeHeroHtml } from "../homeHero";

/* eslint-disable testing-library/no-node-access */
// Same tags, classes and text. Left out, as neither changes how the page looks at rest: the arrow's
// class (icon library name and hover movement) and the router's marker on links.
function comparable(html) {
  const box = document.createElement("div");
  box.innerHTML = html;
  box.querySelectorAll("svg").forEach((svg) => svg.removeAttribute("class"));
  box.querySelectorAll("a").forEach((a) => a.removeAttribute("data-discover"));
  const describe = (el) => ({
    tag: el.tagName,
    attributes: Object.fromEntries([...el.attributes].map((a) => [a.name, a.value])),
    children: [...el.childNodes].map((n) => (n.nodeType === Node.TEXT_NODE ? n.data : describe(n))),
  });
  return describe(box);
}

test("the server's first banner is the same markup the app draws, so the handover does not show", () => {
  render(
    <MemoryRouter>
      <HeroSlider />
    </MemoryRouter>
  );
  const [firstSlide] = screen.getAllByRole("group", { hidden: true });
  expect(comparable(firstSlideHtml())).toEqual(comparable(firstSlide.innerHTML));

  const server = document.createElement("div");
  server.innerHTML = homeHeroHtml();
  const section = screen.getByRole("region", { name: "Featured collections" });
  expect(server.querySelector("section").className).toBe(section.className);
});
