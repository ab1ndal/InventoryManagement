// src/admin/pages/SuppliersPage.js
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../components/ui/tabs";
import SupplierTable from "../components/SupplierTable";
import SupplierForm from "../components/SupplierForm";
import SupplierTransactionDialog from "../components/SupplierTransactionDialog";
import SupplierLedgerDialog from "../components/SupplierLedgerDialog";
import SupplierTransactionsTab from "../components/SupplierTransactionsTab";

export default function SuppliersPage() {
  // The one dialog open: null | { name: "form", supplier } | { name: "ledger", supplier }
  // | { name: "transaction", supplier, type }.
  const [dialog, setDialog] = useState(null);
  // A slow save can finish after its dialog was closed and another opened, so each closes only itself.
  const closeDialog = () => setDialog((current) => (current === dialog ? null : current));
  const closeAndRefresh = () => {
    closeDialog();
    setRefreshSignal((p) => p + 1);
  };

  const [refreshSignal, setRefreshSignal] = useState(0);

  return (
    <div className="space-y-6">
      <h2 className="text-2xl font-semibold">Supplier Management</h2>

      <Tabs defaultValue="suppliers">
        <TabsList>
          <TabsTrigger value="suppliers">Suppliers</TabsTrigger>
          <TabsTrigger value="transactions">Transactions</TabsTrigger>
        </TabsList>

        <TabsContent value="suppliers" className="space-y-4 pt-4">
          <div className="flex justify-end">
            <Button
              onClick={() => {
                setDialog({ name: "form", supplier: null });
              }}
            >
              Add Supplier
            </Button>
          </div>

          <SupplierTable
            refreshSignal={refreshSignal}
            onEditSupplier={(s) => {
              setDialog({ name: "form", supplier: s });
            }}
            onAddTransaction={(s) => {
              setDialog({ name: "transaction", supplier: s, type: "bill" });
            }}
            onViewLedger={(s) => {
              setDialog({ name: "ledger", supplier: s });
            }}
          />
        </TabsContent>

        <TabsContent value="transactions" className="pt-4">
          <SupplierTransactionsTab />
        </TabsContent>
      </Tabs>

      {dialog?.name === "form" && (
        <SupplierForm
          defaultValues={dialog.supplier}
          onSubmit={closeAndRefresh}
          openExternally
          setOpenExternally={(open) => !open && closeDialog()}
          triggerLabel={dialog.supplier ? "Edit Supplier" : "Add Supplier"}
        />
      )}

      {dialog?.name === "transaction" && (
        <SupplierTransactionDialog
          supplier={dialog.supplier}
          open
          onOpenChange={(open) => !open && closeDialog()}
          defaultType={dialog.type}
          onSuccess={closeAndRefresh}
        />
      )}

      {dialog?.name === "ledger" && (
        <SupplierLedgerDialog
          supplier={dialog.supplier}
          open
          onOpenChange={(open) => !open && closeDialog()}
          onAddTransaction={(type) => setDialog({ name: "transaction", supplier: dialog.supplier, type })}
        />
      )}
    </div>
  );
}
