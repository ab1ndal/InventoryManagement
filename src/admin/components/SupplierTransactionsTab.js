import React, { useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { formatDate } from "../../utility/dateFormat";
import { formatINR } from "../../utility/formatCurrency";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { toast } from "sonner";
import { logActivity } from "../../lib/activityLog";
import SupplierTransactionDialog from "./SupplierTransactionDialog";
import { FilterBar, FilterSelect, countActiveFilters } from "./filters/FilterControls";

// "" = all suppliers / all types.
const INITIAL_FILTERS = { supplier: "", type: "" };

export default function SupplierTransactionsTab() {
  const [transactions, setTransactions] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [loading, setLoading] = useState(true);
  const [txnDialogOpen, setTxnDialogOpen] = useState(false);
  const [txnSupplier, setTxnSupplier] = useState(null);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editTransaction, setEditTransaction] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  useEffect(() => {
    fetchAll();
  }, [refreshSignal]); // eslint-disable-line react-hooks/exhaustive-deps

  const fetchAll = async () => {
    setLoading(true);
    const [{ data: supData, error: supError }, { data: txnData, error: txnError }] = await Promise.all([
      supabase.from("suppliers").select("supplierid, name").order("name"),
      supabase
        .from("supplier_transactions")
        .select("*, suppliers(name)")
        .order("transaction_date", { ascending: false })
        .order("transaction_id", { ascending: false }),
    ]);
    if (supError || txnError) {
      toast.error("Could not load supplier transactions", { description: (supError || txnError).message });
    } else {
      setSuppliers(supData || []);
      setTransactions(txnData || []);
    }
    setLoading(false);
  };

  const handleEditClick = async (t) => {
    let line_items = [];
    let bills = [];
    if (t.type === "bill" || t.type === "return") {
      const [{ data: liData, error: liError }, { data: billData, error: billError }] = await Promise.all([
        supabase.from("supplier_bill_line_items").select("*").eq("transaction_id", t.transaction_id),
        supabase.from("supplier_bills").select("*").eq("transaction_id", t.transaction_id).order("bill_id"),
      ]);
      if (liError || billError) {
        toast.error("Failed to load transaction details", { description: (liError || billError).message });
        return;
      }
      line_items = liData || [];
      bills = billData || [];
    }
    setEditTransaction({ ...t, line_items, bills });
    setEditDialogOpen(true);
  };

  const handleDeleteClick = async (t) => {
    const label = t.type === "bill" ? "Bill" : t.type === "advance" ? "Advance" : t.type === "return" ? "Return" : "Payment";
    if (!window.confirm(
      `Delete this ${label.toLowerCase()} of ${formatINR(t.amount, 2)} for ${t.suppliers?.name ?? "supplier"}?` +
      (t.type === "bill" || t.type === "return" ? "\n\nAttached line items and bill documents will also be deleted." : "")
    )) return;

    setDeletingId(t.transaction_id);
    try {
      // The documents must be looked up first: deleting the transaction clears their
      // transaction_id (ON DELETE SET NULL). Line items cascade automatically.
      let bills = [];
      if (t.type === "bill" || t.type === "return") {
        const { data, error: billErr } = await supabase
          .from("supplier_bills")
          .select("bill_id, storage_path")
          .eq("transaction_id", t.transaction_id);
        if (billErr) throw billErr;
        bills = data || [];
      }

      const { error } = await supabase
        .from("supplier_transactions")
        .delete()
        .eq("transaction_id", t.transaction_id);
      if (error) throw error;

      // Files go last: a removed file cannot come back, so a failure above must leave it in place.
      let leftover = null;
      if (bills.length > 0) {
        ({ error: leftover } = await supabase
          .from("supplier_bills")
          .delete()
          .in("bill_id", bills.map((b) => b.bill_id)));
        const paths = bills.map((b) => b.storage_path).filter(Boolean);
        if (!leftover && paths.length > 0) {
          ({ error: leftover } = await supabase.storage.from("supplier-bills").remove(paths));
        }
      }

      logActivity({
        action: "delete",
        entityType: t.type === "bill" ? "supplier_bill" : "supplier",
        entityId: t.transaction_id,
        summary: `Deleted supplier ${label.toLowerCase()} for ${t.suppliers?.name ?? "supplier"} — ${formatINR(t.amount, 2)}`,
      });
      toast.success(`${label} deleted`);
      if (leftover) toast.error("Its documents could not be removed from storage", { description: leftover.message });
      setRefreshSignal((p) => p + 1);
    } catch (err) {
      toast.error("Error deleting transaction", { description: err.message });
    } finally {
      setDeletingId(null);
    }
  };

  const filtered = transactions.filter((t) => {
    if (filters.supplier && String(t.supplier_id) !== filters.supplier) return false;
    if (filters.type && t.type !== filters.type) return false;
    return true;
  });

  const typeBadgeClass = (type) => {
    if (type === "bill") return "bg-red-100 text-red-700 border-none";
    if (type === "advance") return "bg-yellow-100 text-yellow-700 border-none";
    if (type === "return") return "bg-blue-100 text-blue-700 border-none";
    return "bg-green-100 text-green-700 border-none";
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <FilterBar
          className="!mb-0 flex-1"
          activeCount={countActiveFilters(filters, INITIAL_FILTERS)}
          onClear={() => setFilters(INITIAL_FILTERS)}
        >
          <FilterSelect
            label="Supplier"
            className="!w-auto"
            value={filters.supplier}
            onChange={(v) => setFilters((prev) => ({ ...prev, supplier: v }))}
          >
            <option value="">All Suppliers</option>
            {suppliers.map((s) => (
              <option key={s.supplierid} value={String(s.supplierid)}>{s.name}</option>
            ))}
          </FilterSelect>
          <FilterSelect
            label="Type"
            className="!w-auto"
            value={filters.type}
            onChange={(v) => setFilters((prev) => ({ ...prev, type: v }))}
          >
            <option value="">All Types</option>
            <option value="bill">Bill</option>
            <option value="payment">Payment</option>
            <option value="advance">Advance</option>
            <option value="return">Return</option>
          </FilterSelect>
        </FilterBar>
        <Button
          size="sm"
          onClick={() => {
            setTxnSupplier(suppliers.length === 1 ? suppliers[0] : null);
            setTxnDialogOpen(true);
          }}
        >
          + Add Transaction
        </Button>
      </div>

      {loading ? (
        <div className="py-12 text-center text-gray-400 text-sm">Loading…</div>
      ) : (
        <div className="overflow-auto border rounded-md max-h-[70vh] phone:max-h-none">
          <table className="phone-cards min-w-full text-sm text-left">
            <thead className="bg-gray-100 sticky top-0 z-10">
              <tr>
                <th className="p-3 font-semibold">Date</th>
                <th className="p-3 font-semibold">Supplier</th>
                <th className="p-3 font-semibold">Type</th>
                <th className="p-3 font-semibold">Invoice No</th>
                <th className="p-3 font-semibold text-right">Debit</th>
                <th className="p-3 font-semibold text-right">Credit</th>
                <th className="p-3 font-semibold">Mode</th>
                <th className="p-3 font-semibold">Notes</th>
                <th className="p-3 font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-6 text-center text-gray-400">No transactions found</td>
                </tr>
              ) : (
                filtered.map((t) => (
                  <tr key={t.transaction_id} className="phone-title-first border-t hover:bg-gray-50">
                    <td data-label="Date" className="p-3 whitespace-nowrap">{formatDate(t.transaction_date)}</td>
                    <td className="phone-title p-3 font-medium">{t.suppliers?.name ?? "—"}</td>
                    <td data-label="Type" className="p-3">
                      <Badge variant="outline" className={typeBadgeClass(t.type)}>
                        {t.type === "bill" ? "Bill" : t.type === "advance" ? "Advance" : t.type === "return" ? "Return" : "Payment"}
                      </Badge>
                    </td>
                    <td data-label="Invoice No" className={`p-3 text-xs text-muted-foreground ${t.invoice_number ? "" : "phone-hide"}`}>{t.invoice_number || "—"}</td>
                    <td data-label="Debit" className={`p-3 text-right tabular-nums text-red-600 ${t.type === "bill" ? "" : "phone-hide"}`}>
                      {t.type === "bill" ? formatINR(t.amount, 2) : ""}
                    </td>
                    <td data-label="Credit" className={`p-3 text-right tabular-nums text-green-600 ${t.type === "bill" ? "phone-hide" : ""}`}>
                      {t.type !== "bill" ? formatINR(t.amount, 2) : ""}
                    </td>
                    <td data-label="Mode" className={`p-3 text-xs text-muted-foreground capitalize ${t.payment_mode ? "" : "phone-hide"}`}>{t.payment_mode || "—"}</td>
                    <td data-label="Notes" className={`p-3 text-xs text-muted-foreground max-w-[160px] truncate phone:max-w-none phone:whitespace-normal ${t.notes ? "" : "phone-hide"}`}>{t.notes || "—"}</td>
                    <td className="p-3">
                      <div className="flex gap-2">
                        <Button size="sm" variant="outline" onClick={() => handleEditClick(t)}>
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-red-600 hover:text-red-700 hover:bg-red-50"
                          disabled={deletingId === t.transaction_id}
                          onClick={() => handleDeleteClick(t)}
                        >
                          {deletingId === t.transaction_id ? "Deleting…" : "Delete"}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {txnDialogOpen && txnSupplier && (
        <SupplierTransactionDialog
          supplier={txnSupplier}
          open={txnDialogOpen}
          onOpenChange={setTxnDialogOpen}
          onSuccess={() => {
            setTxnDialogOpen(false);
            setRefreshSignal((p) => p + 1);
          }}
        />
      )}

      {txnDialogOpen && !txnSupplier && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg p-6 max-w-sm w-full shadow-xl space-y-3 max-h-[90vh] overflow-y-auto">
            <p className="font-semibold">Select supplier first:</p>
            {suppliers.map((s) => (
              <Button
                key={s.supplierid}
                variant="outline"
                className="w-full"
                onClick={() => setTxnSupplier(s)}
              >
                {s.name}
              </Button>
            ))}
            <Button variant="ghost" className="w-full" onClick={() => setTxnDialogOpen(false)}>Cancel</Button>
          </div>
        </div>
      )}

      {editDialogOpen && editTransaction && (
        <SupplierTransactionDialog
          mode="edit"
          transaction={editTransaction}
          supplier={{ supplierid: editTransaction.supplier_id, name: editTransaction.suppliers?.name }}
          open={editDialogOpen}
          onOpenChange={setEditDialogOpen}
          onSuccess={() => {
            setEditDialogOpen(false);
            setEditTransaction(null);
            setRefreshSignal((p) => p + 1);
          }}
        />
      )}
    </div>
  );
}
