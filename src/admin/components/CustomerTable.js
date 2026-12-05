// src/admin/components/CustomerTable.js
import React, { useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { Input } from "../../components/ui/input";
import { Button } from "../../components/ui/button";
import CustomerForm from "./CustomerForm";
import { Badge } from "../../components/ui/badge";
import { formatPhone } from "../../utility/formatPhone";
import { formatINR } from "../../utility/formatCurrency";
import { Pencil, Trash2 } from "lucide-react"
import {formatDate} from "../../utility/dateFormat"
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider,
} from "../../components/ui/tooltip";
import { toast } from "sonner";
import { useTableFilters } from "../hooks/useTableFilters";
import { logActivity } from "../../lib/activityLog";
import { onlyLiveSales } from "../lib/billStatus";
import { fetchAllRows } from "../lib/fetchAllRows";
import { customerName } from "../../utility/activitySummary";
import { Checkbox } from "../../components/ui/checkbox";
import {
  COMMUNITY_STATUS_LABELS,
  BULK_COMMUNITY_STATUSES,
  setCommunityStatus,
} from "../lib/customerMarketing";

const INITIAL_FILTERS = {
  first_name: "",
  last_name: "",
  phone: "",
  referred_by: "",
  email: "",
  loyalty_tier: "",
  community_status: "",
};

const FILTER_SELECT_CLASS =
  "w-full h-6 px-1 rounded-md text-center bg-gray-50 border border-gray-200 text-gray-600 focus:ring-1 focus:ring-primary";

export default function CustomerTable({ onEditCustomer, refreshSignal }) {
  const [customers, setCustomers] = useState([]);
  const { filters, setFilter, debouncedFilters } = useTableFilters(INITIAL_FILTERS);

  const [page, setPage] = useState(1);
  const rowsPerPage = 15;
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bulkUpdating, setBulkUpdating] = useState(false);

  useEffect(() => {
    fetchCustomers();
  }, [refreshSignal]);

  // Clear selection with the filter so a bulk action never touches rows the
  // admin can no longer see.
  useEffect(() => {
    setPage(1);
    setSelectedIds(new Set());
  }, [filters]);

  const fetchCustomers = async () => {
    // 1. Customers with referrer join, and 2. aggregation data from bills (only finalized, not
    //    cancelled), fetched side by side: neither needs the other. Aggregate in JS.
    const [customersResult, billsResult] = await Promise.allSettled([
      fetchAllRows(() =>
        supabase
          .from("customers")
          .select("*, referred_by_data:referred_by(first_name, last_name)")
          .order("created_at", { ascending: false })
          .order("customerid", { ascending: false }),
      ),
      fetchAllRows(() =>
        onlyLiveSales(
          supabase
            .from("bills")
            .select("customerid, totalamount, exchange_credit_used, orderdate, paymentstatus, finalized"),
        ).order("billid"),
      ),
    ]);
    if (customersResult.status === "rejected") {
      console.error("Error fetching customers:", customersResult.reason.message);
      return;
    }
    const customersData = customersResult.value;
    if (billsResult.status === "rejected") {
      console.error("Error fetching bills for aggregation:", billsResult.reason.message);
      setCustomers(customersData || []);
      return;
    }
    const billsData = billsResult.value;

    // 3. Aggregate per customer: sum(totalamount - exchange_credit_used), max(orderdate)
    //    total_spend = full goods value minus exchange credit (which is not real money spent)
    //    store_credit_used is already part of totalamount so no need to add it separately
    const aggByCustomer = {};
    for (const b of billsData || []) {
      if (b.customerid == null) continue;
      const total = Number(b.totalamount ?? 0);
      const exchangeCredit = Number(b.exchange_credit_used ?? 0);
      const prev = aggByCustomer[b.customerid] || { total_spend: 0, last_purchased_at: null };
      prev.total_spend += total - exchangeCredit;
      if (b.orderdate && (!prev.last_purchased_at || b.orderdate > prev.last_purchased_at)) {
        prev.last_purchased_at = b.orderdate;
      }
      aggByCustomer[b.customerid] = prev;
    }

    // 4. Merge: derived fields win over stored columns (which are now stale)
    const merged = (customersData || []).map((c) => {
      const agg = aggByCustomer[c.customerid] || { total_spend: 0, last_purchased_at: null };
      return {
        ...c,
        total_spend: agg.total_spend,
        last_purchased_at: agg.last_purchased_at ?? null,
      };
    });

    setCustomers(merged);
  };

  const handleDelete = async (customer_ulid) => {
    const confirm = window.confirm(
      "Are you sure you want to delete this customer?"
    );
    if (!confirm) return;

    const { error } = await supabase
      .from("customers")
      .delete()
      .eq("customer_ulid", customer_ulid);

    if (error) {
      toast.error("Error deleting customer", { description: error.message });
    } else {
      const deleted = customers.find((c) => c.customer_ulid === customer_ulid);
      logActivity({
        action: "delete",
        entityType: "customer",
        entityId: deleted?.customerid ?? customer_ulid,
        summary: `Deleted customer ${customerName(deleted)}${deleted?.phone ? ` (${deleted.phone})` : ""}`,
      });
      fetchCustomers(); // Refresh table
      toast.success("Customer deleted successfully");
    }
  };
  const safe = (v) => (v || "").toString().toLowerCase();

  const filteredCustomers = customers.filter((c) => {
    const referredName = c.referred_by_data
      ? `${c.referred_by_data.first_name} ${c.referred_by_data.last_name}`
      : "";
    return (
      safe(c.first_name).includes(safe(debouncedFilters.first_name)) &&
      safe(c.last_name).includes(safe(debouncedFilters.last_name)) &&
      safe(c.phone).includes(safe(debouncedFilters.phone)) &&
      safe(c.email).includes(safe(debouncedFilters.email)) &&
      safe(c.loyalty_tier).includes(safe(debouncedFilters.loyalty_tier)) &&
      safe(referredName).includes(safe(debouncedFilters.referred_by)) &&
      (!debouncedFilters.community_status ||
        c.community_status === debouncedFilters.community_status)
    );
  });

  const paginatedCustomers = filteredCustomers.slice(
    (page - 1) * rowsPerPage,
    page * rowsPerPage
  );

  const pageIds = paginatedCustomers.map((c) => c.customerid);
  const allPageSelected =
    pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));

  const toggleSelected = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const togglePageSelected = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      pageIds.forEach((id) =>
        allPageSelected ? next.delete(id) : next.add(id),
      );
      return next;
    });
  };

  const handleBulkCommunityStatus = async (status) => {
    const ids = [...selectedIds];
    const label = COMMUNITY_STATUS_LABELS[status];
    setBulkUpdating(true);
    try {
      const updated = await setCommunityStatus(ids, status);
      if (updated === ids.length) {
        toast.success(`Marked ${updated} customer(s) as ${label}`);
      } else {
        toast.warning(`Marked ${updated} of ${ids.length} customer(s) as ${label}`);
      }
      setSelectedIds(new Set());
      fetchCustomers();
    } catch (err) {
      toast.error(`Could not mark ${ids.length} customer(s) as ${label}`, {
        description: err.message,
      });
    } finally {
      setBulkUpdating(false);
    }
  };

  return (
    <TooltipProvider>
      <div className="overflow-auto border rounded-md">
        <div className="flex justify-between items-center px-4 py-2 bg-gray-50 border-b">
          <h3 className="text-lg font-semibold text-gray-700">Customers</h3>
          {selectedIds.size > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-sm text-gray-600">
                {selectedIds.size} selected · Community:
              </span>
              {BULK_COMMUNITY_STATUSES.map((status) => (
                <Button
                  key={status}
                  variant="outline"
                  size="sm"
                  disabled={bulkUpdating}
                  onClick={() => handleBulkCommunityStatus(status)}
                >
                  {COMMUNITY_STATUS_LABELS[status]}
                </Button>
              ))}
              <Button
                variant="ghost"
                size="sm"
                disabled={bulkUpdating}
                onClick={() => setSelectedIds(new Set())}
              >
                Clear
              </Button>
            </div>
          )}
          <CustomerForm
            triggerLabel="Add Customer"
            onSubmit={() => fetchCustomers()}
          />
        </div>

        <table className="min-w-full text-sm text-left table-fixed">
          <thead className="bg-gray-100">
            <tr>
              <th className="p-2 text-center w-[40px]">
                <Checkbox
                  aria-label="Select all on page"
                  checked={allPageSelected}
                  onCheckedChange={togglePageSelected}
                />
              </th>
              <th className="p-2 text-center w-[140px]">First Name</th>
              <th className="p-2 text-center w-[140px]">Last Name</th>
              <th className="p-2 text-center w-[180px]">Phone</th>
              <th className="p-2 text-center w-[180px]">Referred By</th>
              <th className="p-2 text-center w-[200px]">Email</th>
              <th className="p-2 text-center w-[50px]">Loyalty</th>
              <th className="p-2 text-center w-[80px]">Store Credit</th>
              <th className="p-2 text-center w-[50px]">Total Spend</th>
              <th className="p-2 text-center w-[50px]">Last Purchase</th>
              <th className="p-2 text-center w-[110px]">Community</th>
              <th className="p-2 text-center w-[50px]">Actions</th>
            </tr>
            <tr className="bg-white text-xs text-gray-400 text-center border-t">
              {[
                "",
                "first_name",
                "last_name",
                "phone",
                "referred_by",
                "email",
                "loyalty_tier",
                "",
                "",
                "",
                "community_status",
                "",
              ].map((key, idx) => (
                <th key={idx} className="p-1 text-center">
                  {key === "community_status" ? (
                    <select
                      aria-label="Filter by community status"
                      value={filters.community_status}
                      onChange={(e) =>
                        setFilter("community_status", e.target.value)
                      }
                      className={FILTER_SELECT_CLASS}
                    >
                      <option value="">All</option>
                      {Object.entries(COMMUNITY_STATUS_LABELS).map(
                        ([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ),
                      )}
                    </select>
                  ) : key ? (
                    <Input
                      type="text"
                      placeholder="Filter"
                      value={filters[key]}
                      onChange={(e) =>
                        setFilter(key, e.target.value)
                      }
                      className="w-full h-6 px-2 py-1 rounded-md text-center bg-gray-50 border border-gray-200 text-gray-600 placeholder:text-gray-300 focus:ring-1 focus:ring-primary"
                    />
                  ) : null}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filteredCustomers.length === 0 ? (
              <tr className="border-t">
                <td
                  colSpan={12}
                  className="p-2 text-center w-[140px] py-4 text-gray-500"
                >
                  No customers found
                </td>
              </tr>
            ) : (
              paginatedCustomers.map((customer) => (
                <tr key={customer.customer_ulid} className="border-t">
                  <td className="p-2 text-center w-[40px]">
                    <Checkbox
                      aria-label={`Select ${customerName(customer)}`}
                      checked={selectedIds.has(customer.customerid)}
                      onCheckedChange={() => toggleSelected(customer.customerid)}
                    />
                  </td>
                  <td className="p-2 text-center w-[140px]">
                    {customer.first_name}
                  </td>
                  <td className="p-2 text-center w-[140px]">
                    {customer.last_name}
                  </td>
                  <td className="p-2 text-center w-[180px]">
                    {formatPhone(customer.phone)}
                  </td>
                  <td className="p-2 text-center w-[180px]">
                    {customer.referred_by_data
                      ? `${customer.referred_by_data.first_name} ${customer.referred_by_data.last_name || ""}`.trim()
                      : "-"}
                  </td>
                  <td className="p-2 text-center w-[200px] overflow-hidden text-ellipsis whitespace-nowrap">
                    {customer.email}
                  </td>

                  <td className="p-2 text-center w-[50px]">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Badge
                          variant="outline"
                          className={`
                          ${
                            customer.loyalty_tier === "bronze"
                              ? "bg-orange-400 text-black border-none"
                              : customer.loyalty_tier === "silver"
                                ? "bg-zinc-300 text-black border-none"
                                : customer.loyalty_tier === "gold"
                                  ? "bg-yellow-400 text-black border-none"
                                  : customer.loyalty_tier === "platinum"
                                    ? "bg-indigo-200 text-black border-none"
                                    : "bg-gray-100 text-gray-600"
                          }
                        `}
                        >
                          {customer.loyalty_tier || "-"}
                        </Badge>
                      </TooltipTrigger>
                      {customer.customer_notes && (
                        <TooltipContent className="max-w-xs whitespace-pre-wrap bg-white text-black shadow-md border border-gray-200 p-2 rounded-md">
                          {customer.customer_notes}
                        </TooltipContent>
                      )}
                    </Tooltip>
                  </td>
                  <td className="p-2 text-center w-[80px] tabular-nums">
                    {formatINR(customer.store_credit || 0, 2)}
                  </td>
                  <td className="p-2 text-left w-[50px]">
                    {formatINR(customer.total_spend || 0, 2)}
                  </td>
                  <td className="p-2 text-center w-[50px]">
                    {customer.last_purchased_at
                      ? formatDate(customer.last_purchased_at)
                      : "-"}
                  </td>
                  <td className="p-2 text-center w-[110px]">
                    {COMMUNITY_STATUS_LABELS[customer.community_status] ||
                      customer.community_status ||
                      "-"}
                  </td>
                  <td className="p-2 text-center w-[50px] flex justify-center gap-2">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <CustomerForm
                          triggerButton={
                            <Button
                              variant="ghost"
                              size="icon"
                              className="text-yellow-600 hover:bg-yellow-100"
                            >
                              <Pencil className="h-4 w-4" />
                            </Button>
                          }
                          defaultValues={customer}
                          onSubmit={() => fetchCustomers()}
                        />
                      </TooltipTrigger>
                      <TooltipContent>Edit</TooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="text-red-600 hover:bg-red-100"
                          onClick={() => handleDelete(customer.customer_ulid)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Delete</TooltipContent>
                    </Tooltip>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        <div className="flex justify-center items-center gap-4 py-4">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPage((p) => Math.max(p - 1, 1))}
            disabled={page === 1}
          >
            Previous
          </Button>
          <span className="text-sm text-gray-600">Page {page}</span>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              setPage((p) =>
                p * rowsPerPage >= filteredCustomers.length ? p : p + 1,
              )
            }
            disabled={page * rowsPerPage >= filteredCustomers.length}
          >
            Next
          </Button>
        </div>
      </div>
    </TooltipProvider>
  );
}
