import { render, screen, fireEvent, act } from "@testing-library/react";
import SuppliersPage from "../SuppliersPage";

let mockFinishSave;
const mockSupplier = { supplierid: 1, name: "Test Traders" };
jest.mock("../../components/SupplierTable", () => (p) => (
  <>
    <button onClick={() => p.onViewLedger(mockSupplier)}>Ledger</button>
    <button onClick={() => p.onAddTransaction(mockSupplier)}>Add from list</button>
  </>
));
jest.mock("../../components/SupplierForm", () => () => <p>form</p>);
jest.mock("../../components/SupplierTransactionsTab", () => () => null);
jest.mock("../../components/SupplierLedgerDialog", () => (p) => (
  <button onClick={() => p.onAddTransaction("payment")}>+ Payment</button>
));
jest.mock("../../components/SupplierTransactionDialog", () => (p) => {
  mockFinishSave = p.onSuccess;
  return <button onClick={() => p.onOpenChange(false)}>{`new ${p.defaultType}`}</button>;
});

test("a payment started from a ledger does not make the next transaction a payment", () => {
  render(<SuppliersPage />);
  fireEvent.click(screen.getByText("Ledger"));
  fireEvent.click(screen.getByText("+ Payment"));
  expect(screen.queryByText("+ Payment")).toBeNull(); // the ledger gave way to the new dialog
  fireEvent.click(screen.getByText("new payment"));
  fireEvent.click(screen.getByText("Add from list"));
  expect(screen.getByText("new bill")).toBeInTheDocument();
});

test("a save finishing after its dialog was closed leaves the next dialog open", () => {
  render(<SuppliersPage />);
  fireEvent.click(screen.getByText("Add from list"));
  const lateSave = mockFinishSave;
  fireEvent.click(screen.getByText("new bill"));
  fireEvent.click(screen.getByText("Add Supplier"));
  act(() => lateSave());
  expect(screen.getByText("form")).toBeInTheDocument();
});
