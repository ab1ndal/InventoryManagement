// Called by the Supabase order-alert job: returns one labelled JPEG of the ordered items for WhatsApp.
import { orderPhotoResponse } from "../src/orderPhoto/handler";

export default async function handler(req, res) {
  const { status, contentType, body } = await orderPhotoResponse({
    method: req.method,
    headers: req.headers,
    body: req.body,
    secret: process.env.ORDER_PHOTO_SECRET,
  });
  res.setHeader("Content-Type", contentType);
  res.setHeader("Cache-Control", "no-store");
  if (contentType === "application/json") return res.status(status).json(body);
  res.status(status).send(body);
}
