import { fireEvent, render, screen } from "@testing-library/react";
import ExchangePanel from "../ExchangePanel";
import Summary from "../Summary";

const credit = {
  amount: 2000, label: "Exchange Credit — Bill #FY26-1", exchangeIds: [1],
  items: [{ product_name: "Kurti", returnQty: 1, creditAmount: 2000 }],
};
const setup = (props) => {
  const handlers = { onApply: jest.fn(), onRemove: jest.fn(), onStraightSwapChange: jest.fn(), onLeftoverModeChange: jest.fn() };
  const view = render(
    <ExchangePanel available={null} credit={credit} hasItems grandTotal={5000} storeCredit={0} straightSwap={false} leftoverMode={null} {...handlers} {...props} />,
  );
  return { ...view, ...handlers };
};
const valueOf = (label) => screen.getByText(label).nextSibling.textContent;

test("nothing shows for a customer with no exchange", () => {
  const { container } = setup({ credit: null });
  expect(container).toBeEmptyDOMElement();
});

test("credit waiting from an earlier exchange is offered with one button", () => {
  const { onApply } = setup({ credit: null, available: credit });
  expect(screen.getByText(/has ₹2,000 from an exchange, not used yet/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Use on this bill" }));
  expect(onApply).toHaveBeenCalled();
});

test("an empty bill asks for the new items, not what to do with the credit", () => {
  setup({ hasItems: false, grandTotal: 0 });
  expect(screen.getByText("₹2,000 is ready to use. Add the new items above.")).toBeInTheDocument();
  expect(screen.queryByRole("radio")).not.toBeInTheDocument();
});

test("a dearer bill shows what the customer still pays, after store credit", () => {
  setup({ storeCredit: 500 });
  expect(valueOf("Used on this bill")).toBe("₹2,000");
  expect(valueOf("Customer still pays")).toBe("₹2,500");
  expect(screen.queryByRole("radio")).not.toBeInTheDocument();
});

test("a cheaper bill asks once what to do with the rest", () => {
  const { onLeftoverModeChange } = setup({ grandTotal: 1500 });
  expect(valueOf("Used on this bill")).toBe("₹1,500");
  expect(valueOf("Left over for the customer")).toBe("₹500");
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("radio", { name: "Give back in cash" }));
  expect(onLeftoverModeChange).toHaveBeenCalledWith("cash_refund");
});

test("a paid bill has no straight swap choice", () => {
  setup({ locked: true });
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
});

test("the summary does not count returned goods as a saving", () => {
  render(
    <Summary
      docType="bos" exchangeCredit={credit} appliedStoreCredit={0}
      computed={{ itemsSubtotal: 5000, itemLevelDiscountTotal: 0, overallDiscount: 0, balanceDiscount: 0, gstTotal: 0, grandTotal: 5000, voucherPreTax: 0 }}
    />,
  );
  expect(screen.queryByText(/You save/)).not.toBeInTheDocument();
  expect(screen.getByText("Net Payable").nextSibling).toHaveTextContent("₹3,000");
});
