import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Textarea } from "../../components/ui/textarea";
import { Button } from "../../components/ui/button";
import { supabase } from "../../lib/supabaseClient";
import { todayIST } from "../../utility/dateFormat";
import { resizePhoto } from "./onlineOrders/resizePhoto";
import {
  validateReview,
  reviewRow,
  saveReview,
  findProductId,
  uploadReviewPhoto,
  removeReviewPhotos,
  reviewPhotoUrl,
} from "../lib/shopReviews";

const selectClass =
  "w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary";

function Field({ label, required, children, error }) {
  return (
    <div className="space-y-1">
      <Label>
        {label} {required && <span className="text-red-500">*</span>}
      </Label>
      {children}
      {error && <p className="text-xs text-red-500">{error.message}</p>}
    </div>
  );
}

export default function ReviewForm({ review, onSuccess, onCancel }) {
  const isNew = !review;
  const [saving, setSaving] = useState(false);
  const [keptPaths, setKeptPaths] = useState(review?.photo_paths ?? []);
  const [newFiles, setNewFiles] = useState([]);

  const {
    register,
    handleSubmit,
    watch,
    setError,
    clearErrors,
    formState: { errors },
  } = useForm({
    defaultValues: {
      source: review?.source ?? "customer",
      reviewer_name: review?.reviewer_name ?? "",
      city: review?.city ?? "",
      rating: review?.rating ?? "",
      body: review?.body ?? "",
      occasion: review?.occasion ?? "",
      review_date: review?.review_date ?? todayIST(),
      product_id: review?.product_id ?? "",
      google_review_url: review?.google_review_url ?? "",
      consent_confirmed: review?.consent_confirmed ?? false,
    },
  });
  const source = watch("source");

  const save = (publish) =>
    handleSubmit(async (values) => {
      clearErrors();
      const status = publish ? "published" : review?.status ?? "draft";
      const problems = validateReview(values, { publish: status === "published" });
      if (Object.keys(problems).length) {
        Object.entries(problems).forEach(([field, message]) => setError(field, { message }));
        if (problems.consent_confirmed) toast.error(problems.consent_confirmed);
        return;
      }

      setSaving(true);
      const id = review?.id ?? crypto.randomUUID();
      const uploaded = [];
      try {
        const row = reviewRow(values);
        if (row.product_id) {
          const productId = await findProductId(supabase, row.product_id);
          if (!productId) {
            setError("product_id", { message: `No product with code ${row.product_id}.` });
            return;
          }
          row.product_id = productId;
        }
        for (const file of newFiles) {
          uploaded.push(await uploadReviewPhoto(supabase, id, await resizePhoto(file)));
        }
        row.photo_paths = [...keptPaths, ...uploaded];
        row.status = status;
        try {
          await saveReview(supabase, { id, isNew, row });
        } catch (err) {
          await removeReviewPhotos(supabase, uploaded).catch((cleanupErr) =>
            console.warn("review photos left behind", { id, uploaded, message: cleanupErr.message }),
          );
          throw err;
        }
        const dropped = (review?.photo_paths ?? []).filter((p) => !keptPaths.includes(p));
        await removeReviewPhotos(supabase, dropped).catch((err) =>
          toast.warning("Review saved, but removed photos are still in storage", { description: err.message }),
        );
        toast.success(publish ? "Review published" : "Review saved");
        onSuccess();
      } catch (err) {
        toast.error("Failed to save review", { description: err.message });
      } finally {
        setSaving(false);
      }
    });

  return (
    <form onSubmit={save(false)} className="space-y-4" noValidate>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Source" required error={errors.source}>
          <select {...register("source")} className={selectClass}>
            <option value="customer">Customer (WhatsApp)</option>
            <option value="google">Google</option>
          </select>
        </Field>
        <Field label="Review date" required error={errors.review_date}>
          <Input type="date" {...register("review_date")} />
        </Field>
        <Field label="Reviewer name" required error={errors.reviewer_name}>
          <Input {...register("reviewer_name")} placeholder="e.g. Meera K." />
        </Field>
        <Field label="City" error={errors.city}>
          <Input {...register("city")} placeholder="e.g. Agra" />
        </Field>
        <Field label="Rating" error={errors.rating}>
          <select {...register("rating")} className={selectClass}>
            <option value="">No rating</option>
            {[5, 4, 3, 2, 1].map((n) => (
              <option key={n} value={n}>{n} ★</option>
            ))}
          </select>
        </Field>
        <Field label="Occasion" error={errors.occasion}>
          <Input {...register("occasion")} placeholder="e.g. Wedding" />
        </Field>
      </div>

      <Field label="Review text" required error={errors.body}>
        <Textarea rows={4} {...register("body")} />
      </Field>

      <Field label="Product code" error={errors.product_id}>
        <Input {...register("product_id")} placeholder="e.g. BC25001 (optional)" />
      </Field>

      {source === "google" && (
        <Field label="Google review link" error={errors.google_review_url}>
          <Input {...register("google_review_url")} placeholder="https://..." />
        </Field>
      )}

      <Field label="Photos">
        <div className="flex flex-wrap gap-2">
          {keptPaths.map((path) => (
            <div key={path} className="relative">
              <img src={reviewPhotoUrl(supabase, path)} alt="" className="h-16 w-16 rounded object-cover" />
              <button
                type="button"
                aria-label="Remove photo"
                className="absolute -right-1 -top-1 rounded-full bg-white px-1 text-xs shadow"
                onClick={() => setKeptPaths((ps) => ps.filter((p) => p !== path))}
              >
                ✕
              </button>
            </div>
          ))}
          {newFiles.map((file, i) => (
            <div key={`${file.name}-${i}`} className="flex items-center gap-1 rounded border px-2 text-xs">
              {file.name}
              <button
                type="button"
                aria-label={`Remove ${file.name}`}
                onClick={() => setNewFiles((fs) => fs.filter((_, j) => j !== i))}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
        <Input
          type="file"
          accept="image/*"
          multiple
          onChange={(e) => {
            setNewFiles((fs) => [...fs, ...Array.from(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
      </Field>

      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <input
            type="checkbox"
            id="consent_confirmed"
            {...register("consent_confirmed")}
            className="h-4 w-4 rounded border-gray-300"
          />
          <label htmlFor="consent_confirmed" className="text-sm">
            Customer agreed to show this on our website
          </label>
        </div>
        {errors.consent_confirmed && (
          <p role="alert" className="text-xs text-red-500">{errors.consent_confirmed.message}</p>
        )}
      </div>

      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" variant="outline" disabled={saving}>
          {saving ? "Saving…" : review && review.status !== "draft" ? "Save" : "Save as draft"}
        </Button>
        {review?.status !== "published" && (
          <Button type="button" onClick={save(true)} disabled={saving}>
            Publish
          </Button>
        )}
      </div>
    </form>
  );
}
