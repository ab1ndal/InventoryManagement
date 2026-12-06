import React from "react";
import { render } from "@testing-library/react";
import useItemListView from "../hooks/useItemListView";

const mockTrack = jest.fn();
jest.mock("../lib/analytics", () => ({
  trackEvent: (...a) => mockTrack(...a),
}));

const LIST = { id: "shop", name: "Shop" };
const p = (id) => ({ productid: id, name: id, retailprice: 100 });

function Probe({ list = LIST, products, loading = false }) {
  useItemListView(list, products, loading);
  return null;
}

beforeEach(() => mockTrack.mockReset());

it("sends view_item_list once, even under StrictMode and re-renders", () => {
  const products = [p("A"), p("B")];
  const { rerender } = render(
    <React.StrictMode>
      <Probe products={products} />
    </React.StrictMode>
  );
  rerender(
    <React.StrictMode>
      <Probe products={[...products]} />
    </React.StrictMode>
  );
  expect(mockTrack).toHaveBeenCalledTimes(1);
  expect(mockTrack.mock.calls[0][0]).toBe("view_item_list");
  expect(mockTrack.mock.calls[0][1].items.map((i) => i.item_id)).toEqual(["A", "B"]);
});

it("waits for loading to finish, then sends only new pages", () => {
  const { rerender } = render(<Probe products={[]} loading />);
  expect(mockTrack).not.toHaveBeenCalled();
  rerender(<Probe products={[p("A")]} />);
  rerender(<Probe products={[p("A"), p("B")]} />);
  expect(mockTrack).toHaveBeenCalledTimes(2);
  expect(mockTrack.mock.calls[1][1].items).toEqual([
    expect.objectContaining({ item_id: "B", index: 1, item_list_id: "shop" }),
  ]);
});

it("sends nothing without a list", () => {
  render(<Probe list={null} products={[p("A")]} />);
  expect(mockTrack).not.toHaveBeenCalled();
});
