import { assertEquals, assertThrows } from "@std/assert";
import { addShopDays, deliveryWindow, istToday, PROMISE_SLACK_DAYS, SHOP_CLOSED_WEEKDAY } from "./delivery.ts";

// 2026-12-05 is a Saturday; 2026-12-08 a Tuesday.
const at = (iso: string) => new Date(iso);

Deno.test("shop is closed on Tuesday (owner 2026-12-05)", () => {
  assertEquals(SHOP_CLOSED_WEEKDAY, 2);
});

Deno.test("the latest date has 2 days of slack (owner 2026-12-05)", () => {
  assertEquals(PROMISE_SLACK_DAYS, 2);
});

Deno.test("istToday: India date, +5:30 from UTC whatever the host time zone", () => {
  assertEquals(istToday(at("2026-12-05T18:29:00Z")), "2026-12-05");
  assertEquals(istToday(at("2026-12-05T18:31:00Z")), "2026-12-06");
  assertEquals(istToday(at("2026-12-31T18:30:00Z")), "2027-01-01");
});

Deno.test("addShopDays: counts open days after the date, skipping Tuesdays", () => {
  // Monday → Wednesday, Thursday.
  assertEquals([addShopDays("2026-12-07", 1), addShopDays("2026-12-07", 2)], ["2026-12-09", "2026-12-10"]);
  // Tuesday (closed today) → Wednesday, Thursday.
  assertEquals([addShopDays("2026-12-08", 1), addShopDays("2026-12-08", 2)], ["2026-12-09", "2026-12-10"]);
  // Sunday → Monday, Wednesday.
  assertEquals([addShopDays("2026-12-06", 1), addShopDays("2026-12-06", 2)], ["2026-12-07", "2026-12-09"]);
  // Across a month and a year end.
  assertEquals(addShopDays("2026-12-31", 1), "2027-01-01");
});

Deno.test("addShopDays: rejects a bad date or a count below 1", () => {
  assertThrows(() => addShopDays("2026-12-32", 1), RangeError);
  assertThrows(() => addShopDays("05-12-2026", 1), RangeError);
  assertThrows(() => addShopDays("2026-12-07", 0), RangeError);
  assertThrows(() => addShopDays("2026-12-07", 1.5), RangeError);
});

Deno.test("deliveryWindow: 1st open day + courier days, to 2nd open day + courier days + 2 slack", () => {
  // Saturday: Sunday and Monday are open.
  assertEquals(deliveryWindow(at("2026-12-05T06:00:00Z"), 3), { earliest: "2026-12-09", latest: "2026-12-12" });
  // Monday: dispatch Wednesday/Thursday; transit days are calendar days (a Tuesday arrival is fine).
  assertEquals(deliveryWindow(at("2026-12-07T06:00:00Z"), 5), { earliest: "2026-12-14", latest: "2026-12-17" });
  // Tuesday.
  assertEquals(deliveryWindow(at("2026-12-08T06:00:00Z"), 0), { earliest: "2026-12-09", latest: "2026-12-12" });
  // Sunday: Monday, then Wednesday.
  assertEquals(deliveryWindow(at("2026-12-06T06:00:00Z"), 1), { earliest: "2026-12-08", latest: "2026-12-12" });
});

Deno.test("deliveryWindow: an instant either side of IST midnight", () => {
  // 23:59 IST Saturday → Sunday/Monday; 00:01 IST Sunday → Monday/Wednesday.
  assertEquals(deliveryWindow(at("2026-12-05T18:29:00Z"), 2), { earliest: "2026-12-08", latest: "2026-12-11" });
  assertEquals(deliveryWindow(at("2026-12-05T18:31:00Z"), 2), { earliest: "2026-12-09", latest: "2026-12-13" });
});

Deno.test("deliveryWindow: part of a courier day counts as a whole day", () => {
  assertEquals(deliveryWindow(at("2026-12-05T06:00:00Z"), 2.5), deliveryWindow(at("2026-12-05T06:00:00Z"), 3));
});

Deno.test("deliveryWindow: unknown or bad courier days → null (no promise)", () => {
  const now = at("2026-12-05T06:00:00Z");
  for (const bad of [null, NaN, Infinity, -1]) assertEquals(deliveryWindow(now, bad), null, String(bad));
});
