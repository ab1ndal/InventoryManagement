import { useEffect, useState } from "react";
import { toast } from "sonner";
import ReviewForm from "../components/ReviewForm";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "../../components/ui/dialog";
import { supabase } from "../../lib/supabaseClient";
import { formatDate } from "../../utility/dateFormat";
import { listReviews, setReviewStatus, deleteReview, validateReview } from "../lib/shopReviews";

export default function ReviewsPage() {
  const [reviews, setReviews] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(false);
  // null = closed, "new" = add, otherwise the review being edited.
  const [editing, setEditing] = useState(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    listReviews(supabase)
      .then((rows) => active && setReviews(rows))
      .catch((err) => toast.error("Failed to load reviews", { description: err.message }))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [refresh]);

  const reload = () => setRefresh((r) => !r);

  const changeStatus = async (review, status) => {
    if (status === "published") {
      const blocked = validateReview(review, { publish: true });
      if (Object.keys(blocked).length) {
        toast.error("Cannot publish this review", { description: Object.values(blocked).join(" ") });
        return;
      }
    }
    try {
      await setReviewStatus(supabase, review.id, status);
      toast.success(status === "published" ? "Review published" : "Review hidden");
      reload();
    } catch (err) {
      toast.error("Failed to change review", { description: err.message });
    }
  };

  const remove = async (review) => {
    if (!window.confirm(`Delete the review by ${review.reviewer_name}? Its photos are deleted too.`)) return;
    try {
      await deleteReview(supabase, review);
      toast.success("Review deleted");
    } catch (err) {
      toast.error("Failed to delete review", { description: err.message });
    }
    reload();
  };

  return (
    <div className="p-4">
      <div className="flex justify-between items-center mb-4">
        <h2 className="text-2xl font-bold">Reviews</h2>
        <Button onClick={() => setEditing("new")}>Add Review</Button>
      </div>

      <div className="overflow-x-auto rounded border bg-white">
        <table className="phone-cards w-full text-sm">
          <thead className="bg-gray-50 text-left">
            <tr>
              <th className="p-2">Name</th>
              <th className="p-2">Source</th>
              <th className="p-2">Rating</th>
              <th className="p-2">Date</th>
              <th className="p-2">Status</th>
              <th className="p-2">Product</th>
              <th className="p-2">Photos</th>
              <th className="p-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={8} className="p-4 text-center text-muted-foreground">Loading…</td></tr>
            ) : reviews.length === 0 ? (
              <tr><td colSpan={8} className="p-4 text-center text-muted-foreground">No reviews yet.</td></tr>
            ) : (
              reviews.map((review) => (
                <tr key={review.id} className="border-t">
                  <td className="phone-title p-2">
                    {review.reviewer_name}
                    {review.city && <span className="text-muted-foreground">, {review.city}</span>}
                  </td>
                  <td data-label="Source" className="p-2">{review.source === "google" ? "Google" : "Customer"}</td>
                  <td data-label="Rating" className="p-2">{review.rating ? `${review.rating} ★` : "-"}</td>
                  <td data-label="Date" className="p-2">{formatDate(review.review_date)}</td>
                  <td data-label="Status" className="p-2 capitalize">{review.status}</td>
                  <td data-label="Product" className="p-2">{review.product_id ?? "-"}</td>
                  <td data-label="Photos" className="p-2">{review.photo_paths?.length ?? 0}</td>
                  <td className="p-2">
                    <div className="flex justify-end gap-1">
                      {review.status !== "published" && (
                        <Button size="sm" variant="outline" onClick={() => changeStatus(review, "published")}>
                          Publish
                        </Button>
                      )}
                      {review.status === "published" && (
                        <Button size="sm" variant="outline" onClick={() => changeStatus(review, "hidden")}>
                          Hide
                        </Button>
                      )}
                      <Button size="sm" variant="outline" onClick={() => setEditing(review)}>
                        Edit
                      </Button>
                      <Button size="sm" variant="destructive" onClick={() => remove(review)}>
                        Delete
                      </Button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="max-w-lg bg-white max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing === "new" ? "Add Review" : "Edit Review"}</DialogTitle>
            <DialogDescription>
              Customer reviews can be published only once the customer has agreed.
            </DialogDescription>
          </DialogHeader>
          {editing !== null && (
            <ReviewForm
              review={editing === "new" ? null : editing}
              onSuccess={() => {
                setEditing(null);
                reload();
              }}
              onCancel={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
