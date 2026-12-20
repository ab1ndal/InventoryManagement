import { useState, useEffect } from "react";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { Button } from "../../../components/ui/button";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "../../../components/ui/select";
import CustomDropdown from "../../../components/CustomDropdown";
import { supabase } from "../../../lib/supabaseClient";
import { useToast } from "../../../components/hooks/use-toast";
import { v4 as uuidv4 } from "uuid";
import { encodePriceToZCode, decodeZCodeToPrice } from "../../../utility/zCode";

function getBCXPrefix(date = new Date()) {
  const yy = String(date.getFullYear()).slice(-2);
  return `BCX${yy}`;
}

async function getNextManualItemId() {
  const prefix = getBCXPrefix();
  const { data: maxNum, error } = await supabase.rpc("get_max_manual_item_suffix", {
    p_prefix: prefix,
  });
  if (error) throw new Error("Could not generate item ID: " + error.message);

  const yearDigits = prefix.slice(3); // "25"
  const maxStr = maxNum ? String(maxNum) : "";
  const suffixNow =
    maxStr.startsWith(yearDigits)
      ? parseInt(maxStr.slice(yearDigits.length) || "0", 10)
      : 0;

  const nextSuffix = suffixNow + 1;
  return `${prefix}${String(nextSuffix).padStart(3, "0")}`;
}

// Size and colour are optional here. Items made before these were lists can hold typed text
// ("Free Size", "Blue, Black"): it stays on offer so editing another field does not lose it.
function optionsWith(listed, current) {
  const known = !current || listed.some((o) => o.value === current);
  return [{ value: "", label: "— none —" }, ...(known ? [] : [{ value: current, label: current }]), ...listed];
}

export default function ManualItemForm({ onAdd, initialVal, salespersons = [] }) {
  const { toast } = useToast();
  const isEditing = !!initialVal;
  const [categories, setCategories] = useState([]);
  const [sizes, setSizes] = useState([]);
  const [colors, setColors] = useState([]);
  const [saving, setSaving] = useState(false);

  // Form fields
  const [categoryId, setCategoryId] = useState(initialVal?.categoryid || "");
  const [name, setName] = useState(initialVal?.product_name || initialVal?.manual_name || "");
  const [size, setSize] = useState(initialVal?.size || "");
  const [color, setColor] = useState(initialVal?.color || "");
  const [qty, setQty] = useState(initialVal?.quantity || 1);
  const [mrp, setMrp] = useState(initialVal?.mrp || "");
  const [discountPct, setDiscountPct] = useState(initialVal?.quickDiscountPct ?? 0);
  const [alterationCharge, setAlterationCharge] = useState(initialVal?.alteration_charge || "");
  const [stitchType, setStitchType] = useState(initialVal?.stitchType || 'unstitched');
  const [gstRate, setGstRate] = useState(String(initialVal?.gstRate ?? 5));
  const [zCode, setZCode] = useState(
    initialVal?.cost_price ? encodePriceToZCode(initialVal.cost_price) : ""
  );
  const [salespersonId, setSalespersonId] = useState(initialVal?.salesperson_id || null);
  const [unitType, setUnitType] = useState(initialVal?.unit_type || "piece");
  // Fabric sold by the metre has a length, which is the quantity, and no size.
  const isMeter = unitType === "meter";
  const savedSize = isMeter ? null : size || null;

  useEffect(() => {
    supabase
      .from("categories")
      .select("categoryid, name")
      .order("name")
      .then(({ data }) => {
        const list = data || [];
        setCategories(list);
        if (!categoryId && initialVal?.category) {
          const match = list.find((c) => c.name === initialVal.category);
          if (match) setCategoryId(match.categoryid);
        }
      });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The inventory's own lists, as in AddVariantStock, so one colour is not spelled two ways.
  useEffect(() => {
    let stale = false;
    Promise.all([
      supabase.from("sizes").select("code, label").order("sort_order"),
      supabase.from("colors").select("code").order("code"),
    ]).then(([s, c]) => {
      if (stale) return;
      if (s.error || c.error) {
        toast({
          title: "Could not load sizes and colours",
          description: (s.error || c.error).message,
          variant: "destructive",
        });
      }
      setSizes((s.data || []).map((row) => ({ value: row.code, label: row.label })));
      setColors((c.data || []).map((row) => ({ value: row.code, label: row.code })));
    });
    return () => {
      stale = true;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-compute GST from stitchType + MRP + discount
  useEffect(() => {
    const pricePerPiece = Number(mrp || 0) * (1 - Number(discountPct || 0) / 100);
    const autoGst = stitchType === 'stitched' && pricePerPiece > 2500 ? 18 : 5;
    setGstRate(String(autoGst));
  }, [stitchType, mrp, discountPct]);

  async function handleSubmit() {
    if (!name.trim()) return;
    if (!categoryId) {
      toast({ title: "Category is required", variant: "destructive" });
      return;
    }
    const purchasePrice = decodeZCodeToPrice(zCode);
    if (!zCode.trim() || purchasePrice <= 0) {
      toast({ title: "A valid Z code (purchase price) is required", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      let manualItemId;
      if (isEditing) {
        manualItemId = initialVal.productid || initialVal.manual_code || null;
        const { error } = await supabase
          .from("manual_items")
          .update({
            name: name.trim(),
            categoryid: categoryId || null,
            size: savedSize,
            color: color || null,
            purchase_price: purchasePrice,
            mrp: Number(mrp) || 0,
          })
          .eq("manual_item_id", manualItemId);
        if (error) throw new Error(error.message);
      } else {
        manualItemId = await getNextManualItemId();
        const { error } = await supabase.from("manual_items").insert({
          manual_item_id: manualItemId,
          name: name.trim(),
          categoryid: categoryId || null,
          size: savedSize,
          color: color || null,
          purchase_price: purchasePrice,
          mrp: Number(mrp) || 0,
          // Made for this line: what it sells (3.5 m of fabric, 2 pieces) is what exists, so the
          // sale brings it to 0 (schema/migration_manual_item_stock.sql).
          stock: Number(qty) || 1,
        });
        if (error) throw new Error(error.message);
        toast({ title: `Manual item added — ${manualItemId}` });
      }

      onAdd({
        _id: uuidv4(),
        source: "manual",
        productid: manualItemId,
        product_name: name.trim(),
        manual_name: name.trim(),
        manual_code: manualItemId,
        categoryid: categoryId || null,
        category: categoryId || null,
        manual_category: categoryId || null,
        size: savedSize,
        color: color || null,
        quantity: Number(qty) || 1,
        mrp: Number(mrp) || 0,
        quickDiscountPct: Number(discountPct) || 0,
        gstRate: Number(gstRate),
        alteration_charge: Number(alterationCharge) || 0,
        cost_price: purchasePrice,
        stitchType,
        unit_type: unitType,
        salesperson_id: salespersonId || null,
      });
    } catch (e) {
      toast({ title: "Failed to add item", description: e.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid gap-4">
      {/* Stitched / Unstitched toggle */}
      <div className="grid gap-1">
        <Label>Item Type</Label>
        <div className="flex rounded-md border overflow-hidden w-fit">
          <button
            type="button"
            className={`px-4 py-1.5 text-sm font-medium transition-colors ${stitchType === 'unstitched' ? 'bg-primary text-primary-foreground' : 'bg-background text-muted-foreground hover:bg-muted'}`}
            onClick={() => setStitchType('unstitched')}
          >
            Unstitched
          </button>
          <button
            type="button"
            className={`px-4 py-1.5 text-sm font-medium transition-colors ${stitchType === 'stitched' ? 'bg-primary text-primary-foreground' : 'bg-background text-muted-foreground hover:bg-muted'}`}
            onClick={() => setStitchType('stitched')}
          >
            Stitched
          </button>
        </div>
      </div>

      {/* Piece / Meter toggle */}
      <div className="grid gap-1">
        <Label>Unit</Label>
        <div className="flex rounded-md border overflow-hidden w-fit">
          <button
            type="button"
            className={`px-4 py-1.5 text-sm font-medium transition-colors ${unitType === 'piece' ? 'bg-primary text-primary-foreground' : 'bg-background text-muted-foreground hover:bg-muted'}`}
            onClick={() => setUnitType('piece')}
          >
            Piece
          </button>
          <button
            type="button"
            className={`px-4 py-1.5 text-sm font-medium transition-colors ${unitType === 'meter' ? 'bg-primary text-primary-foreground' : 'bg-background text-muted-foreground hover:bg-muted'}`}
            onClick={() => setUnitType('meter')}
          >
            Meter
          </button>
        </div>
      </div>

      {/* Item Details */}
      <div>
        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">
          Item Details
        </p>
        <div className="grid grid-cols-2 gap-2">
          <div className="grid gap-1">
            <Label>
              Product Name <span className="text-destructive">*</span>
            </Label>
            <Input
              placeholder="Item name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="grid gap-1">
            <Label>
              Category <span className="text-destructive">*</span>
            </Label>
            <select
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm"
              value={categoryId}
              onChange={(e) => {
                const val = e.target.value;
                setCategoryId(val);
                const cat = categories.find((c) => c.categoryid === val);
                if (cat?.categoryid?.startsWith("FAB-")) setUnitType("meter");
              }}
            >
              <option value="">— none —</option>
              {categories.map((c) => (
                <option key={c.categoryid} value={c.categoryid}>{c.name}</option>
              ))}
            </select>
          </div>
          {!isMeter && (
            <div className="grid gap-1">
              <Label>Size</Label>
              <CustomDropdown
                ariaLabel="Size"
                value={size}
                onChange={setSize}
                options={optionsWith(sizes, initialVal?.size)}
              />
            </div>
          )}
          <div className="grid gap-1">
            <Label>Color</Label>
            <CustomDropdown
              ariaLabel="Color"
              value={color}
              onChange={setColor}
              options={optionsWith(colors, initialVal?.color)}
            />
          </div>
        </div>
      </div>

      {/* Pricing */}
      <div>
        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">
          Pricing
        </p>
        <div className="grid grid-cols-2 gap-2">
          <div className="grid gap-1">
            <Label>Qty{unitType === 'meter' && <span className="text-xs text-muted-foreground ml-1">(m)</span>}</Label>
            <Input
              type="number"
              min={unitType === 'meter' ? 0.01 : 1}
              step={unitType === 'meter' ? 0.01 : 1}
              value={qty}
              onChange={(e) => setQty(e.target.value)}
            />
          </div>
          <div className="grid gap-1">
            <Label>MRP (Rs){unitType === 'meter' && <span className="text-xs text-muted-foreground ml-1">/m</span>}</Label>
            <Input
              type="number"
              placeholder="0.00"
              value={mrp}
              onChange={(e) => setMrp(e.target.value)}
            />
          </div>
          <div className="grid gap-1">
            <Label>Discount %</Label>
            <Input
              type="number"
              min={0}
              max={50}
              placeholder="0"
              value={discountPct}
              onFocus={() => { if (Number(discountPct) === 0) setDiscountPct(""); }}
              onChange={(e) => setDiscountPct(e.target.value)}
              onBlur={() => {
                const num = Math.min(50, Math.max(0, Number(discountPct) || 0));
                setDiscountPct(num);
              }}
            />
          </div>
          <div className="grid gap-1">
            <Label>Alteration Charge <span className="text-xs text-muted-foreground">(incl. 5% GST)</span></Label>
            <Input
              type="number"
              placeholder="0.00"
              value={alterationCharge}
              onChange={(e) => setAlterationCharge(e.target.value)}
            />
          </div>
          <div className="grid gap-1">
            <Label>GST Rate (auto)</Label>
            <div className="flex items-center h-9 px-3 rounded-md border bg-muted text-sm font-medium">
              {gstRate}%
              <span className="ml-2 text-xs text-muted-foreground font-normal">
                {stitchType === 'unstitched' ? 'unstitched' : (Number(gstRate) === 18 ? 'stitched >₹2500' : 'stitched ≤₹2500')}
              </span>
            </div>
          </div>
          <div className="grid gap-1">
            <Label>
              Z Code (Purchase Price) <span className="text-destructive">*</span>
            </Label>
            <Input
              placeholder="e.g. ZABCD"
              value={zCode}
              onChange={(e) => setZCode(e.target.value.toUpperCase())}
            />
            <p className="text-xs text-muted-foreground">
              Internal only — not shown to customer
            </p>
          </div>
        </div>
      </div>

      {salespersons.length > 0 && (
        <div className="grid gap-1">
          <Label>Salesperson (optional)</Label>
          <Select
            value={salespersonId ? String(salespersonId) : "__none__"}
            onValueChange={(v) => setSalespersonId(v === "__none__" ? null : Number(v))}
          >
            <SelectTrigger>
              <SelectValue placeholder="— none —" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__">— none —</SelectItem>
              {salespersons.map((s) => (
                <SelectItem key={s.salesperson_id} value={String(s.salesperson_id)}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <Button
        onClick={handleSubmit}
        disabled={!name.trim() || !categoryId || !zCode.trim() || saving}
      >
        {saving ? "Adding..." : "Add Item"}
      </Button>
    </div>
  );
}
