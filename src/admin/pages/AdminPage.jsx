import React, { useState, useEffect, useRef } from "react";
import { supabase } from "../../lib/supabaseClient";
import CategoriesPage from "./CategoriesPage";
import SalespersonsPage from "./SalespersonsPage";
import AttributesTab from "../components/attributes/AttributesTab";
import AdminInvites from "../components/AdminInvites";
import FiguresDidNotLoad from "../components/FiguresDidNotLoad";
import { signedInRole } from "../lib/adminAccess";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from "../../components/ui/tabs";
import { toast } from "sonner";
import { formatINR } from "../../utility/formatCurrency";
import { logActivity } from "../../lib/activityLog";

const ROLES = [
  { value: "user", label: "User" },
  { value: "admin", label: "Admin" },
  { value: "superadmin", label: "Super Admin" },
];

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function getFinancialYear(year, month) {
  // month is 0-indexed; April = 3
  return month >= 3 ? year : year - 1;
}

export function MonthlySales() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    fetchMonthlySales();
  }, []);

  const fetchMonthlySales = async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase.rpc("monthly_sales");
      if (error) throw error;
      setRows((data || []).map(({ month, sales, cost }) => {
        const [year, monthNumber] = month.split("-").map(Number);
        return { year, month: monthNumber - 1, totalSales: Number(sales), totalPurchase: Number(cost) };
      }));
    } catch (err) {
      console.error("Error fetching monthly sales:", err);
      toast.error("Error", { description: err.message });
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="h-64 flex items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-t-4 border-orange-600 border-opacity-50" />
      </div>
    );
  }

  if (loadFailed) return <FiguresDidNotLoad />;

  let lastFY = null;

  return (
    <div className="rounded-md border">
      <Table className="phone-cards">
        <TableHeader>
          <TableRow>
            <TableHead>Month</TableHead>
            <TableHead className="text-right">Total Sales</TableHead>
            <TableHead className="text-right">Total Purchase Cost</TableHead>
            <TableHead className="text-right">Profit</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={4} className="text-center text-gray-400 py-8">
                No sales data found.
              </TableCell>
            </TableRow>
          ) : (
            rows.map((row) => {
              const fy = getFinancialYear(row.year, row.month);
              const showSeparator = fy !== lastFY;
              lastFY = fy;
              const fyLabel = `FY ${fy}–${String(fy + 1).slice(-2)} (Apr ${fy} – Mar ${fy + 1})`;
              const profit = row.totalSales - row.totalPurchase;
              const profitPct = row.totalSales > 0
                ? ((profit / row.totalSales) * 100).toFixed(1)
                : "0.0";
              return (
                <React.Fragment key={`${row.year}-${row.month}`}>
                  {showSeparator && (
                    <TableRow className="bg-gray-100 border-t-2 border-gray-300">
                      <TableCell
                        colSpan={4}
                        className="py-2 px-4 text-xs font-semibold text-gray-500 uppercase tracking-wider"
                      >
                        {fyLabel}
                      </TableCell>
                    </TableRow>
                  )}
                  <TableRow>
                    <TableCell className="phone-title font-medium">
                      {MONTH_NAMES[row.month]} {row.year}
                    </TableCell>
                    <TableCell data-label="Total Sales" className="text-right">
                      {formatINR(row.totalSales)}
                    </TableCell>
                    <TableCell data-label="Total Purchase Cost" className="text-right">
                      {formatINR(row.totalPurchase)}
                    </TableCell>
                    <TableCell data-label="Profit" className={`text-right font-medium ${profit >= 0 ? "text-green-600" : "text-red-600"}`}>
                      {formatINR(profit)} ({profitPct}%)
                    </TableCell>
                  </TableRow>
                </React.Fragment>
              );
            })
          )}
        </TableBody>
      </Table>
    </div>
  );
}

function UsersTab({ isSuperAdmin }) {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const isFetching = useRef(false);

  useEffect(() => {
    fetchUsers();
  }, []);

  const fetchUsers = async () => {
    if (isFetching.current) return;
    isFetching.current = true;
    try {
      setLoading(true);
      setError(null);
      const { data, error } = await supabase
        .from("profiles")
        .select("id, email, role, is_active")
        .order("email");
      if (error) throw error;
      setUsers(data);
    } catch (error) {
      console.error("Error fetching users:", error);
      setError("Failed to fetch users. Please try again later.");
      toast.error("Error", { description: error.message });
    } finally {
      setLoading(false);
      isFetching.current = false;
    }
  };

  const updateRole = async (userId, newRole) => {
    try {
      const { error } = await supabase
        .from("profiles")
        .update({ role: newRole })
        .eq("id", userId);
      if (error) throw error;
      const target = users.find((u) => u.id === userId);
      logActivity({
        action: "update",
        entityType: "user",
        entityId: userId,
        summary: `Changed role of user ${target?.email || "(unknown user)"}: ${target?.role || "?"} → ${newRole}`,
      });
      setUsers((prev) =>
        prev.map((u) => (u.id === userId ? { ...u, role: newRole } : u))
      );
      toast.success("Success", { description: "Role updated." });
    } catch (error) {
      console.error("Error updating role:", error);
      toast.error("Error", { description: "Failed to update role." });
    }
  };

  const toggleActive = async (userId, currentActive) => {
    try {
      const { error } = await supabase
        .from("profiles")
        .update({ is_active: !currentActive })
        .eq("id", userId);
      if (error) throw error;
      const target = users.find((u) => u.id === userId);
      logActivity({
        action: "update",
        entityType: "user",
        entityId: userId,
        summary: `${currentActive ? "Deactivated" : "Activated"} user ${target?.email || "(unknown user)"}`,
      });
      setUsers((prev) =>
        prev.map((u) => (u.id === userId ? { ...u, is_active: !currentActive } : u))
      );
      toast.success("Success", { description: currentActive ? "User deactivated." : "User reactivated." });
    } catch (error) {
      console.error("Error toggling active:", error);
      toast.error("Error", { description: "Failed to update user status." });
    }
  };

  if (loading) {
    return (
      <div className="h-64 flex items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-t-4 border-orange-600 border-opacity-50" />
      </div>
    );
  }

  if (error) {
    return <div className="text-red-500 text-center py-4">{error}</div>;
  }

  return (
    <div className="space-y-4">
    {isSuperAdmin && <AdminInvites />}
    <div className="rounded-md border">
      <Table className="phone-cards">
        <TableHeader>
          <TableRow>
            <TableHead>Email</TableHead>
            <TableHead>Role</TableHead>
            <TableHead>Status</TableHead>
            {isSuperAdmin && <TableHead>Change Role</TableHead>}
            {isSuperAdmin && <TableHead></TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {users.map((user) => {
            const inactive = user.is_active === false;
            const isSuperAdminRow = user.role === "superadmin";
            return (
              <TableRow key={user.id} className={inactive ? "opacity-40" : ""}>
                <TableCell className="phone-title">{user.email}</TableCell>
                <TableCell data-label="Role" className={`capitalize ${isSuperAdmin ? "phone-hide" : ""}`}>{user.role === "superadmin" ? "Super Admin" : user.role}</TableCell>
                <TableCell data-label="Status">
                  <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${inactive ? "bg-gray-100 text-gray-500" : "bg-green-100 text-green-700"}`}>
                    {inactive ? "Inactive" : "Active"}
                  </span>
                </TableCell>
                {isSuperAdmin && (
                  <TableCell data-label="Role">
                    <Select
                      value={user.role}
                      onValueChange={(newRole) => {
                        if (newRole !== user.role) updateRole(user.id, newRole);
                      }}
                    >
                      <SelectTrigger className="w-[150px]">
                        <SelectValue placeholder="Select role" />
                      </SelectTrigger>
                      <SelectContent className="bg-white border border-gray-200 shadow-md rounded-md">
                        {ROLES.map((role) => (
                          <SelectItem
                            key={role.value}
                            value={role.value}
                            className="bg-white border border-gray-200 shadow-md rounded-md"
                          >
                            {role.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                )}
                {isSuperAdmin && (
                  <TableCell>
                    {!isSuperAdminRow && (
                      <button
                        onClick={() => toggleActive(user.id, user.is_active !== false)}
                        className={`text-xs px-3 py-1 phone:min-h-11 phone:text-sm rounded border font-medium transition ${
                          inactive
                            ? "border-green-500 text-green-600 hover:bg-green-50"
                            : "border-red-400 text-red-500 hover:bg-red-50"
                        }`}
                      >
                        {inactive ? "Reactivate" : "Deactivate"}
                      </button>
                    )}
                  </TableCell>
                )}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
    </div>
  );
}

export default function AdminPage() {
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);

  useEffect(() => {
    signedInRole(supabase)
      .then((role) => setIsSuperAdmin(role === "superadmin"))
      .catch((err) => console.error("[AdminPage] role read failed:", err.message));
  }, []);

  return (
    <div className="space-y-6">
      <h2 className="text-2xl font-semibold">Admin</h2>
      <Tabs defaultValue="users">
        <TabsList>
          <TabsTrigger value="users">Users</TabsTrigger>
          {isSuperAdmin && <TabsTrigger value="categories">Categories</TabsTrigger>}
          {isSuperAdmin && <TabsTrigger value="salespersons">Salespersons</TabsTrigger>}
          {isSuperAdmin && (
            <TabsTrigger value="monthly-sales">Monthly Sales</TabsTrigger>
          )}
          {isSuperAdmin && (
            <TabsTrigger value="attributes">Attributes</TabsTrigger>
          )}
        </TabsList>
        <TabsContent value="users">
          <UsersTab isSuperAdmin={isSuperAdmin} />
        </TabsContent>
        {isSuperAdmin && (
          <TabsContent value="categories">
            <CategoriesPage />
          </TabsContent>
        )}
        {isSuperAdmin && (
          <TabsContent value="salespersons">
            <SalespersonsPage />
          </TabsContent>
        )}
        {isSuperAdmin && (
          <TabsContent value="monthly-sales">
            <MonthlySales />
          </TabsContent>
        )}
        {isSuperAdmin && (
          <TabsContent value="attributes">
            <AttributesTab />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
