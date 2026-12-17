# Phone item screen: colour for every photo, sizes for every colour, edits

Date: 2026-12-17. Builds on `2026-12-03-mobile-add-item-design.md`.

## Why

Staff could save photos with "No colour". Those photos went straight into the BC folder, and
the colours and sizes were typed later in "Fill details". Opening the item again then showed one
locked "No colour" card that could not take sizes, and never showed the stock already entered.
Eight of BC26372–BC26380 were in that state on 2026-12-17.

## What ships

1. **BC code first.** Add item: pick a category, the draft product is created at once, and the
   phone opens that item's screen with the code shown large ("Write this on the tag"). An add
   left halfway is an empty draft that still shows in the phone's newest list.
2. **A colour for every photo.** On the item screen every colour is a card: the colours the item
   already has (stock or Drive colour folders) plus any added with "Add a colour". New photos are
   taken on a colour's card, so they always carry a colour; a card's colour must be picked before
   it takes photos. Photos already in Drive with no colour sit in a "Pick a colour" card where
   each photo has its own colour picker.
3. **Sizes for every colour.** Each card lists its sizes: stock already there (count editable,
   removable) and new size lines. Save is blocked while a colour that has photos has no size, or
   a new size line has no size or less than 1 piece. A corrected count may be 0.
4. **Edits.**
   - Change a Drive photo's colour: moves it into that colour's folder (server `move`).
   - Delete a Drive photo: moves it to Drive's trash after a confirm (server `trash`).
   - Correct a stock count: applied on Save as a delta through `stock_adjust`, logged in History.
   - Remove a size or a colour's sizes: deletes those variants after a confirm; the database
     refuses a variant a bill or order uses, and the message says so.
   Photo moves, deletes and variant removals happen at once; new photos and stock go on Save.
5. **Details last, optional.** "Fill details" (the desktop form) sits at the end of the screen.

## Server: inventory-photos

- `{action: "move", productId, fileId, color}` → `{fileId, color}`. `color` must be a known
  colour code. The file must be one of the product's listed photos (BC folder or a colour folder
  under it); otherwise 404. Moves it into `<BC folder>/<color>`, made if missing.
- `{action: "trash", productId, fileId}` → `{fileId}`. Same ownership check; sets `trashed`.

## Out of scope

Renaming a whole colour card; reordering photos; photo edits on desktop; storefront changes.

## One-off correction of BC26372–BC26380

Items whose stock has exactly one colour get their no-colour photos moved into that colour.
Items with two colours get a proposed colour per photo for the owner to confirm. Items with no
stock are left for the shop to finish on the phone.
