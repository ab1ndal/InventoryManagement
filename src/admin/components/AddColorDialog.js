import React, { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { supabase } from "../../lib/supabaseClient";
import { useToast } from "../../components/hooks/use-toast";
import { similarColors } from "../lib/similarColors";

// Deliberate add-new flow for color codes (mirrors AddSizeDialog / AddFabricDialog).
// Product edit only captures the color NAME; family (filter group) assignment is
// handled separately in the color-family manager, so a new color starts with no
// families and gets bucketed there.
export default function AddColorDialog({
  open,
  initialCode,
  existingColors = [],
  onClose,
  onAdded, // (newCode) => void
}) {
  const { toast } = useToast();
  const [code, setCode] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setCode(initialCode || "");
  }, [open, initialCode]);

  const trimmed = code.trim();
  const existing = existingColors.find(
    (c) => c.code.toLowerCase() === trimmed.toLowerCase()
  );
  const suggestions = existing
    ? []
    : similarColors(trimmed, existingColors.map((c) => c.code));

  const selectExisting = (existingCode) => {
    onAdded(existingCode);
    onClose();
  };

  const handleAdd = async () => {
    if (!trimmed) return;
    if (existing) {
      selectExisting(existing.code);
      return;
    }

    setSaving(true);
    const { error } = await supabase.from("colors").insert({ code: trimmed });
    setSaving(false);

    // 23505 = another admin added the same code concurrently — select theirs
    if (error && error.code !== "23505") {
      toast({
        variant: "destructive",
        title: "Could not add color",
        description: error.message,
      });
      return;
    }

    toast({ title: "Color added", description: `“${trimmed}” is now available.` });
    onAdded(trimmed);
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Add New Color</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <Label>Color name</Label>
            <Input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="e.g. Firozi"
              className="mt-1"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  // With a likely match on screen, adding takes a deliberate tap.
                  if (suggestions.length === 0) handleAdd();
                }
              }}
            />
            {suggestions.length > 0 && (
              <div role="status" className="mt-2 rounded-md border border-amber-300 bg-amber-50 p-3">
                <p className="text-sm font-medium text-amber-900">
                  Did you mean? Tap to use it.
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {suggestions.map((s) => (
                    <Button
                      key={s}
                      type="button"
                      variant="outline"
                      className="h-10 bg-white"
                      disabled={saving}
                      onClick={() => selectExisting(s)}
                    >
                      {s}
                    </Button>
                  ))}
                </div>
              </div>
            )}
            <p className="mt-1.5 text-xs text-muted-foreground">
              Assign a filter family later in the color-family manager.
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              variant={suggestions.length > 0 ? "outline" : "default"}
              onClick={handleAdd}
              disabled={saving || !trimmed}
            >
              {saving ? "Adding…" : suggestions.length > 0 ? "No, add as new" : "Add Color"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
