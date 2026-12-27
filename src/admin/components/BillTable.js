// src/admin/components/BillTable.js
import React, { useEffect, useState, useRef } from "react";
import { flushSync } from "react-dom";
import { supabase } from "../../lib/supabaseClient";
import { Button } from "../../components/ui/button";
import { Badge } from "../../components/ui/badge";
import { Loader2, Pencil, FileText, Trash2, Ban, RefreshCw, MessageCircle, Globe } from "lucide-react";
import { isWebsiteMethod, receivedAmount } from "./billing/paymentHelpers";
import { round2 } from "./billing/billUtils";
import { BILL_STATUS, isDraft, isCancelled, isLiveSale } from "../lib/billStatus";
import { toast } from "sonner";
import { FilterBar, FilterSelect, FilterText, countActiveFilters, filterControlClass } from "./filters/FilterControls";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "../../components/ui/dialog";
import ReturnReceiptView from "./billing/ReturnReceiptView";
import { generateInvoicePdf } from "./billing/generateInvoicePdf";
import { listSlipPhotos, removeSlipFiles } from "../lib/billSlipPhotos";
import { useBillPdf } from "./billing/useBillPdf";
import { openBillPdf, withOrderContact } from "./billing/billPdf";
import { formatDate } from "../../utility/dateFormat";
import { formatINR } from "../../utility/formatCurrency";
import { logActivity } from "../../lib/activityLog";
import { money, customerName } from "../../utility/activitySummary";
import { GOOGLE_REVIEW_URL } from "../../storefront/lib/siteConfig";

const ROWS_PER_PAGE = 50;

// On a phone each bill is a card, and a row button carries its name: there is no hover to show it.
const rowActionClass = "phone:h-12 phone:w-auto phone:min-w-0 phone:flex-auto phone:flex-col phone:gap-0.5 phone:px-0";
const RowActionText = ({ children }) => (
  <span className="hidden phone:block text-xs font-normal leading-none tracking-tight">{children}</span>
);

const DEFAULT_SORT = { key: "bill_number", dir: "desc" };

const SORTABLE_COLUMNS = {
  bill_number: "bill_number",
  orderdate: "orderdate",
  totalamount: "totalamount",
  gst_total: "gst_total",
  discount_total: "discount_total",
  paymentstatus: "paymentstatus",
};

const PHONE_SORTS = [
  { value: "bill_number:desc", label: "Newest number" },
  { value: "orderdate:desc", label: "Latest date" },
  { value: "orderdate:asc", label: "Oldest date" },
  { value: "totalamount:desc", label: "Highest total" },
  { value: "totalamount:asc", label: "Lowest total" },
];

// Order and labels match the Status badge in each row.
const STATUS_OPTIONS = [
  { value: "draft", label: "Draft" },
  { value: "partial", label: "Pending Payment" },
  { value: "finalized", label: "Finalized" },
  { value: "cancelled", label: "Cancelled" },
];

// Only a draft: a cancelled draft has already had its stock put back, so deleting it would put it back again.
const isDeletableDraft = isDraft;

// stock_reduced is null on bills saved before it existed: nobody recorded whether they moved stock,
// so whoever cancels one decides.
// bill_cancel refusals, in words staff can act on.
const CANCEL_ERRORS = {
  BILL_ALREADY_CANCELLED: "This bill is already cancelled. Refresh the list.",
  BILL_STALE: "This bill changed since the list loaded. Refresh and try again.",
  BILL_ONLINE: "Cancel website orders from the Orders screen.",
  BILL_EXCHANGE_PAID_OUT:
    "Part of the exchange credit on this bill was already paid out, and there is not enough refund or store credit to take it back. Cancelling would pay it twice, so the bill was not cancelled.",
};

// bill_delete_draft refusals, in words staff can act on.
const DELETE_ERRORS = {
  BILL_NOT_DRAFT: "This bill is no longer a draft. Refresh the page to see it.",
  BILL_ONLINE: "Website orders are handled from the Orders screen.",
  BILL_HOLDS_MONEY: "This draft has a payment or credit on it. Cancel it instead, so that is handed back.",
};

// What Clear filters goes back to: no search, every type, every status.
const INITIAL_FILTERS = { search: "", type: "all", statuses: [] };

// Cancelled bills are locked: a sale is redone as a new bill.
const isEditableBill = (bill) => !isCancelled(bill);

export default function BillTable({ onEdit }) {
  const [loading, setLoading] = useState(false);
  const [bills, setBills] = useState([]);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState(INITIAL_FILTERS.search);
  const [filters, setFilters] = useState({ search: INITIAL_FILTERS.search });
  const [typeFilter, setTypeFilter] = useState(INITIAL_FILTERS.type); // 'all' | 'bos' | 'invoice'
  const [statusFilter, setStatusFilter] = useState(INITIAL_FILTERS.statuses); // empty = every status
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const statusMenuRef = useRef(null);
  const [sort, setSort] = useState({ key: "bill_number", dir: "desc" });
  const [cancelBill, setCancelBill] = useState(null);
  // Read once when the resolve dialog opens; the dialog text and the credit written both use it.
  const [resolveFigures, setResolveFigures] = useState({
    received: 0, exchangeGiven: 0, exchangePaidOut: 0, creditTaken: 0, refund: 0, storeCreditUsed: 0,
  });
  const cancelKeyRef = useRef(null);
  const [cancelStep, setCancelStep] = useState(null); // null | "confirm" | "resolve", for cancelBill
  const [cancelSaving, setCancelSaving] = useState(false);
  const [restoreOlderBill, setRestoreOlderBill] = useState(true);
  const [receiptBill, setReceiptBill] = useState(null);
  const receiptRef = useRef(null);
  const { generate: generateBillPdf, offscreen: billPdfOffscreen } = useBillPdf();
  const [regeningBills, setRegeningBills] = useState(new Set());

  const handleRegenPdf = async (bill) => {
    const { billid: billId } = bill;
    setRegeningBills((prev) => new Set(prev).add(billId));
    try {
      const newPath = await generateBillPdf(billId);
      setBills((prev) => prev.map((b) => b.billid === billId ? { ...b, pdf_url: newPath } : b));
      await openBillPdf(newPath);
      toast.success(`PDF regenerated for Bill #${billId}`);
    } catch (e) {
      toast.error("PDF generation failed", { description: e.message });
    } finally {
      setRegeningBills((prev) => { const s = new Set(prev); s.delete(billId); return s; });
    }
  };

  const handleViewPdf = async (bill) => {
    if (!bill.pdf_url) return;
    try {
      await openBillPdf(bill.pdf_url);
    } catch (e) {
      toast.error("Could not open PDF", { description: e.message });
    }
  };

  const [sendingSms, setSendingSms] = useState(new Set());

  const handleSendSms = async (bill) => {
    const { billid: billId, bill_number, pdf_url, net_amount, payment_amount, customers } = bill;
    // Open a blank tab synchronously inside the click gesture, then redirect it
    // once the phone + signed URL are ready. Opening after the awaits below would
    // be blocked by the browser's popup blocker (gesture no longer "active").
    const waWindow = window.open("", "_blank");
    setSendingSms((prev) => new Set(prev).add(billId));
    try {
      // Customer phone — fetch only what we need
      let customerName = customers ? `${customers.first_name} ${customers.last_name || ""}`.trim() : "";
      let customerPhone = "";
      let rawPhone = bill.contact_phone;
      if (!rawPhone) {
        const { data: cust } = await supabase
          .from("customers")
          .select("phone")
          .eq("customerid", bill.customerid)
          .single();
        rawPhone = cust?.phone;
      }
      if (rawPhone) {
        const digits = rawPhone.replace(/\D/g, "");
        // Bare 10-digit number = Indian mobile, prepend country code
        customerPhone = digits.length === 10 ? `91${digits}` : digits;
      }

      if (!customerPhone) {
        waWindow?.close();
        toast.error("No phone number", { description: "Customer has no phone on record." });
        return;
      }

      // Generate 7-day signed URL using stored path (handles versioned filenames)
      let signedUrl = "";
      if (pdf_url) {
        const pdfPath = pdf_url.includes('/invoices/')
          ? decodeURIComponent(pdf_url.split('/invoices/')[1]?.split('?')[0] || '')
          : pdf_url;
        const { data: signedData, error: linkErr } = await supabase.storage
          .from("invoices")
          .createSignedUrl(pdfPath, 7 * 24 * 60 * 60);
        if (linkErr) throw new Error(`Could not make the bill link: ${linkErr.message}`);
        signedUrl = signedData.signedUrl;
      }

      const amount = Math.round(Number(net_amount ?? payment_amount ?? 0));

      // Shorten the long signed URL for a cleaner WhatsApp message (best-effort;
      // TinyURL is free/keyless and sends CORS headers. Falls back to the full
      // URL if the shortener is unreachable, so a send never fails on it).
      let shareUrl = signedUrl;
      if (signedUrl) {
        try {
          const res = await fetch(`https://tinyurl.com/api-create.php?url=${encodeURIComponent(signedUrl)}`);
          if (res.ok) {
            const short = (await res.text()).trim();
            if (short.startsWith("http")) shareUrl = short;
          }
        } catch {
          // shortener down — keep the full URL
        }
      }

      // Free, backend-less WhatsApp: open a click-to-chat link with the bill
      // pre-filled. Staff reviews and taps send in WhatsApp.
      const message =
        `Hi ${customerName || "there"}, here is your bill #${bill_number || billId} from Bindals Creation.\n` +
        `Amount: ₹${amount}` +
        (shareUrl ? `\nView bill: ${shareUrl}` : "") +
        `\n\nThank you for shopping with us. If you liked your experience, please leave us a Google review: ${GOOGLE_REVIEW_URL}`;
      const waUrl = `https://wa.me/${customerPhone}?text=${encodeURIComponent(message)}`;

      if (waWindow) waWindow.location.href = waUrl;
      else window.open(waUrl, "_blank", "noopener,noreferrer");

      toast.success("WhatsApp opened", {
        description: `Review the message and tap send for bill #${bill_number || billId}.`,
      });
    } catch (e) {
      waWindow?.close();
      toast.error("Couldn't open WhatsApp", { description: e.message });
    } finally {
      setSendingSms((prev) => { const s = new Set(prev); s.delete(billId); return s; });
    }
  };

  // A new search always starts at page 1: matches may not reach the current page.
  useEffect(() => {
    if (searchInput === filters.search) return;
    const t = setTimeout(() => {
      setPage(1);
      setFilters({ search: searchInput });
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput, filters.search]);

  useEffect(() => {
    let superseded = false;
    const loadBills = async () => {
      setLoading(true);
      let query = supabase
        .from("bills")
        .select(
          "billid, bill_number, customerid, customers(first_name, last_name), orders(contact_name, contact_phone), orderdate, totalamount, gst_total, discount_total, payment_amount, net_amount, store_credit_used, exchange_credit_used, paymentstatus, finalized, stock_reduced, pdf_url, document_type, salesmethods(methodname), bill_payments(amount, kind)"
        )
        .order(SORTABLE_COLUMNS[sort.key] || DEFAULT_SORT.key, {
          ascending: sort.dir === "asc",
          nullsFirst: false,
        })
        .range((page - 1) * ROWS_PER_PAGE, page * ROWS_PER_PAGE); // fetch 51 to detect next page

      if (typeFilter !== "all") query = query.eq("document_type", typeFilter);
      if (statusFilter.length > 0) query = query.in("paymentstatus", statusFilter);

      const term = filters.search.trim();
      if (term) {
        // Strip chars that would break PostgREST .or() filter syntax
        const safeTerm = term.replace(/[,()]/g, "");

        // Find customers matching name or phone
        const customerIds = new Set();
        // "First Last" full-name search: match first word against first_name, last word against last_name
        const words = safeTerm.split(/\s+/).filter(Boolean);
        const [
          { data: nameOrPhoneMatches, error: nameErr },
          { data: fullNameMatches, error: fullNameErr },
          // Online bills are also found by who the order is for.
          { data: orderMatches, error: orderMatchErr },
        ] = await Promise.all([
          supabase
            .from("customers")
            .select("customerid")
            .or(`first_name.ilike.%${safeTerm}%,last_name.ilike.%${safeTerm}%,phone.ilike.%${safeTerm}%`),
          words.length >= 2
            ? supabase
                .from("customers")
                .select("customerid")
                .ilike("first_name", `%${words[0]}%`)
                .ilike("last_name", `%${words[words.length - 1]}%`)
            : { data: [] },
          supabase.from("orders").select("bill_id").ilike("contact_name", `%${safeTerm}%`),
        ]);
        for (const c of nameOrPhoneMatches || []) customerIds.add(c.customerid);
        for (const c of fullNameMatches || []) customerIds.add(c.customerid);
        if (superseded) return;
        const searchErr = nameErr || fullNameErr || orderMatchErr;
        if (searchErr) {
          toast.error("Error loading bills", { description: searchErr.message });
          setLoading(false);
          return;
        }
        const orderBillIds = (orderMatches || []).map((o) => o.bill_id).filter(Boolean);

        const orParts = [`bill_number.ilike.%${safeTerm}%`];
        if (/^\d+$/.test(safeTerm)) orParts.push(`billid.eq.${safeTerm}`);
        if (customerIds.size > 0) orParts.push(`customerid.in.(${[...customerIds].join(",")})`);
        if (orderBillIds.length > 0) orParts.push(`billid.in.(${orderBillIds.join(",")})`);
        query = query.or(orParts.join(","));
      }

      const { data, error } = await query;
      if (superseded) return;
      if (error) {
        toast.error("Error loading bills", { description: error.message });
      } else {
        const hasNext = (data || []).length > ROWS_PER_PAGE;
        const pageBills = (data || []).slice(0, ROWS_PER_PAGE);

        // Amount Received = what the shop holds for the bill (see receivedAmount): money paid
        // less any refund or store credit given back when it was edited, shown under it.
        const givenBack = (b, kind) =>
          round2((b.bill_payments || []).filter((p) => p.kind === kind).reduce((s, p) => s - Number(p.amount), 0));
        setBills(
          pageBills.map((b) => ({
            ...withOrderContact(b),
            amount_received: receivedAmount(b),
            refunded: givenBack(b, "refund"),
            credited: givenBack(b, "store_credit"),
          }))
        );
        setHasNextPage(hasNext);
      }
      setLoading(false);
    };

    loadBills();
    return () => {
      superseded = true;
    };
  }, [page, filters, sort, typeFilter, statusFilter]);

  useEffect(() => {
    if (!statusMenuOpen) return;
    const close = (e) => {
      if (!statusMenuRef.current?.contains(e.target)) setStatusMenuOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [statusMenuOpen]);

  // Kept in STATUS_OPTIONS order so the button label and the query read the same way every time.
  const toggleStatus = (value) => {
    setPage(1);
    setStatusFilter((prev) =>
      STATUS_OPTIONS.map((o) => o.value).filter((v) => (v === value) !== prev.includes(v))
    );
  };

  const activeFilterCount = countActiveFilters(
    { search: searchInput, type: typeFilter, statuses: statusFilter },
    INITIAL_FILTERS
  );

  // The search is reset past its debounce too, so Clear reloads once rather than twice.
  const clearFilters = () => {
    setPage(1);
    setSearchInput(INITIAL_FILTERS.search);
    setFilters({ search: INITIAL_FILTERS.search });
    setTypeFilter(INITIAL_FILTERS.type);
    setStatusFilter(INITIAL_FILTERS.statuses);
  };

  const statusButtonLabel =
    statusFilter.length === 0
      ? "All"
      : STATUS_OPTIONS.filter((o) => statusFilter.includes(o.value)).map((o) => o.label).join(", ");

  // Cycle a column header through ascending → descending → no-sort (back to default: Bill Number desc).
  const handleSortClick = (key) => {
    setPage(1);
    setSort((prev) => {
      if (prev.key !== key) return { key, dir: "asc" };
      if (prev.dir === "asc") return { key, dir: "desc" };
      return { ...DEFAULT_SORT };
    });
  };

  const sortIndicator = (key) =>
    sort.key === key ? (sort.dir === "asc" ? " ▲" : " ▼") : "";

  const openCancelFlow = (bill) => {
    cancelKeyRef.current = null;
    setRestoreOlderBill(true);
    setCancelBill(bill);
    setCancelStep("confirm");
  };

  // The whole cancel (stock, store credit, exchanges, voucher, discount usage, status) is one
  // bill_cancel transaction. The key lives as long as the dialog, so pressing again after an
  // unknown outcome replays the first cancel instead of doing it twice.
  const runCancel = async (bill, mode) => {
    if (!cancelKeyRef.current) cancelKeyRef.current = crypto.randomUUID();
    const { data, error } = await supabase.rpc("bill_cancel", {
      p_key: cancelKeyRef.current,
      p_billid: bill.billid,
      p_mode: mode,
      p_options: {
        expect: { finalized: Boolean(bill.finalized), paymentstatus: bill.paymentstatus },
        restore_older_stock: restoreOlderBill,
      },
    });
    if (error) throw new Error(CANCEL_ERRORS[error.message] || error.message);
    cancelKeyRef.current = null;
    setBills((prev) =>
      prev.map((b) => (b.billid === bill.billid ? { ...b, paymentstatus: BILL_STATUS.CANCELLED } : b))
    );
    return data;
  };

  const stockOutcome = (result) =>
    result.stock.length > 0 ? "Stock restored." : "Stock not changed.";

  const closeCancel = () => {
    cancelKeyRef.current = null;
    setCancelStep(null);
    setCancelBill(null);
  };

  const handleCancelDraft = async (bill) => {
    setCancelSaving(true);
    try {
      const result = await runCancel(bill, "draft");
      logActivity({ action: "update", entityType: "bill", entityId: bill.bill_number || bill.billid, summary: `Cancelled draft bill #${bill.bill_number || "(no number)"} for ${customerName(bill.customers)} — ${money(bill.totalamount)}` });
      toast.success(`Bill #${bill.billid} cancelled. ${stockOutcome(result)}`);
      closeCancel();
    } catch (e) {
      toast.error("Cancel failed", { description: e.message });
    } finally {
      setCancelSaving(false);
    }
  };

  const handleCancelFinalizedNoCustomer = async (bill) => {
    setCancelSaving(true);
    try {
      const result = await runCancel(bill, "no_customer");
      logActivity({ action: "update", entityType: "bill", entityId: bill.bill_number || bill.billid, summary: `Voided bill #${bill.bill_number || "(no number)"} — ${money(bill.totalamount)}` });
      toast.success(`Bill #${bill.billid} cancelled. ${stockOutcome(result)} No customer on record.`);
      closeCancel();
    } catch (e) {
      toast.error("Cancel failed", { description: e.message });
    } finally {
      setCancelSaving(false);
    }
  };

  const handleResolveReturnPayment = async () => {
    if (!cancelBill) return;
    setCancelSaving(true);
    try {
      const result = await runCancel(cancelBill, "return_payment");
      logActivity({ action: "update", entityType: "bill", entityId: cancelBill.bill_number || cancelBill.billid, summary: `Voided bill #${cancelBill.bill_number || "(no number)"} for ${customerName(cancelBill.customers)} (cash refund ${money(result.refund)}) — ${money(cancelBill.totalamount)}` });
      toast.success(`Bill #${cancelBill.billid} cancelled. Hand back ${formatINR(result.refund, 2)}. ${stockOutcome(result)}`);
      closeCancel();
    } catch (e) {
      toast.error("Cancel failed", { description: e.message });
    } finally {
      setCancelSaving(false);
    }
  };

  const handleResolveIssueStoreCredit = async () => {
    if (!cancelBill) return;
    const { billid: billId, orderdate } = cancelBill;
    const customerDisplayName = cancelBill.customers
      ? `${cancelBill.customers.first_name} ${cancelBill.customers.last_name || ""}`.trim()
      : "";
    setCancelSaving(true);
    try {
      const result = await runCancel(cancelBill, "store_credit");
      const creditAmount = Number(result.credit_added);

      const { data: receiptItems } = await supabase
        .from("bill_items")
        .select("product_name, quantity, mrp")
        .eq("billid", billId);
      flushSync(() => {
        setReceiptBill({
          billId,
          originalBillDate: orderdate,
          customerName: customerDisplayName,
          items: receiptItems || [],
          creditAmount,
          issueDate: new Date().toISOString(),
        });
      });
      try {
        if (receiptRef.current) {
          const blob = await generateInvoicePdf(receiptRef.current, 'a5');
          const url = URL.createObjectURL(blob);
          window.open(url, "_blank");
        }
      } catch (pdfErr) {
        toast.error("Receipt PDF failed", {
          description: pdfErr?.message || "Bill is cancelled. Credit added.",
        });
      }

      logActivity({ action: "update", entityType: "bill", entityId: cancelBill.bill_number || cancelBill.billid, summary: `Voided bill #${cancelBill.bill_number || "(no number)"} for ${customerName(cancelBill.customers)} (store credit ${money(creditAmount)})` });
      toast.success(`Bill #${billId} cancelled. ${formatINR(creditAmount, 2)} store credit added to ${customerDisplayName || "customer"}'s account.`);
      closeCancel();
      setReceiptBill(null);
    } catch (e) {
      toast.error("Cancel failed", { description: e.message });
    } finally {
      setCancelSaving(false);
    }
  };

  const handleStep1Continue = () => {
    if (!cancelBill) return;
    if (!cancelBill.finalized) {
      handleCancelDraft(cancelBill);
      return;
    }
    if (cancelBill.finalized && !cancelBill.customerid) {
      handleCancelFinalizedNoCustomer(cancelBill);
      return;
    }
    openResolveDialog(cancelBill);
  };

  // Display only: bill_cancel works the refund out again under its lock, with the same rule.
  const openResolveDialog = async (bill) => {
    setCancelSaving(true);
    try {
      const { data, error } = await supabase
        .from("bills")
        .select(
          "payment_amount, store_credit_used, exchange_credit_used, bill_payments(amount), " +
            "bill_items(exchanges(credit_amount)), exchanges(credit_amount)"
        )
        .eq("billid", bill.billid)
        .single();
      if (error) throw error;
      const received = receivedAmount(data) ?? 0;
      const exchangeGiven = round2(
        (data.bill_items || []).flatMap((bi) => bi.exchanges || []).reduce((s, e) => s + Number(e.credit_amount), 0)
      );
      // Exchange credit that paid for this bill goes back to pending in full, so any of it the
      // customer already took out here (cash back or store credit) comes off the refund first,
      // then off store credit. Same rule as bill_cancel, which refuses when neither covers it.
      const released = (data.exchanges || []).reduce((s, e) => s + Number(e.credit_amount), 0);
      const exchangePaidOut = Math.max(0, round2(released - Number(data.exchange_credit_used ?? 0)));
      const beforePaidOut = Math.max(0, round2(received - exchangeGiven));
      const fromRefund = Math.min(exchangePaidOut, beforePaidOut);
      setResolveFigures({
        received,
        exchangeGiven,
        exchangePaidOut,
        creditTaken: round2(exchangePaidOut - fromRefund),
        refund: round2(beforePaidOut - fromRefund),
        storeCreditUsed: Number(data.store_credit_used ?? 0),
      });
      setCancelStep("resolve");
    } catch (e) {
      toast.error("Could not read what the customer paid", { description: e.message });
    } finally {
      setCancelSaving(false);
    }
  };

  // Drafts only. A finalized bill is kept as a record and goes through Cancel.
  const handleDelete = async (bill) => {
    const { billid: billId } = bill;
    // Only a bill known to have moved no stock skips the restore: an older draft cannot ask here.
    const givesStockBack = bill.stock_reduced !== false;
    if (!window.confirm(`Delete draft Bill #${bill.bill_number || billId} for ${customerName(bill.customers)}? ${givesStockBack ? "This will restore stock." : "Stock will not change."}`)) return;

    // Optimistic removal
    setBills((prev) => prev.filter((b) => b.billid !== billId));

    try {
      // Status check, stock back, child rows and the bill itself are one bill_delete_draft
      // transaction: a failure leaves the draft exactly as it was.
      const photos = await listSlipPhotos(supabase, billId);
      const { error } = await supabase.rpc("bill_delete_draft", { p_billid: billId });
      // Gone already (another window, or an earlier press whose reply was lost): keep it off the list.
      if (error?.message === "BILL_NOT_FOUND") {
        toast.success(`Bill #${billId} was already deleted`);
        return;
      }
      if (error) throw new Error(DELETE_ERRORS[error.message] || error.message);
      await removeSlipFiles(supabase, photos);

      logActivity({ action: "delete", entityType: "bill", entityId: bill.bill_number || bill.billid, summary: `Deleted bill #${bill.bill_number || "(no number)"} for ${customerName(bill.customers)} — ${money(bill.totalamount)}` });
      toast.success(`Bill #${billId} deleted`);
    } catch (e) {
      // Revert optimistic removal
      setBills((prev) => {
        if (prev.some((b) => b.billid === billId)) return prev;
        return [...prev, bill].sort((a, b) => new Date(b.orderdate || 0) - new Date(a.orderdate || 0));
      });
      toast.error("Delete failed", { description: e.message });
    }
  };


  return (
    <div className="space-y-3">
      {/* Filters */}
      <FilterBar activeCount={activeFilterCount} onClear={clearFilters}>
        <FilterText
          label="Search bills"
          placeholder="Search by bill #, customer name, or phone"
          value={searchInput}
          onChange={setSearchInput}
          className="max-w-xs phone:max-w-none"
        />
        <FilterSelect
          label="Bill type"
          value={typeFilter}
          onChange={(v) => { setPage(1); setTypeFilter(v); }}
          className="w-fit"
        >
          <option value="all">All types</option>
          <option value="bos">Bill of Supply</option>
          <option value="invoice">Tax Invoice</option>
        </FilterSelect>
        <div className="relative" ref={statusMenuRef}>
          <button
            type="button"
            onClick={() => setStatusMenuOpen((o) => !o)}
            aria-expanded={statusMenuOpen}
            className={`${filterControlClass} w-fit whitespace-nowrap`}
          >
            Status: {statusButtonLabel} ▾
          </button>
          {statusMenuOpen && (
            <div className="absolute left-0 z-20 mt-1 w-48 rounded border bg-white p-2 shadow-md space-y-1">
              {STATUS_OPTIONS.map((o) => (
                <label key={o.value} className="flex phone:min-h-11 items-center gap-2 text-sm cursor-pointer px-1 py-0.5 rounded hover:bg-muted">
                  <input
                    type="checkbox"
                    checked={statusFilter.includes(o.value)}
                    onChange={() => toggleStatus(o.value)}
                    className="h-4 w-4 cursor-pointer"
                  />
                  {o.label}
                </label>
              ))}
              <button
                type="button"
                disabled={statusFilter.length === 0}
                onClick={() => { setPage(1); setStatusFilter([]); }}
                className="w-full text-left text-xs text-primary px-1 pt-1 border-t disabled:text-muted-foreground"
              >
                Clear
              </button>
            </div>
          )}
        </div>
        {/* The sortable column headings are not shown on a phone. */}
        <FilterSelect
          label="Sort bills"
          value={`${sort.key}:${sort.dir}`}
          onChange={(v) => {
            const [key, dir] = v.split(":");
            setPage(1);
            setSort({ key, dir });
          }}
          className="hidden phone:block"
        >
          {!PHONE_SORTS.some((o) => o.value === `${sort.key}:${sort.dir}`) && (
            <option value={`${sort.key}:${sort.dir}`}>Sorted by column</option>
          )}
          {PHONE_SORTS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </FilterSelect>
      </FilterBar>

      {/* Table */}
      <div className="border rounded-2xl overflow-x-auto">
        {loading && bills.length === 0 ? (
          <div className="p-4 flex items-center justify-center">
            <Loader2 className="animate-spin" />
          </div>
        ) : (
          <table className={`w-full text-sm phone:block ${loading ? "opacity-60" : ""}`}>
            <thead className="bg-muted phone:hidden">
              <tr>
                <th
                  className="p-2 text-left cursor-pointer select-none hover:bg-muted-foreground/10"
                  onClick={() => handleSortClick("bill_number")}
                >
                  Bill ID{sortIndicator("bill_number")}
                </th>
                <th className="p-2 text-left">Customer</th>
                <th className="p-2 text-left hidden xl:table-cell">Type</th>
                <th
                  className="p-2 text-left cursor-pointer select-none hover:bg-muted-foreground/10"
                  onClick={() => handleSortClick("orderdate")}
                >
                  Date{sortIndicator("orderdate")}
                </th>
                <th
                  className="p-2 text-right cursor-pointer select-none hover:bg-muted-foreground/10"
                  onClick={() => handleSortClick("totalamount")}
                >
                  Total{sortIndicator("totalamount")}
                </th>
                <th
                  className="p-2 text-right cursor-pointer select-none hover:bg-muted-foreground/10 hidden xl:table-cell"
                  onClick={() => handleSortClick("gst_total")}
                >
                  GST{sortIndicator("gst_total")}
                </th>
                <th
                  className="p-2 text-right cursor-pointer select-none hover:bg-muted-foreground/10 hidden lg:table-cell"
                  onClick={() => handleSortClick("discount_total")}
                >
                  Discount{sortIndicator("discount_total")}
                </th>
                <th className="p-2 text-right">Amount Received</th>
                <th
                  className="p-2 text-center cursor-pointer select-none hover:bg-muted-foreground/10"
                  onClick={() => handleSortClick("paymentstatus")}
                >
                  Status{sortIndicator("paymentstatus")}
                </th>
                <th className="p-2 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="phone:block">
              {bills.map((b) => (
                <tr
                  key={b.billid}
                  className="border-t phone:grid phone:grid-cols-[minmax(0,1fr)_auto] phone:gap-x-3 phone:gap-y-1 phone:p-3 phone:first:border-t-0"
                >
                  <td className="p-2 whitespace-nowrap phone:order-3 phone:flex phone:flex-wrap phone:items-baseline phone:gap-x-2 phone:p-0">
                    <div>{b.bill_number || b.billid}</div>
                    {b.bill_number && (
                      <div className="text-xs text-muted-foreground">
                        ID: {b.billid}
                      </div>
                    )}
                    {/* The Type column is hidden on narrow windows. */}
                    <div className="text-xs text-muted-foreground xl:hidden">
                      {b.document_type === "invoice" ? "Invoice" : "BoS"}
                    </div>
                  </td>
                  <td className="p-2 phone:order-1 phone:p-0 phone:text-base phone:font-semibold">
                    {b.customers
                      ? `${b.customers.first_name} ${b.customers.last_name || ""}`.trim()
                      : "—"}
                  </td>
                  <td className="p-2 hidden xl:table-cell">
                    <Badge variant={b.document_type === "invoice" ? "default" : "secondary"}>
                      {b.document_type === "invoice" ? "Tax Invoice" : "Bill of Supply"}
                    </Badge>
                  </td>
                  <td className="p-2 whitespace-nowrap phone:order-5 phone:p-0 phone:text-muted-foreground">
                    {b.orderdate ? formatDate(b.orderdate) : "—"}
                  </td>
                  <td className="p-2 text-right whitespace-nowrap phone:order-2 phone:p-0 phone:text-base phone:font-semibold phone:tabular-nums">
                    {formatINR(b.totalamount || 0, 2)}
                    {b.discount_total > 0 && (
                      <div className="text-xs font-normal text-muted-foreground tabular-nums">
                        {formatINR(b.discount_total, 0)} off
                      </div>
                    )}
                  </td>
                  <td className="p-2 text-right hidden xl:table-cell">
                    {formatINR(b.gst_total || 0, 2)}
                  </td>
                  <td className="p-2 text-right hidden lg:table-cell">
                    {b.discount_total != null && b.discount_total > 0
                      ? formatINR(b.discount_total, 2)
                      : "—"}
                  </td>
                  <td className="p-2 text-right whitespace-nowrap phone:order-6 phone:p-0">
                    <span className="hidden phone:inline text-muted-foreground">Received </span>
                    {b.amount_received != null
                      ? formatINR(b.amount_received, 2)
                      : "—"}
                    {Number(b.exchange_credit_used) > 0 && (
                      <div className="text-xs text-muted-foreground mt-0.5 tabular-nums">
                        Exchange: {formatINR(b.exchange_credit_used, 0)}
                      </div>
                    )}
                    {Number(b.store_credit_used) > 0 && (
                      <div className="text-xs text-muted-foreground tabular-nums">
                        Credit: {formatINR(b.store_credit_used, 0)}
                      </div>
                    )}
                    {b.refunded > 0 && (
                      <div className="text-xs text-muted-foreground tabular-nums">
                        Refunded: {formatINR(b.refunded, 0)}
                      </div>
                    )}
                    {b.credited > 0 && (
                      <div className="text-xs text-muted-foreground tabular-nums">
                        To store credit: {formatINR(b.credited, 0)}
                      </div>
                    )}
                  </td>
                  <td className="p-2 text-center phone:order-4 phone:p-0 phone:text-right">
                    <Badge
                      variant={
                        b.paymentstatus === "finalized"
                          ? "default"
                          : b.paymentstatus === "cancelled"
                            ? "destructive"
                            : "secondary"
                      }
                      className={
                        b.paymentstatus === "partial"
                          ? "bg-amber-100 text-amber-800 border border-amber-300 hover:bg-amber-100"
                          : undefined
                      }
                    >
                      {b.paymentstatus === "finalized"
                        ? "Finalized"
                        : b.paymentstatus === "cancelled"
                          ? "Cancelled"
                          : b.paymentstatus === "partial"
                            ? "Pending Payment"
                            : "Draft"}
                    </Badge>
                    {b.paymentstatus === "partial" && b.net_amount != null && b.payment_amount != null && (
                      <div className="text-xs text-red-600 mt-0.5 tabular-nums">
                        Due: {formatINR(Math.max(0, Number(b.net_amount) - Number(b.payment_amount)), 2)}
                      </div>
                    )}
                  </td>
                  <td className="p-2 phone:order-7 phone:col-span-2 phone:p-0 phone:pt-1">
                    {/* Two short rows on narrow windows, one row when there is room. */}
                    <div className="grid grid-cols-3 gap-0.5 justify-items-center phone:flex phone:justify-between xl:flex xl:gap-1 xl:justify-center">
                      {isWebsiteMethod(b.salesmethods) ? (
                        <span
                          className={`inline-flex h-9 w-9 items-center justify-center text-muted-foreground ${rowActionClass}`}
                          title="Online order bill: manage it in Online Orders"
                        >
                          <Globe className="h-4 w-4" />
                          <RowActionText>Online</RowActionText>
                        </span>
                      ) : !isEditableBill(b) ? (
                        <span
                          className={`inline-flex h-9 w-9 items-center justify-center text-muted-foreground ${rowActionClass}`}
                          title="Cancelled bill: create a new bill instead"
                          aria-label="Cancelled bill, cannot be edited"
                        >
                          <Pencil className="h-4 w-4 opacity-30" />
                          <RowActionText>Locked</RowActionText>
                        </span>
                      ) : (
                        <Button
                          size="icon"
                          variant="ghost"
                          className={rowActionClass}
                          onClick={() => onEdit(b.billid)}
                          title="Edit bill"
                          aria-label="Edit bill"
                        >
                          <Pencil className="h-4 w-4" />
                          <RowActionText>Edit</RowActionText>
                        </Button>
                      )}
                      <Button
                        size="icon"
                        variant="ghost"
                        disabled={!b.pdf_url}
                        className={`${rowActionClass} ${!b.pdf_url ? "opacity-40 cursor-not-allowed" : ""}`}
                        title={
                          b.pdf_url
                            ? "View invoice PDF"
                            : "PDF available after finalize"
                        }
                        aria-label="View invoice PDF"
                        onClick={() => handleViewPdf(b)}
                      >
                        <FileText className="h-4 w-4" />
                        <RowActionText>PDF</RowActionText>
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        disabled={!b.pdf_url || sendingSms.has(b.billid)}
                        className={`${rowActionClass} ${!b.pdf_url ? "opacity-40 cursor-not-allowed" : ""}`}
                        title={b.pdf_url ? "Send bill on WhatsApp" : "Finalize bill first to send on WhatsApp"}
                        aria-label="Send bill on WhatsApp"
                        onClick={() => handleSendSms(b)}
                      >
                        {sendingSms.has(b.billid)
                          ? <Loader2 className="h-4 w-4 animate-spin" />
                          : <MessageCircle className="h-4 w-4" />}
                        <RowActionText>WhatsApp</RowActionText>
                      </Button>
                      {/* A cancelled bill keeps finalized, but the PDF has no cancelled mark, so a new
                          one would print it as a valid sale. */}
                      {isLiveSale(b) && (
                        <Button
                          size="icon"
                          variant="ghost"
                          className={rowActionClass}
                          disabled={regeningBills.has(b.billid)}
                          title="Regenerate PDF"
                          aria-label="Regenerate PDF"
                          onClick={() => handleRegenPdf(b)}
                        >
                          {regeningBills.has(b.billid) ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <RefreshCw className="h-4 w-4" />
                          )}
                          <RowActionText>New PDF</RowActionText>
                        </Button>
                      )}
                      {b.paymentstatus !== "cancelled" && !isWebsiteMethod(b.salesmethods) && (
                        <Button
                          size="icon"
                          variant="ghost"
                          className={`hover:text-destructive ${rowActionClass}`}
                          title={
                            b.finalized
                              ? "Cancel finalized bill"
                              : "Cancel bill"
                          }
                          aria-label="Cancel bill"
                          onClick={() => openCancelFlow(b)}
                        >
                          <Ban className="h-4 w-4" />
                          <RowActionText>Cancel</RowActionText>
                        </Button>
                      )}
                      {isDeletableDraft(b) && !isWebsiteMethod(b.salesmethods) && (
                        <Button
                          size="icon"
                          variant="ghost"
                          className={rowActionClass}
                          title="Delete draft"
                          aria-label="Delete draft"
                          onClick={() => handleDelete(b)}
                        >
                          <Trash2 className="h-4 w-4" />
                          <RowActionText>Delete</RowActionText>
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {bills.length === 0 && (
                <tr>
                  <td
                    colSpan={10}
                    className="p-4 text-center text-muted-foreground"
                  >
                    No bills found
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination */}
      <div className="flex justify-between items-center">
        <div className="text-sm text-muted-foreground">Page {page}</div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
          >
            Prev
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!hasNextPage}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </Button>
        </div>
      </div>

      {/* Dialog 1 — Step 1 confirm */}
      <Dialog
        open={cancelStep === "confirm"}
        onOpenChange={(o) => {
          if (!o) closeCancel();
        }}
      >
        <DialogContent className="bg-white max-w-md">
          <DialogHeader>
            <DialogTitle>
              {cancelBill?.finalized
                ? `Cancel Finalized Bill #${cancelBill?.billid}?`
                : `Cancel Draft Bill #${cancelBill?.billid}?`}
            </DialogTitle>
            <DialogDescription>
              {cancelBill?.stock_reduced === false
                ? "This bill did not reduce stock, so stock will not change. This cannot be undone."
                : cancelBill?.stock_reduced == null
                  ? "This cannot be undone."
                  : "This will restore stock for all items. This cannot be undone."}
            </DialogDescription>
          </DialogHeader>
          {cancelBill && cancelBill.stock_reduced == null && (
            <div className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                id="restore-older-bill"
                checked={restoreOlderBill}
                onChange={(e) => setRestoreOlderBill(e.target.checked)}
                className="mt-0.5 h-4 w-4 cursor-pointer"
              />
              <label htmlFor="restore-older-bill" className="cursor-pointer">
                Put this bill's items back in stock. This is an older bill, so the website does not know whether it
                reduced stock. Untick if it did not.
              </label>
            </div>
          )}
          {cancelBill && (
            <div className="space-y-2 text-sm">
              <div>
                <span className="font-semibold">Customer:</span>{" "}
                {cancelBill.customers
                  ? `${cancelBill.customers.first_name} ${cancelBill.customers.last_name || ""}`.trim()
                  : "—"}
              </div>
              <div>
                <span className="font-semibold">Date:</span>{" "}
                {cancelBill.orderdate ? formatDate(cancelBill.orderdate) : "—"}
              </div>
              <div>
                <span className="font-semibold">Grand Total:</span>{" "}
                {formatINR(cancelBill.totalamount ?? 0, 2)}
              </div>
              <div>
                <span className="font-semibold">Status:</span>{" "}
                {cancelBill.finalized ? "Finalized" : "Draft"}
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-4">
            <Button
              variant="ghost"
              disabled={cancelSaving}
              onClick={closeCancel}
            >
              Keep Bill
            </Button>
            <Button
              variant={cancelBill?.finalized ? "default" : "destructive"}
              disabled={cancelSaving}
              onClick={handleStep1Continue}
            >
              {cancelSaving
                ? "Working..."
                : cancelBill?.finalized
                  ? "Continue"
                  : "Cancel Draft"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Dialog 2 — Step 2 resolution */}
      <Dialog
        open={cancelStep === "resolve"}
        onOpenChange={(o) => {
          if (!o) closeCancel();
        }}
      >
        <DialogContent className="bg-white max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>How would you like to resolve this?</DialogTitle>
            <DialogDescription>
              {cancelBill &&
                `Bill #${cancelBill.billid} (${formatINR(cancelBill.totalamount ?? 0, 2)}) was finalized. Choose a resolution for the customer.`}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1 text-sm">
            <div className="flex justify-between">
              <span>Paid by the customer</span>
              <span>{formatINR(resolveFigures.received, 2)}</span>
            </div>
            {resolveFigures.exchangeGiven > 0 && (
              <div className="flex justify-between">
                <span>Less exchange credit already given</span>
                <span>−{formatINR(resolveFigures.exchangeGiven, 2)}</span>
              </div>
            )}
            {resolveFigures.exchangePaidOut > 0 && (
              <div className="flex justify-between">
                <span>Less exchange credit already paid out</span>
                <span>−{formatINR(resolveFigures.exchangePaidOut, 2)}</span>
              </div>
            )}
            <div className="flex justify-between font-semibold">
              <span>To refund</span>
              <span>{formatINR(resolveFigures.refund, 2)}</span>
            </div>
            {resolveFigures.creditTaken > 0 && (
              <p className="text-xs text-muted-foreground">
                The exchange credit goes back to pending in full, so {formatINR(resolveFigures.creditTaken, 2)} paid
                out from it will be taken from the customer's store credit.
              </p>
            )}
          </div>
          <div className="space-y-2 pt-2">
            <Button
              variant="outline"
              className="w-full justify-start h-auto py-3"
              disabled={cancelSaving}
              onClick={handleResolveReturnPayment}
            >
              <div className="text-left">
                <div className="font-semibold">Return payment to customer</div>
                <div className="text-xs text-muted-foreground">
                  {resolveFigures.refund > 0
                    ? `Hand back ${formatINR(resolveFigures.refund, 2)}. No store credit issued.`
                    : "Nothing to hand back. No store credit issued."}
                </div>
              </div>
            </Button>
            <Button
              className="w-full justify-start h-auto py-3"
              disabled={cancelSaving}
              onClick={handleResolveIssueStoreCredit}
            >
              <div className="text-left">
                <div className="font-semibold">Issue store credit</div>
                <div className="text-xs opacity-90">
                  {resolveFigures.refund > 0
                    ? `${formatINR(resolveFigures.refund, 2)} will be added to `
                    : resolveFigures.received > 0
                      ? "Nothing is left to refund after exchange credit, so no store credit will be added to "
                      : "Nothing was paid on this bill, so no store credit will be added to "}
                  {cancelBill?.customers
                    ? `${cancelBill.customers.first_name} ${cancelBill.customers.last_name || ""}`.trim()
                    : "customer"}
                  's account.
                  {resolveFigures.storeCreditUsed > 0 &&
                    ` The ${formatINR(resolveFigures.storeCreditUsed, 2)} of store credit used on this bill is also returned.`}
                  {" "}A return receipt will be printed. If this looks wrong, adjust the customer's credit by hand.
                </div>
              </div>
            </Button>
          </div>
          <div className="flex justify-end pt-4">
            <Button
              variant="ghost"
              disabled={cancelSaving}
              onClick={closeCancel}
            >
              Go Back
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {billPdfOffscreen}

      {/* Off-screen ReturnReceiptView for PDF capture */}
      {receiptBill && (
        <div
          style={{
            position: "fixed",
            top: "-9999px",
            left: "-9999px",
            pointerEvents: "none",
          }}
          aria-hidden="true"
        >
          <ReturnReceiptView
            ref={receiptRef}
            billId={receiptBill.billId}
            originalBillDate={receiptBill.originalBillDate}
            customerName={receiptBill.customerName}
            items={receiptBill.items}
            creditAmount={receiptBill.creditAmount}
            issueDate={receiptBill.issueDate}
          />
        </div>
      )}
    </div>
  );
}
