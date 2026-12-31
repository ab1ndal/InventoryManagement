# What each update is good for

Newest first. Add a short entry when an update goes live: who it helps and how, in plain words.
No sales, margin or customer figures: this repository is public.

## December 2026

### Going back from a product returns to the same place in the list ([#375](https://github.com/ab1ndal/InventoryManagement/pull/375))
- Shoppers who open a product far down a list and go back see the same products at the same spot, so they can carry on browsing.

### Price sorting shows every product once ([#374](https://github.com/ab1ndal/InventoryManagement/pull/374))
- With a price sort, long lists no longer repeat some products and leave others out.

### Sorting a long list no longer hides products ([#373](https://github.com/ab1ndal/InventoryManagement/pull/373))
- After changing the sort order, shoppers can scroll through the whole collection. Before, the list stopped at 24 products.

### Winter wear has its own page ([#372](https://github.com/ab1ndal/InventoryManagement/pull/372))
- Shoppers can see tweed Nehru jackets, woolen suits and woolen cord sets together at /collections/winter, linked from the bar at the top of the site.
- Shawls, blazers and sweatshirts join the page by themselves once they have photos.

### Saved customers are recognised on a bill however they are written ([#371](https://github.com/ab1ndal/InventoryManagement/pull/371))
- The customer box now understands the name and phone text it shows itself, so putting a saved customer back in the box selects them instead of saying "No match".
- Phone numbers are found with spaces, dashes, a leading 0 or +91.

### New colors, fabrics and sizes can be added from the Attributes screen ([#370](https://github.com/ab1ndal/InventoryManagement/pull/370))
- Admin > Attributes now has Add color, Add fabric and Add size buttons. Before, a new one could only be added from inside a product, where the option was easy to miss.

### Deleted supplier documents are really deleted ([#368](https://github.com/ab1ndal/InventoryManagement/pull/368), [#369](https://github.com/ab1ndal/InventoryManagement/pull/369))
- When staff delete a supplier document, its file is now removed too, instead of staying in storage for ever.
- If a delete fails, the document is kept. If a file could not be removed, staff are told.

### Changing a bill no longer loses money or typing ([#365](https://github.com/ab1ndal/InventoryManagement/pull/365), [#367](https://github.com/ab1ndal/InventoryManagement/pull/367))
- A finished bill cannot be cut below the exchange credit that paid for it, and items added to a bill paid in one go are not left unpaid without anyone noticing.
- A payment, voucher or note that was typed but not saved is pointed out instead of lost, also when the page is refreshed.
- The bill's PDF is remade when the bill changes, so customers are sent the current one.
- Item amounts add up to the bill total when a discounted bill has alterations.

### Supplier bills save completely or say what is missing ([#366](https://github.com/ab1ndal/InventoryManagement/pull/366))
- Editing a supplier bill keeps the products linked to its items, and a failed save never leaves a bill without items.
- If a document does not upload, staff are told which one, and the bill is not recorded twice. A new document never replaces an older one.

### Drafts remember the voucher, store credit and exchange ([#361](https://github.com/ab1ndal/InventoryManagement/pull/361))
- A bill saved as a draft now opens with the voucher, store credit and exchange staff chose. Before, they had to be added again.
- Nothing is used up until the bill is finished. If a voucher or credit was used elsewhere meanwhile, the form says so.

### Bill and supplier screens no longer get into a mixed-up state ([#362](https://github.com/ab1ndal/InventoryManagement/pull/362))
- If a bill or its customer does not load, the form says so and does not let the bill be saved. A customer's store credit can no longer be missed because their details failed to load.
- A bill cannot be saved while a payment on it is still being recorded, or the other way round.
- Adding a payment from a supplier's ledger no longer makes the next new transaction a payment too.

### The rest of the admin fits a phone ([#360](https://github.com/ab1ndal/InventoryManagement/pull/360))
- Mockups, the Admin page (users, categories, salespersons, monthly sales, attributes) and supplier transactions show as cards. Nothing needs dragging sideways.
- A supplier's ledger and a new supplier bill can be read and filled in on a phone, one box per line.
- On a new bill, the salesperson list opens clear of the Save buttons.

### Older bills keep their total when opened again ([#359](https://github.com/ab1ndal/InventoryManagement/pull/359))
- Bills from before July 2026 have GST inside their total. The bill form now counts it, so saving one again no longer lowers the total.

### Reopening a bill no longer changes what the customer owes ([#358](https://github.com/ab1ndal/InventoryManagement/pull/358))
- Opening a saved bill that has an offer and saving it again takes the offer off once. Before, it could be taken off twice.
- A finished bill that used a voucher still counts the voucher when it is opened again.

### Bills, stock and customers can be handled on a phone ([#357](https://github.com/ab1ndal/InventoryManagement/pull/357))
- The bill form fills the phone screen. Each item shows its quantity, discount and final price on its own card, and Save stays in reach.
- Inventory, customers, discounts, suppliers, exchanges, reviews and history show as cards instead of tables cut off at the side.
- On a phone, the inventory and customer filters open from one Filters button.

### Admin menu, bills and dashboard fit a phone ([#356](https://github.com/ab1ndal/InventoryManagement/pull/356))
- On a phone, the admin menu is one button that opens a full list, instead of a strip that had to be dragged sideways.
- Each bill is a card with its total, status and large named buttons (Edit, PDF, WhatsApp, Cancel). Nothing is cut off at the side.
- Dashboard figures no longer overlap, and the page no longer zooms in when a box is tapped on an iPhone.
- "View PDF" opens on an iPhone, where the browser used to block it without a message.

### Bill photos are kept when a bill is saved as a draft ([#355](https://github.com/ab1ndal/InventoryManagement/pull/355))
- Photos added to a new bill now stay with it when staff press Save Draft. Before, they were lost without a message.
- If a photo does not upload, the bill stays open with a Retry button, and the other photos still save.
- Staff are told when a voucher, store credit or salesperson could not be kept on a draft.

### Pages stay still while they load ([#354](https://github.com/ab1ndal/InventoryManagement/pull/354))
- The bottom of the page no longer flashes up and jumps away on the cart, sign-in, order tracking and Shaadi pages.
- On laptops, the filters beside the products no longer slide down as they load.

### Products show sooner on product and list pages ([#353](https://github.com/ab1ndal/InventoryManagement/pull/353))
- On a slow phone, the photo, name and price appear one to two seconds sooner, instead of a blank page.
- Shoppers can open a product from the list before the rest of the page has loaded.

### Drive photos show on the phone app ([#341](https://github.com/ab1ndal/InventoryManagement/pull/341))
- Photos staff add to a product's Google Drive folder by hand now show in the phone app.
- Staff can pick a colour for each of those photos on the phone.

### Search understands Hindi and Hinglish ([#352](https://github.com/ab1ndal/InventoryManagement/pull/352))
- Shoppers can search the way they speak: "lal ghagra", "safed kurta", "chunni" or "साड़ी".
- Different spellings of the same word find the same products.
- Extra words such as "ka price" or "new design" no longer empty the results.

### Zoom and swipe on product photos ([#351](https://github.com/ab1ndal/InventoryManagement/pull/351))
- Shoppers can tap an enlarged photo to see the fabric and work up close, and swipe to the next one.

### Product lists stay still while loading ([#350](https://github.com/ab1ndal/InventoryManagement/pull/350))
- The page no longer jumps under a shopper's finger when more products load.

### Offers follow the bill's date ([#349](https://github.com/ab1ndal/InventoryManagement/pull/349))
- A bill entered weeks late gets the offers the customer was given on the day of the sale.
- An offer that started after the sale is no longer added to an older bill.
- If a ticked offer was not running on the bill date, the screen says so.
- Offers staff have ticked stay ticked when they add items or change the date.

### Discounts start on their first day ([#348](https://github.com/ab1ndal/InventoryManagement/pull/348))
- Customers get an offer in the shop from its first day, as on the website.
- The shop, website and database are checked against the same discount examples, so a customer is
  less likely to be charged differently in the shop and online.

### Faster Monthly Sales and Customers pages ([#347](https://github.com/ab1ndal/InventoryManagement/pull/347))
- Both pages no longer slow down with every bill added.
- Months follow the shop's dates wherever the page is opened, including from the US.
- If customer spend cannot be read, the page says so instead of showing zero for everyone.

### One place for admin messages ([#346](https://github.com/ab1ndal/InventoryManagement/pull/346))
- Messages always appear in the same place, so staff are less likely to miss one.

### Code clean-up ([#345](https://github.com/ab1ndal/InventoryManagement/pull/345))
- Less code to maintain, and a fix to a shared helper reaches every screen that uses it.

### Clearer exchanges on the bill screen ([#344](https://github.com/ab1ndal/InventoryManagement/pull/344))
- Staff see the whole exchange in one box: what came back, what it is worth, and what is left to
  pay or give back.
- Leftover credit takes one choice instead of two steps.
- Net Payable and "You save" show the right amounts to read out to the customer.

### Safer bill PDFs ([#343](https://github.com/ab1ndal/InventoryManagement/pull/343))
- A dropped connection cannot replace a good bill PDF with an empty one, or leave a bill without one.
- Staff see that the PDF failed and can try again.
